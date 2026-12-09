import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, readlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { findFile, linkCache, searchDirectories, transcript, wave } from "../src/engine.ts"
import { pcm16 } from "../src/capture.ts"

test("wraps 16 kHz mono samples in a WAV header and drops a half sample", () => {
  const wav = wave(new Uint8Array([0, 2, 4, 8, 16]))
  const view = new DataView(wav.buffer)
  assert.equal(new TextDecoder().decode(wav.subarray(0, 4)), "RIFF")
  assert.equal(view.getUint32(4, true), 36 + 4)
  assert.equal(view.getUint32(24, true), 16000)
  assert.equal(view.getUint32(40, true), 4)
  assert.deepEqual([...wav.subarray(44)], [0, 2, 4, 8])
})

test("reads the transcript from wavo --json and ignores log lines before it", () => {
  assert.equal(transcript('WARNING: radv\n{"text": " Привет ", "tokens": []}'), "Привет")
  assert.equal(transcript('{"text": "", "tokens": []}'), "")
  assert.throws(() => transcript("no json"))
})

test("searches the plugin folder before the RivPlayer and OpenChat copies", () => {
  const dirs = searchDirectories({ HOME: "/h", XDG_DATA_HOME: "/d" }, "~/models")
  assert.deepEqual(dirs, ["/h/models", "/d/opencode-voice", "/usr/lib/rivplayer", "/d/openchat-desktop/speech"])
})

test("finds the first folder that has the file", () => {
  const root = mkdtempSync(path.join(tmpdir(), "opencode-voice-test-"))
  for (const name of ["a", "b"]) mkdirSync(path.join(root, name))
  writeFileSync(path.join(root, "b", "wavo"), "")
  assert.equal(findFile("wavo", [path.join(root, "a"), path.join(root, "b")]), path.join(root, "b", "wavo"))
  assert.equal(findFile("missing", [path.join(root, "a")]), undefined)
})

test("links installed models into a Hugging Face cache layout and repoints moved files", () => {
  const root = mkdtempSync(path.join(tmpdir(), "opencode-voice-test-"))
  const hub = path.join(root, "hub")
  const model = { name: "gigaam-v3", repo: "handy-computer/gigaam-v3-e2e-rnnt-gguf", file: path.join(root, "a.gguf") }
  linkCache(hub, [model])
  const repo = path.join(hub, "models--handy-computer--gigaam-v3-e2e-rnnt-gguf")
  assert.equal(readFileSync(path.join(repo, "refs", "main"), "utf8"), "local")
  const link = path.join(repo, "snapshots", "local", "a.gguf")
  assert.equal(readlinkSync(link), model.file)
  linkCache(hub, [{ ...model, file: path.join(root, "b", "a.gguf") }])
  assert.equal(readlinkSync(link), path.join(root, "b", "a.gguf"))
})

test("converts window samples to 16-bit little-endian PCM and clips out-of-range values", () => {
  const pcm = pcm16([new Float32Array([0, 1, -1]), new Float32Array([2, -0.5])], 5)
  const view = new DataView(pcm.buffer)
  assert.deepEqual([0, 2, 4, 6, 8].map((offset) => view.getInt16(offset, true)), [0, 32767, -32768, 32767, -16384])
})
