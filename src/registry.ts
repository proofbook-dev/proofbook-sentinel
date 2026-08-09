/**
 * The endpoint registry: which hosts are model providers, and which
 * path shapes are model API calls. Host alone is not enough, because
 * several providers serve a website from the same domain, and path
 * alone is not enough, because /v1/embeddings exists in plenty of
 * non-LLM APIs. A call is counted when both match, or when a known
 * LLM path shape appears on an unrecognised host, which is counted as
 * unknown_provider and named in the report so the registry can grow.
 */

interface ProviderEntry {
  name: string;
  hosts: string[];
}

const PROVIDERS: ProviderEntry[] = [
  { name: "openai", hosts: ["api.openai.com"] },
  { name: "anthropic", hosts: ["api.anthropic.com"] },
  { name: "openrouter", hosts: ["openrouter.ai"] },
  { name: "deepseek", hosts: ["api.deepseek.com"] },
  { name: "mistral", hosts: ["api.mistral.ai"] },
  { name: "cohere", hosts: ["api.cohere.com", "api.cohere.ai"] },
  {
    name: "google",
    hosts: ["generativelanguage.googleapis.com", "*-aiplatform.googleapis.com"],
  },
  { name: "azure-openai", hosts: ["*.openai.azure.com"] },
  { name: "aws-bedrock", hosts: ["bedrock-runtime.*.amazonaws.com"] },
  { name: "groq", hosts: ["api.groq.com"] },
  { name: "together", hosts: ["api.together.xyz"] },
  { name: "fireworks", hosts: ["api.fireworks.ai"] },
  { name: "xai", hosts: ["api.x.ai"] },
  { name: "perplexity", hosts: ["api.perplexity.ai"] },
  { name: "voyage", hosts: ["api.voyageai.com"] },
];

/**
 * Path shapes that identify a model API call. Kept deliberately tight:
 * a miss here undercounts, which is recoverable; a loose pattern counts
 * unrelated traffic, which poisons the number.
 */
const LLM_PATHS: RegExp[] = [
  /\/v\d+\/chat\/completions$/,
  /\/v\d+\/messages$/,
  /\/v\d+\/responses$/,
  /\/v\d+\/completions$/,
  /\/v\d+\/embeddings$/,
  /\/v\d+\/embed$/,
  /\/v\d+\/rerank$/,
  /\/converse(?:-stream)?$/,
  /\/invoke(?:-with-response-stream)?$/,
  /:(?:stream)?generatecontent$/i,
  // Self-hosted shapes: Ollama and friends.
  /\/api\/chat$/,
  /\/api\/generate$/,
  /\/api\/embeddings$/,
];

const exactHosts = new Map<string, string>();
const wildcardHosts: Array<{ pattern: RegExp; name: string }> = [];

for (const provider of PROVIDERS) {
  for (const host of provider.hosts) {
    if (host.includes("*")) {
      const source = host
        .split("*")
        .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join("[a-z0-9.-]+");
      wildcardHosts.push({ pattern: new RegExp(`^${source}$`, "i"), name: provider.name });
    } else {
      exactHosts.set(host.toLowerCase(), provider.name);
    }
  }
}

let extraHostSet = new Set<string>();

export function setExtraHosts(hosts: string[]): void {
  extraHostSet = new Set(
    hosts.map((h) => h.trim().toLowerCase()).filter((h) => h.length > 0),
  );
}

export function knownProviders(): Array<{ name: string; hosts: string[] }> {
  return PROVIDERS.map((p) => ({ name: p.name, hosts: [...p.hosts] }));
}

export function llmPathPatterns(): RegExp[] {
  return [...LLM_PATHS];
}

function matchProvider(host: string): string | null {
  const exact = exactHosts.get(host);
  if (exact) return exact;
  for (const w of wildcardHosts) {
    if (w.pattern.test(host)) return w.name;
  }
  return null;
}

function isLlmPath(path: string): boolean {
  for (const p of LLM_PATHS) {
    if (p.test(path)) return true;
  }
  return false;
}

export interface Classification {
  provider: string;
  knownProvider: boolean;
}

/**
 * Decide whether a request is a model API call.
 *
 * Known provider host and LLM path        counted, named provider
 * extraHosts host and LLM path            counted, provider "custom"
 * Unknown host but LLM path shape         counted as unknown_provider
 * Anything else                           not counted
 */
export function classify(hostWithPort: string, path: string): Classification | null {
  const host = hostWithPort.toLowerCase();
  const bareHost = host.replace(/:\d+$/, "");
  const pathLower = path.toLowerCase();
  if (!isLlmPath(pathLower)) return null;

  const provider = matchProvider(bareHost);
  if (provider) return { provider, knownProvider: true };
  if (extraHostSet.has(host) || extraHostSet.has(bareHost)) {
    return { provider: "custom", knownProvider: true };
  }
  return { provider: "unknown_provider", knownProvider: false };
}

/**
 * Strip identifiers so aggregation keys never carry anything unique.
 * Query strings are dropped entirely and never inspected.
 */
export function normalizePath(rawPath: string): string {
  const path = rawPath.split("?")[0]!.split("#")[0]!;
  const segments = path.split("/").map((segment) => {
    if (segment.length === 0) return segment;
    // Keep Google-style :generateContent verbs intact.
    const verbIndex = segment.indexOf(":");
    const core = verbIndex === -1 ? segment : segment.slice(0, verbIndex);
    const verb = verbIndex === -1 ? "" : segment.slice(verbIndex);
    if (
      /^\d+$/.test(core) ||
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(core) ||
      /^[a-z]+[_-][A-Za-z0-9_-]{8,}$/.test(core) ||
      /^[0-9a-f]{16,}$/i.test(core)
    ) {
      return `:id${verb}`;
    }
    return segment;
  });
  return segments.join("/");
}
