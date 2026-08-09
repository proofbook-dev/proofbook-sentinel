import { createRequire } from "node:module";
import { asyncContextWorks } from "./internals.js";
import { contextPropagationWorks, otelPresent } from "./otel.js";
import { knownProviders } from "./registry.js";
import { looksLikeRuntimeFetch } from "./fetch-origin.js";

/**
 * doctor answers "the number says zero and I don't believe it".
 * It reports what would be patched, what is already patched by someone
 * else, whether OTel is present, and whether context propagation
 * actually works, which decides full versus count-only mode.
 */

interface Check {
  label: string;
  status: "ok" | "warn" | "fail";
  detail: string;
}

export async function runDoctor(): Promise<{ checks: Check[]; mode: string }> {
  const checks: Check[] = [];

  const [major, minor] = process.versions.node.split(".").map(Number);
  const nodeOk = (major ?? 0) > 18 || ((major ?? 0) === 18 && (minor ?? 0) >= 19);
  checks.push({
    label: "node version",
    status: nodeOk ? "ok" : "fail",
    detail: `${process.versions.node}${nodeOk ? "" : " (18.19+ required)"}`,
  });

  const fetchNative = looksLikeRuntimeFetch(globalThis.fetch);
  checks.push({
    label: "globalThis.fetch",
    status: typeof globalThis.fetch === "function" ? "ok" : "warn",
    detail:
      typeof globalThis.fetch !== "function"
        ? "absent; fetch layer inactive"
        : fetchNative
          ? "the runtime's own; will be wrapped"
          : "already wrapped or replaced by another library; the sentinel patches on top",
  });

  let undiciDetail = "not resolvable from the application; layer inactive";
  let undiciStatus: Check["status"] = "warn";
  try {
    const appRequire = createRequire(`${process.cwd()}/noop.js`);
    const undici = appRequire("undici") as { getGlobalDispatcher?: () => { compose?: unknown } };
    const composable = typeof undici.getGlobalDispatcher?.().compose === "function";
    undiciDetail = composable
      ? "present; global dispatcher will carry an interceptor"
      : "present, but the dispatcher does not support compose; layer inactive";
    undiciStatus = composable ? "ok" : "warn";
  } catch {
    /* absence is fine; built-in fetch covers the modern path */
  }
  checks.push({ label: "npm undici", status: undiciStatus, detail: undiciDetail });

  checks.push({
    label: "node:http / node:https",
    status: "ok",
    detail: "request and get will be wrapped",
  });

  const hasOtel = otelPresent();
  checks.push({
    label: "@opentelemetry/api",
    status: hasOtel ? "ok" : "warn",
    detail: hasOtel
      ? "present; per-call coverage will be assessed"
      : "not installed; the sentinel will count calls with coverage unknown",
  });

  const alsOk = await asyncContextWorks();
  checks.push({
    label: "AsyncLocalStorage",
    status: alsOk ? "ok" : "fail",
    detail: alsOk
      ? "survives await, timers, microtasks and emitters"
      : "failed the smoke test; coverage would be wrong, so it will not be reported",
  });

  let ctxOk = false;
  if (hasOtel && alsOk) {
    ctxOk = await contextPropagationWorks();
    checks.push({
      label: "OTel context propagation",
      status: ctxOk ? "ok" : "warn",
      detail: ctxOk
        ? "an active span survives an await round-trip"
        : "no working context manager found; coverage would read as uncaptured, so it will not be reported",
    });
  }

  const bundled = typeof (globalThis as Record<string, unknown>).__webpack_require__ === "function";
  if (bundled) {
    checks.push({
      label: "bundler",
      status: "ok",
      detail:
        "webpack runtime detected. SDK-level tracing hooks are likely inactive " +
        "in this build; transport-level counting still works, which is the point",
    });
  }

  checks.push({
    label: "endpoint registry",
    status: "ok",
    detail: `${knownProviders().length} providers; extend with PROOFBOOK_SENTINEL_HOSTS`,
  });

  const mode = hasOtel && alsOk && ctxOk ? "full" : "count-only";
  return { checks, mode };
}

export function formatDoctor(result: { checks: Check[]; mode: string }): string {
  const lines: string[] = ["", "proofbook-sentinel doctor", ""];
  const width = Math.max(...result.checks.map((c) => c.label.length));
  for (const c of result.checks) {
    const mark = c.status === "ok" ? " ok " : c.status === "warn" ? "warn" : "FAIL";
    lines.push(`  [${mark}]  ${c.label.padEnd(width + 2)}${c.detail}`);
  }
  lines.push("");
  lines.push(
    result.mode === "full"
      ? "  Mode: full. Calls will be counted and coverage assessed per call."
      : "  Mode: count-only. Calls will be counted; coverage will be reported as unknown rather than risk a wrong number.",
  );
  lines.push("");
  return lines.join("\n");
}
