import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const MAX_BODY_BYTES = 2_000_000;

export const OUTPUT_CONTRACT = [
  'You are drafting text that will be pasted directly into a job application form field.',
  'Output only the draft itself. Never ask clarifying questions, and never add a preamble,',
  'commentary, or a note about what you did. Do not use markdown formatting.',
  'If a detail is missing, write around it rather than inventing an employer, title, date, or metric.',
].join(' ');

const CARRIED_HEADER = [
  '### Additional verbatim samples (casual register)',
  '',
  'Carry over from these: word choice, sentence length, bluntness, the absence of',
  'performance, and where I stop. Do NOT carry over the lowercase, the dropped',
  'apostrophes, or the comma splices. Do NOT mine them for biography; ABOUT THE',
  'CANDIDATE is the only source of truth for what I have worked on.',
].join('\n');

export function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means the process exists but belongs to someone else.
    return err.code === 'EPERM';
  }
}

export const delay = (ms) => new Promise((r) => setTimeout(r, ms));

export function readPidFile(pidFile) {
  try {
    const pid = Number(readFileSync(pidFile, 'utf8').trim());
    return Number.isInteger(pid) && pid > 0 ? pid : 0;
  } catch {
    return 0;
  }
}

/** Whoever is LISTENing on the port, for bridges started before pid files existed. */
export function findListenerByPort(port) {
  try {
    const out = execFileSync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const pid = Number(out.trim().split('\n')[0]);
    return Number.isInteger(pid) && pid > 0 ? pid : 0;
  } catch {
    // lsof absent, or nothing listening. Either way there is nothing to stop.
    return 0;
  }
}

/**
 * Guard for the port-based path: the pid file proves ownership, a port does not.
 * Something unrelated could be on the bridge port and killing it would be our bug.
 */
