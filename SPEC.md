# Package Spec: `proofbook-sentinel`

Version 2. Amends the original draft with the counting partition, the
async-context honesty ladder, tiered reporting and defensive span
inspection, all of which came out of design review before any code was
written.

**What it is:** a coverage meter for LLM API calls. It counts every outbound
request to a model provider and reports how many your tracing actually
captured.

**What it is not:** a proxy, a tracer, a guardrail, or a compliance tool. It
records no content and produces no evidence. It answers exactly one
question: how many calls is your instrumentation missing?

Ship this standalone, before and independent of the rest of Proofbook. It is
useful to people who will never buy the product, which is the point.

---

## 1. The problem

Semantic LLM instrumentation (OpenLLMetry, OpenInference, the OTel GenAI
packages) works by patching SDK methods. It only ever sees calls that went
through the method it patched. It misses:

- Services nobody instrumented
- Bundled apps (Webpack, esbuild, Rollup) where the ESM loader hook never fires
- Raw `fetch` calls someone wrote because it was quicker
- Providers added after instrumentation was set up

Every one of those produces a clean-looking trace with a hole in it and no
signal that the hole exists. The numerator (captured calls) and the assumed
denominator both come from the same blind mechanism. The sentinel measures
the denominator independently.

## 2. Activation

One package. Multiple entry points via `exports`. No separate "manual"
package.

Primary, zero code change:

```bash
NODE_OPTIONS='--import proofbook-sentinel/register' node app.js
node --import proofbook-sentinel/register app.js
node --require proofbook-sentinel/register app.cjs
```

Works in Docker, PM2, systemd, Kubernetes, most PaaS. Patching happens
synchronously at import so startup-time calls are counted.

Secondary, one import, for environments without NODE_OPTIONS:

```js
import 'proofbook-sentinel/register';
```

Tertiary, programmatic:

```js
import { start } from 'proofbook-sentinel';
const sentinel = start({ serviceName, extraHosts, outFile, quiet, metrics });
```

Why this works where SDK patching fails: the sentinel patches globals, not
module imports. No loader hooks, no import-in-the-middle, unaffected by
bundling, because the bundler bundles the application, not the runtime.

Ship ESM and CJS builds of every entry. CJS matters more than it should.

## 3. What it patches, and the counting partition

Three transport stacks exist in a Node process, and two of them are secretly
related:

- `globalThis.fetch` is implemented on Node's internal copy of undici.
- npm `undici` is a separate module instance with its own global
  dispatcher. `setGlobalDispatcher` from the npm package does not affect
  built-in fetch, and vice versa.
- `node:http` / `node:https` is fully independent. Nothing in the undici
  world routes through it.

Patches, each independent, failure of one never disables the others:

1. **`globalThis.fetch`**: wrapped whatever it currently is, the runtime's
   own, a polyfill, or another library's wrapper. Covers the OpenAI SDK v4+,
   the Anthropic SDK, the Vercel AI SDK, and anything modern.
2. **npm undici global dispatcher**: an interceptor composed onto it when
   the package is resolvable from the application. Covers SDKs importing
   undici directly.
3. **`node:http` / `node:https`**: `request` and `get` wrapped. Covers
   axios, got, node-fetch, older SDKs, the AWS SDK for Bedrock. A symbol on
   the returned ClientRequest prevents a double count on Node versions where
   `get` delegates to the exported `request`.

**The double-count rule.** The fetch wrapper counts the call, then runs the
original fetch inside a suppression store (the sentinel's own
AsyncLocalStorage, never shared with OTel). If the "fetch" turns out to be a
polyfill built on node:http or npm undici, the lower-layer patch sees the
flag and skips the count. Sentry-style wrappers around the runtime fetch are
therefore counted exactly once at the fetch layer, and node-fetch-style
polyfills are counted exactly once too. Built-in fetch and npm undici cannot
double count because they are separate instances by construction.

**Hard rules.** Never mark requests (no injected headers; it would break
request signing). Never unwrap another library's patch; patch on top and
record the fact. Never attach an `error` listener to a ClientRequest, since
that marks errors as handled and changes how the application crashes.

