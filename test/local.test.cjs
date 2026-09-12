const assert = require('node:assert/strict');
const { test, beforeEach, afterEach } = require('node:test');
const Module = require('node:module');

let settings, inputs, picks, warnings, savedSecrets, command;
const vscode = {
  ConfigurationTarget: { Global: 1 },
  workspace: { getConfiguration: () => ({
    get: (key, fallback) => settings[key] ?? fallback,
    update: async (key, value) => { settings[key] = value; },
  }) },
  window: {
    showInputBox: async (options) => {
      const value = inputs.shift();
      if (value !== undefined && options.validateInput) {
        assert.equal(options.validateInput(value), undefined);
      }
      return value;
    },
    showQuickPick: async (items) => {
      const pick = picks.shift();
      return typeof pick === 'function' ? pick(items) : pick;
    },
    showInformationMessage: async () => {},
    showWarningMessage: async (message) => { warnings.push(message); },
  },
  commands: { registerCommand: (_id, handler) => { command = handler; return { dispose() {} }; } },
};
const originalLoad = Module._load;
Module._load = function (id, ...args) { return id === 'vscode' ? vscode : originalLoad.call(this, id, ...args); };
const { OllamaProvider, normalizeOllamaBaseUrl } = require('../out/providers/OllamaProvider');
const { OpenCodeZenProvider } = require('../out/providers/OpenCodeZenProvider');
const { ProviderManager } = require('../out/providers/ProviderManager');
const { registerConfigureProvider } = require('../out/commands/configureProvider');
const { parseOllamaResponse } = require('../out/providers/ollamaResponse');
Module._load = originalLoad;

const originalFetch = global.fetch;
const context = { secrets: {
  get: async () => ' zen-key ',
  store: async (key, value) => { savedSecrets.push([key, value]); },
} };
const options = { commitStyle: 'conventional', changedFiles: ['app.ts'], customInstructions: 'Keep it brief.' };
const diff = '-const enabled = false;\n+const enabled = true;';
const message = 'fix: enable the feature';
const respond = (data, status = 200) => new Response(JSON.stringify(data), { status });
const chat = (content = message) => ({ choices: [{ finish_reason: 'stop', message: { content } }] });
const tags = { models: [{ name: 'qwen2.5-coder:7b' }] };
const ollamaChat = { done: true, done_reason: 'stop', message: { content: JSON.stringify({ type: 'fix', description: 'enable the feature' }) } };
beforeEach(() => { settings = {}; inputs = []; picks = []; warnings = []; savedSecrets = []; });
afterEach(() => { global.fetch = originalFetch; });

test('provider registration matches the extension settings schema', () => {
  const manager = new ProviderManager(context);
  const schema = require('../package.json').contributes.configuration.properties;
  assert.deepEqual(manager.listProviders().map((p) => p.id), schema['commitloom.provider'].enum);
  for (const id of ['ollama', 'opencode-zen']) {
    settings.provider = id;
    assert.equal(manager.getActiveProvider().id, id);
  }
});

test('Zen default uses its own secure key and sends the diff and instructions', async () => {
  global.fetch = async (url, init) => {
    assert.equal(url, 'https://opencode.ai/zen/v1/chat/completions');
    assert.equal(init.headers.Authorization, 'Bearer zen-key');
    const body = JSON.parse(init.body);
    assert.equal(body.model, 'big-pickle');
    assert.equal(body.stream, false);
    assert.equal(body.max_tokens, 8192);
    assert.match(body.messages[1].content, /Keep it brief/);
    assert.ok(body.messages[1].content.includes(diff));
    return respond(chat());
  };
  assert.equal(await new OpenCodeZenProvider(context).generateCommitMessage(diff, options), message);
});

test('Zen routes native model protocols and reads only answer text', async () => {
  for (const [model, path, data, check] of [
    ['opencode/gpt-5.4', 'responses', { status: 'completed', output: [
      { type: 'reasoning', content: [{ type: 'output_text', text: 'wrong answer' }] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: message }] },
    ] }, (body, headers) => { assert.equal(body.max_output_tokens, 2048); assert.equal(body.store, false); assert.ok(body.input[0].content.includes(diff)); }],
    ['claude-sonnet-4-6', 'messages', { stop_reason: 'end_turn', content: [
      { type: 'thinking', text: 'wrong answer' }, { type: 'text', text: message },
    ] }, (body, headers) => { assert.equal(headers['x-api-key'], 'zen-key'); assert.equal(body.max_tokens, 2048); assert.ok(body.system); }],
    ['qwen3.6-plus', 'messages', { content: [{ type: 'text', text: message }] }, (body, headers) => { assert.equal(headers['anthropic-version'], '2023-06-01'); }],
    ['gemini-3-flash', 'models/gemini-3-flash:generateContent', { candidates: [{ finishReason: 'STOP', content: { parts: [
      { text: 'wrong answer', thought: true }, { text: message },
    ] } }] }, (body, headers) => { assert.equal(headers['x-goog-api-key'], 'zen-key'); assert.equal(body.generationConfig.maxOutputTokens, 2048); assert.ok(body.contents[0].parts[0].text.includes(diff)); }],
  ]) {
    global.fetch = async (url, init) => {
      assert.equal(url, `https://opencode.ai/zen/v1/${path}`);
      check(JSON.parse(init.body), init.headers);
      return respond(data);
    };
    assert.equal(await new OpenCodeZenProvider(context).generateCommitMessage(diff, { ...options, model, maxTokens: 2048 }), message);
  }
});

