# OpenAI + Claude Providers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add direct OpenAI (`api.openai.com/v1/chat/completions`) and Claude/Anthropic (`api.anthropic.com/v1/messages`) providers with SecretStorage keys, model pickers, and commit generation.

**Architecture:** Two isolated `AIProvider` classes (`OpenAIProvider`, `ClaudeProvider`) mirroring `NvidiaProvider`/`OpenRouterProvider` patterns, registered in `ProviderManager` map, enum extended in `package.json`, docs updated.

**Tech Stack:** TypeScript, VS Code Extension API (`SecretStorage`, `showInputBox`, `showQuickPick`), `fetch` + `AbortController`, `chatUtils.ts` (`buildSystemPrompt`, `buildUserPrompt`, `parseChatResponse`), `node:test`

## Global Constraints

- Keys stored only in SecretStorage (`commitloom.openai.apiKey`, `commitloom.claude.apiKey`), never in `settings.json`
- Shared `commitloom.model` reused; switching provider clears it (existing `configureProvider.ts:21`)
- Timeout 60s each; temperature 0.3; max_tokens default 1000
- No custom base URL v1, no streaming, no new `commitloom.*` keys
- Defaults: OpenAI `gpt-4o-mini`, Claude `claude-sonnet-4-20250514` + custom ID allowed

---

### Task 1: OpenAIProvider

**Files:**
- Create: `src/providers/OpenAIProvider.ts`
- Test: `test/openai-claude.test.cjs` (partial)

**Interfaces:**
- Consumes: `AIProvider` (`src/providers/AIProvider.ts:11`), `apiError`, `buildSystemPrompt`, `buildUserPrompt`, `parseChatResponse` (`src/providers/chatUtils.ts`), `getSettings`/`updateSetting` (`src/config/Settings.ts`)
- Produces: `export class OpenAIProvider implements AIProvider { id='openai', displayName='OpenAI', isConfigured(), configure(), generateCommitMessage() }`, `export const OPENAI_MODELS: OpenAIModelOption[]`, `DEFAULT_MODEL='gpt-4o-mini'`, `SECRET_KEY='commitloom.openai.apiKey'`

- [ ] **Step 1: Write failing test for isConfigured and generate**

```js
// test/openai-claude.test.cjs — add at top imports
const { OpenAIProvider } = require('../out/providers/OpenAIProvider');
// in test
test('OpenAI isConfigured checks SecretStorage', async () => {
  assert.equal(await new OpenAIProvider({secrets:{get: async()=>''}}).isConfigured(), false);
  assert.equal(await new OpenAIProvider(context).isConfigured(), true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run compile && node --test test/openai-claude.test.cjs -v`
Expected: FAIL `Cannot find module '../out/providers/OpenAIProvider'`

- [ ] **Step 3: Implement minimal OpenAIProvider.ts**

