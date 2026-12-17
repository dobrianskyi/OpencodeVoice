import { Schema } from "effect"
import { createSignal } from "solid-js"
import { Command, Plugin, SettingsPage, Store, Style } from "@opencode/plugin/gui"
import { Dictation, isModelId, MODEL_IDS, MODELS, type ModelId } from "./contract"
import { startCapture, type Capture } from "./capture"
import { main } from "./main"
import { mountSendButton, STYLE, typeInto } from "./send-button"

const definition = Plugin.define({
  os: ["linux", "macos"],
  stores: {
    prefs: Store.global(Schema.Struct({ model: Schema.String }), { model: "russian" }),
  },
})

export default Plugin.define({
  ...definition,
  main,
  setup(ctx) {
    if (ctx.app.platform !== "desktop") return
    const dictation = ctx.main(Dictation)
    const prefs = ctx.stores.prefs
    const model = (): ModelId => (isModelId(prefs.value.model) ? prefs.value.model : "russian")
    const status = () => dictation.state()?.status ?? "idle"
    // The window keeps its own flag too, so the button reacts before main's state arrives.
    const [pending, setPending] = createSignal(false)
    let session: string | undefined
    // On a new-session draft the plugin API has no composer; then the text is typed into this editor.
    let editor: HTMLElement | undefined
    // The window's own recording, where main has no PipeWire (macOS).
    let capture: Capture | undefined

    const error = (cause: unknown) =>
      ctx.toast.show({
        variant: "error",
        title: "Dictation",
        description: cause instanceof Error ? cause.message : String(cause),
        duration: 8000,
      })

    const insert = (text: string) => {
      if (!text) {
        ctx.toast.show({ title: "Dictation", description: "No speech detected." })
        return
      }
      if (session && ctx.sessions.current()?.key !== session) {
        ctx.toast.show({ variant: "error", title: "Dictation", description: "Text was not inserted because you switched sessions." })
        return
      }
      const composer = ctx.screen.current()?.composer
      if (!composer) {
        if (editor?.isConnected) typeInto(editor, text)
        return
      }
      const existing = composer.text()
      composer.insert((existing && !/\s$/.test(existing) ? " " : "") + text)
      composer.focus()
    }

    const start = async (near?: HTMLElement) => {
      session = ctx.sessions.current()?.key
      editor = near
      setPending(true)
      try {
        const started = await dictation.start({ model: model() })
        if (started.capture === "window") {
          try {
            capture = await startCapture(120, () => void stop())
          } catch (cause) {
            void dictation.cancel().catch(() => {})
            throw new Error(
              `Microphone access denied (${cause instanceof Error ? cause.message : String(cause)}). ` +
                "On macOS, allow OpenCode to use the microphone in System Settings → Privacy & Security → Microphone.",
            )
          }
        }
      } catch (cause) {
        error(cause)
      } finally {
        setPending(false)
      }
    }

    const stop = async () => {
      if (pending()) return
      setPending(true)
      try {
        const recorded = capture
        capture = undefined
        insert((await dictation.stop({ pcm: recorded ? await recorded.stop() : "" })).text)
      } catch (cause) {
        error(cause)
      } finally {
        setPending(false)
      }
    }

    const toggle = (near?: HTMLElement) => {
      if (pending()) return
      if (status() === "recording") void stop()
      else if (status() === "idle") void start(near ?? document.querySelector<HTMLElement>('[data-component="composer-editor"]') ?? undefined)
    }

    const cancel = () => {
      capture?.cancel()
      capture = undefined
      void dictation.cancel().catch(() => {})
    }

    dictation.on("limit", () => void stop())

    const choose = (id: ModelId) => prefs.update((draft) => void (draft.model = id))

    ctx.add(Style, STYLE)

    // The model is picked in Settings → Voice dictation, or by right-clicking the microphone.
    ctx.add(SettingsPage, {
      id: ctx.id,
      icon: "outline-wave-audio",
      title: "Voice dictation",
      entries: [
        { id: "opencode-voice-model", title: "Speech recognition model", keywords: "voice dictation model language gigaam parakeet" },
      ],
      render: () => (
        <ctx.ui.SettingsLayout
          title="Voice dictation"
          description="Offline speech recognition with Wavo. Click the microphone next to Send, press Ctrl+Shift+Space or use /dictate. Text is inserted as a draft and never sent automatically."
        >
          <ctx.ui.SettingsSection>
            <ctx.ui.SettingsRow
              id="opencode-voice-model"
              title="Speech recognition model"
              description="You can also right-click the microphone to change models."
            >
              <ctx.ui.Select
                label="Speech recognition model"
                options={MODEL_IDS.map((id) => ({ value: id, label: MODELS[id].label }))}
                value={model()}
                onChange={choose}
              />
            </ctx.ui.SettingsRow>
          </ctx.ui.SettingsSection>
        </ctx.ui.SettingsLayout>
      ),
    })

    ctx.add(Command, () => ({
      id: "toggle",
      title: "Voice dictation: Start or stop recording",
      description: "Record speech and insert the transcript into the composer",
      keywords: "voice dictation microphone speech",
      group: "Dictation",
      section: "prompt" as const,
      bind: "ctrl+shift+space",
      slash: { name: "dictate" },
      editable: true as const,
      run: () => toggle(),
    }))

    ctx.add(Command, () => ({
      id: "cancel",
      title: "Voice dictation: Cancel recording",
      keywords: "voice dictation cancel",
      group: "Dictation",
      section: "prompt" as const,
      bind: "escape",
      editable: true as const,
      enabled: status() === "recording",
      run: cancel,
    }))

    for (const id of MODEL_IDS) {
      ctx.add(Command, () => ({
        id: `model-${id}`,
        title: `Voice dictation: ${MODELS[id].label}`,
        keywords: "voice dictation model language",
        group: "Dictation",
        run: () => choose(id),
      }))
    }

    void dictation
      .check()
      .then((found) => {
        const missing = !found.wavo ? "wavo" : !found.recorder ? "pw-record" : found.models.length === 0 ? "GGUF models" : ""
        if (missing)
          ctx.toast.show({
            variant: "error",
            title: "Dictation unavailable",
            description: `Missing: ${missing}. Install the RivPlayer components or place the files in ~/.local/share/opencode-voice.`,
            persistent: true,
          })
      })
      .catch(() => {})

    mountSendButton({
      status,
      busy: pending,
      label: () => MODELS[model()].short,
      toggle,
      menu: () => ({
        choices: MODEL_IDS.map((id) => ({ label: MODELS[id].label, checked: id === model(), run: () => choose(id) })),
        actions: [{ label: "Dictation settings…", run: () => ctx.layout.settings(ctx.id) }],
      }),
    })
  },
})
