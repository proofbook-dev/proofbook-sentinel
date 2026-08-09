import { classify, normalizePath } from "./registry.js";
import { record, recordStatus, statusClassOf } from "./aggregate.js";
import { coverageState } from "./otel.js";
import { guard } from "./safety.js";
import type { CoverageState, EndpointStats } from "./types.js";

let metricRecorder: ((provider: string, state: CoverageState) => void) | null = null;

export function setMetricRecorder(
  recorder: ((provider: string, state: CoverageState) => void) | null,
): void {
  metricRecorder = recorder;
}

export interface Observed {
  entry: EndpointStats;
}

/**
 * The hot path. Called synchronously at every patch site, before the
 * request proceeds. One classification, one coverage read, one counter
 * increment. Returns null for traffic that is not a model API call.
 */
export function observe(host: string | null, path: string | null): Observed | null {
  return guard(() => {
    if (!host || !path) return null;
    const match = classify(host, path);
    if (!match) return null;
    const state = coverageState();
    const normalized = normalizePath(path);
    const bareHost = host.toLowerCase().replace(/:\d+$/, "");
    const entry = record(bareHost, normalized, match.provider, match.knownProvider, state);
    if (metricRecorder) metricRecorder(match.provider, state);
    return { entry };
  }, null);
}

/** Attach a status observation without ever touching the response body. */
export function observeStatus(observed: Observed | null, status: number): void {
  if (!observed) return;
  guard(() => {
    recordStatus(observed.entry, statusClassOf(status));
    return undefined;
  }, undefined);
}

export function observeFailure(observed: Observed | null): void {
  if (!observed) return;
  guard(() => {
    recordStatus(observed.entry, "network-error");
    return undefined;
  }, undefined);
}
