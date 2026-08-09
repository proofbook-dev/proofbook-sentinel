import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { trace } from "@opentelemetry/api";
import { start } from "../src/start.js";
import { formatSummary } from "../src/report.js";
import type { SentinelHandle } from "../src/types.js";

/**
 * The whole tool, end to end, in full mode: real OTel tracing, real
 * patched fetch, and the three reporting voices coming out the other
 * side. This is the scenario the README's sample output shows.
 */

let server: Server;
let port: number;
let provider: NodeTracerProvider;
let handle: SentinelHandle;

beforeAll(async () => {
  provider = new NodeTracerProvider();
  provider.register({ contextManager: new AsyncLocalStorageContextManager().enable() });

  server = createServer((req, res) => {
    res.statusCode = 200;
    res.end("{}");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  port = (server.address() as { port: number }).port;
});

afterAll(async () => {
  handle?.stop();
  await new Promise((r) => server.close(r));
  await provider.shutdown();
});

describe("full mode end to end", () => {
  it("separates captured, mixed and uncovered endpoints", async () => {
    const host = `127.0.0.1:${port}`;
    handle = start({ serviceName: "e2e", extraHosts: [host], quiet: true });
    // Let the startup self-tests settle so mode is decided, not pending.
    await new Promise((r) => setTimeout(r, 50));

    const tracer = trace.getTracer("e2e");
    const instrumented = (): Promise<void> =>
      tracer.startActiveSpan("chat gpt-4o", async (span) => {
        span.setAttribute("gen_ai.system", "openai");
        await fetch(`http://${host}/v1/chat/completions`, { method: "POST" });
        span.end();
      });

    for (let i = 0; i < 6; i += 1) await instrumented();
    // The raw call somebody wrote because it was quicker: same endpoint.
    await fetch(`http://${host}/v1/chat/completions`, { method: "POST" });
    // A whole endpoint nobody instrumented.
    for (let i = 0; i < 3; i += 1) {
      await fetch(`http://${host}/v1/embeddings`, { method: "POST" });
    }
    await new Promise((r) => setTimeout(r, 20));

    const report = handle.report();
    expect(report.mode).toBe("full");
    expect(report.totals.calls).toBe(10);
    expect(report.totals.captured).toBe(6);
    expect(report.totals.uncaptured).toBe(4);

    const chat = report.endpoints.find((e) => e.path === "/v1/chat/completions")!;
    expect(chat.captured).toBe(6);
    expect(chat.uncaptured).toBe(1);
    const embeddings = report.endpoints.find((e) => e.path === "/v1/embeddings")!;
    expect(embeddings.captured).toBe(0);
    expect(embeddings.uncaptured).toBe(3);

    const out = formatSummary(report);
    // The uncovered endpoint gets the confident voice.
    expect(out).toContain("not covered by any");
    // The mixed endpoint gets the soft voice, pointed at doctor.
    expect(out).toContain("uninstrumented code path");
    // Ambiguous never appears here, and the accusation is per endpoint:
    // the mixed one is not labelled UNCAPTURED.
    expect(out).toContain("mixed");
  });

  it("keeps a call inside a non-GenAI span out of the accusation", async () => {
    const host = `127.0.0.1:${port}`;
    const tracer = trace.getTracer("e2e");
    await tracer.startActiveSpan("GET /checkout", async (span) => {
      await fetch(`http://${host}/v1/rerank`, { method: "POST" });
      span.end();
    });
    const report = handle.report();
    const rerank = report.endpoints.find((e) => e.path === "/v1/rerank")!;
    expect(rerank.ambiguous).toBe(1);
    expect(rerank.uncaptured).toBe(0);
    const out = formatSummary(report);
    expect(out).not.toContain("/v1/rerank are not covered");
  });
});