test('Zen rejects missing keys, API failures, reasoning-only and unfinished responses', async () => {
  const empty = new OpenCodeZenProvider({ secrets: { get: async () => '  ' } });
  assert.equal(await empty.isConfigured(), false);
  global.fetch = async () => assert.fail('must not call API with a blank key');
  await assert.rejects(empty.generateCommitMessage(diff, options), { code: 'NOT_CONFIGURED' });
  for (const [status, code] of [[401, 'UNAUTHORIZED'], [403, 'UNAUTHORIZED'], [402, 'INSUFFICIENT_CREDITS'], [429, 'RATE_LIMITED'], [404, 'MODEL_UNAVAILABLE'], [500, 'API_ERROR']]) {
    global.fetch = async () => respond({}, status);
    await assert.rejects(new OpenCodeZenProvider(context).generateCommitMessage(diff, options), { code });
  }
  for (const [model, data, code] of [
    ['big-pickle', { error: { message: 'routing failed' } }, 'API_ERROR'],
    ['big-pickle', { choices: [{ message: { content: null, reasoning_content: message } }] }, 'EMPTY_RESPONSE'],
    ['big-pickle', { choices: [{ finish_reason: 'length', message: { content: message } }] }, 'OUTPUT_LIMIT'],
    ['gpt-5.4', { status: 'incomplete' }, 'OUTPUT_LIMIT'],
    ['gpt-5.4', { status: 'failed' }, 'API_ERROR'],
    ['claude-sonnet-4-6', { stop_reason: 'max_tokens', content: [{ type: 'text', text: message }] }, 'OUTPUT_LIMIT'],
    ['gemini-3-flash', { candidates: [{ finishReason: 'MAX_TOKENS' }] }, 'OUTPUT_LIMIT'],
  ]) {
    global.fetch = async () => respond(data);
    await assert.rejects(new OpenCodeZenProvider(context).generateCommitMessage(diff, { ...options, model }), { code });
  }
  global.fetch = async () => { throw new DOMException('aborted', 'AbortError'); };
  await assert.rejects(new OpenCodeZenProvider(context).generateCommitMessage(diff, options), { code: 'TIMEOUT' });
});

test('Zen setup stores trimmed key and uses the live model picker', async () => {
  inputs = [' new-key '];
  global.fetch = async (url, init) => {
    assert.equal(url, 'https://opencode.ai/zen/v1/models');
    assert.equal(init.headers.Authorization, 'Bearer new-key');
    return respond({ data: [{ id: 'big-pickle' }, { id: 'deepseek-v4-flash' }] });
  };
  picks = [(items) => items.find((i) => i.modelId === 'deepseek-v4-flash')];
  await new OpenCodeZenProvider(context).configure(context);
  assert.deepEqual(savedSecrets, [['commitloom.opencode-zen.apiKey', 'new-key']]);
  assert.equal(settings.model, 'deepseek-v4-flash');
});

test('Zen catalog failure allows custom IDs and cancelled setup preserves settings', async () => {
  settings.model = 'big-pickle';
  await new OpenCodeZenProvider(context).configure(context);
  assert.deepEqual(savedSecrets, []);
  assert.equal(settings.model, 'big-pickle');
  inputs = ['new-key', ' opencode/kimi-k2.5 '];
  picks = [(items) => items.find((i) => i.isCustom)];
  global.fetch = async () => { throw new TypeError('fetch failed'); };
  await new OpenCodeZenProvider(context).configure(context);
  assert.equal(settings.model, 'kimi-k2.5');
  assert.match(warnings[0], /enter a model ID manually/);
});

