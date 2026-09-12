import * as vscode from 'vscode';
import { CommitStyle } from '../providers/AIProvider';

export interface CommitLoomSettings {
  provider: string;
  model: string;
  commitStyle: CommitStyle;
  maxDiffSize: number;
  customInstructions: string;
  ollamaBaseUrl: string;
  ollamaContextWindow: number;
}

const VALID_STYLES: CommitStyle[] = ['conventional', 'simple', 'gitmoji', 'custom'];

export function getSettings(): CommitLoomSettings {
  const cfg = vscode.workspace.getConfiguration('commitloom');
  const rawStyle = cfg.get<string>('commitStyle', 'conventional');
  const rawContext = cfg.get<number>('ollama.contextWindow', 16384);
  const commitStyle: CommitStyle = VALID_STYLES.includes(rawStyle as CommitStyle)
    ? (rawStyle as CommitStyle)
    : 'conventional';
  return {
    provider: cfg.get<string>('provider', 'nvidia'),
    model: cfg.get<string>('model', ''),
    commitStyle,
    maxDiffSize: cfg.get<number>('maxDiffSize', 30000),
    customInstructions: cfg.get<string>('customInstructions', ''),
    ollamaBaseUrl: cfg.get<string>('ollama.baseUrl', 'http://localhost:11434'),
    ollamaContextWindow: Number.isInteger(rawContext) && rawContext >= 2048 && rawContext <= 131072 ? rawContext : 16384,
  };
}

export async function updateSetting(
  key: 'provider' | 'model' | 'commitStyle' | 'maxDiffSize' | 'customInstructions' | 'ollama.baseUrl',
  value: string | number,
  target: vscode.ConfigurationTarget = vscode.ConfigurationTarget.Global
): Promise<void> {
  await vscode.workspace.getConfiguration('commitloom').update(key, value, target);
}
