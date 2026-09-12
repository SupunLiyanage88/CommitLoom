import * as vscode from 'vscode';
import { AIProvider, GenerateOptions } from './AIProvider';
import { getSettings, updateSetting } from '../config/Settings';
import { apiError, buildSystemPrompt, buildUserPrompt, ChatCompletionData, parseChatResponse } from './chatUtils';

const BASE_URL = 'https://opencode.ai/zen/v1';
const SECRET_KEY = 'commitloom.opencode-zen.apiKey';
const DEFAULT_MODEL = 'big-pickle';

type ZenFormat = 'chat' | 'responses' | 'messages' | 'google';

// Zen's model-list endpoint provides IDs, not protocol metadata. Keep this
// routing aligned with https://opencode.ai/docs/zen/#endpoints.
function modelFormat(model: string): ZenFormat {
  if (/^(gpt-|grok-(?:4|build)|muse-spark)/.test(model)) { return 'responses'; }
  if (/^(claude-|qwen3\.[567]-)/.test(model)) { return 'messages'; }
  if (model.startsWith('gemini-')) { return 'google'; }
  return 'chat';
}

function normalizeModel(model: string): string {
  return model.trim().replace(/^opencode\//, '');
}

interface ZenResponse extends ChatCompletionData {
  status?: string;
  stop_reason?: string;
  content?: Array<{ type: string; text?: string }>;
  output?: Array<{ type: string; role?: string; content?: Array<{ type: string; text?: string }> }>;
  candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
}

export class OpenCodeZenProvider implements AIProvider {
  readonly id = 'opencode-zen';
  readonly displayName = 'OpenCode Zen';

  constructor(private readonly context: vscode.ExtensionContext) {}

  async isConfigured(): Promise<boolean> {
    return !!(await this.context.secrets.get(SECRET_KEY))?.trim();
  }

  private async request(path: string, key: string, body?: unknown, extraHeaders: Record<string, string> = {}): Promise<unknown> {
    const timeoutMs = body ? 120_000 : 15_000;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${BASE_URL}/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          'Content-Type': 'application/json', Accept: 'application/json',
          Authorization: `Bearer ${key}`, ...extraHeaders,
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
        redirect: 'error',
      });
      if (res.status === 401 || res.status === 403) {
        throw apiError('OpenCode Zen rejected the API key or model access. Check your key and workspace permissions via "CommitLoom: Configure Provider".', 'UNAUTHORIZED');
      }
      if (res.status === 402) {
        throw apiError('OpenCode Zen credits exhausted. Check your balance at https://opencode.ai/zen or choose an available free model.', 'INSUFFICIENT_CREDITS');
      }
      if (res.status === 429) {
        throw apiError('OpenCode Zen rate limit exceeded. Wait a moment and retry.', 'RATE_LIMITED');
      }
      if (res.status === 404) {
        throw apiError('OpenCode Zen model is unavailable. Choose a current model via "CommitLoom: Configure Provider".', 'MODEL_UNAVAILABLE');
      }
      if (!res.ok) {
        throw apiError(`OpenCode Zen request failed (${res.status}): ${(await res.text()).slice(0, 300)}`, 'API_ERROR');
      }
      const data = await res.json() as ZenResponse;
      if (data.error) {
        throw apiError(`OpenCode Zen: ${data.error.message ?? 'API request failed'}`, 'API_ERROR');
      }
      return data;
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') {
        throw apiError(`OpenCode Zen request timed out after ${timeoutMs / 1000}s. Retry or choose a faster model.`, 'TIMEOUT');
      }
      throw e;
    } finally {
      clearTimeout(timeout);
    }
  }

  async configure(context: vscode.ExtensionContext): Promise<void> {
    const key = await vscode.window.showInputBox({
      title: 'CommitLoom: OpenCode Zen API Key',
      prompt: 'Get your key at https://opencode.ai/zen. Stored securely in VS Code SecretStorage.',
      password: true,
      value: await context.secrets.get(SECRET_KEY) ?? '',
      ignoreFocusOut: true,
    });
    if (key === undefined) { return; }
    if (!key.trim()) {
      void vscode.window.showWarningMessage('CommitLoom: empty key — OpenCode Zen setup was not changed.');
      return;
    }
    await context.secrets.store(SECRET_KEY, key.trim());
    let models: string[] = [];
    try {
      const data = await this.request('models', key.trim()) as { data?: Array<{ id: string }> };
      models = (data.data ?? []).map((m) => m.id).filter((id) => typeof id === 'string' && id.length > 0);
      if (!models.length) { throw new Error('The model catalog was empty.'); }
    } catch (e) {
      void vscode.window.showWarningMessage(`CommitLoom: could not load Zen models. ${(e as Error).message} You can enter a model ID manually.`);
    }
    const current = normalizeModel(getSettings().model || DEFAULT_MODEL);
    interface ModelPick extends vscode.QuickPickItem { modelId?: string; isCustom?: boolean }
    const picks: ModelPick[] = [...new Set(models)].sort((a, b) =>
      a === DEFAULT_MODEL ? -1 : b === DEFAULT_MODEL ? 1 : a.localeCompare(b)
    ).map((id) => ({ label: id, description: id === current ? 'Current model' : undefined, modelId: id }));
    picks.push({ label: '$(edit) Custom model ID…', description: 'Enter an OpenCode Zen model ID', isCustom: true });
    const picked = await vscode.window.showQuickPick(picks, {
      title: 'CommitLoom: OpenCode Zen Model', placeHolder: current, ignoreFocusOut: true,
    });
    if (!picked) { return; }
    const input = picked.isCustom ? await vscode.window.showInputBox({
      title: 'CommitLoom: Custom OpenCode Zen Model',
      prompt: 'Enter a Zen model ID from https://opencode.ai/docs/zen (e.g. big-pickle).',
      value: current, ignoreFocusOut: true,
    }) : picked.modelId;
    if (input === undefined) { return; }
    const model = normalizeModel(input);
    if (!model) {
      void vscode.window.showWarningMessage('CommitLoom: empty model — keeping the current one.');
      return;
    }
    await updateSetting('model', model);
    void vscode.window.showInformationMessage(`CommitLoom: OpenCode Zen configured (${model}).`);
  }

  async generateCommitMessage(diff: string, options: GenerateOptions): Promise<string> {
    const key = (await this.context.secrets.get(SECRET_KEY))?.trim();
    if (!key) {
      throw apiError('OpenCode Zen API key is not set. Run "CommitLoom: Configure Provider" to set it.', 'NOT_CONFIGURED');
    }
    const model = normalizeModel(options.model || '') || DEFAULT_MODEL;
    const format = modelFormat(model);
    const system = buildSystemPrompt(options.commitStyle, options.customInstructions);
    const user = buildUserPrompt(options.changedFiles, diff, options.commitStyle, options.customInstructions);
    const maxTokens = options.maxTokens ?? 8192;
    let path: string;
    let body: unknown;
    let headers: Record<string, string> = {};
    switch (format) {
      case 'responses':
        path = 'responses';
        body = { model, instructions: system, input: [{ role: 'user', content: user }], max_output_tokens: maxTokens, stream: false, store: false };
        break;
      case 'messages':
        path = 'messages';
        headers = { 'x-api-key': key, 'anthropic-version': '2023-06-01' };
        body = { model, system, messages: [{ role: 'user', content: user }], max_tokens: maxTokens, stream: false };
        break;
      case 'google':
        path = `models/${encodeURIComponent(model)}:generateContent`;
        headers = { 'x-goog-api-key': key };
        body = {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { maxOutputTokens: maxTokens },
        };
        break;
      default:
        path = 'chat/completions';
        body = { model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], max_tokens: maxTokens, stream: false };
    }
    const data = await this.request(path, key, body, headers) as ZenResponse;
    const finish = data.choices?.[0]?.finish_reason ?? data.stop_reason ?? data.candidates?.[0]?.finishReason;
    if (['length', 'max_tokens', 'MAX_TOKENS'].includes(finish ?? '') || data.status === 'incomplete') {
      throw apiError(`OpenCode Zen model "${model}" reached its output limit. Retry or choose another model.`, 'OUTPUT_LIMIT');
    }
    if (data.status && data.status !== 'completed') {
      throw apiError(`OpenCode Zen response did not complete (${data.status}). Retry generation.`, 'API_ERROR');
    }
    let content: string | undefined | null;
    switch (format) {
      case 'responses':
        content = data.output?.filter((o) => o.type === 'message' && o.role === 'assistant')
          .flatMap((o) => o.content ?? []).filter((p) => p.type === 'output_text').map((p) => p.text ?? '').join('\n');
        break;
      case 'messages':
        content = data.content?.filter((p) => p.type === 'text').map((p) => p.text ?? '').join('\n');
        break;
      case 'google':
        content = data.candidates?.[0]?.content?.parts?.filter((p) => !p.thought).map((p) => p.text ?? '').join('\n');
        break;
      default:
        content = data.choices?.[0]?.message?.content;
    }
    // Only finished answer text can populate the SCM commit box.
    return parseChatResponse({ choices: [{ message: { content } }] }, options.commitStyle, model);
  }

  static defaultModel(): string { return DEFAULT_MODEL; }
}
