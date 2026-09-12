const assert = require('node:assert/strict');
const { test, beforeEach, afterEach } = require('node:test');
const Module = require('node:module');

let settings, warnings, savedSecrets;
let inputResult, pickResult;
let inputs, picks;
const vscode = {
  ConfigurationTarget: { Global: 1 },
  workspace: {
    getConfiguration: () => ({
      get: (key, fallback) => settings[key] ?? fallback,
      update: async (key, value) => { settings[key] = value; },
    }),
  },
  window: {
    showInputBox: async (opts) => {
      if (Array.isArray(inputs) && inputs.length) {
        const v = inputs.shift();
        if (v !== undefined && opts && opts.validateInput) {
          // mimic local.test.cjs validateInput check is done outside; keep no assert here
        }
        return v;
      }
      return inputResult;
    },
    showQuickPick: async (items) => {
      if (Array.isArray(picks) && picks.length) {
        const p = picks.shift();
        return typeof p === 'function' ? p(items) : p;
      }
      return pickResult;
    },
    showInformationMessage: async () => {},
    showWarningMessage: async (message) => { warnings.push(message); },
  },
  commands: { registerCommand: () => ({ dispose() {} }) },
};
const originalLoad = Module._load;
Module._load = function (id, ...args) {
  return id === 'vscode' ? vscode : originalLoad.call(this, id, ...args);
};
const { OpenAIProvider } = require('../out/providers/OpenAIProvider');
const { ClaudeProvider } = require('../out/providers/ClaudeProvider');
const { ProviderManager } = require('../out/providers/ProviderManager');
require('../out/config/Settings');
Module._load = originalLoad;

const originalFetch = global.fetch;
const context = {
  secrets: {
    get: async () => ' test-key ',
    store: async (key, value) => { savedSecrets.push([key, value]); },
  },
};
const options = { commitStyle: 'conventional', changedFiles: ['app.ts'] };
const diff = '-const enabled = false;\n+const enabled = true;';
const respond = (data, status = 200) => new Response(JSON.stringify(data), { status });

beforeEach(() => {
  settings = {};
  warnings = [];
  savedSecrets = [];
  inputResult = undefined;
  pickResult = undefined;
  inputs = [];
  picks = [];
});
afterEach(() => { global.fetch = originalFetch; });

test('OpenAI isConfigured checks SecretStorage', async () => {
  assert.equal(await new OpenAIProvider({secrets:{get: async()=>''}}).isConfigured(), false);
  assert.equal(await new OpenAIProvider(context).isConfigured(), true);
});

test('Claude generates via messages API and extracts text', async () => {
  global.fetch = async (url, init) => {
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    assert.equal(init.headers['x-api-key'], 'test-key');
    assert.equal(init.headers['anthropic-version'], '2023-06-01');
    const body = JSON.parse(init.body);
    assert.equal(body.model, 'claude-sonnet-4-20250514');
    assert.ok(body.system.includes('Conventional'));
    return new Response(JSON.stringify({ content: [{type:'text', text:'fix: enable feature'}], stop_reason:'end_turn' }));
  };
  assert.equal(await new ClaudeProvider(context).generateCommitMessage(diff, options), 'fix: enable feature');
});

test('provider registration includes openai and claude', () => {
  const m=new ProviderManager(context);
  assert.deepEqual(m.listProviders().map(p=>p.id).sort(), ['claude','nvidia','ollama','openai','openrouter'].sort());
});

test('OpenAI rejects 401/429/404 and timeout', async () => {
  for (const [status, code] of [[401, 'UNAUTHORIZED'], [429, 'RATE_LIMITED'], [404, 'MODEL_UNAVAILABLE']]) {
    global.fetch = async () => respond({ error: { message: 'fail' } }, status);
    await assert.rejects(new OpenAIProvider(context).generateCommitMessage(diff, options), { code });
  }
  global.fetch = async () => { throw new DOMException('aborted', 'AbortError'); };
  await assert.rejects(new OpenAIProvider(context).generateCommitMessage(diff, options), { code: 'TIMEOUT', message: /60s/ });
});

test('OpenAI handles OUTPUT_LIMIT and EMPTY_RESPONSE', async () => {
  global.fetch = async () => respond({ choices: [{ finish_reason: 'length', message: { content: 'fix: incomplete' } }] });
  await assert.rejects(new OpenAIProvider(context).generateCommitMessage(diff, options), { code: 'OUTPUT_LIMIT' });
  global.fetch = async () => respond({ choices: [{ finish_reason: 'stop', message: { content: '' } }] });
  await assert.rejects(new OpenAIProvider(context).generateCommitMessage(diff, options), { code: 'EMPTY_RESPONSE' });
  global.fetch = async () => respond({ choices: [{ finish_reason: 'stop', message: { content: null } }] });
  await assert.rejects(new OpenAIProvider(context).generateCommitMessage(diff, options), { code: 'EMPTY_RESPONSE' });
});

