import { observe, observeStatus, observeFailure } from "../observe.js";
import { runCounted } from "../internals.js";
import { isDisabled, noteError } from "../safety.js";
import { looksLikeRuntimeFetch } from "../fetch-origin.js";

/**
 * The outermost layer. Counts every call that goes through
 * globalThis.fetch, whatever fetch currently is: the native one, a
 * polyfill, or another library's wrapper. The original call then runs
 * inside the suppression store so that a polyfill built on node:http
 * or npm undici is not counted a second time by the lower layers.
 */

export interface FetchPatchInfo {
  applied: boolean;
  nativeFetch: boolean;
  priorWrap: boolean;
  restore: () => void;
}

function urlOf(input: unknown): URL | null {
  try {
    if (typeof input === "string") return new URL(input);
    if (input instanceof URL) return input;
    if (input && typeof (input as { url?: unknown }).url === "string") {
      return new URL((input as { url: string }).url);
    }
  } catch {
    /* relative URLs and exotica are not model API calls */
  }
  return null;
}

export function patchFetch(): FetchPatchInfo {
  const original = globalThis.fetch;
  if (typeof original !== "function") {
    return { applied: false, nativeFetch: false, priorWrap: false, restore: () => {} };
  }
  const nativeFetch = looksLikeRuntimeFetch(original);

  const wrapped = function fetch(
    this: unknown,
    input: Parameters<typeof globalThis.fetch>[0],
    init?: Parameters<typeof globalThis.fetch>[1],
  ): ReturnType<typeof globalThis.fetch> {
    let observed = null;
    if (!isDisabled()) {
      try {
        const url = urlOf(input);
        observed = url ? observe(url.host, url.pathname) : null;
      } catch (err) {
        noteError(err);
      }
    }
    const promise = runCounted(() => original.call(this ?? globalThis, input, init));
    if (observed) {
      promise.then(
        (res) => observeStatus(observed, res.status),
        () => observeFailure(observed),
      );
    }
    return promise;
  };

  globalThis.fetch = wrapped as typeof globalThis.fetch;

  return {
    applied: true,
    nativeFetch,
    priorWrap: !nativeFetch,
    restore: () => {
      if (globalThis.fetch === wrapped) globalThis.fetch = original;
    },
  };
}
