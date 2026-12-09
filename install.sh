#!/usr/bin/env bash
# Installs OpencodeVoice: downloads Wavo and the speech models, then adds this
# folder to the global OpenCode configuration. Works on Linux (x86_64,
# aarch64) and Apple Silicon macOS. Run it from a clone:
#
#   ./install.sh                       # Russian and European models
#   ./install.sh --models all          # every model
#   ./install.sh --models english      # one model
#   ./install.sh --uninstall           # remove the plugin from the configuration
#
# Everything goes to ~/.local/share/opencode-voice (or --dir). Files already
# installed by RivPlayer (/usr/lib/rivplayer) or OpenChat are reused, not
# downloaded again. Every download is checked against a pinned SHA-256.
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
data=${XDG_DATA_HOME:-$HOME/.local/share}
default_target=$data/opencode-voice
target=${OPENCODE_VOICE_DIR:-$default_target}
config_dir=${XDG_CONFIG_HOME:-$HOME/.config}/opencode
models=russian,european
configure=1
uninstall=0
force=0

usage() {
    # The comment block at the top of this file, without the shebang.
    awk 'NR > 1 && !/^#/ { exit } NR > 1 { sub(/^# ?/, ""); print }' "$0"
    cat <<'EOF'

Options:
  --models LIST   russian, european, english or all, comma-separated (default: russian,european)
  --dir DIR       where to put wavo and the models (default: ~/.local/share/opencode-voice)
  --no-config     download only; do not touch the OpenCode configuration
  --force         download again even if a copy is already installed
  --uninstall     remove this plugin from the OpenCode configuration (downloads stay)
EOF
}

while (($#)); do
    case $1 in
        --models) models=${2:?--models needs a value}; shift 2 ;;
        --models=*) models=${1#*=}; shift ;;
        --dir) target=${2:?--dir needs a value}; shift 2 ;;
        --dir=*) target=${1#*=}; shift ;;
        --no-config) configure=0; shift ;;
        --force) force=1; shift ;;
        --uninstall) uninstall=1; shift ;;
        -h|--help) usage; exit 0 ;;
        *) printf 'Unknown option: %s\n\n' "$1" >&2; usage >&2; exit 2 ;;
    esac
done

say() { printf '\033[1m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[33mwarning:\033[0m %s\n' "$*" >&2; }
die() { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }

# --- OpenCode configuration -------------------------------------------------

