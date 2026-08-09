import type { EndpointStats, SentinelReport } from "./types.js";

/**
 * Reporting speaks with two voices, and the difference is the point.
 *
 * An endpoint where not a single call was captured gets the confident
 * statement: nothing is covering it. Lost async context cannot
 * plausibly produce a zero out of hundreds.
 *
 * An endpoint with a mix of captured and uncaptured calls never gets
 * the accusation. It could be an uninstrumented code path sitting next
 * to an instrumented SDK, or context lost in a queue or worker. The
 * report names both possibilities and points at doctor.
 */

const n = (v: number): string => v.toLocaleString("en-US");

function durationLabel(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${String(s % 60).padStart(2, "0")}s`;
  const h = Math.floor(m / 60);
  return `${h}h${String(m % 60).padStart(2, "0")}m`;
}

function endpointLabel(e: EndpointStats): string {
  if (!e.knownProvider) return "unknown provider";
  if (e.total === e.unknown) return "coverage unknown";
  if (e.uncaptured === 0 && e.ambiguous === 0) return "captured";
  if (e.captured === 0 && e.uncaptured > 0) return "UNCAPTURED";
  return "mixed";
}

export function formatSummary(report: SentinelReport): string {
  const lines: string[] = [];
  const t = report.totals;
  lines.push("");
  lines.push(
    `proofbook-sentinel  ${report.service}  ${durationLabel(report.durationMs)}` +
      (report.mode === "count-only" ? `  (count-only: ${report.modeReason})` : ""),
  );
  lines.push("");

  if (t.calls === 0) {
    lines.push("  No model API calls observed.");
    lines.push("");
    lines.push(
      "  If this process does call an LLM, the endpoint may not be in the",
      "  registry yet. Self-hosted models and gateways need PROOFBOOK_SENTINEL_HOSTS.",
      "  Run proofbook-sentinel doctor for details.",
    );
    lines.push("");
    return lines.join("\n");
  }

  const width = Math.max(...report.endpoints.map((e) => `${e.host}  ${e.path}`.length), 20);
  for (const e of report.endpoints) {
    const target = `${e.host}  ${e.path}`.padEnd(width + 2);
    lines.push(`  ${target}${n(e.total).padStart(9)}   ${endpointLabel(e)}`);
  }
  lines.push("");

  if (report.mode === "full") {
    const covered = t.captured;
    const pct = t.calls > 0 ? ((covered / t.calls) * 100).toFixed(1) : "0.0";
    const parts = [`${n(t.calls)} calls`, `${n(covered)} captured (${pct}%)`];
    if (t.uncaptured > 0) parts.push(`${n(t.uncaptured)} uncaptured`);
    if (t.ambiguous > 0) parts.push(`${n(t.ambiguous)} ambiguous`);
    if (t.unknown > 0) parts.push(`${n(t.unknown)} unknown`);
    lines.push(`  ${parts.join(", ")}`);
  } else {
    lines.push(`  ${n(t.calls)} calls counted. Coverage not assessed: ${report.modeReason}.`);
  }

  const pure = report.endpoints.filter(
    (e) => e.knownProvider && e.captured === 0 && e.uncaptured > 0,
  );
  const mixed = report.endpoints.filter(
    (e) => e.knownProvider && e.captured > 0 && e.uncaptured > 0,
  );
  const unknownHosts = report.endpoints.filter((e) => !e.knownProvider);

  for (const e of pure) {
    lines.push("");
    lines.push(
      `  ${n(e.uncaptured)} calls to ${e.host} ${e.path} are not covered by any`,
      "  instrumentation. Add an adapter or these are invisible to your traces.",
    );
  }
  for (const e of mixed) {
    lines.push("");
    lines.push(
      `  ${n(e.uncaptured)} of ${n(e.total)} calls to ${e.host} ${e.path} had no active`,
      "  trace context. That is either an uninstrumented code path or async",
      "  context lost in a queue, batch or worker. Run proofbook-sentinel doctor.",
    );
  }
  for (const e of unknownHosts) {
    lines.push("");
    lines.push(
      `  ${e.host} looks like a model API but is not in the registry.`,
      "  If it is one, add it via PROOFBOOK_SENTINEL_HOSTS or open a PR.",
    );
  }
  for (const w of report.warnings) {
    lines.push("");
    lines.push(`  Note: ${w}`);
  }
  lines.push("");
  return lines.join("\n");
}
