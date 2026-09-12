const assert = require('node:assert/strict');
const { test, beforeEach, afterEach } = require('node:test');
const Module = require('node:module');

let settings, warnings, savedSecrets;
let inputResult, pickResult;
const vscode = {
  ConfigurationTarget: { Global: 1 },
  workspace: {
    getConfiguration: () => ({
      get: (key, fallback) => settings[key] ?? fallback,
      update: async (key, value) => { settings[key] = value; },
    }),
  },
  window: {
    showInputBox: async () => inputResult,
    showQuickPick: async () => pickResult,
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
