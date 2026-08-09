// A local stand-in for a model provider, so the examples run without
// API keys and without a single byte leaving your machine.
import { createServer } from "node:http";
import { once } from "node:events";

export const MOCK_PORT = 8123;
export const MOCK_HOST = `127.0.0.1:${MOCK_PORT}`;

export async function startMockProvider() {
  const server = createServer((req, res) => {
    res.statusCode = 200;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { content: "ok" } }] }));
  });
  server.listen(MOCK_PORT, "127.0.0.1");
  await once(server, "listening");
  return () => new Promise((resolve) => server.close(resolve));
}
