# Local CLI subscription bridges

Small local servers that let autofilltool draft cover letters, answer
open-ended fields, and run Job Feed checks through your **Claude Code** or
**Google Antigravity (`agy`)** CLI login instead of a paid API key, in your own
writing voice.

Each server impersonates the OpenAI `/v1/chat/completions` endpoint the
extension already knows how to call and shells out per request to its CLI in
headless mode (`claude -p` or `agy`). Whatever account that CLI is logged in
with powers the draft.

## Why a bridge at all

Claude.ai's writing-styles feature is web-app only. It is not exposed through the
API or as a toggle you can call from an extension. So there is no way to "use my
subscription's voice" directly. This bridge does the two things that are actually
available: it routes drafts through your subscription (via the `claude` CLI), and
it prepends a voice spec you author from your own writing (which is what the
styles feature does under the hood anyway).

## Requirements

- Node 20+ (uses only built-in modules, no `npm install` for the bridges).
- **For the Claude Code bridge (`bridge/claude-bridge.mjs`):**
  - Claude Code installed and logged in with your subscription:
    ```bash
    claude          # then run /login and choose your Pro/Max account
    ```
  - Make sure `ANTHROPIC_API_KEY` is **not** set in the shell you run the
    bridge from, or Claude Code may bill the API instead of your subscription.
    The bridge warns on startup if it sees one.
- **For the Antigravity bridge (`bridge/agy-bridge.mjs`):**
  - `agy` CLI installed and logged in:
    ```bash
    agy login
    ```
  - If `GEMINI_API_KEY` is set alongside `modelProvider: "gemini"` in your
    `agy` settings, `agy` may bill the API instead of your account quota. The
    bridge warns on startup if it sees `GEMINI_API_KEY`.

## Set up your voice (do this first)

The voice prompt is **composed at startup** from two files:

```
bridge/voice-spec.md                                  ──┐
  register framing, cadence failures, quotes            ├──> voice-prompt
                                                        │
samples.md                                            ──┘
  Claude bridge: ~/.claude/skills/writing-style/references/samples.md
  AGY bridge:    ~/.gemini/config/skills/writing-style/references/samples.md
                 (falls back to ~/.claude/skills/writing-style/references/samples.md)
```

`voice-spec.md` is the base because it carries the framing the raw samples have
to be read against: which register a cover letter uses, what to carry over from
casual samples and what not to, and the list of cadence failures. The skill only
contributes quotes, deduped against what the spec already has, and its formal
section is skipped because the spec already carries that pitch verbatim.

This composition is why the skill is the place to add samples. `--setting-sources ''`
and `--tools ''` mean `claude -p` can neither load the skill nor read its files,
so the bridge reads them itself. Add a sample to `samples.md`, restart the
bridge, and the draft gets it.

The whole setup is deliberately **sample-dominant**. The extension's own system
prompt already bans em dashes, buzzwords, and applause endings, and the model
ignored all three when it had no real writing to match against. Adding more rules
does not fix jargon. Adding samples does.

So when a draft sounds off, **add a sample, do not add a rule.**

The biggest remaining gap is marked in the file: there is no real cover letter in
it. Everything is either casual-register chat or one pitch doc, so the model is
extrapolating formal prose from informal samples. Paste in one letter you
actually submitted and it will do more than anything else you can change.

`voice-spec.md` is gitignored and never leaves your machine, and the composed
prompt lives in the bridge's temp working directory, which is deleted on
shutdown.

If the skill is missing the bridge runs on `voice-spec.md` alone; if both are
missing it runs **without** a voice spec. It says which on startup. It deliberately does not fall back to `voice-spec.example.md`: that
template is addressed to you ("Copy this file to..."), and feeding its bracketed
placeholders to the model as a real system prompt makes it write commentary
about this repo instead of a cover letter.

## Run it

**Claude Code bridge** (port `11435`):

```bash
npm run bridge
# or: node bridge/claude-bridge.mjs
```

You should see:

```
[bridge] listening on http://localhost:11435  (pid 81677)
[bridge] model: opus   voice spec: .../bridge/voice-spec.md
[bridge] voice: 13 quotes from voice-spec.md + 27 carried from .../writing-style/references/samples.md
[bridge] stop with Ctrl-C, or `npm run bridge:stop` from anywhere.
```

**Antigravity bridge** (port `11436`):

```bash
npm run bridge:agy
# or: node bridge/agy-bridge.mjs
```

You should see:

