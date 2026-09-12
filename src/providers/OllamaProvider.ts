import * as vscode from 'vscode';
import { AIProvider, GenerateOptions } from './AIProvider';
import { getSettings, updateSetting } from '../config/Settings';
import { apiError, buildSystemPrompt, buildUserPrompt, parseChatResponse } from './chatUtils';

interface OllamaModel {
  name: string;
  remote_host?: string;
  remote_model?: string;
  capabilities?: string[];
}

/** Accept a server base URL, including an optional reverse-proxy path. */
export function normalizeOllamaBaseUrl(value: string): string {
  try {
    const url = new URL(value.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error('Invalid URL');
    }
    return url.toString().replace(/\/+$/, '').replace(/\/(api|v1)$/, '');
  } catch {
    throw apiError('Enter an HTTP or HTTPS Ollama server URL without credentials, query parameters, or a fragment.', 'INVALID_ENDPOINT');
  }
}

function isLocalChatModel(model: OllamaModel): boolean {
  return !model.remote_host && !model.remote_model && !/(?:[:\-])cloud$/i.test(model.name)
    && (!model.capabilities || model.capabilities.includes('completion'));
}

export class OllamaProvider implements AIProvider {
  readonly id = 'ollama';
  readonly displayName = 'Ollama (local)';

  private async request(path: string, body?: unknown): Promise<unknown> {
    const baseUrl = normalizeOllamaBaseUrl(getSettings().ollamaBaseUrl);
    const timeoutMs = body ? 180_000 : 10_000;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${baseUrl}/api/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
        redirect: 'error',
      });
      if (res.status === 404 && path === 'chat') {
        throw apiError('Ollama model was not found. Pull it with "ollama pull <model>" and select it via "CommitLoom: Configure Provider".', 'MODEL_UNAVAILABLE');
      }
      if (!res.ok) {
        throw apiError(`Ollama request failed (${res.status}): ${(await res.text()).slice(0, 300)}`, 'API_ERROR');
      }
      const data = await res.json() as { error?: string };
      if (data.error) {
        throw apiError(`Ollama: ${data.error}`, 'API_ERROR');
      }
      return data;
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') {
        throw apiError(`Ollama request timed out after ${timeoutMs / 1000}s. Try a smaller model or check that Ollama is running.`, 'TIMEOUT');
      }
      if (e instanceof TypeError) {
        throw apiError(`Cannot reach Ollama at ${baseUrl}. Start Ollama ("ollama serve") and check commitloom.ollama.baseUrl.`, 'CONNECTION_ERROR');
      }
      throw e;
    } finally {
      clearTimeout(timeout);
    }
  }

  private async listModels(): Promise<OllamaModel[]> {
    const data = await this.request('tags') as { models?: OllamaModel[] };
    if (!Array.isArray(data.models)) {
      throw apiError('Ollama returned an invalid model list. Check the server URL and Ollama version.', 'API_ERROR');
    }
    return data.models.filter((m) => typeof m?.name === 'string' && isLocalChatModel(m));
  }

  async isConfigured(): Promise<boolean> {
    try {
      return (await this.listModels()).length > 0;
    } catch {
      return false;
    }
  }

  async configure(): Promise<void> {
    const input = await vscode.window.showInputBox({
      title: 'CommitLoom: Ollama Server',
      prompt: 'Ollama server URL. No API key is needed. Start Ollama and pull a local model first.',
      value: getSettings().ollamaBaseUrl,
      ignoreFocusOut: true,
      validateInput: (value) => {
        try { normalizeOllamaBaseUrl(value); return undefined; }
        catch (e) { return (e as Error).message; }
      },
    });
    if (input === undefined) { return; }
    try {
      await updateSetting('ollama.baseUrl', normalizeOllamaBaseUrl(input));
      const models = await this.listModels();
      if (!models.length) {
        void vscode.window.showWarningMessage('CommitLoom: no local chat models found. Run "ollama pull qwen2.5-coder:7b", then configure Ollama again. Cloud models are excluded.');
        return;
      }
      const current = getSettings().model;
      const picked = await vscode.window.showQuickPick(models.map((m) => ({
        label: m.name,
        description: m.name === current ? 'Current model' : 'Installed locally',
        modelId: m.name,
      })), { title: 'CommitLoom: Ollama Local Model', ignoreFocusOut: true });
      if (!picked) { return; }
      await updateSetting('model', picked.modelId);
      void vscode.window.showInformationMessage(`CommitLoom: Ollama configured (${picked.modelId}).`);
    } catch (e) {
      void vscode.window.showWarningMessage(`CommitLoom: ${(e as Error).message}`);
    }
  }

  async generateCommitMessage(diff: string, options: GenerateOptions): Promise<string> {
    // Resolve even manually entered IDs against installed local models before
    // sending a diff, so a cloud alias cannot silently route it off the server.
    const models = await this.listModels();
    const requested = options.model?.trim();
    const selected = requested
      ? models.find((m) => m.name === requested || m.name === `${requested}:latest`)
      : models[0];
    if (!selected) {
      throw apiError('Ollama local model is not installed or does not support chat. Pull a local model and select it via "CommitLoom: Configure Provider".', 'MODEL_UNAVAILABLE');
    }
    const data = await this.request('chat', {
      model: selected.name,
      messages: [
        { role: 'system', content: buildSystemPrompt(options.commitStyle, options.customInstructions) },
        { role: 'user', content: buildUserPrompt(options.changedFiles, diff, options.commitStyle, options.customInstructions) },
      ],
      stream: false,
      options: { temperature: 0.3, num_predict: options.maxTokens ?? 4096 },
    }) as { message?: { content?: string }; done?: boolean; done_reason?: string };
    if (data.done !== true || data.done_reason === 'length') {
      throw apiError('Ollama did not finish the commit message. Retry or choose another local model.', 'OUTPUT_LIMIT');
    }
    return parseChatResponse({ choices: [{ message: { content: data.message?.content } }] }, options.commitStyle, selected.name);
  }
}