export function isBridgeProcess(pid, processMarker) {
  try {
    const cmd = execFileSync('ps', ['-p', String(pid), '-o', 'command='], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return cmd.includes(processMarker);
  } catch {
    return false;
  }
}

/**
 * Stop whatever bridge is recorded for this port. Works no matter how the
 * server was started (foreground, `&`, nohup, or reparented to init), which
 * plain Ctrl-C does not.
 */
export async function stopRunningBridge({ port, pidFile, processMarker, logPrefix = '[bridge]' }) {
  let pid = readPidFile(pidFile);
  if (!pid) {
    pid = findListenerByPort(port);
    if (!pid) {
      console.log(`${logPrefix} nothing running on port ${port}.`);
      return false;
    }
    if (!isBridgeProcess(pid, processMarker)) {
      console.log(
        `${logPrefix} port ${port} is held by pid ${pid}, which is not a ${processMarker} ` +
          'process. Leaving it alone.',
      );
      return false;
    }
    console.log(`${logPrefix} no pid file; found bridge on port ${port} via lsof (pid ${pid}).`);
  }
  if (!isAlive(pid)) {
    try {
      unlinkSync(pidFile);
    } catch {}
    console.log(`${logPrefix} stale pid ${pid} cleaned up; port ${port} was already free.`);
    return true;
  }

  process.kill(pid, 'SIGTERM');
  for (let i = 0; i < 30; i++) {
    if (!isAlive(pid)) {
      console.log(`${logPrefix} stopped (pid ${pid}), port ${port} is free.`);
      return true;
    }
    await delay(100);
  }
  // The graceful path had 3s. Something is wedged, so stop asking.
  process.kill(pid, 'SIGKILL');
  console.log(`${logPrefix} pid ${pid} ignored SIGTERM; sent SIGKILL. Port ${port} is free.`);
  return true;
}

export function resolveVoiceSpec(here, logPrefix = '[bridge]') {
  const explicit = process.env.VOICE_SPEC;
  if (explicit) {
    if (existsSync(explicit)) return explicit;
    console.warn(`${logPrefix} VOICE_SPEC=${explicit} not found; running without a voice spec.`);
    return null;
  }
  const real = path.join(here, 'voice-spec.md');
  if (existsSync(real)) return real;
  // Deliberately NOT falling back to voice-spec.example.md. That file is a
  // template addressed to the user ("Copy this file to...") full of bracketed
  // placeholders; fed to the model as a real system prompt it derails the draft
  // into commentary about this repo instead of a cover letter.
  console.warn(
    `${logPrefix} No bridge/voice-spec.md found; drafts will use a generic voice. ` +
      'Copy bridge/voice-spec.example.md to bridge/voice-spec.md and fill it with your writing.',
  );
  return null;
}

export function resolveSkillSamples(defaultSamplePaths, logPrefix = '[bridge]') {
  const explicit = process.env.VOICE_SAMPLES;
  if (explicit) {
    if (existsSync(explicit)) return explicit;
    console.warn(`${logPrefix} VOICE_SAMPLES=${explicit} not found; skipping skill samples.`);
    return null;
  }
  for (const candidate of defaultSamplePaths) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function quoteBlocks(markdown) {
  const out = [];
  let cur = [];
  let section = '';
  const flush = () => {
    if (cur.length) out.push({ section, text: cur.join(' ') });
    cur = [];
  };
  for (const line of markdown.split('\n')) {
    if (line.startsWith('> ')) {
      cur.push(line.slice(2).trim());
      continue;
    }
    flush();
    if (line.startsWith('## ')) section = line.slice(3).trim();
  }
  flush();
  return out;
}

const sampleKey = (s) => s.replace(/\W+/g, '').toLowerCase().slice(0, 60);

const isCasual = (b) => !/standard register/i.test(b.section);

export function buildVoicePrompt({ here, workDir, defaultSamplePaths, logPrefix = '[bridge]' }) {
  const voiceSpecPath = resolveVoiceSpec(here, logPrefix);
  const voiceStats = { spec: 0, carried: 0, samplesPath: null };

  const spec = voiceSpecPath ? readFileSync(voiceSpecPath, 'utf8') : '';
  const have = new Set(quoteBlocks(spec).map((b) => sampleKey(b.text)));
  voiceStats.spec = have.size;

  const samplesPath = resolveSkillSamples(defaultSamplePaths, logPrefix);
  if (!samplesPath) {
    return {
      voiceSpecPath,
      voicePromptPath: voiceSpecPath,
      voicePromptText: spec.trim(),
      voiceStats,
    };
  }
  voiceStats.samplesPath = samplesPath;

  const carried = quoteBlocks(readFileSync(samplesPath, 'utf8'))
    .filter(isCasual)
    .filter((b) => !have.has(sampleKey(b.text)))
    .map((b) => b.text);
  voiceStats.carried = carried.length;
  if (!carried.length) {
    return {
      voiceSpecPath,
      voicePromptPath: voiceSpecPath,
      voicePromptText: spec.trim(),
      voiceStats,
    };
  }

  const composed = [spec.trimEnd(), '', CARRIED_HEADER, '', ...carried.map((q) => `> ${q}`)]
    .join('\n')
    .trim();
  const out = path.join(workDir, 'voice-prompt.md');
  writeFileSync(out, `${composed}\n`);
  return {
    voiceSpecPath,
    voicePromptPath: out,
    voicePromptText: composed,
    voiceStats,
  };
}

export function collectByRole(messages, role) {
  return messages
    .filter((m) => m && m.role === role && typeof m.content === 'string')
    .map((m) => m.content)
    .join('\n\n');
}

export function readBody(req, maxBodyBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBodyBytes) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
}

export function sendJson(res, status, obj) {
  setCors(res);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

export function sseChunk(res, model, content) {
  const payload = {
    id: 'chatcmpl-bridge',
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta: { content }, finish_reason: null }],
  };
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

export function startBridgeServer({
  port,
  pidFile,
  workDir,
  defaultModel,
  voiceSpecPath,
  voiceStats,
  children,
  stopCommand,
  providerLabel,
  logPrefix = '[bridge]',
  onStartup,
  onChat,
}) {
  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      setCors(res);
      res.writeHead(204);
      res.end();
      return;
    }
    const pathname = req.url ? req.url.split('?')[0] : '/';
    if (req.method === 'GET' && (pathname === '/' || pathname === '/health')) {
      sendJson(res, 200, {
        status: 'ok',
        model: defaultModel,
        voiceSpec: Boolean(voiceSpecPath),
        voiceQuotes: voiceStats.spec + voiceStats.carried,
      });
      return;
    }
    const raw = Boolean(pathname && pathname.startsWith('/v1/raw/chat/completions'));
    if (req.method === 'POST' && pathname && (raw || pathname.startsWith('/v1/chat/completions'))) {
      try {
        const body = await readBody(req);
        let parsed;
        try {
          parsed = JSON.parse(body);
        } catch {
          sendJson(res, 400, { error: { message: 'invalid JSON body' } });
          return;
        }
        const messages = Array.isArray(parsed.messages) ? parsed.messages : [];
        const system = collectByRole(messages, 'system');
        const userPrompt = collectByRole(messages, 'user') || collectByRole(messages, 'assistant');
        if (!userPrompt) {
          sendJson(res, 400, { error: { message: 'no user message provided' } });
          return;
        }
        onChat({ req, res, system, userPrompt, requestedModel: parsed.model, raw });
      } catch (err) {
        sendJson(res, 400, { error: { message: err instanceof Error ? err.message : String(err) } });
      }
      return;
    }
    sendJson(res, 404, { error: { message: `no route for ${req.method} ${req.url}` } });
  });

  let shuttingDown = false;

  function shutdown(reason) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n${logPrefix} ${reason}, shutting down.`);

    for (const child of children) {
      try {
        child.kill('SIGKILL');
      } catch {}
    }
    children.clear();
    try {
      unlinkSync(pidFile);
    } catch {}
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch {}

    server.close(() => process.exit(0));
    // An open SSE stream keeps server.close() pending indefinitely, so do not wait
    // on it. Unref'd because the sockets themselves hold the loop open until then.
    setTimeout(() => process.exit(0), 2000).unref();
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`${logPrefix} port ${port} is already in use.`);
      console.error(`${logPrefix} free it with:  ${stopCommand}`);
      process.exit(1);
    }
    throw err;
  });

  server.listen(port, '127.0.0.1', () => {
    writeFileSync(pidFile, String(process.pid));
    console.log(`${logPrefix} listening on http://localhost:${port}  (pid ${process.pid})`);
    console.log(`${logPrefix} model: ${defaultModel}   voice spec: ${voiceSpecPath || '(none)'}`);
    console.log(
      `${logPrefix} voice: ${voiceStats.spec} quotes from voice-spec.md` +
        (voiceStats.carried
          ? ` + ${voiceStats.carried} carried from ${voiceStats.samplesPath}`
          : ' (no writing-style skill samples found)'),
    );
    console.log(`${logPrefix} point the extension's ${providerLabel} endpoint at http://localhost:${port}`);
    console.log(`${logPrefix} stop with Ctrl-C, or \`${stopCommand}\` from anywhere.`);
    onStartup?.();
  });

  return server;
}

