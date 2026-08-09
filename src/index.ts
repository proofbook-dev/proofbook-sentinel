export { start, configFromEnv } from "./start.js";
export { knownProviders, llmPathPatterns, normalizePath, classify } from "./registry.js";
export { formatSummary } from "./report.js";
export { runDoctor } from "./doctor.js";
export type {
  CoverageState,
  EndpointStats,
  Mode,
  SentinelConfig,
  SentinelHandle,
  SentinelReport,
} from "./types.js";