# Adds or removes this folder in "plugins" of the global opencode.jsonc/json.
# The edit is textual, so comments and formatting stay; the result is parsed
# before it replaces the file, and the previous file is kept as *.bak.
edit_config() {
    local action=$1 file
    command -v python3 >/dev/null || {
        warn "python3 not found, so the configuration was not changed."
        printf 'Add this folder to "plugins" in %s/opencode.jsonc yourself:\n  "plugins": ["%s"]\n' "$config_dir" "$root"
        return
    }
    file=$config_dir/opencode.jsonc
    [[ -f $file || ! -f $config_dir/opencode.json ]] || file=$config_dir/opencode.json
    mkdir -p -- "$config_dir"
    python3 -I - "$action" "$file" "$root" "$custom_dir" <<'PY'
import json, os, re, shutil, sys

action, file, plugin, directory = sys.argv[1:5]

def strip(text):
    """JSONC to JSON: drop comments and trailing commas outside strings."""
    out, i, n = [], 0, len(text)
    while i < n:
        c = text[i]
        if c == '"':
            j = i + 1
            while j < n and text[j] != '"':
                j += 2 if text[j] == "\\" else 1
            out.append(text[i:j + 1]); i = j + 1
        elif text.startswith("//", i):
            while i < n and text[i] != "\n": i += 1
        elif text.startswith("/*", i):
            end = text.find("*/", i + 2); i = n if end < 0 else end + 2
        else:
            out.append(c); i += 1
    return re.sub(r",(\s*[}\]])", r"\1", "".join(out))

def entries(config):
    return [p if isinstance(p, str) else (p or {}).get("package") for p in config.get("plugins") or []]

text = open(file).read() if os.path.exists(file) else ""
config = json.loads(strip(text)) if text.strip() else {}
present = plugin in entries(config)

if action == "add":
    if present:
        print(f"Already in {file}"); sys.exit(0)
    # A download folder the plugin does not search by itself is passed in its options.
    item = json.dumps({"package": plugin, "options": {"directory": directory}} if directory else plugin)
    if not text.strip():
        text = '{\n  "$schema": "https://opencode.ai/config.json",\n  "plugins": [' + item + ']\n}\n'
    elif "plugins" in config:
        # Insert as the first item of the existing top-level array.
        match = re.search(r'"plugins"\s*:\s*\[', text)
        if not match: sys.exit(f"Could not find the plugins array in {file}")
        rest = strip(text[match.end():]).lstrip()
        # Keep the array's own layout: on separate lines, the new item takes the first line's indent.
        space = re.match(r"\s*", text[match.end():]).group()
        if rest.startswith("]"): text = text[:match.end()] + item + text[match.end():]
        elif "\n" in space: text = text[:match.end()] + space + item + "," + text[match.end():]
        else: text = text[:match.end()] + item + ", " + text[match.end():]
    else:
        brace = text.index("{") + 1
        rest = strip(text[brace:]).lstrip()
        text = text[:brace] + '\n  "plugins": [' + item + "]" + ("" if rest.startswith("}") else ",") + text[brace:]
else:
    if not present:
        print(f"Not in {file}"); sys.exit(0)
    # Rewrite only the plugins array, found by matching brackets outside strings and comments.
    match = re.search(r'"plugins"\s*:\s*\[', text)
    if not match: sys.exit(f"Could not find the plugins array in {file}")
    depth, i = 1, match.end()
    while depth:
        if text[i] == '"':
            i += 1
            while text[i] != '"': i += 2 if text[i] == "\\" else 1
        elif text.startswith("//", i): i = text.index("\n", i)
        elif text.startswith("/*", i): i = text.index("*/", i) + 1
        elif text[i] in "[{": depth += 1
        elif text[i] in "]}": depth -= 1
        i += 1
    keep = [p for p in config["plugins"] if (p if isinstance(p, str) else (p or {}).get("package")) != plugin]
    text = text[:match.end() - 1] + json.dumps(keep) + text[i:]

result = json.loads(strip(text))
if (plugin in entries(result)) != (action == "add"):
    sys.exit(f"Could not update {file}; it is unchanged.")
if os.path.exists(file): shutil.copy2(file, file + ".bak")
tmp = file + ".tmp"
open(tmp, "w").write(text); os.replace(tmp, file)
print(("Added to " if action == "add" else "Removed from ") + file)
PY
}

if ((uninstall)); then
    custom_dir=
    edit_config remove
    say "Restart OpenCode Desktop to unload the plugin. Downloaded files stay in $target."
    exit 0
fi

# --- Downloads --------------------------------------------------------------

for tool in curl tar; do command -v "$tool" >/dev/null || die "$tool is required."; done
if command -v sha256sum >/dev/null; then
    sha256() { sha256sum "$1" | cut -d' ' -f1; }
elif command -v shasum >/dev/null; then
    sha256() { shasum -a 256 "$1" | cut -d' ' -f1; }   # macOS
else
    die "sha256sum or shasum is required."
fi