**Known undercounts, documented, never silently:** explicit undici Agents
passed by the caller bypass the global dispatcher; gRPC and HTTP2 traffic
(some Google Vertex SDKs) is not seen. Undercounting is the safe direction.

## 4. Endpoint detection

Host match plus path match. Host alone is insufficient, since providers
serve websites from the same domain; path alone is insufficient, since
`/v1/embeddings` exists in plenty of non-LLM APIs.

The registry ships in `src/registry.ts` with providers: OpenAI, Anthropic,
OpenRouter, DeepSeek, Mistral, Cohere, Google (generativelanguage and
`*-aiplatform`), Azure OpenAI (`*.openai.azure.com`), AWS Bedrock
(`bedrock-runtime.*`), Groq, Together, Fireworks, xAI, Perplexity, Voyage.

Path shapes: `/v*/chat/completions`, `/v*/messages`, `/v*/responses`,
`/v*/completions`, `/v*/embeddings`, `/v*/embed`, `/v*/rerank`,
`/converse`, `/converse-stream`, `/invoke`, `/invoke-with-response-stream`,
`:generateContent`, `:streamGenerateContent`, and the self-hosted shapes
`/api/chat`, `/api/generate`, `/api/embeddings`.

Self-hosted and gateway support via `extraHosts` config or
`PROOFBOOK_SENTINEL_HOSTS`, ports included. Without this the tool reports
false zeros for vLLM, Ollama, LiteLLM and TGI users and they will conclude
it is broken.

Unknown hosts: a request matching a known LLM path shape on an unrecognised
host is counted as `unknown_provider` and the host is named in the report.
That is how the registry grows, and it turns a miss into a contribution.

## 5. The coverage check

At the moment of an outbound call, synchronously at the wrapper entry and
before any await, ask whether a semantic span is active. The synchronous
placement is an invariant, not a style choice: it reads the caller's context
directly instead of depending on context surviving the HTTP client's
internal queuing.

Three per-call states, and the third is load-bearing:

- `captured`: active span with `gen_ai.*` or `llm.*` attributes or an
  instrumentation-shaped name.
- `uncaptured`: no active span at all.
- `ambiguous`: an active span that does not look like LLM instrumentation.
  Never reported as a confirmed miss.

"Captured" is an inference, not an observation of the exporter: it means
an LLM-shaped span was active in the calling context when the request
left. Instrumentation that creates spans without setting them active
(plain `startSpan`, no `context.with`) reads as uncaptured. Mainstream
GenAI instrumentations set spans active because nesting requires it, but
the README must state this limit plainly.

`spanLooksGenAI` is feature-detected. `span.attributes` is an SDK
implementation detail, not part of the API contract; vendor tracers wrap
spans differently. When internals are unreadable the answer is ambiguous,
never a guess, and never a throw. Several instrumentations set `gen_ai.*`
attributes at response time, after this check runs, so name patterns carry
real weight.

**The honesty ladder.** `@opentelemetry/api` is an optional peer dependency.
Startup self-tests pick one of two modes, and the mode only ever moves
downward:

1. `full`: OTel present, an AsyncLocalStorage smoke test passes (await,
   timer, microtask, emitter callback), and an OTel `context.with`
   round-trip survives an await. Per-call coverage is reported.
2. `count-only`: OTel absent, or either self-test fails. Calls are still
   counted; every coverage state is reported as `unknown` with the reason
   printed. When the sentinel knows its coverage signal is broken it
   withdraws the claim entirely rather than print a confident wrong number.

Raw states are recorded regardless and collapsed at report time, so a mode
downgrade that lands after startup still produces a correct report.

**Tiered reporting.** Per-call states are never surfaced raw. Endpoints
where zero calls were captured get the confident statement: nothing covers
this. Endpoints with a mix of captured and uncaptured calls get the soft
voice: uninstrumented code path or lost async context, run doctor. Lost
context cannot plausibly produce zero captures out of hundreds, and a raw
fetch next to an instrumented SDK produces the same mixed signature as a
DataLoader batch, so the sentinel does not pretend to know which it is.

## 6. What it records

Per call, in memory, aggregated. Never per-request rows.

```
{ host, normalizedPath, provider, knownProvider, coverage counters, status counters }
```

