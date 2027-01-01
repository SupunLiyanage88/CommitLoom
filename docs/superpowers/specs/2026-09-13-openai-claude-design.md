# OpenAI + Claude (Anthropic) Provider Support — Design

**Date:** 2026-09-13
**Status:** Approved (4/4 sections)
**Approach:** A — Two dedicated provider classes

## 1. Summary
Add direct OpenAI and Claude (Anthropic API) providers to CommitLoom, alongside existing `nvidia`, `openrouter`, `ollama`. Each stores its own API key in VS Code `SecretStorage`, offers a rated/default model + custom ID picker via `CommitLoom: Configure Provider`, and generates commit messages from the staged diff.

## 2. Goals / Non-Goals
**Goals:**
- `Configure Provider` shows 5 providers: NVIDIA, OpenRouter, OpenAI, Claude, Ollama.
- Separate secure keys: `commitloom.openai.apiKey`, `commitloom.claude.apiKey` (never in `settings.json`).
- Recommended defaults + custom model IDs.
- Same UX: key prompt → model picker → `commitloom.model` shared setting (cleared on provider switch).
- Error codes match existing providers (`UNAUTHORIZED`, `RATE_LIMITED`, `MODEL_UNAVAILABLE`, `OUTPUT_LIMIT`, `EMPTY_RESPONSE`, `TIMEOUT`).

**Non-Goals:**
- No custom base URL / Azure OpenAI proxy (v1).
- No Claude Code CLI OAuth — only Anthropic API key (`console.anthropic.com`).
- No streaming.
- No new `commitloom.*` settings (keys stay in SecretStorage).

## 3. Architecture
No change to `AIProvider` interface (`src/providers/AIProvider.ts:11`):
```ts
isConfigured(): Promise<boolean>
generateCommitMessage(diff, options): Promise<string>
configure?(context): Promise<void>
```

New files:
- `src/providers/OpenAIProvider.ts` — `id='openai'`, `displayName='OpenAI'`
- `src/providers/ClaudeProvider.ts` — `id='claude'`, `displayName='Claude'`

Registration (`src/providers/ProviderManager.ts:23`):
```ts
['nvidia', new NvidiaProvider(context)],
['openrouter', new OpenRouterProvider(context)],
['openai', new OpenAIProvider(context)],
['claude', new ClaudeProvider(context)],
['ollama', new OllamaProvider()],
```

Schema (`package.json:61`):
```json
"commitloom.provider": { "enum": ["nvidia","openrouter","openai","claude","ollama"] }
```
Description: `"Generate git commit messages with NVIDIA, OpenRouter, OpenAI, Claude, or local Ollama..."`

## 4. Components

### 4.1 OpenAIProvider
- **Secret:** `commitloom.openai.apiKey`
- **Default model:** `gpt-4o-mini` (cheap/fast). Catalog: `gpt-4o-mini`★, `gpt-4o`, `gpt-4.1-mini`, `o4-mini`, `o3-mini`
- **Endpoint:** `https://api.openai.com/v1/chat/completions`
- **Auth:** `Authorization: Bearer <key>`
- **Request:**
```json
{
  "model": "gpt-4o-mini",
  "messages": [{ "role": "system", "content": "…" }, { "role": "user", "content": "…" }],
  "temperature": 0.3,
  "max_tokens": 1000,
  "stream": false
}
```
System/user built via `buildSystemPrompt()` / `buildUserPrompt()` (`chatUtils.ts:24`, `chatUtils.ts:35`).
- **Response:** `ChatCompletionData` → `parseChatResponse(data, style, model)` (handles `sanitizeCommitMessage`, `reasoning_content` fallback, `EMPTY_RESPONSE`).
- **isConfigured:** `!!(await secrets.get(SECRET_KEY))?.trim()`
- **configure:** `showInputBox` password, trim+store, then `showQuickPick` curated list + `$(edit) Custom…` → `showInputBox` → `updateSetting('model', id)` (mirrors `NvidiaProvider.ts:44`, `OpenRouterProvider.ts:56`).