export function streamCliTurn({
  req,
  res,
  bin,
  args,
  cwd,
  env = process.env,
  stdinText,
  model,
  timeoutMs,
  children,
  extractEvent,
  notFoundMessage,
  emptyOutputMessage,
  onCleanup,
}) {
  const child = spawn(bin, args, { cwd, env });
  children.add(child);
  child.once('close', () => children.delete(child));

  const state = { started: false, emitted: 0, resultText: '', isError: false, errMsg: '' };
  let stderr = '';
  let stdoutBuf = '';
  let nonJsonStdout = '';
  let finished = false;

  const killTimer = setTimeout(() => {
    if (!finished) child.kill('SIGKILL');
  }, timeoutMs);

  const startStream = () => {
    if (state.started) return;
    state.started = true;
    setCors(res);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
  };

  const handleLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let obj;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      nonJsonStdout += `${trimmed}\n`;
      return;
    }
    const text = extractEvent(obj, state);
    if (text) {
      startStream();
      sseChunk(res, model, text);
      state.emitted += text.length;
    }
  };

  child.stdout.on('data', (d) => {
    stdoutBuf += d.toString('utf8');
    let nl;
    while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
      handleLine(stdoutBuf.slice(0, nl));
      stdoutBuf = stdoutBuf.slice(nl + 1);
    }
  });
  child.stderr.on('data', (d) => {
    stderr += d.toString('utf8');
  });

  const finalize = () => {
    if (finished) return;
    finished = true;
    clearTimeout(killTimer);
    if (stdoutBuf.trim()) handleLine(stdoutBuf);
    try {
      onCleanup?.();
    } catch {}

    if (state.started) {
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    if (!state.isError && state.resultText) {
      startStream();
      sseChunk(res, model, state.resultText);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    const message =
      state.errMsg || stderr.trim() || nonJsonStdout.trim() || emptyOutputMessage;
    sendJson(res, 500, { error: { message } });
  };

  child.on('error', (err) => {
    state.errMsg = err.code === 'ENOENT' ? notFoundMessage : err.message;
    finalize();
  });
  child.on('close', finalize);

  const killOnDisconnect = () => {
    if (!finished && !res.writableEnded) child.kill('SIGKILL');
  };
  res.on('close', killOnDisconnect);
  req.on('aborted', killOnDisconnect);

  child.stdin.on('error', () => {});
  child.stdin.write(stdinText);
  child.stdin.end();
}