test('Ollama generates keylessly from installed models using the configured endpoint', async () => {
  settings['ollama.baseUrl'] = 'http://127.0.0.1:11434/proxy/api/';
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push(url);
    assert.equal(init.headers.Authorization, undefined);
    if (url.endsWith('/tags')) { return respond(tags); }
    assert.equal(url, 'http://127.0.0.1:11434/proxy/api/chat');
    const body = JSON.parse(init.body);
    assert.equal(body.model, 'qwen2.5-coder:7b');
    assert.equal(body.stream, false);
    assert.equal(body.options.num_predict, 1234);
    assert.equal(body.options.num_ctx, 16384);
    assert.equal(body.options.temperature, 0);
    assert.deepEqual(body.format.required, ['type', 'description']);
    assert.ok(body.messages[1].content.includes(diff));
    return respond(ollamaChat);
  };
  assert.equal(await new OllamaProvider().isConfigured(), true);
  assert.equal(await new OllamaProvider().generateCommitMessage(diff, { ...options, maxTokens: 1234 }), message);
  assert.equal(calls.length, 3);
  assert.deepEqual(savedSecrets, []);
});

test('Ollama resolves tagless IDs and rejects unknown or cloud models before sending diffs', async () => {
  const modelList = { models: [
    { name: 'coder:latest' }, { name: 'remote:cloud' },
    { name: 'custom-alias', remote_host: 'https://ollama.com', remote_model: 'remote' },
    { name: 'embed', capabilities: ['embedding'] },
  ] };
  global.fetch = async (url) => respond(url.endsWith('/tags') ? modelList : ollamaChat);
  assert.equal(await new OllamaProvider().generateCommitMessage(diff, { ...options, model: 'coder' }), message);
  global.fetch = async (url) => {
    assert.ok(url.endsWith('/tags'), 'must not send the diff to a non-local model');
    return respond(modelList);
  };
  for (const model of ['missing', 'remote:cloud', 'custom-alias', 'embed']) {
    await assert.rejects(new OllamaProvider().generateCommitMessage(diff, { ...options, model }), { code: 'MODEL_UNAVAILABLE' });
  }
});

test('Ollama setup lists local models without asking for an API key', async () => {
  inputs = [' http://localhost:11434/ '];
  picks = [(items) => { assert.deepEqual(items.map((i) => i.modelId), ['qwen2.5-coder:7b']); return items[0]; }];
  global.fetch = async () => respond({ models: [...tags.models, { name: 'remote:cloud' }] });
  await new OllamaProvider().configure();
  assert.equal(settings['ollama.baseUrl'], 'http://localhost:11434');
  assert.equal(settings.model, 'qwen2.5-coder:7b');
  assert.deepEqual(savedSecrets, []);
});

test('Ollama explains empty model lists and connection failures', async () => {
  global.fetch = async () => respond({ models: [] });
  assert.equal(await new OllamaProvider().isConfigured(), false);
  inputs = ['http://localhost:11434'];
  await new OllamaProvider().configure();
  assert.match(warnings[0], /ollama pull/);
  global.fetch = async () => { throw new TypeError('fetch failed'); };
  assert.equal(await new OllamaProvider().isConfigured(), false);
  await assert.rejects(new OllamaProvider().generateCommitMessage(diff, options), { code: 'CONNECTION_ERROR', message: /ollama serve/ });
});

test('Ollama rejects invalid URLs, API errors, unfinished answers and thinking-only output', async () => {
  for (const url of ['', 'file:///tmp', 'ftp://localhost', 'http://user:pass@localhost', 'http://localhost?key=abc', 'http://localhost/#fragment']) {
    assert.throws(() => normalizeOllamaBaseUrl(url), { code: 'INVALID_ENDPOINT' });
  }
  assert.equal(normalizeOllamaBaseUrl('http://[::1]:11434/v1/'), 'http://[::1]:11434');
  for (const [data, status, code] of [
    [{ error: 'model not found' }, 404, 'MODEL_UNAVAILABLE'],
    [{ error: 'server error' }, 500, 'API_ERROR'],
    [{ error: 'model does not support chat' }, 200, 'API_ERROR'],
    [{ done: true, message: { thinking: message } }, 200, 'EMPTY_RESPONSE'],
    [{ ...ollamaChat, done: false }, 200, 'OUTPUT_LIMIT'],
    [{ ...ollamaChat, done_reason: 'length' }, 200, 'OUTPUT_LIMIT'],
  ]) {
    global.fetch = async (url) => url.endsWith('/tags') ? respond(tags) : respond(data, status);
    await assert.rejects(new OllamaProvider().generateCommitMessage(diff, options), { code });
  }
  global.fetch = async (url) => {
    if (url.endsWith('/tags')) { return respond(tags); }
    throw new DOMException('aborted', 'AbortError');
  };
  await assert.rejects(new OllamaProvider().generateCommitMessage(diff, options), { code: 'TIMEOUT', message: /600s/ });
});

