#!/bin/sh
# Build the publishable npm package into publish/ (bin: proofbook-sentinel).
# Runs the full test suite first; a package that does not pass its own
# tests does not get a tarball.
set -e
cd "$(dirname "$0")/.."

npm test

rm -rf publish && mkdir -p publish
cp -R dist publish/dist
cp README.md LICENSE publish/

# The published package.json is the repo one minus everything only a
# developer needs: scripts, devDependencies and config.
node -e '
const fs = require("node:fs");
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
delete pkg.scripts;
delete pkg.devDependencies;
fs.writeFileSync("publish/package.json", JSON.stringify(pkg, null, 2) + "\n");
'

chmod +x publish/dist/cli.js
echo ""
echo "publish/ ready. Contents:"
(cd publish && npm pack --dry-run 2>&1 | sed "s/^npm notice //" | grep -v "^$")
echo ""
echo "To publish:  cd publish && npm publish --access public"
