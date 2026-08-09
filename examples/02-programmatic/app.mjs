// Programmatic use: start() in code, a JSON report on exit, and the
// live report object available at any time.
import { start } from "../../dist/index.js";
import { startMockProvider, MOCK_HOST } from "../mock-provider.mjs";

const close = await startMockProvider();

const sentinel = start({
  serviceName: "programmatic-example",
  extraHosts: [MOCK_HOST],
  outFile: "./sentinel.json",
});

for (let i = 0; i < 5; i += 1) {
  await fetch(`http://${MOCK_HOST}/v1/messages`, { method: "POST", body: "{}" });
}

const live = sentinel.report();
console.log(
  `live report: ${live.totals.calls} calls so far, mode ${live.mode}` +
    (live.modeReason ? ` (${live.modeReason})` : ""),
);
console.log("full JSON written to ./sentinel.json on exit");

await close();
