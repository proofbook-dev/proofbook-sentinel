import { describe, expect, it } from "vitest";
import { formatSummary } from "../src/report.js";
import type { EndpointStats, SentinelReport } from "../src/types.js";

function endpoint(partial: Partial<EndpointStats>): EndpointStats {
  return {
    host: "api.openai.com",
    path: "/v1/chat/completions",
    provider: "openai",
    knownProvider: true,
    total: 0,
    captured: 0,
    ambiguous: 0,
    uncaptured: 0,
    unknown: 0,
    statuses: {},
    ...partial,
  };
}

function report(endpoints: EndpointStats[], mode: "full" | "count-only" = "full"): SentinelReport {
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
  return {
    sentinel: "proofbook-sentinel",
    version: "test",
    service: "claims-api",
    startedAt: new Date().toISOString(),
    durationMs: 252_000,
    mode,
    modeReason: mode === "count-only" ? "@opentelemetry/api is not installed" : "",
    totals,
    endpoints,
    warnings: [],
  };
}

describe("formatSummary", () => {
  it("makes the confident accusation only for endpoints with zero captures", () => {
    const out = formatSummary(
      report([
        endpoint({ total: 8412, captured: 8412 }),
        endpoint({
          host: "api.deepseek.com",
          provider: "deepseek",
          total: 5,
          uncaptured: 5,
        }),
      ]),
    );
    expect(out).toContain("UNCAPTURED");
    expect(out).toContain("not covered by any");
    expect(out).toContain("8,412");
    expect(out).toContain("99.9%");
  });

  it("uses the soft voice for mixed endpoints", () => {
    const out = formatSummary(
      report([endpoint({ total: 8412, captured: 8400, uncaptured: 12 })]),
    );
    expect(out).toContain("mixed");
    expect(out).not.toContain("not covered by any");
    expect(out).toContain("uninstrumented code path");
    expect(out).toContain("api.openai.com  /v1/chat/completions");
    expect(out).toContain("doctor");
  });

  it("names unknown hosts so the registry can grow", () => {
    const out = formatSummary(
      report([
        endpoint({
          host: "llm.internal.acme.com",
          provider: "unknown_provider",
          knownProvider: false,
          total: 93,
          uncaptured: 93,
        }),
      ]),
    );
    expect(out).toContain("unknown provider");
    expect(out).toContain("llm.internal.acme.com looks like a model API");
    expect(out).not.toContain("not covered by any");
  });

  it("withdraws coverage claims entirely in count-only mode", () => {
    const out = formatSummary(
      report([endpoint({ total: 100, unknown: 100 })], "count-only"),
    );
    expect(out).toContain("Coverage not assessed");
    expect(out).toContain("@opentelemetry/api is not installed");
    expect(out).not.toContain("UNCAPTURED");
  });

  it("explains an empty report instead of printing a bare zero", () => {
    const out = formatSummary(report([]));
    expect(out).toContain("No model API calls observed");
    expect(out).toContain("PROOFBOOK_SENTINEL_HOSTS");
  });
});
