import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build } from "esbuild";
import type { SentinelReport } from "../src/types.js";

const exec = promisify(execFile);
const registerUrl = pathToFileURL(resolve("dist/register.js")).href;

let server: Server;
let port: number;
let dir: string;

const FIXTURE = `
const host = process.env.TARGET_HOST;
await fetch("http://" + host + "/v1/chat/completions", { method: "POST", body: "{}" });
await fetch("http://" + host + "/v1/chat/completions", { method: "POST", body: "{}" });
await fetch("http://" + host + "/v1/embeddings", { method: "POST", body: "{}" });
await fetch("http://" + host + "/healthz");
`;

beforeAll(async () => {
  server = createServer((req, res) => {
    res.statusCode = 200;
    res.end("{}");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  port = (server.address() as { port: number }).port;
  dir = mkdtempSync(join(tmpdir(), "sentinel-test-"));
});

afterAll(async () => {
  await new Promise((r) => server.close(r));
});

async function runFixture(entry: string, jsonPath: string): Promise<{ stderr: string }> {
  const { stderr } = await exec(
    process.execPath,
    ["--import", registerUrl, entry],
    {
      env: {
        ...process.env,
        TARGET_HOST: `127.0.0.1:${port}`,
        PROOFBOOK_SENTINEL_HOSTS: `127.0.0.1:${port}`,
        PROOFBOOK_SENTINEL_JSON: jsonPath,
        PROOFBOOK_SENTINEL_SERVICE: "fixture-app",
      },
    },
  );
  return { stderr };
}

describe("register via --import", () => {
  it("counts calls with zero code changes and writes the JSON report", async () => {
    const entry = join(dir, "app.mjs");
    const jsonPath = join(dir, "report.json");
    writeFileSync(entry, FIXTURE);

    const { stderr } = await runFixture(entry, jsonPath);
    const report = JSON.parse(readFileSync(jsonPath, "utf8")) as SentinelReport;

    expect(report.service).toBe("fixture-app");
    expect(report.totals.calls).toBe(3);
    expect(report.endpoints.map((e) => e.path).sort()).toEqual([
      "/v1/chat/completions",
      "/v1/embeddings",
    ]);
    expect(stderr).toContain("proofbook-sentinel");
    expect(stderr).toContain("3 calls");
  });

  it("still counts after the app is bundled, the case the tool exists for", async () => {
    // A tiny "sdk" module bundled into a single file, so any loader
    // hook based instrumentation would provably never fire.
    const sdkPath = join(dir, "sdk.mjs");
    writeFileSync(
      sdkPath,
      `export async function chat(host) {
         return fetch("http://" + host + "/v1/chat/completions", { method: "POST", body: "{}" });
       }`,
    );
    const appPath = join(dir, "bundled-src.mjs");
    writeFileSync(
      appPath,
      `import { chat } from "./sdk.mjs";
       await chat(process.env.TARGET_HOST);
       await chat(process.env.TARGET_HOST);`,
    );
    const bundlePath = join(dir, "bundle.mjs");
    await build({
      entryPoints: [appPath],
      bundle: true,
      platform: "node",
      format: "esm",
      outfile: bundlePath,
    });

    const jsonPath = join(dir, "bundled-report.json");
    await runFixture(bundlePath, jsonPath);
    const report = JSON.parse(readFileSync(jsonPath, "utf8")) as SentinelReport;

    expect(report.totals.calls).toBe(2);
    expect(report.endpoints[0]!.path).toBe("/v1/chat/completions");
  });

  it("stays quiet with PROOFBOOK_SENTINEL_QUIET=1", async () => {
    const entry = join(dir, "quiet.mjs");
    writeFileSync(entry, FIXTURE);
    const { stderr } = await exec(
      process.execPath,
      ["--import", registerUrl, entry],
      {
        env: {
          ...process.env,
          TARGET_HOST: `127.0.0.1:${port}`,
          PROOFBOOK_SENTINEL_HOSTS: `127.0.0.1:${port}`,
          PROOFBOOK_SENTINEL_QUIET: "1",
        },
      },
    );
    expect(stderr).not.toContain("proofbook-sentinel");
  });
});
