/**
 * The sentinel must never break the application. Every patch site runs
 * through guard(), which swallows errors, and after maxErrors internal
 * failures the sentinel disables itself entirely and prints one warning.
 */

let errors = 0;
let limit = 10;
let disabled = false;

export function configureSafety(maxErrors: number): void {
  limit = maxErrors;
  errors = 0;
  disabled = false;
}

export function isDisabled(): boolean {
  return disabled;
}

export function noteError(err: unknown): void {
  errors += 1;
  if (errors >= limit && !disabled) {
    disabled = true;
    try {
      process.stderr.write(
        `proofbook-sentinel: disabled itself after ${errors} internal errors; ` +
          `the application is unaffected. Last error: ${String(err)}\n`,
      );
    } catch {
      /* even the warning must never throw */
    }
  }
}

/** Run fn; if it throws, count the error and return fallback. */
export function guard<T>(fn: () => T, fallback: T): T {
  if (disabled) return fallback;
  try {
    return fn();
  } catch (err) {
    noteError(err);
    return fallback;
  }
}