```ts
import * as vscode from 'vscode';
import { AIProvider, GenerateOptions } from './AIProvider';
import { apiError, buildSystemPrompt, buildUserPrompt, parseChatResponse, ChatCompletionData } from './chatUtils';
const OPENAI_API_URL='https://api.openai.com/v1/chat/completions';
const SECRET_KEY='commitloom.openai.apiKey';
export interface OpenAIModelOption { id:string; label:string; detail?:string; }
export const OPENAI_MODELS: OpenAIModelOption[] = [
  {id:'gpt-4o-mini', label:'GPT-4o mini', detail:'Cheap, fast (recommended)'},
  {id:'gpt-4o', label:'GPT-4o', detail:'Reliable all-rounder'},
  {id:'gpt-4.1-mini', label:'GPT-4.1 mini', detail:'New mini'},
  {id:'o3-mini', label:'o3-mini', detail:'Reasoning'},
];
const DEFAULT_MODEL=OPENAI_MODELS[0].id;
export class OpenAIProvider implements AIProvider {
  readonly id='openai'; readonly displayName='OpenAI';
  constructor(private readonly context: vscode.ExtensionContext){}
  async isConfigured(){ const k=await this.context.secrets.get(SECRET_KEY); return !!k?.trim(); }
  async configure(context: vscode.ExtensionContext){
    const {getSettings, updateSetting}=await import('../config/Settings');
    const existing=await context.secrets.get(SECRET_KEY);
    const key=await vscode.window.showInputBox({title:'CommitLoom: OpenAI API Key', prompt:'Get key at https://platform.openai.com/api-keys (stored in SecretStorage)', password:true, ignoreFocusOut:true, value: existing??''});
    if(key===undefined) return; if(!key.trim()){ void vscode.window.showWarningMessage('CommitLoom: empty key — OpenAI not configured.'); return; }
    await context.secrets.store(SECRET_KEY, key.trim());
    const current=getSettings().model || DEFAULT_MODEL;
    const picks=[...OPENAI_MODELS.map(m=>({label:`${m.id===current?'$(check) ':''}${m.label}${m.id===DEFAULT_MODEL?' $(star) Recommended':''}`, description:m.detail, detail:m.id, modelId:m.id})), {label:'$(edit) Custom model ID…', description:'Enter any OpenAI model ID', isCustom:true}];
    const picked=await vscode.window.showQuickPick(picks as any,{title:'CommitLoom: OpenAI Model', placeHolder:current, ignoreFocusOut:true});
    if(!picked) return; let next:string|undefined;
    if((picked as any).isCustom){ const input=await vscode.window.showInputBox({title:'CommitLoom: Custom OpenAI Model', prompt:'Enter OpenAI model ID', value:current, ignoreFocusOut:true}); if(input===undefined) return; next=input.trim(); if(!next){void vscode.window.showWarningMessage('CommitLoom: empty model — keeping current.'); return;}} else next=(picked as any).modelId;
    if(next && next!==current) await updateSetting('model', next);
    void vscode.window.showInformationMessage(`CommitLoom: OpenAI configured (${next??current}).`);
  }
  async generateCommitMessage(diff:string, options: GenerateOptions){
    const apiKey=(await this.context.secrets.get(SECRET_KEY))?.trim();
    if(!apiKey) throw apiError('OpenAI API key is not set. Run "CommitLoom: Configure Provider" to set it.', 'NOT_CONFIGURED');
    const model=options.model?.trim() || DEFAULT_MODEL;
    const system=buildSystemPrompt(options.commitStyle, options.customInstructions);
    const user=buildUserPrompt(options.changedFiles, diff, options.commitStyle, options.customInstructions);
    const controller=new AbortController(); const timeoutMs=60_000; const timeout=setTimeout(()=>controller.abort(), timeoutMs);
    try{
      const res=await fetch(OPENAI_API_URL,{method:'POST', headers:{'Content-Type':'application/json', Accept:'application/json', Authorization:`Bearer ${apiKey}`}, body:JSON.stringify({model, messages:[{role:'system', content:system},{role:'user', content:user}], temperature:0.3, max_tokens: options.maxTokens ?? 1000, stream:false}), signal:controller.signal});
      if(res.status===401) throw apiError('Invalid OpenAI API key (401). Check via "CommitLoom: Configure Provider".','UNAUTHORIZED');
      if(res.status===429) throw apiError('OpenAI rate limit exceeded (429). Wait and retry.','RATE_LIMITED');
      if(res.status===404) throw apiError(`OpenAI model "${model}" unavailable (404). Choose via "CommitLoom: Configure Provider".`,'MODEL_UNAVAILABLE');
      if(!res.ok) throw apiError(`OpenAI API request failed (${res.status}): ${(await res.text()).slice(0,300)}`,'API_ERROR');
      const data=await res.json() as ChatCompletionData;
      if(data.choices?.[0]?.finish_reason==='length') throw apiError(`OpenAI model "${model}" reached output limit. Retry or choose another model.`,'OUTPUT_LIMIT');
      return parseChatResponse(data, options.commitStyle, model);
    }catch(e){ if(e instanceof Error && e.name==='AbortError') throw apiError('OpenAI request timed out after 60s. Retry or choose a faster model.','TIMEOUT'); throw e; } finally{ clearTimeout(timeout); }
  }
  static defaultModel(){ return DEFAULT_MODEL; }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run compile && node --test test/openai-claude.test.cjs -v`
Expected: PASS for isConfigured test

- [ ] **Step 5: Commit**

```bash
git add src/providers/OpenAIProvider.ts test/openai-claude.test.cjs
git commit -m "feat: add OpenAI provider with SecretStorage and model picker"
```

---

### Task 2: ClaudeProvider (Anthropic)

**Files:**
- Create: `src/providers/ClaudeProvider.ts`
- Test: `test/openai-claude.test.cjs`

**Interfaces:**
- Consumes: same as Task 1
- Produces: `export class ClaudeProvider implements AIProvider { id='claude', displayName='Claude', isConfigured(), configure(), generateCommitMessage() }`, `CLAUDE_MODELS`, `DEFAULT_MODEL='claude-sonnet-4-20250514'`, `SECRET_KEY='commitloom.claude.apiKey'`

- [ ] **Step 1: Write failing test for Claude message format**

```js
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run compile && node --test test/openai-claude.test.cjs -v`
Expected: FAIL `Cannot find module '../out/providers/ClaudeProvider'`

- [ ] **Step 3: Implement ClaudeProvider.ts**