### 4.2 ClaudeProvider
- **Secret:** `commitloom.claude.apiKey`
- **Default model:** `claude-sonnet-4-20250514` (alias `claude-3-5-sonnet-latest` accepted). Catalog: `claude-sonnet-4-20250514`★, `claude-3-5-sonnet-20241022`, `claude-3-5-haiku-20241022`, `claude-opus-4-20250514`
- **Endpoint:** `https://api.anthropic.com/v1/messages`
- **Headers:** `x-api-key: <key>`, `anthropic-version: 2023-06-01`, `Content-Type: application/json`
- **Request:**
```json
{
  "model": "claude-sonnet-4-20250514",
  "system": "…",
  "messages": [{ "role": "user", "content": "…" }],
  "max_tokens": 1000,
  "stream": false
}
```
- **Response:** `{ content: [{type:'text', text:'…'}], stop_reason }` → join `text` → wrap as `ChatCompletionData { choices:[{message:{content}}] }` → `parseChatResponse`. Filters `thinking` blocks.

### 4.3 Shared
- `configureProvider` command (`src/commands/configureProvider.ts:11`) already generic — no change.
- `generateCommit` command uses `ProviderManager` generically.

## 5. Data Flow
1. `Generate Commit` → `GitService.getDiff()` → secret scan.
2. `ProviderManager.getActiveProvider()` → `provider.generateCommitMessage(diff, {commitStyle, changedFiles, model:getSettings().model, customInstructions})`
3. Provider builds system+user prompts, POSTs, `await res.json()`, maps errors, returns `parseChatResponse` result.
4. `generateCommit.ts` writes to SCM input box.

## 6. Error Handling
| Condition | Code | Message |
|---|---|---|
| missing key | `NOT_CONFIGURED` | `OpenAI/Claude API key is not set. Run Configure Provider…` |
| 401/403 | `UNAUTHORIZED` | `Invalid OpenAI/Claude API key (401)…` |
| 402/429 | `INSUFFICIENT_CREDITS` / `RATE_LIMITED` | credits/rate limit |
| 404 | `MODEL_UNAVAILABLE` | `model "…" is unavailable (404). Choose via Configure Provider` |
| !ok | `API_ERROR` | `API request failed (status): …` |
| `finish_reason: length` / `stop_reason: max_tokens` | `OUTPUT_LIMIT` | output limit |
| empty / reasoning-only | `EMPTY_RESPONSE` | via `parseChatResponse:202` |
| `AbortError` 60s | `TIMEOUT` | `Request timed out after 60s…` |
Timeout 60s (matches OpenRouter; NVIDIA 120s, Ollama 600s).

## 7. Settings & Docs
- No new `commitloom.*` keys. Keys in `SecretStorage`.
- `README.md:91` provider table + new `### OpenAI` (https://platform.openai.com/api-keys) and `### Claude` (https://console.anthropic.com/settings/keys) sections.
- `CONTRIBUTING.md:44` add provider notes.

## 8. Testing
- **Unit:** `test/providers.test.cjs` or `test/openai-claude.test.cjs` with `global.fetch` mock:
  - OpenAI verifies URL, Bearer, body shape, success path, `UNAUTHORIZED/RATE_LIMITED/MODEL_UNAVAILABLE/OUTPUT_LIMIT/TIMEOUT/EMPTY_RESPONSE`.
  - Claude verifies URL, `x-api-key`/`anthropic-version`, `system` separate, `content[].text` extraction, same errors.
  - Picker: trim, empty preserved, custom ID.
- **Manual:** `npm run compile && npm test` (21→29), `F5` → Configure each → generate with staged diff → check SCM box + Output channel.

## 9. Risks
- Anthropic API shape differs — handled by thin adapter before `parseChatResponse`.
- Key rotation — user re-runs Configure Provider (overwrite SecretStorage).

## 10. Future
- Allow custom base URL for proxies (add `commitloom.openai.baseUrl` if needed) — out of scope v1.
