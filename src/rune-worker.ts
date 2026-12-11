import { homedir } from "node:os"
import path from "node:path"
import { createInterface } from "node:readline"
import { findFile, recognize, saveWave, searchDirectories } from "./engine"
import { isRuneModelId, MODELS, RUNE_MODELS } from "./models"
import { WavoServer } from "./server"
import { decodeBytes } from "./wire"

const dirs = searchDirectories(process.env, process.argv[2])
const cache = path.join(process.env.XDG_CACHE_HOME || path.join(homedir(), ".cache"), "opencode-voice", "rune-hf")
let server: WavoServer | undefined
let warm: { model: string; done: Promise<void> } | undefined
const shutdown = new AbortController()

const send = (result: object) => process.stdout.write(`${JSON.stringify(result)}\n`)

interface Request {
  action: string
  model: string
  /** Base64 audio, in the older one-line form. */
  pcm?: string
  /** "latin1": the audio follows on the next line (wire.ts); `size` is its byte count. */
  encoding?: string
  size?: number
}

async function handle({ action, model }: Request, audio?: Buffer) {
  if (!isRuneModelId(model)) throw new Error("Unknown Wavo model.")
  const wavo = findFile("wavo", dirs)
  const selected = MODELS[model]
  const file = findFile(selected.file, dirs)
  if (!wavo || !file) {
    throw new Error(`Could not find ${wavo ? selected.file : "wavo"}. Run ./install.sh --no-config --models ${model}.`)
  }
  const models = (Object.keys(RUNE_MODELS) as (keyof typeof RUNE_MODELS)[]).flatMap((id) => {
    const spec = MODELS[id]
    const local = findFile(spec.file, dirs)
    return local ? [{ name: spec.name, repo: spec.repo, file: local }] : []
  })
  if (!server?.matches(wavo, models)) {
    server?.stop()
    server = new WavoServer(wavo, cache, models, () => {})
    warm = undefined
  }
  const current = server
  if (action === "warm") {
    warm = { model, done: current.warm(selected.name, AbortSignal.timeout(30_000)).catch(() => {}) }
    return
  }
  if (!audio) throw new Error("No audio received.")
  const saved = saveWave(audio)
  try {
    if (warm?.model === model) await warm.done
    let text: string
    try {
      text = await current.transcribe(selected.name, saved.wav, AbortSignal.any([shutdown.signal, AbortSignal.timeout(45_000)]))
    } catch {
      current.stop()
      text = await recognize(wavo, file, saved.wav, AbortSignal.any([shutdown.signal, AbortSignal.timeout(90_000)]))
    }
    send({ text })
  } finally {
    saved.dispose()
    warm = undefined
  }
}

async function run() {
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
  let header: Request | undefined
  for await (const line of input) {
    let request: Request | undefined
    try {
      if (header) {
        request = header
        header = undefined
        const audio = decodeBytes(line)
        if (audio.length !== request.size) throw new Error(`Audio arrived damaged (${audio.length} of ${request.size} bytes).`)
        await handle(request, audio)
        continue
      }
      request = JSON.parse(line) as Request
      if (request.action === "transcribe" && request.encoding === "latin1") {
        header = request
        continue
      }
      await handle(request, request.pcm ? Buffer.from(request.pcm, "base64") : undefined)
    } catch (error) {
      if (request?.action === "transcribe") send({ error: error instanceof Error ? error.message : String(error) })
    }
  }
  shutdown.abort()
  server?.stop()
}

void run()
