/**
 * claude-bridge — a local, zero-dependency HTTP shim that lets the autofilltool
 * extension draft answers through your Claude Code subscription instead of a
 * paid API key.
 *
 * Why this exists: the extension already speaks the OpenAI `/v1/chat/completions`
 * shape (its "Ollama (local)" provider). This server impersonates that endpoint
 * and, per request, shells out to the `claude` CLI in headless print mode
 * (`claude -p`). Whatever auth Claude Code is logged in with (your Pro/Max
 * subscription) is what powers the draft.
 *
 * Four deliberate choices worth knowing:
 *  - `--system-prompt` replaces the coding-agent instructions, and `--tools ''`
 *    drops the tool definitions. Both are needed: `--system-prompt` alone still
 *    ships ~13.4k tokens of tools and still leaves the model acting like a
 *    coding agent. With tools off a draft costs ~200 input tokens.
 *  - `--setting-sources ''` stops user/project settings loading, which is what
 *    pulls in ~/.claude/CLAUDE.md. A throwaway temp cwd is NOT enough on its
 *    own: the global CLAUDE.md applies regardless of cwd, and its writing rules
 *    were measurably steering the drafts.
 *  - An OUTPUT_CONTRACT is appended to the system prompt so the model always
 *    returns a draft. Headless has no way to answer a clarifying question, so
 *    "tell me the company and role" would otherwise land in the form field.
 *  - Your writing voice is appended via `--append-system-prompt-file`, composed at
 *    startup from bridge/voice-spec.md plus whatever samples your writing-style
 *    skill carries that it does not. Both stay local; neither ships anywhere.
 *
 * `/v1/raw/chat/completions` skips the last two: no output contract, no voice.
 * The job feed uses it to get JSON verdicts back, which a "write a plain-text
 * draft in my voice" prompt would fight.
 *
 * Terms-of-service note: driving a Claude *subscription* through a wrapper to
 * power a separate app is a gray area versus its intended interactive use. Use
 * on your own account with that in view. An Anthropic API key sidesteps it.
 *
 * Run:  node bridge/claude-bridge.mjs   (or: npm run bridge)
 * Then in the extension: Options -> AI -> Claude Code (local bridge),
 *   endpoint http://localhost:11435, model opus.
 *
 * "opus" resolves to claude-opus-5. The extension's Ollama default model is
 * "llama3.2", which Claude would reject, so resolveModel falls back to
 * DEFAULT_MODEL for anything that is not a Claude alias or id.
 */

import { mkdtempSync } from 'node:fs';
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
const PORT = Number(process.env.PORT || 11435);
const DEFAULT_MODEL = process.env.CLAUDE_MODEL || 'opus';
const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';
const CHILD_TIMEOUT_MS = Number(process.env.BRIDGE_TIMEOUT_MS || 180_000);

// Keyed by port so two bridges on different ports can be stopped independently.
// Lives in tmp rather than the repo: it is machine state, not project state, and
// a reboot clearing it is the correct behaviour.
const PID_FILE = path.join(os.tmpdir(), `claude-bridge-${PORT}.pid`);

const SKILL_SAMPLES = path.join(
  os.homedir(),
  '.claude',
  'skills',
  'writing-style',
  'references',
  'samples.md',
);

// Claude Code accepts short aliases (opus/sonnet/haiku, which track the latest
// of each) or full ids (claude-opus-5). The extension's Ollama default is
// "llama3.2", which Claude would reject, so fall back to our default for
// anything non-Claude.
export function resolveModel(requested, fallback = DEFAULT_MODEL) {
  const m = (requested || '').trim();
  if (!m) return fallback;
  if (/^(sonnet|opus|haiku)$/i.test(m)) return m.toLowerCase();
  if (/^claude[-.]/i.test(m)) return m;
  return fallback;
}

// Pull assistant text out of a single stream-json line. We only forward
// text_delta chunks (partial-message streaming); thinking/tool events are
// skipped, and the terminal `result` line is captured as a fallback for when
// partial streaming produced nothing.
export function extractFromEvent(obj, state) {
  if (obj.type === 'stream_event' && obj.event) {
    const ev = obj.event;
    if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') {
      return typeof ev.delta.text === 'string' ? ev.delta.text : '';
    }
    return '';
  }
  if (obj.type === 'result') {
    state.isError = obj.is_error === true || obj.subtype !== 'success';
    if (typeof obj.result === 'string') state.resultText = obj.result;
    if (typeof obj.error === 'string') state.errMsg = obj.error;
  }
  return '';
}

function main() {
  if (process.argv.includes('--stop')) {
    return stopRunningBridge({
      port: PORT,
      pidFile: PID_FILE,
      processMarker: 'claude-bridge',
    }).then((ok) => process.exit(ok ? 0 : 1));
  }

  // A neutral working directory so `claude -p` does not load this project's
  // CLAUDE.md. Defence in depth only; `--setting-sources ''` is what actually
  // keeps memory files out of the prompt.
  const WORK_DIR = mkdtempSync(path.join(os.tmpdir(), 'claude-bridge-'));

  /** In-flight `claude` children, reaped on shutdown. */
  const children = new Set();

  const { voiceSpecPath, voicePromptPath, voiceStats } = buildVoicePrompt({
    here: HERE,
    workDir: WORK_DIR,
    defaultSamplePaths: [SKILL_SAMPLES],
  });

  startBridgeServer({
    port: PORT,
    pidFile: PID_FILE,
    workDir: WORK_DIR,
    defaultModel: DEFAULT_MODEL,
    voiceSpecPath,
    voiceStats,
    children,
    stopCommand: 'npm run bridge:stop',
    providerLabel: 'Claude Code',
    onStartup: () => {
      if (process.env.ANTHROPIC_API_KEY) {
        console.warn(
          '[bridge] ANTHROPIC_API_KEY is set in this environment. Claude Code may bill the ' +
            'API instead of your subscription. Unset it to force subscription auth.',
        );
      }
    },
    onChat: ({ req, res, system, userPrompt, requestedModel, raw }) => {
      const model = resolveModel(requestedModel);
      const args = [
        '-p',
        '--output-format', 'stream-json',
        '--include-partial-messages',
        '--verbose',
        '--model', model,
        // Writing a cover letter needs no tools. Dropping them takes the input from
        // ~13.4k tokens to ~200 and stops the model behaving like a coding agent.
        '--tools', '',
        // Empty sources = don't load user/project/local settings, which is what
        // pulls in ~/.claude/CLAUDE.md. Auth is stored separately and still applies.
        '--setting-sources', '',
      ];
      if (raw) {
        // Still replace the coding-agent prompt, or an empty system message would
        // fall back to it.
        args.push('--system-prompt', system || 'Answer the request directly.');
      } else {
        args.push('--system-prompt', system ? `${system}\n\n${OUTPUT_CONTRACT}` : OUTPUT_CONTRACT);
        if (voicePromptPath) args.push('--append-system-prompt-file', voicePromptPath);
      }

      streamCliTurn({
        req,
        res,
        bin: CLAUDE_BIN,
        args,
        cwd: WORK_DIR,
        stdinText: userPrompt,
        model,
        timeoutMs: CHILD_TIMEOUT_MS,
        children,
        extractEvent: extractFromEvent,
        notFoundMessage: `claude CLI not found (${CLAUDE_BIN})`,
        emptyOutputMessage: 'claude exited without producing output',
      });
    },
  });
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await main();
}
