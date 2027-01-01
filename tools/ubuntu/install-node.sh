#!/usr/bin/env bash
# Private, checksum-verified Node for FarmJob. Does not change PATH or any system file.
set -euo pipefail
umask 077
version=v26.15.1 cache=/home/hoanguyen/QuanLyPort/FarmJob/.farmjob/cache
sha=382e7f8a496c242fcfa2063d23d7904cb5b0629a6cb059e26548f047511e41ae
[[ -d $cache && ! -L $cache && -O $cache ]] || { echo "Run init-layout.sh first" >&2; exit 1; }
if [[ -e $cache/node || -L $cache/node ]]; then
  [[ $("$cache/node/bin/node" --version 2>/dev/null) == "$version" ]] || { echo "$cache/node exists but is not a working Node $version. Check it and move it away first." >&2; exit 1; }
  echo "already installed: $version"; exit 0
fi
file=node-$version-linux-x64.tar.xz part=$(mktemp "$cache/.node-XXXXXX") dir=$(mktemp -d "$cache/.node-XXXXXX")
trap 'rm -f -- "$part"; rmdir -- "$dir" 2>/dev/null || true' EXIT
curl -fsS -o "$part" "https://nodejs.org/dist/$version/$file"
echo "$sha  $part" | sha256sum -c --quiet -
tar -xJf "$part" -C "$dir" --strip-components=1
mv -T -- "$dir" "$cache/node"
"$cache/node/bin/node" --version
