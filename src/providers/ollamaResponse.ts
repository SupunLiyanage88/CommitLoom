import { CommitStyle } from './AIProvider';
import { apiError } from './chatUtils';

const COMMIT_TYPES = ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert'];

export function ollamaResponseFormat(style: CommitStyle): object {
  return style === 'conventional' ? {
    type: 'object',
    properties: {
      type: { type: 'string', enum: COMMIT_TYPES },
      scope: { type: 'string', description: 'Optional scope, without parentheses. Empty if unnecessary.' },
      description: { type: 'string', minLength: 1, description: 'Concise subject without a type prefix or explanation.' },
      body: { type: 'string', description: 'Optional commit body. Empty if unnecessary.' },
    },
    required: ['type', 'description'],
    additionalProperties: false,
  } : {
    type: 'object',
    properties: { message: { type: 'string', minLength: 1, description: 'The finished commit message in the requested style.' } },
    required: ['message'],
    additionalProperties: false,
  };
}

/** Decode answer content only; thinking and prose are never used as fallbacks. */
export function parseOllamaResponse(content: unknown, style: CommitStyle, model: string): string {
  if (typeof content !== 'string' || !content.trim()) {
    throw apiError(`Ollama model "${model}" returned no answer text. Retry generation or check the model in Ollama.`, 'EMPTY_RESPONSE');
  }
  const invalid = () => apiError(
    `Ollama model "${model}" returned an invalid commit-message format. Retry generation or select another local model.`,
    'INVALID_RESPONSE'
  );
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(content);
  } catch {
    throw invalid();
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) { throw invalid(); }
  if (style !== 'conventional') {
    if (typeof data.message !== 'string' || !data.message.trim() || /<\/?think\b/i.test(data.message)) { throw invalid(); }
    return data.message.trim();
  }
  if (typeof data.type !== 'string' || !COMMIT_TYPES.includes(data.type)
    || typeof data.description !== 'string' || !data.description.trim()
    || /[\r\n]|<\/?think\b/i.test(data.description)) { throw invalid(); }
  if (data.scope !== undefined && (typeof data.scope !== 'string' || /[\r\n()]/.test(data.scope))) { throw invalid(); }
  if (data.body !== undefined && (typeof data.body !== 'string' || /<\/?think\b/i.test(data.body))) { throw invalid(); }
  const scope = typeof data.scope === 'string' ? data.scope.trim() : '';
  const body = typeof data.body === 'string' ? data.body.trim() : '';
  return `${data.type}${scope ? `(${scope})` : ''}: ${data.description.trim()}${body ? `\n\n${body}` : ''}`;
}
