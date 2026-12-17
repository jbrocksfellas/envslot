#!/bin/sh
# Install the envslot CLI from GitHub Releases on Linux or macOS.
#   curl -fsSL https://raw.githubusercontent.com/jbrocksfellas/envslot/main/scripts/install.sh | sh
# ENVSLOT_VERSION=v0.2.0 picks a version, ENVSLOT_INSTALL_DIR=/somewhere picks the directory.
set -eu

REPO=jbrocksfellas/envslot

fail() { echo "envslot: $*" >&2; exit 1; }

case $(uname -s) in
  Linux) os=linux ;;
  Darwin) os=darwin ;;
  *) fail "unsupported OS $(uname -s); on Windows use install.ps1" ;;
esac

case $(uname -m) in
  x86_64 | amd64) arch=amd64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) fail "unsupported CPU $(uname -m)" ;;
esac

command -v curl >/dev/null || fail "curl is required"

tag=${ENVSLOT_VERSION:-}
if [ -z "$tag" ]; then
  tag=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/$REPO/releases/latest")
  tag=${tag##*/}
  [ "$tag" != latest ] || fail "no release found"
fi
case $tag in v*) ;; *) tag=v$tag ;; esac
version=${tag#v}

archive="envslot_${version}_${os}_${arch}.tar.gz"
base="https://github.com/$REPO/releases/download/$tag"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

echo "Downloading envslot $version for $os/$arch"
curl -fsSL -o "$tmp/$archive" "$base/$archive" || fail "couldn't download $base/$archive"
curl -fsSL -o "$tmp/checksums.txt" "$base/checksums.txt" || fail "couldn't download checksums.txt"

expected=$(awk -v f="$archive" '$2 == f { print $1 }' "$tmp/checksums.txt")
[ -n "$expected" ] || fail "$archive is missing from checksums.txt"
if command -v sha256sum >/dev/null; then
  actual=$(sha256sum "$tmp/$archive" | awk '{ print $1 }')
else
  actual=$(shasum -a 256 "$tmp/$archive" | awk '{ print $1 }')
fi
[ "$expected" = "$actual" ] || fail "checksum mismatch for $archive"

tar -xzf "$tmp/$archive" -C "$tmp" envslot

dir=${ENVSLOT_INSTALL_DIR:-}
if [ -z "$dir" ]; then
  if [ -w /usr/local/bin ]; then dir=/usr/local/bin; else dir=$HOME/.local/bin; fi
fi
mkdir -p "$dir"
install -m 0755 "$tmp/envslot" "$dir/envslot"

echo "Installed $("$dir/envslot" --version) to $dir/envslot"
case ":$PATH:" in
  *":$dir:"*) ;;
  *) echo "Add $dir to your PATH to run envslot from anywhere." ;;
esac
