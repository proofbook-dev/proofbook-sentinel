import { createRequire } from "node:module";
import { observe } from "../observe.js";
import { alreadyCounted } from "../internals.js";
import { isDisabled, noteError } from "../safety.js";

/**
 * The npm undici layer: SDKs that import undici directly, or use its
 * fetch as a polyfill. This is a different module instance from the
 * undici built into Node, with its own global dispatcher, so there is
 * no overlap with the built-in fetch path. The one overlap that does
 * exist, undici.fetch assigned to globalThis.fetch, is handled by the
 * suppression flag set in the fetch wrapper.
 *
 * SDKs that construct their own Agent and pass it explicitly bypass
 * the global dispatcher and are not seen here. That undercounts, which
 * is the safe direction, and it is documented.
 */

export interface UndiciPatchInfo {
  applied: boolean;
  present: boolean;
  replaced: () => boolean;
  restore: () => void;
}

interface DispatchOpts {
  origin?: unknown;
  path?: unknown;
}

type DispatchFn = (opts: DispatchOpts, handler: unknown) => boolean;

export function patchUndici(): UndiciPatchInfo {
  const none: UndiciPatchInfo = {
    applied: false,
    present: false,
    replaced: () => false,
    restore: () => {},
  };
  let undici: {
    getGlobalDispatcher?: () => { compose?: (i: unknown) => unknown };
    setGlobalDispatcher?: (d: unknown) => void;
  };
  try {
    const appRequire = createRequire(`${process.cwd()}/noop.js`);
    undici = appRequire("undici");
  } catch {
    return none;
  }

  try {
    const { getGlobalDispatcher, setGlobalDispatcher } = undici;
    if (!getGlobalDispatcher || !setGlobalDispatcher) return { ...none, present: true };
    const base = getGlobalDispatcher();
    if (!base || typeof base.compose !== "function") return { ...none, present: true };

    const interceptor = (dispatch: DispatchFn): DispatchFn => {
      return function interceptedDispatch(opts, handler) {
        if (!isDisabled() && !alreadyCounted()) {
          try {
            const origin = typeof opts.origin === "string"
              ? new URL(opts.origin)
              : opts.origin instanceof URL
                ? opts.origin
                : null;
            const rawPath = typeof opts.path === "string" ? opts.path : null;
            if (origin && rawPath) {
              // Counts and coverage only at this layer. Observing the
              // response status would mean wrapping the caller's
              // handler, and v1 does not touch handlers.
              observe(origin.host, rawPath.split("?")[0]!);
            }
          } catch (err) {
            noteError(err);
          }
        }
        return dispatch(opts, handler);
      };
    };

    const composed = base.compose(interceptor);
    setGlobalDispatcher(composed);

    return {
      applied: true,
      present: true,
      replaced: () => {
        try {
          return getGlobalDispatcher() !== composed;
        } catch {
          return false;
        }
      },
      restore: () => {
        try {
          if (getGlobalDispatcher() === composed) setGlobalDispatcher(base);
        } catch {
          /* nothing to restore into */
        }
      },
    };
  } catch (err) {
    noteError(err);
    return { ...none, present: true };
  }
}