test('switching to either new provider clears the previous model even if setup is cancelled', async () => {
  for (const provider of [new OllamaProvider(), new OpenCodeZenProvider(context)]) {
    settings = { provider: 'nvidia', model: 'nvidia/model' };
    picks = [{ provider }];
    registerConfigureProvider(context, { listProviders: () => [provider] });
    await command();
    assert.equal(settings.provider, provider.id);
    assert.equal(settings.model, '');
  }
});

test('Qwen prose is retried once and structured fields produce a conventional commit', async () => {
  let attempts = 0;
  global.fetch = async (url, init) => {
    if (url.endsWith('/tags')) { return respond({ models: [{ name: 'qwen2.5:7b-instruct' }] }); }
    const body = JSON.parse(init.body);
    assert.equal(body.model, 'qwen2.5:7b-instruct');
    assert.deepEqual(body.format.properties.type.enum.slice(0, 3), ['feat', 'fix', 'docs']);
    assert.match(body.messages[0].content, /JSON object/);
    assert.ok(body.messages[1].content.includes(diff));
    attempts++;
    if (attempts === 1) {
      // Reproduced live: Qwen returns a prose explanation for a large diff.
      return respond({ ...ollamaChat, message: { content: 'This commit introduces support for the Ollama AI provider in the CommitLoom extension. The changes include:\n\n1. **Provider Implementation**: The OllamaProvider class implements the necessary methods.' } });
    }
    assert.match(body.messages[1].content, /previous answer was unusable/);
    return respond({ ...ollamaChat, message: { content: JSON.stringify({
      type: 'feat', scope: 'providers', description: 'add local Ollama support', body: 'Allow selecting installed local models.',
    }) } });
  };
  assert.equal(await new OllamaProvider().generateCommitMessage(diff, { ...options, model: 'qwen2.5:7b-instruct' }),
    'feat(providers): add local Ollama support\n\nAllow selecting installed local models.');
  assert.equal(attempts, 2);
});

test('Ollama distinguishes blank answers from bad format and bounds automatic retries', async () => {
  for (const [content, code] of [['', 'EMPTY_RESPONSE'], ['An explanation rather than a commit.', 'INVALID_RESPONSE']]) {
    let attempts = 0;
    global.fetch = async (url) => {
      if (url.endsWith('/tags')) { return respond(tags); }
      attempts++;
      return respond({ ...ollamaChat, message: { content } });
    };
    await assert.rejects(new OllamaProvider().generateCommitMessage(diff, options), { code });
    assert.equal(attempts, 2);
  }
});

test('Ollama structured output preserves simple, gitmoji and custom messages', async () => {
  for (const [commitStyle, expected] of [
    ['simple', 'Enable the feature'],
    ['gitmoji', '✨ Enable the feature'],
    ['custom', 'Release update\n\n- Enable the feature\n- Keep the existing behavior'],
  ]) {
    global.fetch = async (url, init) => {
      if (url.endsWith('/tags')) { return respond(tags); }
      const body = JSON.parse(init.body);
      assert.deepEqual(body.format.required, ['message']);
      assert.ok(JSON.stringify(body.messages).includes('Keep it brief.'));
      return respond({ ...ollamaChat, message: { content: JSON.stringify({ message: expected }) } });
    };
    assert.equal(await new OllamaProvider().generateCommitMessage(diff, { ...options, commitStyle }), expected);
  }
});

test('Ollama rejects malformed structured data and never extracts reasoning as a commit', () => {
  for (const content of ['null', '[]', '{}', '{"type":"invalid","description":"enable feature"}',
    '{"type":"fix","description":""}', '{"type":"fix","description":"line one\\nline two"}',
    '{"type":"fix","description":"enable feature","scope":123}',
    '{"type":"fix","description":"enable feature","body":{}}',
    '{"type":"fix","description":"<think>draft subject</think>"}',
  ]) {
    assert.throws(() => parseOllamaResponse(content, 'conventional', 'qwen2.5:7b-instruct'), { code: 'INVALID_RESPONSE' });
  }
  for (const style of ['simple', 'gitmoji', 'custom']) {
    assert.throws(() => parseOllamaResponse('{"message":"<think>draft message"}', style, 'qwen'), { code: 'INVALID_RESPONSE' });
    assert.throws(() => parseOllamaResponse('{"message":42}', style, 'qwen'), { code: 'INVALID_RESPONSE' });
  }
});

test('Ollama uses the configured context window and falls back for invalid settings', async () => {
  for (const [configured, expected] of [[8192, 8192], [0, 16384], [NaN, 16384], [2048.5, 16384], [262144, 16384]]) {
    settings['ollama.contextWindow'] = configured;
    global.fetch = async (url, init) => {
      if (url.endsWith('/tags')) { return respond(tags); }
      assert.equal(JSON.parse(init.body).options.num_ctx, expected);
      return respond(ollamaChat);
    };
    await new OllamaProvider().generateCommitMessage(diff, options);
  }
});
