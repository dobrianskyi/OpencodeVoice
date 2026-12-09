import { homedir } from "node:os"
import path from "node:path"
import type { Plugin } from "@opencode/plugin/gui"
import { Dictation, isModelId, MODEL_IDS, MODELS, type ModelId } from "./contract"
import { findFile, hasRecorder, recognize, Recording, saveWave, searchDirectories, type ServedModel } from "./engine"
import { WavoServer } from "./server"

type Status = "idle" | "recording" | "transcribing"

/**
 * Runs once in the Electron main process. There is one microphone, so one
 * dictation runs at a time; the window that started it owns it.
 *
 * Transcription goes through a `wavo serve` that keeps the models in memory:
 * it starts with the first recording and loads the chosen model while the user
 * speaks, so stopping returns the text in tens of milliseconds. It stops after
 * 30 minutes without a dictation. If it cannot start or answer, the recording
 * is transcribed with a one-off `wavo run`, which loads the model each time.
 *
 * On Linux main records with PipeWire. Without `pw-record` (macOS) the window
 * records with Web Audio and hands the samples to `stop`.
 */
export const main: Plugin.MainSetup = (ctx) => {
  const option = ctx.options.directory
  const dirs = () => searchDirectories(process.env, typeof option === "string" ? option : undefined)
  const cache = path.join(process.env.XDG_CACHE_HOME || path.join(homedir(), ".cache"), "opencode-voice", "hf")
  const log = (message: string, data?: Record<string, unknown>) => ctx.log.write("info", message, data)

  let status: Status = "idle"
  let owner: number | undefined
  let model: { id: ModelId; file: string; wavo: string } | undefined
  // The PipeWire recording, or "window" while the window records.
  let recording: Recording | "window" | undefined
  const capture = (): "main" | "window" =>
    process.env.OPENCODE_VOICE_CAPTURE === "window" || !hasRecorder(process.env) ? "window" : "main"
  let abort: AbortController | undefined
  let server: WavoServer | undefined

  /** The server for the installed models, replaced when wavo or the model files move. */
  const serverFor = (wavo: string, search: string[]) => {
    const models: ServedModel[] = MODEL_IDS.flatMap((id) => {
      const file = findFile(MODELS[id].file, search)
      return file ? [{ name: MODELS[id].name, repo: MODELS[id].repo, file }] : []
    })
    if (!server?.matches(wavo, models)) {
      server?.stop()
      server = new WavoServer(wavo, cache, models, log)
    }
    return server
  }

  const set = (next: Status) => {
    status = next
    dictation.changed()
  }

  const discard = () => {
    if (recording instanceof Recording) recording.dispose()
    recording = undefined
    abort?.abort()
    abort = undefined
    owner = undefined
  }

  const transcribe = async (wav: string, signal: AbortSignal) => {
    if (!model) throw new Error("Нет выбранной модели")
    if (server) {
      try {
        return await server.transcribe(MODELS[model.id].name, wav, signal)
      } catch (cause) {
        if (signal.aborted) throw cause
        ctx.log.write("warn", "wavo server failed, falling back to wavo run", { error: String(cause) })
        server.stop()
      }
    }
    return recognize(model.wavo, model.file, wav, signal)
  }

  const dictation = ctx.provide(Dictation, {
    state: (window) => ({ status: window === owner ? status : "idle" }),

    start(input, caller) {
      if (!isModelId(input.model)) throw new Error(`Неизвестная модель: ${input.model}`)
      const search = dirs()
      const wavo = findFile("wavo", search)
      const file = findFile(MODELS[input.model].file, search)
      if (!wavo || !file) {
        throw new Error(`Не найден ${wavo ? MODELS[input.model].file : "wavo"}. Искал в: ${search.join(", ")}`)
      }
      discard()
      owner = caller.window
      model = { id: input.model, file, wavo }
      const source = capture()
      if (source === "main") {
        const current = new Recording(() => {
          // pw-record stops by itself at the length limit; let the window finish it.
          if (recording === current && status === "recording" && owner !== undefined) dictation.emit("limit", {}, owner)
        })
        recording = current
      } else recording = "window"
      set("recording")
      // Load the model while the user speaks. A failure here only means the fallback runs later.
      const warm = serverFor(wavo, search)
      void warm.warm(MODELS[input.model].name).catch((cause) => {
        ctx.log.write("warn", "wavo server warm-up failed", { error: String(cause) })
        warm.stop()
      })
      return { capture: source }
    },

    async stop(input, caller) {
      const current = recording
      if (!current || caller.window !== owner) return { text: "" }
      recording = undefined
      abort = new AbortController()
      set("transcribing")
      let dispose = () => {}
      try {
        let wav: string
        if (current === "window") {
          const saved = saveWave(Buffer.from(input.pcm, "base64"))
          dispose = saved.dispose
          wav = saved.wav
        } else wav = await current.finish()
        return { text: await transcribe(wav, abort.signal) }
      } catch (cause) {
        ctx.log.write("warn", "dictation failed", { error: String(cause) })
        throw cause
      } finally {
        if (current !== "window") current.dispose()
        dispose()
        abort = undefined
        owner = undefined
        set("idle")
      }
    },

    cancel(_input, caller) {
      if (caller.window !== owner) return
      discard()
      set("idle")
    },

    check() {
      const search = dirs()
      return {
        wavo: findFile("wavo", search) ?? "",
        recorder: capture() === "window" || hasRecorder(process.env),
        models: MODEL_IDS.filter((id) => findFile(MODELS[id].file, search)),
      }
    },
  })

  return () => {
    discard()
    server?.stop()
    server = undefined
  }
}
