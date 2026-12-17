import { spawn, type ChildProcess } from "node:child_process"
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"

export const RATE = 16000
/** One recording lasts at most this long, as in OpenChat. */
export const LIMIT_SECONDS = 120

/**
 * Folders that may hold `wavo` and the GGUF models, in search order: the
 * plugin's own folder, then the copies RivPlayer and OpenChat install.
 */
export function searchDirectories(env: NodeJS.ProcessEnv, extra?: string): string[] {
  const home = env.HOME || homedir()
  const data = env.XDG_DATA_HOME || path.join(home, ".local", "share")
  const dirs = [
    extra,
    env.OPENCODE_VOICE_DIR,
    path.join(data, "opencode-voice"),
    "/usr/lib/rivplayer",
    path.join(data, "openchat-desktop", "speech"),
  ]
  return [...new Set(dirs.filter((dir): dir is string => !!dir).map(expandHome(home)))]
}

const expandHome = (home: string) => (dir: string) => (dir === "~" || dir.startsWith("~/") ? path.join(home, dir.slice(1)) : dir)

export function findFile(name: string, dirs: readonly string[]): string | undefined {
  for (const dir of dirs) {
    const file = path.join(dir, name)
    try {
      if (statSync(file).isFile()) return file
    } catch {}
  }
  return undefined
}

/** Wraps 16 kHz mono s16le samples in a WAV header. A trailing half sample is dropped. */
export function wave(pcm: Uint8Array): Uint8Array<ArrayBuffer> {
  const length = pcm.length & ~1
  const out = new Uint8Array(44 + length)
  const view = new DataView(out.buffer)
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) out[offset + i] = text.charCodeAt(i)
  }
  ascii(0, "RIFF")
  view.setUint32(4, 36 + length, true)
  ascii(8, "WAVEfmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, RATE, true)
  view.setUint32(28, RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, "data")
  view.setUint32(40, length, true)
  out.set(pcm.subarray(0, length), 44)
  return out
}

/** The text of `wavo run --json`, trimmed. */
export function transcript(stdout: string): string {
  const start = stdout.indexOf("{")
  if (start < 0) throw new Error("Wavo returned no transcript.")
  const value = JSON.parse(stdout.slice(start)) as { text?: unknown }
  if (typeof value.text !== "string") throw new Error("Wavo returned no transcript.")
  return value.text.trim()
}

const SILENT = "No audio recorded. Check your microphone and start speaking after pressing the button."

/** A WAV in its own temp folder, for samples the window recorded. */
export function saveWave(pcm: Uint8Array): { wav: string; dispose(): void } {
  if (pcm.length < RATE) throw new Error(SILENT)
  const dir = mkdtempSync(path.join(tmpdir(), "opencode-voice-"))
  const wav = path.join(dir, "audio.wav")
  writeFileSync(wav, wave(pcm))
  return { wav, dispose: () => rmSync(dir, { recursive: true, force: true }) }
}

/** A microphone recording in progress: `pw-record` writes raw samples to a temp file. */
export class Recording {
  private readonly dir: string
  private readonly pcm: string
  private readonly child: ChildProcess
  private readonly exited: Promise<void>

  constructor(onEnd: () => void) {
    this.dir = mkdtempSync(path.join(tmpdir(), "opencode-voice-"))
    this.pcm = path.join(this.dir, "audio.pcm")
    const fd = openSync(this.pcm, "w")
    try {
      this.child = spawn(
        "pw-record",
        [
          "--media-category", "Capture",
          "--media-role", "Communication",
          "--raw",
          "--rate", String(RATE),
          "--channels", "1",
          "--format", "s16",
          "--sample-count", String(RATE * LIMIT_SECONDS),
          "-",
        ],
        { stdio: ["ignore", fd, "ignore"] },
      )
    } finally {
      closeSync(fd)
    }
    this.exited = new Promise((resolve) => {
      this.child.once("exit", () => resolve())
      this.child.once("error", (cause) => {
        this.failure = cause
        resolve()
      })
    })
    void this.exited.then(onEnd)
  }

  private failure: Error | undefined

  /** Stops the recorder and returns the WAV file it captured. */
  async finish(): Promise<string> {
    await this.stop()
    if (this.failure) throw new Error(`Could not start pw-record: ${this.failure.message}`)
    const pcm = readFileSync(this.pcm)
    if (pcm.length < RATE) throw new Error(SILENT)
    const wav = path.join(this.dir, "audio.wav")
    writeFileSync(wav, wave(pcm))
    return wav
  }

  async stop(): Promise<void> {
    if (this.child.exitCode === null && this.child.signalCode === null) this.child.kill("SIGINT")
    const timeout = setTimeout(() => this.child.kill("SIGKILL"), 2000)
    await this.exited
    clearTimeout(timeout)
  }

  dispose(): void {
    void this.stop().finally(() => rmSync(this.dir, { recursive: true, force: true }))
  }
}

/** Runs `wavo run MODEL AUDIO --json` offline and returns the transcript. */
export function recognize(wavo: string, model: string, wav: string, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(wavo, ["run", model, wav, "--json"], {
      env: { ...process.env, HF_HUB_OFFLINE: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      signal,
    })
    let stdout = ""
    let stderr = ""
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk))
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk))
    child.once("error", reject)
    child.once("close", (code) => {
      if (code !== 0) {
        const detail = stderr.split("\n").filter((line) => line && !line.startsWith("WARNING")).slice(-3).join(" ")
        reject(new Error(`Wavo exited with code ${code}${detail ? `: ${detail}` : ""}`))
        return
      }
      try {
        resolve(transcript(stdout))
      } catch (cause) {
        reject(cause)
      }
    })
  })
}

export function hasProgram(name: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.PATH ?? "/usr/bin:/bin").split(":").some((dir) => dir && existsSync(path.join(dir, name)))
}

export const hasRecorder = (env: NodeJS.ProcessEnv): boolean => hasProgram("pw-record", env)

/** One model `wavo serve` can load: its serve name, Hugging Face repository and local file. */
export interface ServedModel {
  name: string
  repo: string
  file: string
}

const REVISION = "local"

/**
 * Lays out a Hugging Face hub cache that Wavo reads: `models--org--repo/refs/main` names a snapshot whose
 * file is a symlink to the GGUF RivPlayer or OpenChat installed. Nothing is copied or downloaded.
 */
export function linkCache(hub: string, models: readonly ServedModel[]): void {
  for (const model of models) {
    const root = path.join(hub, `models--${model.repo.replace("/", "--")}`)
    const snapshot = path.join(root, "snapshots", REVISION)
    const link = path.join(snapshot, path.basename(model.file))
    mkdirSync(path.join(root, "refs"), { recursive: true })
    mkdirSync(snapshot, { recursive: true })
    writeFileSync(path.join(root, "refs", "main"), REVISION)
    let current: string | undefined
    try {
      current = readlinkSync(link)
    } catch {}
    if (current === model.file) continue
    rmSync(link, { force: true })
    symlinkSync(model.file, link)
  }
}
