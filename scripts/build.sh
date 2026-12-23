#!/usr/bin/env bash
# Usage: COMMIT=<sha> VENCORD_REMOTE=<owner/repo> build.sh <vencord checkout> <output folder>
set -euo pipefail

vencord=$1
mkdir -p "$2"
out=$(cd "$2" && pwd)

: "${VENCORD_REMOTE:?}"
export VENCORD_REMOTE
export VENCORD_HASH=${COMMIT:0:7}

rm -rf "$vencord/src/userplugins"
cp -r plugins "$vencord/src/userplugins"

cd "$vencord"
pnpm install --frozen-lockfile
pnpm test:ts
pnpm build --standalone

# Never publish a build that lost the plugin or would update itself from somewhere else
for plugin in src/userplugins/*/; do
    name=$(sed -n 's/^    name: "\(.*\)",$/\1/p' "$plugin"/index.ts*)
    [[ -n $name ]]
    grep -q "$name" dist/renderer.js
    if [[ -f $plugin/native.ts ]]; then grep -q "$name" dist/patcher.js; fi
done
grep -q "\"$VENCORD_REMOTE\"" dist/patcher.js
grep -q "\"$VENCORD_HASH\"" dist/patcher.js
grep -q "^// Standalone: true" dist/patcher.js

for file in patcher.js preload.js renderer.js renderer.css; do
    [[ -s dist/$file ]]
    cp dist/"$file"* "$out/"
done
