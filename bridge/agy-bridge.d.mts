export function resolveModel(requested: string, fallback?: string): string;
export function buildAgentMarkdown(systemPrompt: string): string;
export function extractFromEvent(
  obj: unknown,
  state: { resultText: string; isError: boolean; errMsg: string },
): string;
