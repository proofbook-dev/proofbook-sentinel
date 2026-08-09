import { describe, expect, it } from "vitest";
import { runDoctor, formatDoctor } from "../src/doctor.js";

describe("doctor", () => {
  it("reports every layer and picks a mode", async () => {
    const result = await runDoctor();
    const labels = result.checks.map((c) => c.label);
    expect(labels).toContain("node version");
    expect(labels).toContain("globalThis.fetch");
    expect(labels).toContain("npm undici");
    expect(labels).toContain("node:http / node:https");
    expect(labels).toContain("@opentelemetry/api");
    expect(labels).toContain("AsyncLocalStorage");
    expect(labels).toContain("endpoint registry");
    expect(["full", "count-only"]).toContain(result.mode);
  });

  it("formats as a readable checklist with the mode explained", async () => {
    const result = await runDoctor();
    const out = formatDoctor(result);
    expect(out).toContain("proofbook-sentinel doctor");
    expect(out).toContain("Mode:");
    // A bare process has no context manager, so the honest choice is
    // count-only with the reason spelled out, not a wrong number.
    if (result.mode === "count-only") {
      expect(out).toContain("rather than risk a wrong number");
    }
  });
});
