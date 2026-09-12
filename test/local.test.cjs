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
const tags = { models: [{ name: 'qwen2.5-coder:7b' }] };
const ollamaChat = { done: true, done_reason: 'stop', message: { content: JSON.stringify({ type: 'fix', description: 'enable the feature' }) } };
beforeEach(() => { settings = {}; inputs = []; picks = []; warnings = []; savedSecrets = []; });
afterEach(() => { global.fetch = originalFetch; });

test('provider registration matches the extension settings schema', () => {
  const manager = new ProviderManager(context);
  const schema = require('../package.json').contributes.configuration.properties;
  assert.deepEqual(manager.listProviders().map((p) => p.id), schema['commitloom.provider'].enum);
  for (const id of ['ollama']) {
    settings.provider = id;
    assert.equal(manager.getActiveProvider().id, id);
  }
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

test('switching to Ollama clears the previous model even if setup is cancelled', async () => {
  const provider = new OllamaProvider();
  settings = { provider: 'nvidia', model: 'nvidia/model' };
  picks = [{ provider }];
  registerConfigureProvider(context, { listProviders: () => [provider] });
  await command();
  assert.equal(settings.provider, provider.id);
  assert.equal(settings.model, '');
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
