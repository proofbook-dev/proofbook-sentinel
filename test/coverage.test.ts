import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { context, trace } from "@opentelemetry/api";
import { coverageState, spanLooksGenAI } from "../src/otel.js";
import { asyncContextWorks } from "../src/internals.js";
import { contextPropagationWorks } from "../src/otel.js";

let provider: NodeTracerProvider;

beforeAll(() => {
  provider = new NodeTracerProvider();
  provider.register({ contextManager: new AsyncLocalStorageContextManager().enable() });
});

afterAll(async () => {
  await provider.shutdown();
});

describe("coverageState", () => {
  it("reports uncaptured when no span is active", () => {
    expect(coverageState()).toBe("uncaptured");
  });

  it("reports captured inside a span with gen_ai attributes", () => {
    const tracer = trace.getTracer("test");
    tracer.startActiveSpan("call model", (span) => {
      span.setAttribute("gen_ai.system", "openai");
      expect(coverageState()).toBe("captured");
      span.end();
    });
  });

  it("reports captured inside a span with an instrumentation-shaped name", () => {
    const tracer = trace.getTracer("test");
    tracer.startActiveSpan("chat gpt-4o", (span) => {
      expect(coverageState()).toBe("captured");
      span.end();
    });
  });

  it("reports ambiguous inside a non-GenAI span, never uncaptured", () => {
    const tracer = trace.getTracer("test");
    tracer.startActiveSpan("GET /checkout", (span) => {
      expect(coverageState()).toBe("ambiguous");
      span.end();
    });
  });

  it("survives the check running mid-await inside the span", async () => {
    const tracer = trace.getTracer("test");
    await tracer.startActiveSpan("chat claude-sonnet", async (span) => {
      await new Promise((r) => setTimeout(r, 0));
      expect(coverageState()).toBe("captured");
      span.end();
    });
  });
});

describe("spanLooksGenAI", () => {
  it("never throws on spans with unreadable internals", () => {
    expect(spanLooksGenAI(null)).toBe(false);
    expect(spanLooksGenAI({})).toBe(false);
    expect(
      spanLooksGenAI({
        get attributes(): never {
          throw new Error("vendor span");
        },
        name: "GET /x",
      }),
    ).toBe(false);
  });
});

describe("startup self-tests", () => {
  it("pass in a healthy runtime", async () => {
    expect(await asyncContextWorks()).toBe(true);
    expect(await contextPropagationWorks()).toBe(true);
  });
});
