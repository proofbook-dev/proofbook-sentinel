# Examples

Every example is self-contained: it starts a local mock model provider on
port 8123, makes calls against it, and exits so you can see the sentinel's
summary. No API keys, nothing leaves your machine.

Build the package once first:

```bash
npm install
npm run build
```

Then run any example from the repository root:

```bash
sh examples/01-zero-code/run.sh
node examples/02-programmatic/app.mjs
node examples/03-with-tracing/app.mjs
```

What each one shows:

- `01-zero-code` attaches the sentinel with NODE_OPTIONS only, the way you
  would in Docker or Kubernetes. The application file contains no sentinel
  code at all.
- `02-programmatic` uses `start()` in code, writes the JSON report to a
  file, and reads the live report object before exit.
- `03-with-tracing` sets up real OpenTelemetry tracing and instruments only
  some of the calls, so the summary shows a captured endpoint, a mixed
  endpoint reported in the soft voice, and an uncovered endpoint reported
  in the confident one. This is the whole tool in one screen of output.
