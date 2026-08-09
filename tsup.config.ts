import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    register: "src/register.ts",
    cli: "src/cli.ts",
  },
  format: ["esm", "cjs"],
  dts: { entry: { index: "src/index.ts" } },
  splitting: false,
  sourcemap: false,
  clean: true,
  target: "node18",
  // Shim import.meta.url in the CJS build so createRequire works for
  // require() consumers too.
  shims: true,
});
