import { streamChatCompletions } from './openai-compat';

const CHAT_PATH = '/v1/chat/completions';
const RAW_CHAT_PATH = '/v1/raw/chat/completions';

export type LocalBridgeStreamParams = {
  apiKey: string;
  model: string;
  system: string;
  user: string;
  maxTokens: number;
  temperature?: number;
  endpoint?: string;
  raw?: boolean;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
};

/**
 * Factory for local OpenAI-compatible CLI bridge providers (`claude-bridge`,
 * `agy-bridge`). Keeps URL normalization, `/v1/raw/chat/completions` routing,
 * and placeholder bearer auth in one place.
 */
export function createLocalBridge(config: {
  defaultBase: string;
  defaultApiKey: string;
}) {
  const resolveOriginForPermission = (raw: string): string | null => {
    const trimmed = (raw || config.defaultBase).trim();
    try {
      const u = new URL(trimmed);
      return `${u.origin}/`;
    } catch {
      return null;
    }
  };

  const resolveEndpoint = (raw: string): string => {
    const trimmed = raw.trim();
    if (!trimmed) return `${config.defaultBase}${CHAT_PATH}`;
    if (trimmed.endsWith('/chat/completions')) return trimmed;
    const noTrailing = trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
    return `${noTrailing}${CHAT_PATH}`;
  };

  const resolveRawEndpoint = (raw: string): string => {
    const origin = resolveOriginForPermission(raw);
    const base = origin ? origin.slice(0, -1) : config.defaultBase;
    return `${base}${RAW_CHAT_PATH}`;
  };

  const stream = (params: LocalBridgeStreamParams) => {
    const endpoint = params.raw
      ? resolveRawEndpoint(params.endpoint ?? '')
      : resolveEndpoint(params.endpoint ?? '');
    const apiKey = params.apiKey || config.defaultApiKey;
    return streamChatCompletions({
      endpoint,
      apiKey,
      model: params.model,
      system: params.system,
      user: params.user,
      maxTokens: params.maxTokens,
      ...(typeof params.temperature === 'number'
        ? { temperature: params.temperature }
        : {}),
      ...(params.signal ? { signal: params.signal } : {}),
      ...(params.fetchImpl ? { fetchImpl: params.fetchImpl } : {}),
    });
  };

  return {
    stream,
    resolveEndpoint,
    resolveRawEndpoint,
    resolveOriginForPermission,
  };
}
