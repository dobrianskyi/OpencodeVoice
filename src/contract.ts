import { Schema } from "effect"
import { Ipc } from "@opencode/plugin/gui"

/**
 * The speech models Wavo runs. The ids are stable; they are stored in the window prefs. `name` is the model's
 * name in `wavo serve`, and `repo` the Hugging Face repository Wavo looks it up in.
 */
export const MODELS = {
  russian: {
    file: "gigaam-v3-e2e-rnnt-Q8_0.gguf",
    name: "gigaam-v3",
    repo: "handy-computer/gigaam-v3-e2e-rnnt-gguf",
    short: "RU",
    label: "Русский · GigaAM v3",
  },
  european: {
    file: "parakeet-ultra-Q8_0.gguf",
    name: "parakeet-ultra",
    repo: "handy-computer/parakeet-ultra-gguf",
    short: "EU",
    label: "Европейские языки · Parakeet Ultra",
  },
  english: {
    file: "parakeet-tdt-0.6b-v2-Q8_0.gguf",
    name: "parakeet-v2",
    repo: "handy-computer/parakeet-tdt-0.6b-v2-gguf",
    short: "EN",
    label: "English · Parakeet TDT v2",
  },
} as const

export type ModelId = keyof typeof MODELS

export const MODEL_IDS = Object.keys(MODELS) as ModelId[]

export const isModelId = (value: string): value is ModelId => value in MODELS

/**
 * Bridge between a window and the Electron main process. Main records the
 * microphone with PipeWire and runs Wavo; the window only shows status and
 * inserts the transcript into the composer.
 */
export const Dictation = Ipc.define({
  id: "opencode-voice.dictation",
  state: Schema.Struct({
    status: Schema.Literals(["idle", "recording", "transcribing"]),
  }),
  methods: {
    /**
     * Starts a dictation. `capture` says who records: `main` with PipeWire on Linux, or `window` with Web Audio
     * where PipeWire is missing (macOS); then the window passes the samples to `stop`.
     */
    start: {
      input: Schema.Struct({ model: Schema.String }),
      output: Schema.Struct({ capture: Schema.Literals(["main", "window"]) }),
    },
    /** Ends the dictation and returns the text. `pcm`: the window's base64 s16le 16 kHz mono samples, or "". */
    stop: { input: Schema.Struct({ pcm: Schema.String }), output: Schema.Struct({ text: Schema.String }) },
    cancel: {},
    check: {
      output: Schema.Struct({
        wavo: Schema.String,
        recorder: Schema.Boolean,
        models: Schema.Array(Schema.String),
      }),
    },
  },
  events: {
    /** The recording reached the length limit; the window should stop and transcribe it. */
    limit: Schema.Struct({}),
  },
})
