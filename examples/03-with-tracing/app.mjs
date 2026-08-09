// The full picture: real OpenTelemetry tracing is set up, but only some
// calls are instrumented, which is exactly how production drifts. The
// exit summary shows all three voices at once:
//
//   - an endpoint where every call was captured
//   - a mixed endpoint, reported softly with both possible causes
//   - an endpoint with no coverage at all, reported plainly
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { trace } from "@opentelemetry/api";
import { start } from "../../dist/index.js";
import { startMockProvider, MOCK_HOST } from "../mock-provider.mjs";

const provider = new NodeTracerProvider();
provider.register({ contextManager: new AsyncLocalStorageContextManager().enable() });
const tracer = trace.getTracer("example-app");

const close = await startMockProvider();
start({ serviceName: "tracing-example", extraHosts: [MOCK_HOST] });

// Instrumented calls: what your SDK wrapper normally does.
async function instrumentedChat() {
  await tracer.startActiveSpan("chat gpt-4o", async (span) => {
    span.setAttribute("gen_ai.system", "openai");
    span.setAttribute("gen_ai.request.model", "gpt-4o");
    await fetch(`http://${MOCK_HOST}/v1/chat/completions`, { method: "POST", body: "{}" });
    span.end();
  });
}

// The raw call somebody wrote because it was quicker.
async function quickHack() {
  await fetch(`http://${MOCK_HOST}/v1/chat/completions`, { method: "POST", body: "{}" });
}

// A whole endpoint nobody ever instrumented.
async function batchEmbeddings() {
  await fetch(`http://${MOCK_HOST}/v1/embeddings`, { method: "POST", body: "{}" });
}

for (let i = 0; i < 6; i += 1) await instrumentedChat();
await quickHack();
for (let i = 0; i < 4; i += 1) await batchEmbeddings();

await close();
await provider.shutdown();
