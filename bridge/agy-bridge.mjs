/**
 * agy-bridge — a local, zero-dependency HTTP shim that lets the autofilltool
 * extension draft answers and run Job Feed checks through your Google
 * Antigravity (`agy`) CLI account instead of a paid API key.
 *
 * Why this exists: the extension speaks the OpenAI `/v1/chat/completions` shape.
 * This server impersonates that endpoint on port 11436 and, per request, spawns
 * `agy --no-server --disable-slash-commands --agent bridge --input-format stream-json --output-format stream-json`.
 * Whatever account `agy` is logged into (`agy login`) powers the request.
 *
 * Four deliberate choices worth knowing:
 *  - Per-request isolated agent (`reqDir/.agents/agents/bridge.md`) with
 *    `excludeDefaultComponents: true` and `tools: []`. Without this, `agy`
 *    ships ~13k input tokens of built-in coding-agent prompt and tools and
 *    acts like a coding agent. With it, input overhead drops to ~400 tokens
 *    and concurrent requests (such as Job Feed's 3 parallel reviews) never
 *    clobber each other's system prompt.
 *  - `--no-server` and `--disable-slash-commands` avoid attaching to an
 *    interactive TUI session or expanding slash commands/skills in the prompt.
 *  - `--input-format stream-json` streams the user message as NDJSON over
 *    stdin so large prompts (résumé + JD + instructions) avoid CLI arg limits
 *    and do not show up in `ps`.
 *  - On `/v1/chat/completions`, OUTPUT_CONTRACT + your composed writing voice
 *    (bridge/voice-spec.md plus optional writing-style samples) are folded into
 *    the agent's system prompt. On `/v1/raw/chat/completions` (used by Job
 *    Feed for JSON verdicts), both are skipped.
 *
 * Run:  node bridge/agy-bridge.mjs   (or: npm run bridge:agy)
 * Then in the extension: Options -> AI suggestions -> Antigravity (local bridge),
 *   endpoint http://localhost:11436, model gemini-4-hydrogen-high.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  OUTPUT_CONTRACT,
  buildVoicePrompt,
  startBridgeServer,
  stopRunningBridge,
  streamCliTurn,
} from './shared.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 11436);
const DEFAULT_MODEL = process.env.AGY_MODEL || 'gemini-4-hydrogen-high';
const AGY_BIN = process.env.AGY_BIN || 'agy';
const AGY_EFFORT = (process.env.AGY_EFFORT || '').trim();
const CHILD_TIMEOUT_MS = Number(process.env.BRIDGE_TIMEOUT_MS || 180_000);

const PID_FILE = path.join(os.tmpdir(), `agy-bridge-${PORT}.pid`);

const DEFAULT_SAMPLE_PATHS = [
  path.join(
    os.homedir(),
    '.gemini',
    'config',
    'skills',
    'writing-style',
    'references',
    'samples.md',
  ),
  path.join(
    os.homedir(),
    '.claude',
    'skills',
    'writing-style',
    'references',
    'samples.md',
  ),
];

const MODEL_ALIASES = {
  hydrogen: 'gemini-4-hydrogen-high',
  helium: 'gemini-helium-high',
  neon: 'gemini-4-neon',
  carbon: 'gemini-4-carbon',
};

/**
 * Resolve an incoming model string to an Antigravity model slug.
 * Accepts full `gemini-*` ids (passed through as-is) plus short aliases
 * (`hydrogen`, `helium`, `neon`, `carbon`, optionally suffixed with
 * `-low`/`-medium`/`-high`/`-xhigh` for hydrogen/helium). Anything unrelated
 * (such as Ollama's `llama3.2` or Claude aliases) falls back to `fallback`.
 */
export function resolveModel(requested, fallback = DEFAULT_MODEL) {
  const m = (requested || '').trim();
  if (!m) return fallback;
  const lower = m.toLowerCase();
  if (lower in MODEL_ALIASES) return MODEL_ALIASES[lower];
  const effortMatch = /^(hydrogen|helium)-(low|medium|high|xhigh)$/i.exec(lower);
  if (effortMatch) {
    const [, family, level] = effortMatch;
    return family === 'hydrogen'
      ? `gemini-4-hydrogen-${level}`
      : `gemini-helium-${level}`;
  }
  if (/^gemini-/i.test(m)) return m;
  return fallback;
}

