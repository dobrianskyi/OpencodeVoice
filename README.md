# OpencodeVoice

Offline voice dictation for [OpenCode Desktop](https://opencode.ai) on Linux and Apple Silicon Macs. Start recording, speak, then stop to insert the transcript into the composer. [Wavo](https://github.com/vladkens/wavo) runs on your CPU or GPU. Audio stays on your computer.

## OpenCode Rune

Requires Rune plugin API 1.15 (tested with `dev-590`), Node.js 20+, Wavo and a local model. On Linux the plugin can reuse models installed by RivPlayer or OpenChat.

```sh
git clone https://github.com/dobrianskyi/OpencodeVoice.git
cd OpencodeVoice
./install.sh --no-config --models english  # Skip if already installed; use european for multilingual speech
./install-rune.sh
```

Reload and approve the plugin in Settings → Extensions → Plugins. To update, run `git pull --ff-only` and `./install-rune.sh` again. The installer copies the bundled plugin, icons and worker.

- **⚪ Record** starts recording. Click **🟥** to stop and insert the transcript without sending it. **⏳** means transcription is in progress. Press `Esc` to cancel.
- **↑ Send** sends the composer's text. During recording it stops, transcribes and inserts the speech first. It uses the selected model and delivery mode with `POST /api/session/{id}/prompt`. For a new draft, it creates and opens a session in the draft folder. This shortcut sends text only; use Rune's own Send button for attachments.
- **Ctrl+Shift+Space** or **/dictate** starts and stops recording.
- Choose **English · Parakeet TDT v2** (default) or **Multilingual · Parakeet Ultra** under Settings → Plugins → Voice dictation model, on the Voice dictation settings page, or with **Voice dictation: Choose model**. You can also right-click the recording button in a new draft. Rune does not forward right-clicks on existing session controls.

The compact controls use single characters because Rune reserves space for a label after an icon. They appear above the composer in sessions and below it in new drafts. To move the draft controls above the composer in a custom Rune build, run `git apply /path/to/OpencodeVoice/rune-draft.patch` in the Rune source tree before building.

## OpenCode Desktop (Electron)

Requires OpenCode Desktop 2.4+, `curl` and `python3`.

- **Linux** (x86_64, aarch64): captures audio using PipeWire (`pw-record`) or Web Audio when PipeWire is unavailable.
- **macOS** (Apple Silicon only; Wavo has no Intel build): captures audio through Web Audio. Allow OpenCode to use the microphone when prompted or in System Settings → Privacy & Security → Microphone.

```sh
git clone https://github.com/dobrianskyi/OpencodeVoice.git
cd OpencodeVoice
./install.sh
```

The installer downloads Wavo 0.6.0 from GitHub and models from Hugging Face to `~/.local/share/opencode-voice`. It checks pinned SHA-256 hashes and reuses existing files. It registers the checkout in `plugins` in `~/.config/opencode/opencode.jsonc` or `opencode.json`, preserving comments and other settings and saving a `*.bak` copy.

| Model | File | Language | Size |
| --- | --- | --- | --- |
| GigaAM v3 (default) | `gigaam-v3-e2e-rnnt-Q8_0.gguf` | Russian | 0.27 GB |
| Parakeet Ultra | `parakeet-ultra-Q8_0.gguf` | European languages | 0.74 GB |
| Parakeet TDT v2 | `parakeet-tdt-0.6b-v2-Q8_0.gguf` | English | 0.73 GB |

```sh
./install.sh --models all           # All three; default: russian,european
./install.sh --models english       # English only
./install.sh --dir ~/models/speech  # Custom directory, passed to the plugin
./install.sh --no-config            # Download only
./install.sh --uninstall            # Remove registration; keep files
```

Reopen Desktop and check Settings → Extensions → Plugins. Keep the checkout in place: Desktop loads `dist/gui-experimental.cjs` directly. The bundle is committed, so installation does not require Node.js. Update with `git pull --ff-only`.

### Controls

- Click the microphone next to Send to start or stop recording. It turns red while recording and shows a spinner while transcribing.
- Right-click the microphone or open Settings → Voice dictation to change the model.
- Use `Ctrl+Shift+Space`, `/dictate` or the **Voice dictation** commands in the palette. Change bindings in Settings → Shortcuts.
- Press `Esc` while recording to discard the audio without transcribing it.

Recordings are limited to two minutes (16 kHz, mono). Temporary audio is deleted after transcription.

### Model lifetime

The first recording starts `wavo serve` on `127.0.0.1` with a random port and key. The model loads while you speak. On a discrete GPU a five-second phrase took 30–90 ms to transcribe after a 0.3–0.6 s model load.

- After 30 minutes of inactivity the server releases the model and exits. The next recording starts it again.
- The server exits with OpenCode, even after a crash. Linux uses `setpriv --pdeathsig` from util-linux; macOS uses an `sh` watchdog that checks once per second.
- If the server fails, the plugin retries with `wavo run` for that recording.
- `wavo serve` looks up models by name in the Hugging Face cache. The plugin creates symlinks in `~/.cache/opencode-voice/hf` without copying or downloading model files.

### Wavo and model lookup

The first match for each file wins:

1. `options.directory` in the plugin configuration
2. `$OPENCODE_VOICE_DIR`
3. `~/.local/share/opencode-voice` (installer default)
4. `/usr/lib/rivplayer` (`rivplayer-wavo` and `rivplayer-model-*`)
5. `~/.local/share/openchat-desktop/speech`

For manual registration, replace `/path/to/OpencodeVoice` with the checkout directory:

```jsonc
{
  "plugins": ["/path/to/OpencodeVoice"]
  // Alternatively, specify a model directory:
  // "plugins": [{ "package": "/path/to/OpencodeVoice", "options": { "directory": "~/models/speech" } }]
}
```

## Development

- `src/rune.cjs` and `src/rune-worker.ts`: Rune controls and Wavo worker.
- `src/gui.tsx`: Electron settings, commands and insertion through `screen.composer`.
- `src/send-button.ts`: microphone and context menu. GUI API 2.4 has no slot beside Send. The plugin finds `[data-slot="composer-actions"]` and inserts the microphone before the child containing `[data-action="composer-submit"]`, including its tooltip wrapper. If the markup changes, shortcuts, `/dictate` and settings still work.
- `src/main.ts`, `src/engine.ts`: Electron main process, recording, WAV conversion and transcription.
- `src/capture.ts`: Web Audio capture in the window and transfer to the main process.
- `src/server.ts`: server startup, warmup, idle shutdown and fallback.
- `install.sh`: downloads and Electron registration.

The Electron GUI API (`./gui-experimental`) is experimental. Tested on Linux with OpenCode Desktop 2.4.3. The window capture path was tested on Linux using `OPENCODE_VOICE_CAPTURE=window`. The watchdog and macOS Wavo checksum were checked separately; a full macOS run is still pending.

```sh
npm ci
npm run typecheck
npm test
npm run build:rune
npm run build
npm run dev  # Watch Electron sources
```

Commit rebuilt bundles with source changes.

## Licenses

Wavo uses the MIT license. Each model has its own license; `install.sh` saves it next to the model as `*-LICENSE`.
