#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
case "$(uname -s)" in
  Linux) data="${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode" ;;
  Darwin) data="$HOME/Library/Application Support/rune-opencode" ;;
  *) printf 'This installer supports Rune on Linux and macOS.\n' >&2; exit 1 ;;
esac

if ! PATH="$PATH:/opt/homebrew/bin:/usr/local/bin" node -e 'process.exit(+process.versions.node.split(".")[0] < 20 ? 1 : 0)' >/dev/null 2>&1; then
  printf 'Install Node.js 20 or newer for the Wavo helper.\n' >&2
  exit 1
fi
worker="$data/plugin-data/opencode-voice"
mkdir -p -- "$worker"
install -m 0644 "$root/rune/worker.cjs" "$worker/worker.cjs"
plugin="$data/plugins/opencode-voice"
mkdir -p -- "$plugin"
install -m 0644 "$root/rune/init.js" "$root/rune/plugin.toml" "$plugin/"
mkdir -p -- "$plugin/icons"
install -m 0644 "$root"/rune/icons/*.svg "$plugin/icons/"
printf 'Installed %s. Reopen Rune or reload it in Settings → Extensions → Plugins, then approve it.\n' "$plugin"
