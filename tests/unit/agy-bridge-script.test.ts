import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildAgentMarkdown,
  extractFromEvent,
  resolveModel,
} from '../../bridge/agy-bridge.mjs';
import { buildVoicePrompt } from '../../bridge/shared.mjs';

const tempDirs: string[] = [];

function makeTempDir() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agy-bridge-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  delete process.env.VOICE_SPEC;
  delete process.env.VOICE_SAMPLES;
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('agy-bridge resolveModel', () => {
  it('defaults to gemini-4-hydrogen-high when blank or non-Gemini', () => {
    expect(resolveModel('')).toBe('gemini-4-hydrogen-high');
    expect(resolveModel('   ')).toBe('gemini-4-hydrogen-high');
    expect(resolveModel('llama3.2')).toBe('gemini-4-hydrogen-high');
    expect(resolveModel('opus')).toBe('gemini-4-hydrogen-high');
    expect(resolveModel('sonnet')).toBe('gemini-4-hydrogen-high');
  });

  it('passes explicit gemini-* slugs through unchanged', () => {
    expect(resolveModel('gemini-4-hydrogen-high')).toBe('gemini-4-hydrogen-high');
    expect(resolveModel('gemini-helium-xhigh')).toBe('gemini-helium-xhigh');
    expect(resolveModel('gemini-4-neon')).toBe('gemini-4-neon');
    expect(resolveModel('gemini-4-carbon')).toBe('gemini-4-carbon');
  });

  it('resolves convenience short aliases', () => {
    expect(resolveModel('hydrogen')).toBe('gemini-4-hydrogen-high');
    expect(resolveModel('hydrogen-low')).toBe('gemini-4-hydrogen-low');
    expect(resolveModel('hydrogen-medium')).toBe('gemini-4-hydrogen-medium');
    expect(resolveModel('helium')).toBe('gemini-helium-high');
    expect(resolveModel('helium-xhigh')).toBe('gemini-helium-xhigh');
    expect(resolveModel('neon')).toBe('gemini-4-neon');
    expect(resolveModel('carbon')).toBe('gemini-4-carbon');
  });
});

describe('agy-bridge extractFromEvent', () => {
  it('extracts agent_response text_delta chunks across ACTIVE and DONE states', () => {
    const state = { resultText: '', isError: false, errMsg: '' };
    expect(
      extractFromEvent(
        {
          event: 'step_update',
          step_update: { step_type: 'user_input', state: 'DONE' },
        },
        state,
      ),
    ).toBe('');
    expect(
      extractFromEvent(
        {
          event: 'step_update',
          step_update: { step_type: 'thinking', state: 'ACTIVE', text_delta: 'secret' },
        },
        state,
      ),
    ).toBe('');
    expect(
      extractFromEvent(
        {
          event: 'step_update',
          step_update: {
            step_type: 'agent_response',
            state: 'ACTIVE',
            text_delta: 'Hello ',
          },
        },
        state,
      ),
    ).toBe('Hello ');
    expect(
      extractFromEvent(
        {
          event: 'step_update',
          step_update: {
            step_type: 'agent_response',
            state: 'DONE',
            text_delta: 'world.',
          },
        },
        state,
      ),
    ).toBe('world.');
  });

  it('ignores ERROR step updates and captures terminal result status and error', () => {
    const state = { resultText: '', isError: false, errMsg: '' };
    expect(
      extractFromEvent(
        {
          event: 'step_update',
          step_update: {
            step_type: 'agent_response',
            state: 'ERROR',
            text_delta: 'failed',
          },
        },
        state,
      ),
    ).toBe('');
    extractFromEvent(
      {
        event: 'result',
        result: { status: 'ERROR', response: '', error: 'invalid model selection' },
      },
      state,
    );
    expect(state.isError).toBe(true);
    expect(state.errMsg).toBe('invalid model selection');
  });

  it('captures result.response fallback when status is SUCCESS', () => {
    const state = { resultText: '', isError: false, errMsg: '' };
    extractFromEvent(
      {
        event: 'result',
        result: { status: 'SUCCESS', response: 'Final text.' },
      },
      state,
    );
    expect(state.isError).toBe(false);
    expect(state.resultText).toBe('Final text.');
  });
});

describe('buildAgentMarkdown', () => {
  it('wraps the system prompt with excludeDefaultComponents and tools disabled', () => {
    const md = buildAgentMarkdown('First rule.\n\n---\n\nSecond rule.');
    expect(md).toMatch(/^---\n/);
    expect(md).toContain('excludeDefaultComponents: true');
    expect(md).toContain('tools: []');
    expect(md).toContain('mainAgent: true');
    expect(md).toContain('---\n\nFirst rule.\n\n---\n\nSecond rule.');
  });
});

describe('bridge shared buildVoicePrompt', () => {
  it('uses the first existing sample path, skips Standard register, and dedupes quotes', () => {
    const dir = makeTempDir();
    const here = path.join(dir, 'bridge');
    const workDir = path.join(dir, 'work');
    mkdirSync(here, { recursive: true });
    mkdirSync(workDir, { recursive: true });

    writeFileSync(
      path.join(here, 'voice-spec.md'),
      ['## Samples', '', '> Already in spec.', ''].join('\n'),
    );
    const geminiSamples = path.join(dir, 'gemini-samples.md');
    const claudeSamples = path.join(dir, 'claude-samples.md');
    writeFileSync(
      geminiSamples,
      [
        '## Casual',
        '> Already in spec.',
        '',
        '> Carried from gemini samples.',
        '',
        '## Standard register',
        '> Should be skipped.',
      ].join('\n'),
    );
    writeFileSync(claudeSamples, '## Casual\n> Should not be read first.\n');

    const built = buildVoicePrompt({
      here,
      workDir,
      defaultSamplePaths: [geminiSamples, claudeSamples],
      logPrefix: '[test]',
    });

    expect(built.voiceStats).toEqual({
      spec: 1,
      carried: 1,
      samplesPath: geminiSamples,
    });
    expect(built.voicePromptText).toContain('Already in spec.');
    expect(built.voicePromptText).toContain('Carried from gemini samples.');
    expect(built.voicePromptText).not.toContain('Should be skipped.');
    expect(built.voicePromptText).not.toContain('Should not be read first.');
    expect(readFileSync(built.voicePromptPath!, 'utf8')).toContain(
      'Carried from gemini samples.',
    );
  });

  it('falls back to the second sample path when the first does not exist', () => {
    const dir = makeTempDir();
    const here = path.join(dir, 'bridge');
    const workDir = path.join(dir, 'work');
    mkdirSync(here, { recursive: true });
    mkdirSync(workDir, { recursive: true });
    writeFileSync(path.join(here, 'voice-spec.md'), '## Intro\nPlain voice.\n');

    const missing = path.join(dir, 'missing.md');
    const claudeSamples = path.join(dir, 'claude-samples.md');
    writeFileSync(claudeSamples, '## Casual\n> Fallback quote from claude.\n');

    const built = buildVoicePrompt({
      here,
      workDir,
      defaultSamplePaths: [missing, claudeSamples],
      logPrefix: '[test]',
    });

    expect(built.voiceStats.samplesPath).toBe(claudeSamples);
    expect(built.voiceStats.carried).toBe(1);
    expect(built.voicePromptText).toContain('Fallback quote from claude.');
  });
});