```ts
import * as vscode from 'vscode';
import { AIProvider, GenerateOptions } from './AIProvider';
import { apiError, buildSystemPrompt, buildUserPrompt, parseChatResponse } from './chatUtils';
const CLAUDE_API_URL='https://api.anthropic.com/v1/messages';
const SECRET_KEY='commitloom.claude.apiKey';
export interface ClaudeModelOption { id:string; label:string; detail?:string; }
export const CLAUDE_MODELS: ClaudeModelOption[] = [
  {id:'claude-sonnet-4-20250514', label:'Claude Sonnet 4', detail:'Balanced (recommended)'},
  {id:'claude-3-5-sonnet-20241022', label:'Claude 3.5 Sonnet', detail:'Strong reasoning'},
  {id:'claude-3-5-haiku-20241022', label:'Claude 3.5 Haiku', detail:'Fast, cheap'},
  {id:'claude-opus-4-20250514', label:'Claude Opus 4', detail:'Most capable'},
];
const DEFAULT_MODEL=CLAUDE_MODELS[0].id;
export class ClaudeProvider implements AIProvider {
  readonly id='claude'; readonly displayName='Claude';
  constructor(private readonly context: vscode.ExtensionContext){}
  async isConfigured(){ const k=await this.context.secrets.get(SECRET_KEY); return !!k?.trim(); }
  async configure(context: vscode.ExtensionContext){
    const {getSettings, updateSetting}=await import('../config/Settings');
    const existing=await context.secrets.get(SECRET_KEY);
    const key=await vscode.window.showInputBox({title:'CommitLoom: Claude API Key', prompt:'Get key at https://console.anthropic.com/settings/keys (stored in SecretStorage)', password:true, ignoreFocusOut:true, value: existing??''});
    if(key===undefined) return; if(!key.trim()){ void vscode.window.showWarningMessage('CommitLoom: empty key — Claude not configured.'); return; }
    await context.secrets.store(SECRET_KEY, key.trim());
    const current=getSettings().model || DEFAULT_MODEL;
    const picks=[...CLAUDE_MODELS.map(m=>({label:`${m.id===current?'$(check) ':''}${m.label}${m.id===DEFAULT_MODEL?' $(star) Recommended':''}`, description:m.detail, detail:m.id, modelId:m.id})), {label:'$(edit) Custom model ID…', description:'Enter any Claude model ID', isCustom:true}];
    const picked=await vscode.window.showQuickPick(picks as any,{title:'CommitLoom: Claude Model', placeHolder:current, ignoreFocusOut:true});
    if(!picked) return; let next:string|undefined;
    if((picked as any).isCustom){ const input=await vscode.window.showInputBox({title:'CommitLoom: Custom Claude Model', prompt:'Enter Claude model ID', value:current, ignoreFocusOut:true}); if(input===undefined) return; next=input.trim(); if(!next){void vscode.window.showWarningMessage('CommitLoom: empty model — keeping current.'); return;}} else next=(picked as any).modelId;
    if(next && next!==current) await updateSetting('model', next);
    void vscode.window.showInformationMessage(`CommitLoom: Claude configured (${next??current}).`);
  }
  async generateCommitMessage(diff:string, options: GenerateOptions){
    const apiKey=(await this.context.secrets.get(SECRET_KEY))?.trim();
    if(!apiKey) throw apiError('Claude API key is not set. Run "CommitLoom: Configure Provider" to set it.', 'NOT_CONFIGURED');
    const model=options.model?.trim() || DEFAULT_MODEL;
    const system=buildSystemPrompt(options.commitStyle, options.customInstructions);
    const user=buildUserPrompt(options.changedFiles, diff, options.commitStyle, options.customInstructions);
    const controller=new AbortController(); const timeoutMs=60_000; const timeout=setTimeout(()=>controller.abort(), timeoutMs);
    try{
      const res=await fetch(CLAUDE_API_URL,{method:'POST', headers:{'Content-Type':'application/json', Accept:'application/json', 'x-api-key': apiKey, 'anthropic-version':'2023-06-01'}, body:JSON.stringify({model, system, messages:[{role:'user', content:user}], max_tokens: options.maxTokens ?? 1000, stream:false}), signal:controller.signal});
      if(res.status===401||res.status===403) throw apiError('Invalid Claude API key. Check via "CommitLoom: Configure Provider".','UNAUTHORIZED');
      if(res.status===429) throw apiError('Claude rate limit exceeded. Wait and retry.','RATE_LIMITED');
      if(res.status===404) throw apiError(`Claude model "${model}" unavailable. Choose via "CommitLoom: Configure Provider".`,'MODEL_UNAVAILABLE');
      if(!res.ok) throw apiError(`Claude API request failed (${res.status}): ${(await res.text()).slice(0,300)}`,'API_ERROR');
      const data=await res.json() as { content?: Array<{type:string; text?:string}>; stop_reason?: string; error?: {message?:string} };
      if(data.error) throw apiError(`Claude: ${data.error.message??'API request failed'}`,'API_ERROR');
      if(data.stop_reason==='max_tokens') throw apiError(`Claude model "${model}" reached output limit. Retry or choose another model.`,'OUTPUT_LIMIT');
      const text=(data.content ?? []).filter(p=>p.type==='text').map(p=>p.text??'').join('\n');
      return parseChatResponse({choices:[{message:{content:text}}]} as any, options.commitStyle, model);
    }catch(e){ if(e instanceof Error && e.name==='AbortError') throw apiError('Claude request timed out after 60s. Retry or choose a faster model.','TIMEOUT'); throw e; } finally{ clearTimeout(timeout); }
  }
  static defaultModel(){ return DEFAULT_MODEL; }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run compile && node --test test/openai-claude.test.cjs -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/providers/ClaudeProvider.ts
git commit -m "feat: add Claude (Anthropic) provider with messages API"
```

