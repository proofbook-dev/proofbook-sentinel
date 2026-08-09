// Overhead benchmark: per-call cost of the sentinel on the fetch path.
// The budget is 50 microseconds per intercepted call; the hot path is
// one classification, one context read and one counter increment.
import { createServer } from "node:http";
import { once } from "node:events";
import { start } from "../dist/index.js";

const N = 5000;

const server = createServer((req, res) => {
  res.statusCode = 200;
  res.end("{}");
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const port = server.address().port;
const url = `http://127.0.0.1:${port}/v1/chat/completions`;

async function run(label) {
  // Warmup.
  for (let i = 0; i < 200; i += 1) await fetch(url, { method: "POST" });
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < N; i += 1) await fetch(url, { method: "POST" });
  const t1 = process.hrtime.bigint();
  const perCallUs = Number(t1 - t0) / 1000 / N;
  console.log(`${label.padEnd(18)}${perCallUs.toFixed(1)} us/call`);
  return perCallUs;
}

const baseline = await run("baseline");
const handle = start({ serviceName: "bench", extraHosts: [`127.0.0.1:${port}`], quiet: true });
const patched = await run("with sentinel");
const overhead = patched - baseline;
console.log(`overhead          ${overhead.toFixed(1)} us/call (budget: 50)`);
console.log(`calls counted     ${handle.report().totals.calls}`);
handle.stop();
server.close();
process.exit(overhead < 50 ? 0 : 1);
