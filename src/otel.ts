import { createRequire } from "node:module";
import type { CoverageState } from "./types.js";

/**
 * Everything OTel is optional. If @opentelemetry/api is not installed
 * the sentinel still counts calls; it just cannot say anything about
 * coverage, and it says so instead of guessing.
 */

type OtelApi = typeof import("@opentelemetry/api");

let otel: OtelApi | null = null;
let loaded = false;

const requireFromHere = createRequire(import.meta.url);

export function loadOtel(): OtelApi | null {
  if (loaded) return otel;
  loaded = true;
  try {
    // Resolve from the application's dependency tree first, so the
    // sentinel sees the same api instance the app's tracing uses.
    const appRequire = createRequire(`${process.cwd()}/noop.js`);
    otel = appRequire("@opentelemetry/api") as OtelApi;
  } catch {
    try {
      otel = requireFromHere("@opentelemetry/api") as OtelApi;
    } catch {
      otel = null;
    }
  }
  return otel;
}

export function otelPresent(): boolean {
  return loadOtel() !== null;
}

/**
 * Verify that a span set active through context.with is visible across
 * an await boundary. If the app's context manager is missing or broken,
 * every call would read as uncaptured, which is exactly the false
 * accusation the sentinel must never make.
 */
export async function contextPropagationWorks(): Promise<boolean> {
  const api = loadOtel();
  if (!api) return false;
  try {
    const tracer = api.trace.getTracer("proofbook-sentinel-selftest");
    const span = tracer.startSpan("selftest");
    const ctx = api.trace.setSpan(api.context.active(), span);
    const seen = await api.context.with(ctx, async () => {
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
      const active = api.trace.getSpan(api.context.active());
      return active === span;
    });
    span.end();
    return seen;
  } catch {
    return false;
  }
}

const GENAI_NAME_PATTERNS: RegExp[] = [
  /^chat\b/i,
  /^text_completion\b/i,
  /^embeddings?\b/i,
  /^generate_content\b/i,
  /^execute_tool\b/i,
  /^invoke_agent\b/i,
  /chatcompletion/i,
  /\.(messages|completions|responses|embeddings)\.(create|stream|parse)/i,
  /\b(openai|anthropic|bedrock|gemini|mistral|cohere|groq)\b.*\b(chat|completion|generate|embed)/i,
];

/**
 * Decide whether an active span looks like LLM instrumentation.
 * span.attributes is an SDK implementation detail, not part of the API
 * contract, so it is feature-detected; when nothing is readable the
 * answer is "ambiguous", never a guess.
 */
export function spanLooksGenAI(span: unknown): boolean {
  const s = span as { name?: unknown; attributes?: unknown };
  try {
    const attrs = s.attributes;
    if (attrs && typeof attrs === "object") {
      for (const key of Object.keys(attrs as Record<string, unknown>)) {
        if (key.startsWith("gen_ai.") || key.startsWith("llm.")) return true;
      }
    }
    const name = typeof s.name === "string" ? s.name : "";
    if (name) {
      for (const p of GENAI_NAME_PATTERNS) {
        if (p.test(name)) return true;
      }
    }
  } catch {
    /* unreadable span internals resolve to ambiguous below */
  }
  return false;
}

/**
 * The per-call coverage check. Runs synchronously at the wrapper entry,
 * before any await, so it reads the caller's context directly instead
 * of depending on context surviving the HTTP client's internals.
 */
export function coverageState(): CoverageState {
  const api = loadOtel();
  if (!api) return "unknown";
  const span = api.trace.getActiveSpan();
  if (!span) return "uncaptured";
  const ctx = span.spanContext?.();
  if (!ctx || !ctx.traceId) return "uncaptured";
  return spanLooksGenAI(span) ? "captured" : "ambiguous";
}

/** Optional metric sink: one counter, no new plumbing. */
export function makeMetricRecorder(
  service: string,
): ((provider: string, state: CoverageState) => void) | null {
  const api = loadOtel();
  if (!api) return null;
  try {
    const meter = api.metrics.getMeter("proofbook-sentinel");
    const counter = meter.createCounter("proofbook.sentinel.calls", {
      description: "Outbound model API calls observed at the transport layer",
    });
    return (provider, state) => {
      counter.add(1, { provider, coverage_state: state, service });
    };
  } catch {
    return null;
  }
}
