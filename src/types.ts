/** How a single call relates to semantic tracing at the moment it left. */
export type CoverageState = "captured" | "ambiguous" | "uncaptured" | "unknown";

/**
 * The operating mode, decided by startup self-tests.
 *
 * full        OTel is present and context propagation passed the smoke
 *             test, so per-call coverage states are trustworthy.
 * count-only  Either @opentelemetry/api is absent or context propagation
 *             is provably broken. The sentinel still counts calls but
 *             reports every coverage state as "unknown" rather than risk
 *             a false accusation.
 */
export type Mode = "full" | "count-only";

export interface SentinelConfig {
  /** Name shown in the report. Defaults to env or the process title. */
  serviceName?: string;
  /** Additional hosts to count: self-hosted models, gateways, proxies. */
  extraHosts?: string[];
  /** Write a structured JSON report to this path on exit. */
  outFile?: string;
  /** Suppress the exit summary on stderr. */
  quiet?: boolean;
  /** Emit an OTel counter metric per call when @opentelemetry/api exists. */
  metrics?: boolean;
  /** Internal errors tolerated before the sentinel disables itself. */
  maxErrors?: number;
}

export interface EndpointStats {
  host: string;
  path: string;
  provider: string;
  knownProvider: boolean;
  total: number;
  captured: number;
  ambiguous: number;
  uncaptured: number;
  unknown: number;
  statuses: Record<string, number>;
}

export interface SentinelReport {
  sentinel: string;
  version: string;
  service: string;
  startedAt: string;
  durationMs: number;
  mode: Mode;
  modeReason: string;
  totals: {
    calls: number;
    captured: number;
    ambiguous: number;
    uncaptured: number;
    unknown: number;
  };
  endpoints: EndpointStats[];
  warnings: string[];
}

export interface SentinelHandle {
  /** Current aggregated report. */
  report(): SentinelReport;
  /** Restore every patch and remove exit hooks. Mainly for tests. */
  stop(): void;
}
