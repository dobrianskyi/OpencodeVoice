import { Schema } from "effect"
import { Ipc } from "@opencode/plugin/gui"

export { isModelId, MODEL_IDS, MODELS, type ModelId } from "./models"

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
