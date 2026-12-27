import { z } from 'zod';

export const CURRENT_SCHEMA_VERSION = 4 as const;

export const AddressSchema = z.object({
  line1: z.string().default(''),
  line2: z.string().default(''),
  city: z.string().default(''),
  region: z.string().default(''),
  postalCode: z.string().default(''),
  country: z.string().default(''),
});
export type Address = z.infer<typeof AddressSchema>;

export const LinksSchema = z.object({
  linkedin: z.string().default(''),
  github: z.string().default(''),
  portfolio: z.string().default(''),
  twitter: z.string().default(''),
  other: z.string().default(''),
});
export type Links = z.infer<typeof LinksSchema>;

export const WorkAuthSchema = z.object({
  authorizedToWorkInUS: z.boolean().nullable().default(null),
  requiresSponsorship: z.boolean().nullable().default(null),
  willingToRelocate: z.boolean().nullable().default(null),
  noticePeriodWeeks: z.number().int().nonnegative().nullable().default(null),
  desiredSalary: z.string().default(''),
});
export type WorkAuth = z.infer<typeof WorkAuthSchema>;

export const DemographicsSchema = z.object({
  gender: z.string().nullable().default(null),
  pronouns: z.string().nullable().default(null),
  ethnicity: z.string().nullable().default(null),
  race: z.string().nullable().default(null),
  sexualOrientation: z.string().nullable().default(null),
  transgender: z.string().nullable().default(null),
  veteranStatus: z.string().nullable().default(null),
  disabilityStatus: z.string().nullable().default(null),
});
export type Demographics = z.infer<typeof DemographicsSchema>;

export const EducationSchema = z.object({
  school: z.string().default(''),
  degree: z.string().default(''),
  fieldOfStudy: z.string().default(''),
  gradYear: z.string().default(''),
  startDate: z.string().default(''),
  endDate: z.string().default(''),
  gpa: z.string().default(''),
});
export type Education = z.infer<typeof EducationSchema>;

export const ExperienceSchema = z.object({
  employer: z.string().default(''),
  jobTitle: z.string().default(''),
  location: z.string().default(''),
  startDate: z.string().default(''),
  endDate: z.string().default(''),
  current: z.boolean().default(false),
  description: z.string().default(''),
});
export type Experience = z.infer<typeof ExperienceSchema>;

export const MAX_HISTORY_ENTRIES = 12;

export function emptyExperience(): Experience {
  return ExperienceSchema.parse({});
}

export function emptyEducation(): Education {
  return EducationSchema.parse({});
}

export function hasHistoryContent(
  entry: Experience | Education,
): boolean {
  return Object.values(entry).some((v) =>
    typeof v === 'string' ? v.trim() !== '' : v === true,
  );
}

export const SavedAnswerSchema = z.object({
  id: z.string().uuid(),
  questionPattern: z.string().min(1),
  answer: z.string(),
  updatedAt: z.string().datetime(),
});
export type SavedAnswer = z.infer<typeof SavedAnswerSchema>;

export const ProfileSchema = z.object({
  firstName: z.string().default(''),
  lastName: z.string().default(''),
  preferredName: z.string().default(''),
  email: z.string().email().or(z.literal('')).default(''),
  phone: z.string().default(''),
  phoneCountry: z.string().default(''),

  address: AddressSchema.default({}),
  links: LinksSchema.default({}),
  workAuth: WorkAuthSchema.default({}),
  demographics: DemographicsSchema.default({}),
  experience: z.array(ExperienceSchema).default([]),
  education: z.array(EducationSchema).default([]),
  savedAnswers: z.array(SavedAnswerSchema).default([]),
});
export type Profile = z.infer<typeof ProfileSchema>;

export const AdapterIdSchema = z.enum([
  'greenhouse',
  'lever',
  'ashby',
  'workday',
  'jazzhr',
  'workable',
  'breezy',
  'smartrecruiters',
  'gem',
  'eightfold',
  'generic',
]);
export type AdapterId = z.infer<typeof AdapterIdSchema>;

export const AiProviderSchema = z.enum([
  'openai',
  'anthropic',
  'gemini',
  'ollama',
  'claude-bridge',
  'agy-bridge',
  'none',
]);
export type AiProvider = z.infer<typeof AiProviderSchema>;

const KEYLESS_PROVIDERS = new Set<string>(['ollama', 'claude-bridge', 'agy-bridge']);

export function providerNeedsKey(provider: string): boolean {
  return provider !== 'none' && !KEYLESS_PROVIDERS.has(provider);
}

export const AiSettingsSchema = z.object({
  provider: AiProviderSchema.default('none'),
  apiKeys: z.record(z.string(), z.string()).default({}),
  model: z.string().default(''),

  models: z.record(z.string(), z.string()).default({}),
  endpoint: z.string().default(''),
  cacheResponses: z.boolean().default(false),
  fallbackClassifier: z.boolean().default(false),
  fallbackIncludeCompliance: z.boolean().default(false),
  fallbackRequiredOnly: z.boolean().default(true),
  autoFillSuggestFields: z.boolean().default(false),
});
export type AiSettings = z.infer<typeof AiSettingsSchema>;

