/**
 * Deciding whether globalThis.fetch is still the one the runtime
 * shipped, or something a library put there. Node's built-in fetch is
 * implemented in JavaScript, so checking for "[native code]" is wrong;
 * instead recognise the shapes runtimes actually produce, and treat
 * anything else as replaced. The answer only feeds diagnostics and one
 * conservative warning, never the counting itself.
 */
export function looksLikeRuntimeFetch(fn: unknown): boolean {
  if (typeof fn !== "function") return false;
  try {
    if (fn.name !== "fetch") return false;
    const source = Function.prototype.toString.call(fn);
    if (source.includes("[native code]")) return true; // Deno, Workers, Bun
    // Node's lazy-loading bootstrap wrapper around undici fetch.
    if (source.includes("fetchImpl") || source.includes("lazy loading of undici")) return true;
    return false;
  } catch {
    return false;
  }
}
