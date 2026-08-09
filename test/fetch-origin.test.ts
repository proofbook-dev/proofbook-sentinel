import { describe, expect, it } from "vitest";
import { looksLikeRuntimeFetch } from "../src/fetch-origin.js";

describe("looksLikeRuntimeFetch", () => {
  it("recognises the fetch this runtime ships", () => {
    expect(looksLikeRuntimeFetch(globalThis.fetch)).toBe(true);
  });

  it("rejects wrappers and polyfills", () => {
    const wrapper = (input: unknown, init?: unknown): unknown => globalThis.fetch(input as string, init as never);
    expect(looksLikeRuntimeFetch(wrapper)).toBe(false);
    const named = function fetch(): void {};
    expect(looksLikeRuntimeFetch(named)).toBe(false);
    expect(looksLikeRuntimeFetch(undefined)).toBe(false);
    expect(looksLikeRuntimeFetch({})).toBe(false);
  });
});