test('OpenAI configure stores trimmed key and picks model', async () => {
  inputs = ['  sk-openai-key  '];
  picks = [(items) => {
    assert.ok(items.some(i => i.modelId === 'gpt-4o-mini'));
    assert.ok(items.some(i => i.modelId === 'gpt-4o'));
    return items.find(i => i.modelId === 'gpt-4o');
  }];
  await new OpenAIProvider(context).configure(context);
  assert.deepEqual(savedSecrets[0], ['commitloom.openai.apiKey', 'sk-openai-key']);
  assert.equal(settings.model, 'gpt-4o');
});

test('Claude rejects 401/429/404 and max_tokens', async () => {
  for (const [status, code] of [[401, 'UNAUTHORIZED'], [403, 'UNAUTHORIZED'], [429, 'RATE_LIMITED'], [404, 'MODEL_UNAVAILABLE']]) {
    global.fetch = async () => respond({ error: { message: 'fail' } }, status);
    await assert.rejects(new ClaudeProvider(context).generateCommitMessage(diff, options), { code });
  }
  global.fetch = async () => respond({ content: [{type:'text', text:'fix: foo'}], stop_reason:'max_tokens' });
  await assert.rejects(new ClaudeProvider(context).generateCommitMessage(diff, options), { code: 'OUTPUT_LIMIT' });
  global.fetch = async () => { throw new DOMException('aborted', 'AbortError'); };
  await assert.rejects(new ClaudeProvider(context).generateCommitMessage(diff, options), { code: 'TIMEOUT', message: /60s/ });
});

test('Claude handles empty text as EMPTY_RESPONSE', async () => {
  global.fetch = async () => respond({ content: [], stop_reason:'end_turn' });
  await assert.rejects(new ClaudeProvider(context).generateCommitMessage(diff, options), { code: 'EMPTY_RESPONSE' });
  global.fetch = async () => respond({ content: [{type:'text', text:''}], stop_reason:'end_turn' });
  await assert.rejects(new ClaudeProvider(context).generateCommitMessage(diff, options), { code: 'EMPTY_RESPONSE' });
  global.fetch = async () => respond({ content: [{type:'text', text:'   '}], stop_reason:'end_turn' });
  await assert.rejects(new ClaudeProvider(context).generateCommitMessage(diff, options), { code: 'EMPTY_RESPONSE' });
});

test('Claude configure stores trimmed key', async () => {
  inputs = ['  sk-claude-key  '];
  picks = [(items) => {
    assert.ok(items.some(i => i.modelId === 'claude-sonnet-4-20250514'));
    return items.find(i => i.modelId === 'claude-3-5-haiku-20241022');
  }];
  await new ClaudeProvider(context).configure(context);
  assert.deepEqual(savedSecrets[0], ['commitloom.claude.apiKey', 'sk-claude-key']);
  assert.equal(settings.model, 'claude-3-5-haiku-20241022');
});

test('OpenAI and Claude isConfigured false on blank key', async () => {
  assert.equal(await new OpenAIProvider({secrets:{get: async()=>'  '}}).isConfigured(), false);
  assert.equal(await new ClaudeProvider({secrets:{get: async()=>'  '}}).isConfigured(), false);
  assert.equal(await new OpenAIProvider({secrets:{get: async()=>''}}).isConfigured(), false);
  assert.equal(await new ClaudeProvider({secrets:{get: async()=>''}}).isConfigured(), false);
  assert.equal(await new OpenAIProvider(context).isConfigured(), true);
  assert.equal(await new ClaudeProvider(context).isConfigured(), true);
});

test('Claude extracts only text parts, ignores thinking', async () => {
  global.fetch = async (url, init) => {
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    return respond({ content: [{type:'thinking', text:'internal reasoning should be ignored'}, {type:'text', text:'fix: enable feature'}], stop_reason:'end_turn' });
  };
  assert.equal(await new ClaudeProvider(context).generateCommitMessage(diff, options), 'fix: enable feature');
  global.fetch = async () => respond({ content: [{type:'text', text:'fix: keep only text'}, {type:'thinking', text:'ignore this'}], stop_reason:'end_turn' });
  assert.equal(await new ClaudeProvider(context).generateCommitMessage(diff, options), 'fix: keep only text');
});
