#!/bin/sh
# Starts the dashboard on macOS and Linux. The first time, it gets Node.js (if this computer has
# none, a private copy inside this folder) and the few libraries the dashboard uses.
set -eu
cd "$(dirname "$0")"
NODE_VERSION=v26.15.1

major() { "$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
if [ -x data/node/bin/node ]; then PATH="$PWD/data/node/bin:$PATH"; fi
if ! command -v node >/dev/null 2>&1 || [ "$(major node)" -lt 22 ]; then
  case "$(uname -s)" in Darwin) os=darwin ;; Linux) os=linux ;; *) echo "On Windows, use start.cmd"; exit 1 ;; esac
  case "$(uname -m)" in arm64|aarch64) arch=arm64 ;; x86_64|amd64) arch=x64 ;; *) echo "Install Node.js 22 or newer from https://nodejs.org and run this again."; exit 1 ;; esac
  file="node-$NODE_VERSION-$os-$arch.tar.gz"; url="https://nodejs.org/dist/$NODE_VERSION"
  echo "Getting Node.js (one time, about 50 MB)"
  mkdir -p data/node
  curl -fL --progress-bar "$url/$file" -o "data/$file"
  want=$(curl -fsSL "$url/SHASUMS256.txt" | awk -v f="$file" '$2 == f { print $1 }')
  got=$( (sha256sum "data/$file" 2>/dev/null || shasum -a 256 "data/$file") | awk '{ print $1 }')
  if [ -z "$want" ] || [ "$want" != "$got" ]; then rm -f "data/$file"; echo "The Node.js download does not match its published checksum. Try again."; exit 1; fi
  tar -xzf "data/$file" -C data/node --strip-components 1
  rm -f "data/$file"
  PATH="$PWD/data/node/bin:$PATH"
fi
if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  echo "Getting the libraries (one time)"
  npm ci --omit=dev --no-fund --no-audit --loglevel=error
fi
if [ "${1:-}" = "--no-open" ]; then exec node src/server.js; fi
exec node src/server.js --open
