import http from "node:http";
import https from "node:https";
import type { ClientRequest } from "node:http";
import { observe, observeStatus, observeFailure } from "../observe.js";
import { alreadyCounted } from "../internals.js";
import { isDisabled, noteError } from "../safety.js";

/**
 * The node:http and node:https layer: axios, got, node-fetch, older
 * SDKs and the AWS SDK for Bedrock. Disjoint from the undici world by
 * construction. The suppression flag covers the one overlap that
 * exists: a fetch polyfill implemented on top of node:http.
 *
 * http.get and http.request are both patched; a symbol on the returned
 * ClientRequest prevents a double count on Node versions where get
 * delegates to the exported request.
 */

const COUNTED = Symbol("proofbook-sentinel-counted");

export interface HttpPatchInfo {
  applied: boolean;
  restore: () => void;
}

type RequestArgs = [unknown, unknown?, unknown?];

function targetOf(defaultProtocol: string, args: RequestArgs): { host: string; path: string } | null {
  try {
    const [first, second] = args;
    let url: URL | null = null;
    let options: Record<string, unknown> | null = null;

    if (typeof first === "string") {
      url = new URL(first);
      if (second && typeof second === "object") options = second as Record<string, unknown>;
    } else if (first instanceof URL) {
      url = first;
      if (second && typeof second === "object") options = second as Record<string, unknown>;
    } else if (first && typeof first === "object") {
      options = first as Record<string, unknown>;
    }

    if (url) {
      return { host: url.host, path: url.pathname };
    }
    if (options) {
      const rawHost =
        (typeof options.hostname === "string" && options.hostname) ||
        (typeof options.host === "string" && options.host) ||
        null;
      if (!rawHost) return null;
      const port = typeof options.port === "number" || typeof options.port === "string"
        ? String(options.port)
        : null;
      const hasPort = /:\d+$/.test(rawHost);
      const defaultPort = defaultProtocol === "https:" ? "443" : "80";
      const host = hasPort || !port || port === defaultPort ? rawHost : `${rawHost}:${port}`;
      const rawPath = typeof options.path === "string" ? options.path : "/";
      return { host, path: rawPath.split("?")[0]! };
    }
  } catch {
    /* never throw from a measurement tool */
  }
  return null;
}

function wrapMethod(
  mod: typeof http | typeof https,
  method: "request" | "get",
  protocol: string,
): () => void {
  const original = mod[method] as (...args: RequestArgs) => ClientRequest;

  const wrapped = function (this: unknown, ...args: RequestArgs): ClientRequest {
    const req = original.apply(mod, args);
    if (isDisabled() || alreadyCounted() || (req as never as Record<symbol, unknown>)[COUNTED]) {
      return req;
    }
    try {
      (req as never as Record<symbol, unknown>)[COUNTED] = true;
      const target = targetOf(protocol, args);
      const observed = target ? observe(target.host, target.path) : null;
      if (observed) {
        // Only a response listener. An error listener would mark request
        // errors as handled and change how the application crashes,
        // which a measurement tool must never do. Failed requests at
        // this layer simply have no status recorded.
        req.on("response", (res) => observeStatus(observed, res.statusCode ?? 0));
      }
    } catch (err) {
      noteError(err);
    }
    return req;
  };

  (mod as unknown as Record<string, unknown>)[method] = wrapped;
  return () => {
    if ((mod as unknown as Record<string, unknown>)[method] === wrapped) {
      (mod as unknown as Record<string, unknown>)[method] = original;
    }
  };
}

export function patchHttp(): HttpPatchInfo {
  try {
    const restores = [
      wrapMethod(http, "request", "http:"),
      wrapMethod(http, "get", "http:"),
      wrapMethod(https, "request", "https:"),
      wrapMethod(https, "get", "https:"),
    ];
    return { applied: true, restore: () => restores.forEach((r) => r()) };
  } catch (err) {
    noteError(err);
    return { applied: false, restore: () => {} };
  }
}