```
[agy-bridge] listening on http://localhost:11436  (pid 81678)
[agy-bridge] model: gemini-4-hydrogen-high   voice spec: .../bridge/voice-spec.md
[agy-bridge] voice: ...
[agy-bridge] stop with Ctrl-C, or `npm run bridge:agy:stop` from anywhere.
```

Both bridges use separate ports and pid files, so you can run either or both side
by side.

## Stopping it

```bash
npm run bridge:stop       # stops Claude bridge (port 11435)
npm run bridge:agy:stop   # stops AGY bridge (port 11436)
```

Ctrl-C works too, but only in the terminal that owns the process. The `:stop`
commands work from anywhere, including on a bridge you backgrounded with `&` or
`nohup` and no longer have a terminal for.

Either path kills any in-flight CLI child, removes the temp working directory,
and deletes the pid file.

Starting a second bridge on a busy port prints the fix instead of a raw stack
trace:

```
[bridge] port 11435 is already in use.
[bridge] free it with:  npm run bridge:stop
```

Each `:stop` script finds the server by pid file
(`$TMPDIR/claude-bridge-<port>.pid` or `$TMPDIR/agy-bridge-<port>.pid`), and
falls back to `lsof` on the port if that file is missing. It will not kill a
port holder it cannot confirm is its own bridge process, so an unrelated server
on that port is reported and left alone.

## Point the extension at it

In the extension's Options page, under **AI suggestions**:

### Claude Code (local bridge)

1. Provider: **Claude Code (local bridge)**.
2. Endpoint: `http://localhost:11435`
3. Model: `opus` (resolves to the latest Opus). `sonnet` and `haiku` also work.
   Leaving the field blank or at `llama3.2` falls back to `opus`.
4. Click **Grant permission** for the endpoint, then **Test**.

### Antigravity (local bridge)

1. Provider: **Antigravity (local bridge)**.
2. Endpoint: `http://localhost:11436`
3. Model: `gemini-4-hydrogen-high` (default), or any model slug from
   `agy models` (for example `gemini-helium-high` or `gemini-4-hydrogen-medium`),
   or short aliases like `hydrogen`, `helium`, `neon`, or `carbon`. Leaving the
   field blank or at a non-Gemini name falls back to `gemini-4-hydrogen-high`.
4. Click **Grant permission** for the endpoint, then **Test**.

When **Antigravity (local bridge)** is selected, Job Feed checks also route
through the AGY bridge using that endpoint and model. Otherwise Job Feed falls
back to the Claude Code bridge on `11435`.

Now the Suggest / Autofill buttons draft through your chosen bridge, in your
voice. The extension still never clicks Submit; you review and send.

## How it works

Per request the bridge runs, roughly:

```bash
claude -p \
  --output-format stream-json --include-partial-messages --verbose \
  --model opus \
  --tools '' \
  --setting-sources '' \
  --system-prompt "<the extension's system prompt> + <output contract>" \
  --append-system-prompt-file <voice-spec.md + skill samples, composed at boot>
# user question is piped in on stdin
```

- **`--system-prompt`** replaces the Claude Code coding-agent instructions, so
  your letters are not written by "a software engineer".
- **`--tools ''`** drops every tool definition. This matters more than it looks:
  with `--system-prompt` alone, a draft still costs about **13,400 input tokens**
  of tool schemas and the model still behaves like a coding agent. With tools
  off that drops to roughly **200**, plus about **2.6k** for the composed voice
  prompt. Note that `--tools ''` does not strip MCP servers: if you have any
  connected, their definitions still ship on every draft.
- **`--setting-sources ''`** stops user, project, and local settings loading,
  which is what pulls in `~/.claude/CLAUDE.md`. The throwaway temp cwd is not
  enough by itself: the global `CLAUDE.md` applies regardless of directory, and
  its writing rules were measurably steering the drafts. Auth is stored
  separately and still works.
- An **output contract** is appended to the system prompt. Headless mode is
  single-turn, so a clarifying question ("tell me the company and role") is not
  a question, it is text that lands in the form field. The contract forces a
  draft and bans markdown, since the target is a plain `<textarea>`.
- Token deltas are streamed straight back to the extension as they arrive.
  Thinking blocks are parsed and discarded.

### The raw route

`POST /v1/raw/chat/completions` runs the same CLI invocation without the
output contract and without the voice prompt. Both bridges expose it. The
extension's job feed uses it to get JSON verdicts back for each listing; a
"write a plain-text draft in my voice" prompt would fight that. Drafts keep
using `/v1/chat/completions`.

