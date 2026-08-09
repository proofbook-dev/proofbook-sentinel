import { writeFileSync } from "node:fs";
import { setExtraHosts } from "./registry.js";
import { resetAggregates, snapshot } from "./aggregate.js";
import { configureSafety } from "./safety.js";
import { patchFetch, type FetchPatchInfo } from "./patches/fetch.js";
import { patchHttp, type HttpPatchInfo } from "./patches/http.js";
import { patchUndici, type UndiciPatchInfo } from "./patches/undici.js";
import { asyncContextWorks } from "./internals.js";
import { contextPropagationWorks, otelPresent, makeMetricRecorder } from "./otel.js";
import { setMetricRecorder } from "./observe.js";
import { formatSummary } from "./report.js";
import type { Mode, SentinelConfig, SentinelHandle, SentinelReport } from "./types.js";

const VERSION = "0.1.0";

let active: SentinelHandle | null = null;

interface RuntimeState {
  config: SentinelConfig;
  service: string;
  startedAt: number;
  mode: Mode;
  modeReason: string;
  fetchInfo: FetchPatchInfo;
  httpInfo: HttpPatchInfo;
  undiciInfo: UndiciPatchInfo;
  reported: boolean;
}

function envBool(name: string): boolean {
  const v = process.env[name];
  return v === "1" || v === "true" || v === "yes";
}

export function configFromEnv(): SentinelConfig {
  const hosts = process.env.PROOFBOOK_SENTINEL_HOSTS;
  return {
    serviceName: process.env.PROOFBOOK_SENTINEL_SERVICE || process.env.OTEL_SERVICE_NAME,
    extraHosts: hosts ? hosts.split(",") : [],
    outFile: process.env.PROOFBOOK_SENTINEL_JSON,
    quiet: envBool("PROOFBOOK_SENTINEL_QUIET"),
    metrics: envBool("PROOFBOOK_SENTINEL_METRICS"),
  };
}

function buildReport(state: RuntimeState): SentinelReport {
  const endpoints = snapshot().map((e) => {
    if (state.mode === "count-only") {
      // Coverage claims are withdrawn entirely in count-only mode.
      return {
        ...e,
        unknown: e.total,
        captured: 0,
        ambiguous: 0,
        uncaptured: 0,
      };
    }
    return e;
  });
  const totals = endpoints.reduce(
    (acc, e) => {
      acc.calls += e.total;
      acc.captured += e.captured;
      acc.ambiguous += e.ambiguous;
      acc.uncaptured += e.uncaptured;
      acc.unknown += e.unknown;
      return acc;
    },
    { calls: 0, captured: 0, ambiguous: 0, uncaptured: 0, unknown: 0 },
  );

  const warnings: string[] = [];
  if (state.fetchInfo.applied && state.fetchInfo.priorWrap) {
    warnings.push(
      "globalThis.fetch was already wrapped or replaced by another library; " +
        "the sentinel patched on top of it.",
    );
  }
  if (state.undiciInfo.applied && state.undiciInfo.replaced()) {
    warnings.push(
      "the undici global dispatcher was replaced after the sentinel started; " +
        "undici-layer counts may be incomplete.",
    );
  }
  if (state.mode === "count-only" && state.fetchInfo.priorWrap) {
    warnings.push(
      "count-only mode with a non-native fetch: if that fetch is a polyfill " +
        "built on node:http, a small number of calls may be counted twice.",
    );
  }

  return {
    sentinel: "proofbook-sentinel",
    version: VERSION,
    service: state.service,
    startedAt: new Date(state.startedAt).toISOString(),
    durationMs: Date.now() - state.startedAt,
    mode: state.mode,
    modeReason: state.modeReason,
    totals,
    endpoints,
    warnings,
  };
}

function emitFinal(state: RuntimeState): void {
  if (state.reported) return;
  state.reported = true;
  try {
    const report = buildReport(state);
    if (state.config.outFile) {
      try {
        writeFileSync(state.config.outFile, JSON.stringify(report, null, 2));
      } catch {
        /* an unwritable path must not block the summary */
      }
    }
    if (!state.config.quiet && report.totals.calls > 0) {
      process.stderr.write(formatSummary(report));
    } else if (!state.config.quiet && process.env.PROOFBOOK_SENTINEL_ALWAYS === "1") {
      process.stderr.write(formatSummary(report));
    }
  } catch {
    /* reporting must never take the process down */
  }
}

export function start(config: SentinelConfig = {}): SentinelHandle {
  if (active) return active;

  configureSafety(config.maxErrors ?? 10);
  resetAggregates();
  setExtraHosts(config.extraHosts ?? []);

  const service =
    config.serviceName ||
    process.env.PROOFBOOK_SENTINEL_SERVICE ||
    process.env.OTEL_SERVICE_NAME ||
    "node";

  const state: RuntimeState = {
    config,
    service,
    startedAt: Date.now(),
    // Optimistic default; the async self-tests below can downgrade it.
    // Raw per-call states are recorded either way and collapsed to
    // "unknown" at report time if the mode ends up count-only.
    mode: otelPresent() ? "full" : "count-only",
    modeReason: otelPresent() ? "" : "@opentelemetry/api is not installed",
    fetchInfo: patchFetch(),
    httpInfo: patchHttp(),
    undiciInfo: patchUndici(),
    reported: false,
  };

  if (config.metrics) {
    setMetricRecorder(makeMetricRecorder(service));
  }

  // Startup self-tests. They finish in milliseconds; the mode only ever
  // moves downward, from full to count-only, never the other way.
  if (state.mode === "full") {
    void (async () => {
      try {
        if (!(await asyncContextWorks())) {
          state.mode = "count-only";
          state.modeReason = "AsyncLocalStorage failed the propagation smoke test";
          return;
        }
        if (!(await contextPropagationWorks())) {
          state.mode = "count-only";
          state.modeReason = "OTel context propagation failed the round-trip test";
        }
      } catch {
        /* self-tests must never disturb the app */
      }
    })();
  }

  const onExit = (): void => emitFinal(state);
  const signalHandler = (signal: NodeJS.Signals): void => {
    emitFinal(state);
    // Re-deliver default behaviour only when the sentinel is the sole
    // listener, so applications handling signals themselves are not
    // interfered with.
    if (process.listenerCount(signal) === 1) {
      process.exit(signal === "SIGTERM" ? 143 : 130);
    }
  };
  process.on("exit", onExit);
  process.on("SIGTERM", signalHandler);
  process.on("SIGINT", signalHandler);

  const handle: SentinelHandle = {
    report: () => buildReport(state),
    stop: () => {
      state.fetchInfo.restore();
      state.httpInfo.restore();
      state.undiciInfo.restore();
      process.removeListener("exit", onExit);
      process.removeListener("SIGTERM", signalHandler);
      process.removeListener("SIGINT", signalHandler);
      setMetricRecorder(null);
      active = null;
    },
  };
  active = handle;
  return handle;
}
