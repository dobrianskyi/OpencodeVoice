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
    label: "Russian · GigaAM v3",
  },
  european: {
    file: "parakeet-ultra-Q8_0.gguf",
    name: "parakeet-ultra",
    repo: "handy-computer/parakeet-ultra-gguf",
    short: "EU",
    label: "European languages · Parakeet Ultra",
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

export const isModelId = (value: string): value is ModelId => Object.hasOwn(MODELS, value)

export const RUNE_MODELS = {
  english: "English · Parakeet TDT v2",
  european: "Multilingual · Parakeet Ultra",
} as const

export function isRuneModelId(value: unknown): value is keyof typeof RUNE_MODELS {
  return typeof value === "string" && Object.hasOwn(RUNE_MODELS, value)
}
