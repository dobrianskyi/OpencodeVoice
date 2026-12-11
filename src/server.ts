import { spawn, type ChildProcess } from "node:child_process"
import { randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import { createServer } from "node:net"
import path from "node:path"
import { hasProgram, linkCache, RATE, wave, type ServedModel } from "./engine"

/**
 * Runs `$2 $3…` and stops it when process `$1` exits or the shell is told to stop. `exec` would lose the
 * watch, so the shell stays as the server's parent; it polls every second.
 */
const WATCHDOG = `parent=$1; shift
"$@" &
server=$!
trap 'kill "$server" 2>/dev/null; exit 0' TERM INT HUP
while kill -0 "$parent" 2>/dev/null && kill -0 "$server" 2>/dev/null; do sleep 1; done
kill "$server" 2>/dev/null
wait "$server" 2>/dev/null`

/** The server stops after this long without a dictation, which frees the model's memory. */
export const IDLE_MS = 30 * 60 * 1000

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once("error", reject)
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address()
      const port = typeof address === "object" && address ? address.port : 0
      probe.close(() => (port ? resolve(port) : reject(new Error("no free port"))))
    })
  })
}

/**
 * A `wavo serve` process on 127.0.0.1 that keeps the models in memory between dictations. It starts on first
 * use, answers OpenAI's transcription API with a random key, and stops after `IDLE_MS` without use.
 */
export class WavoServer {
  private child: ChildProcess | undefined
  private ready: Promise<string> | undefined
  private readonly key = randomBytes(24).toString("hex")
  private idle: ReturnType<typeof setTimeout> | undefined

  private readonly wavo: string
  private readonly cache: string
  private readonly models: readonly ServedModel[]
  private readonly log: (message: string, data?: Record<string, unknown>) => void

  constructor(
    wavo: string,
    cache: string,
    models: readonly ServedModel[],
    log: (message: string, data?: Record<string, unknown>) => void,
  ) {
    this.wavo = wavo
    this.cache = cache
    this.models = models
    this.log = log
  }

  /** Whether it runs with this binary and model set; main replaces it when either changes. */
  matches(wavo: string, models: readonly ServedModel[]): boolean {
    return wavo === this.wavo && JSON.stringify(models) === JSON.stringify(this.models)
  }

  /** The server's base URL, starting it if needed. */
  start(): Promise<string> {
    this.touch()
    this.ready ??= this.launch().catch((cause) => {
      this.stop()
      throw cause
    })
    return this.ready
  }

  /** Loads a model into memory with half a second of silence, so the next transcription is fast. */
  async warm(name: string, signal?: AbortSignal): Promise<void> {
    const silence = new Uint8Array(RATE) // 0.5 s of 16-bit samples
    await this.post(name, new Blob([wave(silence)], { type: "audio/wav" }), signal)
  }

  async transcribe(name: string, wav: string, signal?: AbortSignal): Promise<string> {
    return (await this.post(name, new Blob([readFileSync(wav)], { type: "audio/wav" }), signal)).trim()
  }

  stop(): void {
    if (this.idle) clearTimeout(this.idle)
    this.idle = undefined
    this.ready = undefined
    const child = this.child
    this.child = undefined
    if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM")
  }

  private touch(): void {
    if (this.idle) clearTimeout(this.idle)
    this.idle = setTimeout(() => {
      this.log("stopping idle wavo server")
      this.stop()
    }, IDLE_MS)
    this.idle.unref?.()
  }

  private async post(name: string, audio: Blob, signal?: AbortSignal): Promise<string> {
    const url = await this.start()
    const form = new FormData()
    form.set("model", name)
    form.set("response_format", "json")
    form.set("file", audio, "audio.wav")
    const response = await fetch(`${url}/v1/audio/transcriptions`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.key}` },
      body: form,
      signal,
    })
    const body = (await response.json().catch(() => ({}))) as { text?: unknown; error?: { message?: string } }
    this.touch()
    if (!response.ok || typeof body.text !== "string")
      throw new Error(`Wavo server: ${body.error?.message ?? `HTTP ${response.status}`}`)
    return body.text
  }

  private async launch(): Promise<string> {
    const hub = path.join(this.cache, "hub")
    linkCache(hub, this.models)
    const port = await freePort()
    const args = ["serve", ...this.models.map((model) => model.name), "--host", "127.0.0.1", "--port", String(port)]
    // OpenCode may quit without running plugin cleanups, so the server must not outlive it. On Linux the
    // kernel ends it with its parent (PR_SET_PDEATHSIG through util-linux setpriv); elsewhere (macOS) a
    // shell watches OpenCode's process and stops the server when it is gone.
    const [command, argv] = hasProgram("setpriv")
      ? ["setpriv", ["--pdeathsig", "TERM", "--", this.wavo, ...args]]
      : ["/bin/sh", ["-c", WATCHDOG, "opencode-voice-watchdog", String(process.pid), this.wavo, ...args]]
    const child = spawn(
      command,
      argv,
      {
        env: { ...process.env, HF_HUB_CACHE: hub, HF_HUB_OFFLINE: "1", WAVO_API_KEY: this.key },
        stdio: ["ignore", "pipe", "pipe"],
      },
    )
    this.child = child
    const url = `http://127.0.0.1:${port}`
    return new Promise((resolve, reject) => {
      let output = ""
      const timeout = setTimeout(() => fail(new Error("Wavo server did not start in 20 s")), 20_000)
      let settled = false
      const done = () => {
        settled = true
        clearTimeout(timeout)
        output = output.slice(-2000)
      }
      const fail = (cause: Error) => {
        done()
        reject(cause)
      }
      // Keep reading after start too: an unread pipe would block the server once it fills.
      const read = (chunk: Buffer) => {
        output = (output + chunk.toString()).slice(-4000)
        if (!settled && output.includes("listening on")) {
          done()
          this.log("wavo server started", { port })
          resolve(url)
        }
      }
      child.stdout?.on("data", read)
      child.stderr?.on("data", read)
      child.once("error", fail)
      child.once("exit", (code, signal) => {
        if (this.child === child) {
          this.child = undefined
          this.ready = undefined
        }
        const detail = output.split("\n").filter((line) => line && !line.startsWith("WARNING")).slice(-2).join(" ")
        fail(new Error(`Wavo server exited (${code ?? signal})${detail ? `: ${detail}` : ""}`))
      })
    })
  }
}
