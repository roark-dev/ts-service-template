#!/usr/bin/env bash
set -eo pipefail
cd "$(dirname "$0")/.."
umask 077
# Never send the DNS token to a package manager or subprocess that selects Node.
token=${CF_API_TOKEN:-}
unset CF_API_TOKEN
supported_node() {
  node -e 'const [major, minor, patch] = process.versions.node.split(".").map(Number)
    process.exit(major === 22 && (minor > 22 || (minor === 22 && patch >= 2)) ? 0 : 1)' 2>/dev/null
}
if ! supported_node; then
  if [[ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]]; then
    source "${NVM_DIR:-$HOME/.nvm}/nvm.sh" --no-use
    nvm use 22 --silent || true
  fi
  if ! supported_node && [[ -n "${NODE22_BIN:-}" ]]; then
    export PATH="$NODE22_BIN:$PATH"
  fi
  if ! supported_node; then
    # Use an exact version from npm without modifying the project install.
    runtime=$(npm exec --yes --package=node@22.24.0 -- node -p 'process.execPath') || {
      echo 'Install Node 22.22.2 or later in the 22 series before rehearsing.' >&2
      exit 1
    }
    export PATH="$(dirname "$runtime"):$PATH"
    supported_node || exit 1
  fi
fi
export CF_API_TOKEN="$token"
exec node scripts/rehearse-aws.mjs "$@"