---

### Task 3: Registration + Schema

**Files:**
- Modify: `src/providers/ProviderManager.ts:1-28`
- Modify: `package.json:5,61-68`

**Interfaces:**
- Consumes: `OpenAIProvider`, `ClaudeProvider`
- Produces: `ProviderManager` map with 5 entries, `commitloom.provider` enum

- [ ] **Step 1: Write failing test for registration**

```js
test('provider registration includes openai and claude', () => {
  const m=new ProviderManager(context);
  assert.deepEqual(m.listProviders().map(p=>p.id).sort(), ['claude','nvidia','ollama','openai','openrouter'].sort());
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run compile && node --test test/openai-claude.test.cjs -v`
Expected: FAIL missing ids

- [ ] **Step 3: Edit ProviderManager.ts**

```ts
import { OpenAIProvider } from './OpenAIProvider';
import { ClaudeProvider } from './ClaudeProvider';
// constructor map add:
['openai', new OpenAIProvider(context)],
['claude', new ClaudeProvider(context)],
```

- [ ] **Step 4: Edit package.json**

```json
"description": "Generate git commit messages with NVIDIA, OpenRouter, OpenAI, Claude, or local Ollama models...",
"commitloom.provider": { "enum": ["nvidia","openrouter","openai","claude","ollama"] }
```

- [ ] **Step 5: Run tests verify pass**

Run: `npm run compile && npm test`
Expected: PASS 29 tests

- [ ] **Step 6: Commit**

```bash
git add src/providers/ProviderManager.ts package.json
git commit -m "feat: register OpenAI and Claude providers in manager and schema"
```

---

### Task 4: Docs

**Files:**
- Modify: `README.md:7,14,35-60,91`, `CONTRIBUTING.md:44`

- [ ] **Step 1: Edit README.md**

Update `Supports **NVIDIA**, **OpenRouter**, **OpenAI**, **Claude**, and **local Ollama**`, `Five providers`, add sections:
```md
### OpenAI
1. Get key at https://platform.openai.com/api-keys → Configure Provider → OpenAI → paste → pick gpt-4o-mini or custom.

### Claude
1. Get key at https://console.anthropic.com/settings/keys → Configure Provider → Claude → paste → pick claude-sonnet-4-20250514 or custom.
```
Update settings table: `nvidia|openrouter|openai|claude|ollama`

- [ ] **Step 2: Edit CONTRIBUTING.md**

Add notes: `OpenAIProvider uses /v1/chat/completions, ClaudeProvider uses /v1/messages with x-api-key`.

- [ ] **Step 3: Commit**

```bash
git add README.md CONTRIBUTING.md
git commit -m "docs: document OpenAI and Claude providers"
```

---

### Task 5: Full Test Coverage

**Files:**
- Modify: `test/openai-claude.test.cjs` (add 8 more tests)
- Verify: `test/local.test.cjs`, `test/providers.test.cjs` still pass

- [ ] **Step 1: Add remaining tests**

```js
test('OpenAI rejects 401/429/404 and timeout', async () => { ... });
test('OpenAI handles OUTPUT_LIMIT and EMPTY_RESPONSE', async () => { ... });
test('OpenAI configure stores trimmed key and picks model', async () => { ... });
test('Claude rejects 401/429/404 and max_tokens', async () => { ... });
test('Claude handles empty text as EMPTY_RESPONSE', async () => { ... });
test('Claude configure stores trimmed key', async () => { ... });
test('OpenAI and Claude isConfigured false on blank key', async () => { ... });
test('Claude extracts only text parts, ignores thinking', async () => { ... });
```

- [ ] **Step 2: Run full suite**

Run: `npm test`
Expected: PASS ~29, 0 fail

- [ ] **Step 3: Commit**

```bash
git add test/openai-claude.test.cjs
git commit -m "test: add OpenAI/Claude error, timeout, and picker tests"
```

