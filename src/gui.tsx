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
        title: "Диктовка",
        description: cause instanceof Error ? cause.message : String(cause),
        duration: 8000,
      })

    const insert = (text: string) => {
      if (!text) {
        ctx.toast.show({ title: "Диктовка", description: "Речь не распознана." })
        return
      }
      if (session && ctx.sessions.current()?.key !== session) {
        ctx.toast.show({ variant: "error", title: "Диктовка", description: "Текст не вставлен: вы переключили сессию." })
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
              `Нет доступа к микрофону (${cause instanceof Error ? cause.message : String(cause)}). ` +
                "На macOS разрешите его для OpenCode в System Settings → Privacy & Security → Microphone.",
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

    // The model is picked in Settings → Голосовая диктовка, or by right-clicking the microphone.
    ctx.add(SettingsPage, {
      id: ctx.id,
      icon: "outline-wave-audio",
      title: "Голосовая диктовка",
      entries: [
        { id: "opencode-voice-model", title: "Модель распознавания", keywords: "voice dictation model language диктовка модель язык gigaam parakeet" },
      ],
      render: () => (
        <ctx.ui.SettingsLayout
          title="Голосовая диктовка"
          description="Офлайн-распознавание через Wavo. Микрофон у кнопки «Отправить», Ctrl+Shift+Space или /dictate. Текст вставляется в поле ввода и сам не отправляется."
        >
          <ctx.ui.SettingsSection>
            <ctx.ui.SettingsRow
              id="opencode-voice-model"
              title="Модель распознавания"
              description="Её же можно сменить правым кликом по микрофону."
            >
              <ctx.ui.Select
                label="Модель распознавания"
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
      title: "Голосовая диктовка: начать или закончить",
      description: "Записывает микрофон и вставляет распознанный текст в поле ввода",
      keywords: "voice dictation microphone speech диктовка голос микрофон",
      group: "Диктовка",
      section: "prompt" as const,
      bind: "ctrl+shift+space",
      slash: { name: "dictate" },
      editable: true as const,
      run: () => toggle(),
    }))

    ctx.add(Command, () => ({
      id: "cancel",
      title: "Голосовая диктовка: отменить запись",
      keywords: "voice dictation cancel диктовка отмена",
      group: "Диктовка",
      section: "prompt" as const,
      bind: "escape",
      editable: true as const,
      enabled: status() === "recording",
      run: cancel,
    }))

    for (const id of MODEL_IDS) {
      ctx.add(Command, () => ({
        id: `model-${id}`,
        title: `Голосовая диктовка: ${MODELS[id].label}`,
        keywords: "voice dictation model language диктовка модель язык",
        group: "Диктовка",
        run: () => choose(id),
      }))
    }

    void dictation
      .check()
      .then((found) => {
        const missing = !found.wavo ? "wavo" : !found.recorder ? "pw-record" : found.models.length === 0 ? "модели GGUF" : ""
        if (missing)
          ctx.toast.show({
            variant: "error",
            title: "Диктовка недоступна",
            description: `Не найдено: ${missing}. Установите компоненты RivPlayer или положите файлы в ~/.local/share/opencode-voice.`,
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
        actions: [{ label: "Настройки диктовки…", run: () => ctx.layout.settings(ctx.id) }],
      }),
    })
  },
})
