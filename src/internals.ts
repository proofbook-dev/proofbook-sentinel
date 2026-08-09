import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The suppression flag that prevents double counting across patch
 * layers. The fetch wrapper counts a call, then runs the original fetch
 * inside this store; if the "fetch" turns out to be a polyfill built on
 * node:http or npm undici, the lower-layer patch sees the flag and
 * skips the count. When AsyncLocalStorage itself is broken the flag can
 * be lost, which is one of the reasons broken propagation drops the
 * sentinel into count-only mode with a disclosed caveat.
 *
 * This store is the sentinel's own and is never shared with OTel.
 */
const suppression = new AsyncLocalStorage<true>();

export function alreadyCounted(): boolean {
  return suppression.getStore() === true;
}

export function runCounted<T>(fn: () => T): T {
  return suppression.run(true, fn);
}

/**
 * Smoke-test AsyncLocalStorage through the async boundaries that break
 * in the wild: await, setTimeout, queueMicrotask and an event emitter
 * callback. Returns true when the value survives all of them.
 */
export async function asyncContextWorks(): Promise<boolean> {
  const als = new AsyncLocalStorage<number>();
  const { EventEmitter } = await import("node:events");
  try {
    return await als.run(42, async () => {
      if (als.getStore() !== 42) return false;
      await Promise.resolve();
      if (als.getStore() !== 42) return false;
      await new Promise((r) => setTimeout(r, 0));
      if (als.getStore() !== 42) return false;
      await new Promise<void>((r) => queueMicrotask(r));
      if (als.getStore() !== 42) return false;
      const emitter = new EventEmitter();
      const viaEmitter = new Promise<boolean>((resolve) => {
        emitter.on("check", () => resolve(als.getStore() === 42));
      });
      emitter.emit("check");
      return viaEmitter;
    });
  } catch {
    return false;
  }
}