Never recorded, and this list belongs in the README: request bodies,
response bodies, prompts, completions, headers, API keys, query strings,
full URLs, model names from bodies, user identifiers, IP addresses, timings
that could fingerprint content.

Paths are normalised by stripping identifiers: numeric segments, UUIDs, long
hex, and prefixed ids (`msg_abc123`) become `:id`. Query strings are dropped
before any inspection. Google-style `:generateContent` verb suffixes are
preserved.

Nothing leaves the process. The sentinel makes no network calls of its own,
ever. No telemetry, no version check, no update ping. A tool whose pitch is
"measure what you are missing" cannot itself be phoning home, and someone
will check.

## 7. Output

On exit (`exit`, `SIGTERM`, `SIGINT`; signal handlers re-deliver default
behaviour only when the sentinel is the sole listener), a summary on
stderr in the tiered voice described above, including named unknown hosts
and any warnings (prior fetch wrap, dispatcher replaced, polyfill in
count-only mode).

Other sinks:

- `PROOFBOOK_SENTINEL_JSON=<path>` structured output written on exit
- OTel metrics, opt-in: `proofbook.sentinel.calls` counter with `provider`,
  `coverage_state` and `service` attributes
- `PROOFBOOK_SENTINEL_QUIET=1` suppresses the summary in CI
- An HTTP endpoint is out of scope for v1

CLI:

```
proofbook-sentinel doctor    what will be patched, what is already patched,
                             OTel presence, context propagation health, mode
proofbook-sentinel hosts     the endpoint registry
proofbook-sentinel report    summarise a JSON output file
```

`doctor` is the answer to "the number says zero and I don't believe it".

## 8. Non-functional requirements

- **Overhead**: under 50 microseconds per intercepted call. One
  classification, one context read, one counter increment on the hot path.
  A benchmark script enforces the budget.
- **Safety**: every patch site guarded; after 10 internal errors the
  sentinel disables itself entirely, prints one warning, and the app runs
  untouched. An app that crashes because of a measurement tool is
  unforgivable.
- **Zero runtime dependencies**. `@opentelemetry/api` optional peer,
  nothing else. Auditable in one sitting.
- **Bundle size**: under 30KB per entry.
- **Compatibility**: Node 18.19+, 20, 22, 24. ESM and CJS.

## 9. Testing

- Registry: provider matching, wildcards, unknown-provider path shapes,
  extraHosts with ports, path normalisation
- Coverage: captured via attributes, captured via name, ambiguous never
  reported as uncaptured, unreadable span internals never throw, self-tests
  pass in a healthy runtime
- Patches: fetch counted with status, http.request and http.get counted
  without double counting, non-model traffic untouched
- Double counting: a polyfilled fetch built on node:http counted exactly
  once; undici.fetch as the global fetch counted exactly once; a
  wrapper-over-runtime-fetch counted exactly once with the prior-wrap
  warning
- Safety: induced internal errors disable the sentinel and the application
  continues
- Subprocess: `--import` registration with zero code changes, JSON report
  written, quiet mode
- **Bundled fixture**: an esbuild-bundled app where loader hooks provably
  cannot fire, counted correctly. This is the case the tool exists for.
- Overhead benchmark with a hard threshold

## 10. Explicitly out of scope for v1

- Python. Separate package later, patching `httpx` and `requests` via
  `sitecustomize`. Do not attempt both at once.
- Content capture of any kind
- Blocking, rate limiting, retries, routing
- A hosted dashboard
- Cost calculation. Tempting, adjacent, and it would turn this into a
  different product competing with Helicone. Resist.
- gRPC/HTTP2 interception
- Cross-thread aggregation for worker_threads (each thread reports
  independently; `--import` propagates to workers)

## 11. Launch

`Show HN: Find out how many LLM calls your tracing is silently missing`

The README opens with the one-liner, the output sample, and the privacy
list. Not with an explanation of Proofbook. Proofbook is mentioned once, in
a short "why does this exist" section at the bottom. Anyone who runs this
and finds a gap has just discovered the exact problem the larger product
solves, and they discovered it themselves.

The first HN comment states the limits before anyone else finds them:
`ambiguous` exists and why, context propagation can break the number and
what the sentinel does when it detects that, the registry needs
contributions, gRPC is not seen, and Python is not done yet.