# Wavo 0.6.0 release builds, with the SHA-256 GitHub publishes for each.
wavo_version=0.6.0
case $(uname -s)/$(uname -m) in
    Linux/x86_64)
        wavo_build=x86_64-unknown-linux-gnu wavo_hash=cbd0a93323bd389e328a19b00c5145fddcd5635e0ea4c3c56d4f157caef74f58 ;;
    Linux/aarch64|Linux/arm64)
        wavo_build=aarch64-unknown-linux-gnu wavo_hash=df27c56fe43a9857dd3668a1b4191c5d692448912c4e80a5303a254a9d576626 ;;
    Darwin/arm64)
        wavo_build=aarch64-apple-darwin wavo_hash=73bef04a24a7984a047146e01855429881c3dd1c70b11391f46cccdd69b9457a ;;
    Darwin/*) die "Wavo runs on Apple Silicon Macs only (no Intel build)." ;;
    *) die "Wavo has no build for $(uname -s) $(uname -m)." ;;
esac

if [[ $(uname -s) == Linux ]]; then
    command -v pw-record >/dev/null ||
        warn "pw-record (PipeWire) not found: the plugin will record in the OpenCode window instead."
    command -v setpriv >/dev/null ||
        warn "setpriv (util-linux) not found: a shell watchdog will stop the speech server with OpenCode."
else
    say "macOS: OpenCode will ask once for microphone access on the first dictation."
fi

# id  file  Hugging Face repository  revision  model SHA-256  LICENSE SHA-256  size
catalog="\
russian gigaam-v3-e2e-rnnt-Q8_0.gguf handy-computer/gigaam-v3-e2e-rnnt-gguf 3efd5b39882ceadca5570a8fb9fa1a2c801d6d6d 78d63b47723b7f8d78c6113a6ef983b5a86e2a86f6c273e1f5cb6967b1c4467a f00de6715714c7a63d08639cdbfaa40224eefc407302614bd19f1a8b98c875aa 0.27GB
european parakeet-ultra-Q8_0.gguf handy-computer/parakeet-ultra-gguf a1539be1b849ea7463b88343e5277b373d0c4ea9 007a59761e9258779f189df396b50d12b83bb5b79e66df4b955c230d2f2a0a59 9ba9550ad48438d0836ddab3da480b3b69ffa0aac7b7878b5a0039e7ab429411 0.74GB
english parakeet-tdt-0.6b-v2-Q8_0.gguf handy-computer/parakeet-tdt-0.6b-v2-gguf 58239cf6d0ecb0af921e7936c1e5e0a8dba91dbb f0d0e99cebb6d3b83f1f7069b82b5d3c2e39a54545b0da039cb4bafd9c4e5caa 9ba9550ad48438d0836ddab3da480b3b69ffa0aac7b7878b5a0039e7ab429411 0.73GB"

[[ $models == all ]] && models=russian,european,english
IFS=, read -ra wanted <<<"$models"
for id in "${wanted[@]}"; do
    grep -q "^$id " <<<"$catalog" || die "Unknown model: $id (use russian, european, english or all)"
done

# Where an existing copy may already be, as the plugin searches.
others=("$target" "/usr/lib/rivplayer" "$data/openchat-desktop/speech")

existing() {
    local name=$1 dir
    for dir in "${others[@]}"; do [[ -f $dir/$name ]] && { printf '%s\n' "$dir/$name"; return 0; }; done
    return 1
}

verified() { [[ -f $1 && $(sha256 "$1") == "$2" ]]; }

work=$(mktemp -d "${TMPDIR:-/tmp}/opencode-voice-install.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT

# Downloads URL into FILE in the target folder unless a verified copy is there.
fetch() {
    local url=$1 file=$2 hash=$3
    if verified "$target/$file" "$hash"; then return 0; fi
    curl --fail --location --retry 3 --progress-bar -o "$work/download" "$url"
    verified "$work/download" "$hash" || die "Checksum mismatch for $file; nothing was installed."
    mv -f -- "$work/download" "$target/$file"
}

mkdir -p -- "$target"

if ((!force)) && found=$(existing wavo); then
    say "Wavo: using $found"
else
    say "Downloading Wavo $wavo_version ($wavo_build)"
    archive=wavo-v$wavo_version-$wavo_build.tar.gz
    curl --fail --location --retry 3 --progress-bar -o "$work/$archive" \
        "https://github.com/vladkens/wavo/releases/download/v$wavo_version/$archive"
    verified "$work/$archive" "$wavo_hash" || die "Checksum mismatch for $archive; nothing was installed."
    tar -xzf "$work/$archive" -C "$work" wavo LICENSE
    install -m 755 "$work/wavo" "$target/wavo"
    install -m 644 "$work/LICENSE" "$target/wavo-LICENSE"
    # curl sets no quarantine flag, but clear one in case the folder was copied from a browser download.
    [[ $(uname -s) != Darwin ]] || xattr -d com.apple.quarantine "$target/wavo" 2>/dev/null || true
fi

for id in "${wanted[@]}"; do
    read -r _ file repo revision hash license_hash size < <(grep "^$id " <<<"$catalog")
    if ((!force)) && found=$(existing "$file"); then
        say "Model $id: using $found"
        continue
    fi
    say "Downloading model $id ($file, $size)"
    base=https://huggingface.co/$repo/resolve/$revision
    fetch "$base/$file" "$file" "$hash"
    fetch "$base/LICENSE" "${file%-Q8_0.gguf}-LICENSE" "$license_hash"
done

# --- Configuration ----------------------------------------------------------

[[ -f $root/dist/gui-experimental.cjs ]] || die "dist/gui-experimental.cjs is missing; run npm install && npm run build first."
custom_dir=
[[ $target == "$default_target" ]] || custom_dir=$target
if ((configure)); then
    say "Adding the plugin to OpenCode"
    edit_config add
fi

say "Done. Restart OpenCode Desktop, then click the microphone beside Send (or press Ctrl+Shift+Space)."
printf '    Right-click the microphone or open Settings → Голосовая диктовка to choose the model.\n'
