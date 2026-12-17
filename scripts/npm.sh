#!/usr/bin/env bash
# Build the envslot npm packages into dist/npm, and publish them with --publish.
# Usage: scripts/npm.sh 0.1.0 [--publish]
set -euo pipefail

VERSION=${1:?usage: scripts/npm.sh <version> [--publish]}
VERSION=${VERSION#v}
PUBLISH=${2:-}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT=$ROOT/dist/npm

# Go GOOS/GOARCH -> npm os/cpu
TARGETS=(linux/amd64:linux/x64 linux/arm64:linux/arm64 darwin/amd64:darwin/x64 darwin/arm64:darwin/arm64 windows/amd64:win32/x64 windows/arm64:win32/arm64)

rm -rf "$OUT"
mkdir -p "$OUT"

for t in "${TARGETS[@]}"; do
  goos=${t%%/*}; rest=${t#*/}; goarch=${rest%%:*}; npm=${t#*:}; os=${npm%/*}; cpu=${npm#*/}
  dir=$OUT/$os-$cpu
  ext=""; [[ $goos == windows ]] && ext=.exe
  mkdir -p "$dir/bin"
  echo "building $os-$cpu"
  (cd "$ROOT/cli" && CGO_ENABLED=0 GOOS=$goos GOARCH=$goarch go build -trimpath -ldflags "-s -w -X main.version=$VERSION" -o "$dir/bin/envslot$ext" .)
  cp "$ROOT/LICENSE" "$dir/"
  node -e '
    const [dir, os, cpu, version] = process.argv.slice(1);
    const pkg = {
      name: `@envslot/${os}-${cpu}`,
      version,
      description: `The envslot CLI binary for ${os} ${cpu}. Install envslot instead.`,
      license: "MIT",
      repository: { type: "git", url: "git+https://github.com/jbrocksfellas/envslot.git" },
      os: [os],
      cpu: [cpu],
      files: ["bin"],
      preferUnplugged: true,
    };
    require("fs").writeFileSync(`${dir}/package.json`, JSON.stringify(pkg, null, 2) + "\n");
  ' "$dir" "$os" "$cpu" "$VERSION"
  printf '# @envslot/%s-%s\n\nThe envslot CLI binary for %s %s. Install [envslot](https://www.npmjs.com/package/envslot) instead.\n' "$os" "$cpu" "$os" "$cpu" > "$dir/README.md"
done

main=$OUT/envslot
cp -r "$ROOT/npm/envslot" "$main"
cp "$ROOT/LICENSE" "$main/"
node -e '
  const [main, version, ...dirs] = process.argv.slice(1);
  const pkg = {
    name: "envslot",
    version,
    description: "Sync .env files and other git-ignored secrets through your own server",
    keywords: ["env", "dotenv", "secrets", "cli", "mcp"],
    license: "MIT",
    homepage: "https://envslot.roamingdev.com",
    repository: { type: "git", url: "git+https://github.com/jbrocksfellas/envslot.git" },
    bin: { envslot: "bin/envslot.js" },
    files: ["bin"],
    engines: { node: ">=18" },
    optionalDependencies: Object.fromEntries(dirs.map((d) => [`@envslot/${d}`, version])),
  };
  require("fs").writeFileSync(`${main}/package.json`, JSON.stringify(pkg, null, 2) + "\n");
' "$main" "$VERSION" linux-x64 linux-arm64 darwin-x64 darwin-arm64 win32-x64 win32-arm64

if [[ $PUBLISH != --publish ]]; then
  echo "built $VERSION in $OUT; run with --publish to publish"
  exit 0
fi

TAG=latest
[[ $VERSION == *-* ]] && TAG=next

# Platform packages first, so envslot never points at versions that don't exist yet.
publish() {
  local name
  name=$(node -p "require('$1/package.json').name")
  if npm view "$name@$VERSION" version >/dev/null 2>&1; then
    echo "$name@$VERSION is already published"
    return
  fi
  (cd "$1" && npm publish --access public --tag "$TAG")
}
for dir in "$OUT"/*-*; do
  publish "$dir"
done
publish "$main"