If you started the bridge before updating, restart it (`npm run bridge:stop`,
then `npm run bridge`, or `bridge:agy:stop` / `bridge:agy`) or the job feed
gets a 404 from the old server.

### How the Antigravity bridge works

Per request, `agy-bridge.mjs` creates a per-request temp directory with an
isolated agent definition (`.agents/agents/bridge.md` setting
`excludeDefaultComponents: true` and `tools: []`) and runs:

```bash
agy --no-server --disable-slash-commands --agent bridge \
  --input-format stream-json --output-format stream-json \
  --model gemini-4-hydrogen-high
# user prompt is sent over stdin as {"event":"user","message":{"content":...}}
```

- **`excludeDefaultComponents: true` + `tools: []`** drops Antigravity's built-in
  coding-agent instructions and tool schemas (cutting per-request overhead from
  ~13k input tokens to ~400) and replaces the system prompt with the Markdown
  body (extension system prompt + output contract + voice prompt, or just the
  system prompt on `/v1/raw/chat/completions`).
- **Per-request temp cwd** ensures concurrent requests (such as Job Feed's
  parallel reviews) do not overwrite each other's agent file and keeps repo rules
  (`CLAUDE.md`, `GEMINI.md`, `AGENTS.md`) out of scope.
- **`--no-server` and `--disable-slash-commands`** prevent attaching to an
  interactive TUI session or expanding slash commands/skills.
- **`--input-format stream-json --output-format stream-json`** streams the user
  prompt in over stdin and reads `step_update` (`step_type: "agent_response"`)
  `text_delta` chunks straight back as OpenAI-compatible SSE.

## Troubleshooting

| Symptom | Cause |
|---|---|
| Options **Test** says "Test timed out after 20s" | That cap is in the extension (`AISection.tsx`), not the bridge. Measured on `opus`: 2-5s for the short test prompt, ~5.6s for a full draft; `agy` on `gemini-4-hydrogen-low`/`high` takes ~1-2s for short prompts. A timeout means the CLI is stuck, not slow. |
| Draft mentions this repo, or asks you for the company name | You are running an old copy of the bridge without the output contract, or `voice-spec.md` contains unfilled `[bracketed]` placeholders. |
| `claude CLI not found (claude)` | Set `CLAUDE_BIN` to the full path, e.g. `/opt/homebrew/bin/claude`. |
| `agy CLI not found (agy)` | Set `AGY_BIN` to the full path, e.g. `/Users/you/.local/bin/agy`. |
| Drafts sound like a coding agent | Check the startup log actually points at this version; `--tools ''` (Claude) / `excludeDefaultComponents: true` + `tools: []` (AGY) is what fixes it. |

## Configuration (env vars)

**Shared (both bridges):**

| Var | Default | Purpose |
|---|---|---|
| `VOICE_SPEC` | `bridge/voice-spec.md` | Path to your voice spec. |
| `VOICE_SAMPLES` | `~/.claude/...` (Claude) or `~/.gemini/...` -> `~/.claude/...` (AGY) | Extra samples merged into the voice prompt at startup. |
| `BRIDGE_TIMEOUT_MS` | `180000` | Kill a draft that runs longer than this. |

**Claude Code bridge (`bridge/claude-bridge.mjs`):**

| Var | Default | Purpose |
|---|---|---|
| `PORT` | `11435` | Port to listen on (11434 is Ollama's). |
| `CLAUDE_MODEL` | `opus` | Model used when the extension does not send a Claude model. |
| `CLAUDE_BIN` | `claude` | Path to the `claude` CLI if it is not on `PATH`. |

**Antigravity bridge (`bridge/agy-bridge.mjs`):**

| Var | Default | Purpose |
|---|---|---|
| `PORT` | `11436` | Port to listen on. |
| `AGY_MODEL` | `gemini-4-hydrogen-high` | Model used when the extension does not send a Gemini model. |
| `AGY_EFFORT` | *(unset)* | Optional `--effort` flag passed to `agy` (`low`, `medium`, `high`, `xhigh`). |
| `AGY_BIN` | `agy` | Path to the `agy` CLI if it is not on `PATH`. |

`PORT` applies to `:stop` too, since the pid file is keyed by port:
`PORT=11500 npm run bridge:stop` or `PORT=11500 npm run bridge:agy:stop`.

## Terms of service

Driving a Claude *subscription* through a wrapper to power a separate app is a
gray area versus its intended interactive use, with account-level enforcement
risk. Run it on your own account with that in mind. If you would rather not,
an Anthropic API key (Options -> AI -> Anthropic) costs a cent or two per letter
and is fully supported.