export const TrackingSettingsSchema = z.object({
  webhookUrl: z
    .string()
    .url()
    .startsWith('https://', { message: 'Webhook must use https://' })
    .or(z.literal(''))
    .default(''),
});
export type TrackingSettings = z.infer<typeof TrackingSettingsSchema>;

export const UiSettingsSchema = z.object({
  animateFill: z.boolean().default(true),
  anchorToField: z.boolean().default(true),
});
export type UiSettings = z.infer<typeof UiSettingsSchema>;

export const ResumeSettingsSchema = z.object({
  companyChoices: z.record(z.string(), z.string()).default({}),
});
export type ResumeSettings = z.infer<typeof ResumeSettingsSchema>;

export const MAX_JOB_SEARCH_PAGES = 40;

export const JobSearchSchema = z.object({
  id: z.string().min(1),
  label: z.string().default(''),
  url: z.string().url(),
  maxPages: z.number().int().min(1).max(MAX_JOB_SEARCH_PAGES).nullable().default(null),
  active: z.boolean().default(true),
});
export type JobSearch = z.infer<typeof JobSearchSchema>;

export const JobFeedSettingsSchema = z.object({
  searches: z.array(JobSearchSchema).default([]),
});
export type JobFeedSettings = z.infer<typeof JobFeedSettingsSchema>;

export const SettingsSchema = z.object({
  enabledAdapters: z.array(AdapterIdSchema).default([
    'greenhouse',
    'lever',
    'ashby',
    'workday',
    'jazzhr',
    'workable',
    'breezy',
    'smartrecruiters',
    'gem',
    'eightfold',
    'generic',
  ]),
  forceOverwrite: z.boolean().default(false),
  overwriteHistoryFields: z.boolean().default(false),
  perSiteAllowlist: z.array(z.string()).default([]),
  ai: AiSettingsSchema.default({}),
  tracking: TrackingSettingsSchema.default({}),
  ui: UiSettingsSchema.default({}),
  resume: ResumeSettingsSchema.default({}),
  jobs: JobFeedSettingsSchema.default({}),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const ResumeRecordSchema = z.object({
  filename: z.string().min(1),
  mimeType: z.string().min(1),
  size: z.number().int().nonnegative(),
  bytesBase64: z.string(),
  uploadedAt: z.string().datetime(),
  extractedText: z.string().optional(),
});
export type ResumeRecord = z.infer<typeof ResumeRecordSchema>;

export const ResumeVariantSchema = ResumeRecordSchema.extend({
  id: z.string().min(1),
  label: z.string().min(1),
});
export type ResumeVariant = z.infer<typeof ResumeVariantSchema>;

export const ResumeLibrarySchema = z.object({
  variants: z.array(ResumeVariantSchema),
  activeId: z.string().nullable().default(null),
});
export type ResumeLibrary = z.infer<typeof ResumeLibrarySchema>;

export function emptyResumeLibrary(): ResumeLibrary {
  return { variants: [], activeId: null };
}

export const MAX_RESUME_VARIANTS = 5;
export const RESUME_LIBRARY_BUDGET_BYTES = 8 * 1024 * 1024;

export const SubmissionStatusSchema = z.enum([
  'filled',
  'submitted',
  'skipped',
  'error',
]);
export type SubmissionStatus = z.infer<typeof SubmissionStatusSchema>;

export const SubmissionRecordSchema = z.object({
  id: z.string().uuid(),
  timestamp: z.string().datetime(),
  company: z.string().default(''),
  role: z.string().default(''),
  jobUrl: z.string().default(''),
  source: AdapterIdSchema,
  status: SubmissionStatusSchema,
  note: z.string().default(''),
});
export type SubmissionRecord = z.infer<typeof SubmissionRecordSchema>;

export const ProfileEnvelopeSchema = z.object({
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  data: ProfileSchema,
});
export type ProfileEnvelope = z.infer<typeof ProfileEnvelopeSchema>;

export const SettingsEnvelopeSchema = z.object({
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  data: SettingsSchema,
});
export type SettingsEnvelope = z.infer<typeof SettingsEnvelopeSchema>;

export const ResumeEnvelopeSchema = z.object({
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  data: ResumeLibrarySchema,
});
export type ResumeEnvelope = z.infer<typeof ResumeEnvelopeSchema>;

export const HistoryEnvelopeSchema = z.object({
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  data: z.array(SubmissionRecordSchema),
});
export type HistoryEnvelope = z.infer<typeof HistoryEnvelopeSchema>;

export function emptyProfile(): Profile {
  return ProfileSchema.parse({});
}

export function defaultSettings(): Settings {
  return SettingsSchema.parse({});
}

export function activeApiKey(ai: AiSettings): string {
  if (ai.provider === 'none') return '';
  return ai.apiKeys[ai.provider] ?? '';
}
