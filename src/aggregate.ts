import type { CoverageState, EndpointStats } from "./types.js";

/**
 * In-memory aggregation only. One map entry per host and normalised
 * path; a counter increment per call. Never a per-request row, never
 * content, never a full URL.
 */

interface Entry extends EndpointStats {}

const entries = new Map<string, Entry>();

export function resetAggregates(): void {
  entries.clear();
}

export function record(
  host: string,
  path: string,
  provider: string,
  knownProvider: boolean,
  state: CoverageState,
): Entry {
  const key = `${host}|${path}`;
  let entry = entries.get(key);
  if (!entry) {
    entry = {
      host,
      path,
      provider,
      knownProvider,
      total: 0,
      captured: 0,
      ambiguous: 0,
      uncaptured: 0,
      unknown: 0,
      statuses: {},
    };
    entries.set(key, entry);
  }
  entry.total += 1;
  entry[state] += 1;
  return entry;
}

export function recordStatus(entry: EndpointStats, statusClass: string): void {
  entry.statuses[statusClass] = (entry.statuses[statusClass] ?? 0) + 1;
}

export function snapshot(): EndpointStats[] {
  return [...entries.values()]
    .map((e) => ({ ...e, statuses: { ...e.statuses } }))
    .sort((a, b) => b.total - a.total || a.host.localeCompare(b.host));
}

export function statusClassOf(status: number): string {
  if (status >= 200 && status < 300) return "2xx";
  if (status >= 300 && status < 400) return "3xx";
  if (status >= 400 && status < 500) return "4xx";
  if (status >= 500) return "5xx";
  return "other";
}
