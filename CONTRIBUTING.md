# Contributing

Thanks for looking under the hood. This is a small, deliberately auditable
codebase; the whole thing reads in one sitting, and it should stay that way.

## Development setup

```bash
npm install
npm run build      # tsup: ESM + CJS + types into dist/
npm test           # builds, then runs the full vitest suite
npm run typecheck  # strict TypeScript, no emit
npm run bench      # overhead benchmark against the 50 microsecond budget
```

Node 18.19 or newer. The test suite spins up local HTTP servers and spawns
subprocesses; it needs no network access and no API keys.

## Layout

```
src/
  registry.ts       endpoint registry and path normalisation
  observe.ts        the hot path: classify, coverage, count
  otel.ts           optional OTel integration and the coverage check
  internals.ts      the suppression store and the ALS smoke test
  patches/          fetch, node:http, npm undici
  start.ts          wiring, modes, exit reporting
  report.ts         the tiered summary
  doctor.ts         self-diagnosis
  cli.ts            doctor, hosts, report
test/               unit, integration, subprocess and bundled fixtures
examples/           three runnable examples against a local mock provider
scripts/            benchmark and publish tooling
```

## The rules that are not up for debate

These come from SPEC.md and they are what makes the number trustworthy:

- The sentinel never breaks the host application. Every patch site is
  guarded, and repeated internal errors disable the sentinel, not the app.
- Nothing leaves the process. No telemetry, no version checks, ever.
- No content is recorded. Hosts, normalised paths, counters, nothing else.
- Never report `ambiguous` as `uncaptured`. A false accusation of missing
  coverage is worse than no answer.
- When coverage cannot be trusted, withdraw the claim (count-only mode)
  rather than print a confident wrong number.
- Requests are never modified. No injected headers, no rewritten options.

If a change needs to bend one of these, it is a different tool.

## Adding a provider

Most contributions are this one. Edit `src/registry.ts`:

- Add the provider name and its API hosts. Wildcards are supported
  (`*.openai.azure.com`).
- If the provider uses a path shape the registry does not know yet, add it
  to the path list, and keep it tight: a loose pattern counts unrelated
  traffic, which poisons the number.
- Add a case to `test/registry.test.ts` proving the match.

If you found the gap because the report said `unknown provider`, paste that
report line into the PR description; it is the best possible evidence.

## CI

GitHub Actions runs on every push to main and every pull request
(`.github/workflows/ci.yml`):

- **test**: typecheck plus the full suite on Node 18.19, 20, 22 and 24.
- **bench**: the overhead benchmark; it fails the build if per-call
  overhead exceeds the 50 microsecond budget from the spec.
- **package**: builds the publishable tarball with
  `scripts/build-publish.sh`, so a broken publish is caught before a
  release, not during one.

All three must be green before merging.

## Releasing

Releases are manual and deliberate:

```bash
sh scripts/build-publish.sh   # tests, builds, assembles publish/
cd publish && npm publish --access public
```

`publish/` is gitignored and contains exactly what ships: `dist/`, the
README, the LICENSE and a package.json stripped of everything only a
developer needs. Bump the version in `package.json` and in
`src/start.ts` (VERSION) before building.
