#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { runDoctor, formatDoctor } from "./doctor.js";
import { knownProviders, llmPathPatterns } from "./registry.js";
import { formatSummary } from "./report.js";
import type { SentinelReport } from "./types.js";

const HELP = `
proofbook-sentinel

  Count every outbound LLM API call and report how many your tracing
  actually captured. Attach it to a process with:

    NODE_OPTIONS='--import proofbook-sentinel/register' node app.js

Commands

  doctor          what will be patched, what is already patched, whether
                  OTel and async context propagation are working
  hosts           the endpoint registry this build recognises
  report <file>   summarise a JSON report written by PROOFBOOK_SENTINEL_JSON
  help            this text
`;

async function main(): Promise<number> {
  const [command, arg] = process.argv.slice(2);

  switch (command) {
    case "doctor": {
      const result = await runDoctor();
      process.stdout.write(formatDoctor(result));
      return result.checks.some((c) => c.status === "fail") ? 1 : 0;
    }
    case "hosts": {
      const lines: string[] = ["", "Known providers", ""];
      for (const p of knownProviders()) {
        lines.push(`  ${p.name.padEnd(14)}${p.hosts.join(", ")}`);
      }
      lines.push("", "Model API path shapes", "");
      for (const pattern of llmPathPatterns()) {
        lines.push(`  ${pattern.source}`);
      }
      lines.push(
        "",
        "Self-hosted models and gateways: set PROOFBOOK_SENTINEL_HOSTS to a",
        "comma-separated list of hosts, with port if not the default.",
        "",
      );
      process.stdout.write(lines.join("\n"));
      return 0;
    }
    case "report": {
      if (!arg) {
        process.stderr.write("usage: proofbook-sentinel report <file.json>\n");
        return 1;
      }
      const report = JSON.parse(readFileSync(arg, "utf8")) as SentinelReport;
      process.stdout.write(formatSummary(report));
      return 0;
    }
    case "help":
    case undefined:
      process.stdout.write(HELP);
      return command ? 0 : 1;
    default:
      process.stderr.write(`unknown command: ${command}\n${HELP}`);
      return 1;
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    process.stderr.write(`${String(err)}\n`);
    process.exit(1);
  },
);
