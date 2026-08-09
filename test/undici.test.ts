import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import * as undici from "undici";
import { start } from "../src/start.js";
import type { SentinelHandle } from "../src/types.js";

let server: Server;
let port: number;
let handle: SentinelHandle | null = null;

beforeAll(async () => {
  server = createServer((req, res) => {
    res.statusCode = 200;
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

describe("npm undici layer", () => {
  it("counts undici.request through the global dispatcher", async () => {
    handle = start({ serviceName: "test", extraHosts: [hostOf()], quiet: true });
    const res = await undici.request(`http://${hostOf()}/v1/messages`, { method: "POST" });
    await res.body.text();
    const report = handle.report();
    expect(report.totals.calls).toBe(1);
    expect(report.endpoints[0]!.path).toBe("/v1/messages");
  });

  it("counts undici.fetch used as a global fetch polyfill exactly once", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = undici.fetch as unknown as typeof globalThis.fetch;
    try {
      handle = start({ serviceName: "test", extraHosts: [hostOf()], quiet: true });
      await globalThis.fetch(`http://${hostOf()}/v1/chat/completions`, { method: "POST" });
      await new Promise((r) => setTimeout(r, 20));
      const report = handle.report();
      expect(report.totals.calls).toBe(1);
    } finally {
      handle?.stop();
      handle = null;
      globalThis.fetch = original;
    }
  });
});
