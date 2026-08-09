// An application that knows nothing about the sentinel. It just makes
// what look like model API calls. The sentinel is attached entirely
// from the outside by run.sh, through NODE_OPTIONS.
import { startMockProvider, MOCK_HOST } from "../mock-provider.mjs";

const close = await startMockProvider();

for (let i = 0; i < 8; i += 1) {
  await fetch(`http://${MOCK_HOST}/v1/chat/completions`, {
    method: "POST",
    body: JSON.stringify({ messages: [{ role: "user", content: "hello" }] }),
  });
}
await fetch(`http://${MOCK_HOST}/v1/embeddings`, {
  method: "POST",
  body: JSON.stringify({ input: "hello" }),
});
await fetch(`http://${MOCK_HOST}/healthz`); // not a model call, not counted

console.log("app: done, 9 model calls made");
await close();
