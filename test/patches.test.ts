import http from "node:http";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { afterEach, beforeAll, afterAll, describe, expect, it } from "vitest";
import { start } from "../src/start.js";
import type { SentinelHandle } from "../src/types.js";
import { noteError } from "../src/safety.js";

let server: Server;
let port: number;
let handle: SentinelHandle | null = null;

beforeAll(async () => {
  server = createServer((req, res) => {
    res.statusCode = 200;
    res.setHeader("content-type", "application/json");
    res.end("{}");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  port = (server.address() as { port: number }).port;
});

afterAll(async () => {
  await new Promise((r) => server.close(r));
});

afterEach(() => {
  handle?.stop();
  handle = null;
});

const hostOf = (): string => `127.0.0.1:${port}`;

describe("fetch layer", () => {
  it("counts model calls made through fetch and records status", async () => {
    handle = start({ serviceName: "test", extraHosts: [hostOf()], quiet: true });
    await fetch(`http://${hostOf()}/v1/chat/completions`, { method: "POST" });
    await fetch(`http://${hostOf()}/v1/chat/completions`, { method: "POST" });
    await fetch(`http://${hostOf()}/healthz`);
    await new Promise((r) => setTimeout(r, 20));

    const report = handle.report();
    expect(report.totals.calls).toBe(2);
    const e = report.endpoints[0]!;
    expect(e.path).toBe("/v1/chat/completions");
    expect(e.provider).toBe("custom");
    expect(e.statuses["2xx"]).toBe(2);
  });

  it("restores the original fetch on stop", () => {
    const before = globalThis.fetch;
    handle = start({ quiet: true });
    expect(globalThis.fetch).not.toBe(before);
    handle.stop();
    handle = null;
    expect(globalThis.fetch).toBe(before);
  });
});

describe("node:http layer", () => {
  it("counts model calls made through http.request", async () => {
    handle = start({ serviceName: "test", extraHosts: [hostOf()], quiet: true });
    await new Promise<void>((resolve, reject) => {
      const req = http.request(
        { hostname: "127.0.0.1", port, path: "/v1/embeddings", method: "POST" },
        (res) => {
          res.resume();
          res.on("end", resolve);
        },
      );
      req.on("error", reject);
      req.end();
    });
    await new Promise((r) => setTimeout(r, 20));

    const report = handle.report();
    expect(report.totals.calls).toBe(1);
    expect(report.endpoints[0]!.path).toBe("/v1/embeddings");
    expect(report.endpoints[0]!.statuses["2xx"]).toBe(1);
  });

  it("counts http.get without double counting", async () => {
    handle = start({ serviceName: "test", extraHosts: [hostOf()], quiet: true });
    await new Promise<void>((resolve, reject) => {
      const req = http.get(`http://${hostOf()}/v1/completions`, (res) => {
        res.resume();
        res.on("end", resolve);
      });
      req.on("error", reject);
    });
    const report = handle.report();
    expect(report.totals.calls).toBe(1);
  });
});

describe("double counting across layers", () => {
  it("counts a polyfilled fetch built on node:http exactly once", async () => {
    // Simulate node-fetch style polyfills: a userland fetch that opens
    // its request through node:http after an await boundary.
    const polyfill = async (input: string): Promise<{ status: number }> => {
      await new Promise((r) => setTimeout(r, 1));
      const url = new URL(input);
      return new Promise((resolve, reject) => {
        const req = http.request(
          { hostname: url.hostname, port: url.port, path: url.pathname, method: "POST" },
          (res) => {
            res.resume();
            res.on("end", () => resolve({ status: res.statusCode ?? 0 }));
          },
        );
        req.on("error", reject);
        req.end();
      });
    };
    const original = globalThis.fetch;
    globalThis.fetch = polyfill as unknown as typeof globalThis.fetch;
    try {
      handle = start({ serviceName: "test", extraHosts: [hostOf()], quiet: true });
      await globalThis.fetch(`http://${hostOf()}/v1/chat/completions`);
      await new Promise((r) => setTimeout(r, 20));
      const report = handle.report();
      expect(report.totals.calls).toBe(1);
      expect(report.warnings.join(" ")).toContain("already wrapped or replaced");
    } finally {
      handle?.stop();
      handle = null;
      globalThis.fetch = original;
    }
  });
});

describe("wrapped runtime fetch", () => {
  it("counts once through an observability-style wrapper over the real fetch", async () => {
    // Sentry-style: a wrapper that closes over the runtime fetch.
    const real = globalThis.fetch;
    const wrapper = ((input: never, init?: never) => real(input, init)) as typeof globalThis.fetch;
    globalThis.fetch = wrapper;
    try {
      handle = start({ serviceName: "test", extraHosts: [hostOf()], quiet: true });
      await globalThis.fetch(`http://${hostOf()}/v1/chat/completions`, { method: "POST" });
      await new Promise((r) => setTimeout(r, 20));
      const report = handle.report();
      expect(report.totals.calls).toBe(1);
      expect(report.warnings.join(" ")).toContain("already wrapped");
    } finally {
      handle?.stop();
      handle = null;
      globalThis.fetch = real;
    }
  });
});

describe("safety", () => {
  it("never breaks the application and disables itself after repeated errors", async () => {
    handle = start({ serviceName: "test", extraHosts: [hostOf()], quiet: true, maxErrors: 3 });
    for (let i = 0; i < 3; i += 1) noteError(new Error(`induced ${i}`));

    // Disabled sentinel: calls proceed untouched and are not counted.
    const res = await fetch(`http://${hostOf()}/v1/chat/completions`, { method: "POST" });
    expect(res.status).toBe(200);
    expect(handle.report().totals.calls).toBe(0);
  });

  it("passes through non-model traffic with no recording at all", async () => {
    handle = start({ serviceName: "test", quiet: true });
    const res = await fetch(`http://${hostOf()}/healthz`);
    expect(res.status).toBe(200);
    expect(handle.report().totals.calls).toBe(0);
  });
});