export function buildAgentMarkdown(systemPrompt) {
  return [
    '---',
    'name: bridge',
    'description: Single-turn headless response generator',
    'mainAgent: true',
    'excludeDefaultComponents: true',
    'tools: []',
    '---',
    '',
    systemPrompt.trim(),
    '',
  ].join('\n');
}

/**
 * Pull assistant text out of a single `agy --output-format stream-json` line.
 * Only `agent_response` `step_update` deltas are forwarded; `user_input`,
 * thinking, or other steps are skipped. Terminal `result` captures fallback
 * text and error details when partial streaming produced nothing.
 */
export function extractFromEvent(obj, state) {
  if (obj.event === 'step_update' && obj.step_update) {
    const step = obj.step_update;
    if (step.step_type === 'agent_response' && step.state !== 'ERROR') {
      return typeof step.text_delta === 'string' ? step.text_delta : '';
    }
    return '';
  }
  if (obj.event === 'result' && obj.result) {
    const res = obj.result;
    state.isError = res.status !== 'SUCCESS';
    if (typeof res.response === 'string') state.resultText = res.response;
    if (typeof res.error === 'string') state.errMsg = res.error;
  }
  return '';
}

function composeSystemPrompt({ system, voicePromptText, raw }) {
  if (raw) return system || 'Answer the request directly.';
  const base = system ? `${system}\n\n${OUTPUT_CONTRACT}` : OUTPUT_CONTRACT;
  return voicePromptText ? `${base}\n\n${voicePromptText}` : base;
}

function main() {
  if (process.argv.includes('--stop')) {
    return stopRunningBridge({
      port: PORT,
      pidFile: PID_FILE,
      processMarker: 'agy-bridge',
      logPrefix: '[agy-bridge]',
    }).then((ok) => process.exit(ok ? 0 : 1));
  }

  const WORK_DIR = mkdtempSync(path.join(os.tmpdir(), 'agy-bridge-'));
  const children = new Set();

  const { voiceSpecPath, voicePromptText, voiceStats } = buildVoicePrompt({
    here: HERE,
    workDir: WORK_DIR,
    defaultSamplePaths: DEFAULT_SAMPLE_PATHS,
    logPrefix: '[agy-bridge]',
  });

  startBridgeServer({
    port: PORT,
    pidFile: PID_FILE,
    workDir: WORK_DIR,
    defaultModel: DEFAULT_MODEL,
    voiceSpecPath,
    voiceStats,
    children,
    stopCommand: 'npm run bridge:agy:stop',
    providerLabel: 'Antigravity (local bridge)',
    logPrefix: '[agy-bridge]',
    onStartup: () => {
      if (process.env.GEMINI_API_KEY) {
        console.warn(
          '[agy-bridge] GEMINI_API_KEY is set in this environment. If your agy settings use ' +
            'modelProvider: "gemini", agy may bill the API instead of your account quota.',
        );
      }
    },
    onChat: ({ req, res, system, userPrompt, requestedModel, raw }) => {
      const model = resolveModel(requestedModel);
      const reqDir = mkdtempSync(path.join(WORK_DIR, 'req-'));
      const agentDir = path.join(reqDir, '.agents', 'agents');
      mkdirSync(agentDir, { recursive: true });
      const promptBody = composeSystemPrompt({ system, voicePromptText, raw });
      writeFileSync(path.join(agentDir, 'bridge.md'), buildAgentMarkdown(promptBody));

      const args = [
        '--no-server',
        '--disable-slash-commands',
        '--agent', 'bridge',
        '--input-format', 'stream-json',
        '--output-format', 'stream-json',
        '--model', model,
        ...(AGY_EFFORT ? ['--effort', AGY_EFFORT] : []),
      ];

      streamCliTurn({
        req,
        res,
        bin: AGY_BIN,
        args,
        cwd: reqDir,
        stdinText: `${JSON.stringify({ event: 'user', message: { content: userPrompt } })}\n`,
        model,
        timeoutMs: CHILD_TIMEOUT_MS,
        children,
        extractEvent: extractFromEvent,
        notFoundMessage: `agy CLI not found (${AGY_BIN})`,
        emptyOutputMessage: 'agy exited without producing output',
        onCleanup: () => rmSync(reqDir, { recursive: true, force: true }),
      });
    },
  });
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await main();
}
