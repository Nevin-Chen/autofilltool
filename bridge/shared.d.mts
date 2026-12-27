export function buildVoicePrompt(opts: {
  here: string;
  workDir: string;
  defaultSamplePaths: string[];
  logPrefix?: string;
}): {
  voiceSpecPath: string | null;
  voicePromptPath: string | null;
  voicePromptText: string;
  voiceStats: { spec: number; carried: number; samplesPath: string | null };
};
