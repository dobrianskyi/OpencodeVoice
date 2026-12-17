import { createEffect, onCleanup } from "solid-js"

/**
 * A microphone button beside the composer's Send button.
 *
 * The GUI plugin API (2.4) has no slot next to Send, only the pill row above
 * the composer. So this finds the composer's action group in the DOM and puts
 * a button before Send, styled with the app's own icon-button attributes. If a
 * future OpenCode renames these hooks, the button just does not appear; the
 * pill, the command and the shortcut keep working.
 */
const ACTIONS = '[data-slot="composer-actions"]'
const SUBMIT = '[data-action="composer-submit"]'
const EDITOR = '[data-component="composer-editor"]'
const MARK = "opencode-voice-dictate"

export type Status = "idle" | "recording" | "transcribing"

export interface MenuItem {
  label: string
  /** Set for a choice (shown with a check mark); unset for a plain action. */
  checked?: boolean
  run(): void
}

export interface Menu {
  choices: MenuItem[]
  actions: MenuItem[]
}

export interface SendButtonOptions {
  status(): Status
  busy(): boolean
  label(): string
  toggle(editor: HTMLElement | undefined): void
  /** The right-click menu: the models, then other actions. */
  menu(): Menu
}

const ICONS = {
  mic: '<rect x="5.5" y="1.75" width="5" height="8" rx="2.5" stroke="currentColor"/><path d="M3.25 7.5a4.75 4.75 0 0 0 9.5 0M8 12.25v2" stroke="currentColor" stroke-linecap="round"/>',
  stop: '<rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor"/>',
  busy: '<path d="M8 2.25a5.75 5.75 0 1 0 5.75 5.75" stroke="currentColor" stroke-linecap="round"/>',
}

export const STYLE = `
button[data-action="${MARK}"] { margin-inline-end: 8px; }
button[data-action="${MARK}"][data-state="recording"] {
  color: var(--v2-state-fg-danger, #e5484d);
  background-color: var(--v2-state-bg-danger, rgba(229, 72, 77, 0.16));
  box-shadow: inset 0 0 0 1px var(--v2-state-border-danger, rgba(229, 72, 77, 0.6));
}
.${MARK}-menu { position: fixed; z-index: 1000; min-width: 240px; padding: 4px; border-radius: 10px;
  background: var(--v2-background-bg-layer-02, #232323); border: 1px solid var(--v2-border-border-base, #333);
  box-shadow: var(--v2-elevation-floating, 0 8px 24px rgba(0,0,0,.4)); color: var(--v2-text-text-base, #eee); font-size: 13px; }
.${MARK}-menu > div[role="presentation"] { padding: 6px 10px 4px; color: var(--v2-text-text-muted, #999); font-size: 12px; }
.${MARK}-menu button { display: flex; width: 100%; align-items: center; justify-content: space-between; gap: 12px;
  padding: 6px 10px; border-radius: 6px; text-align: start; }
.${MARK}-menu button:hover, .${MARK}-menu button:focus-visible { background: var(--v2-overlay-simple-overlay-hover, rgba(255,255,255,.06)); outline: none; }
.${MARK}-menu hr { margin: 4px 6px; border: 0; border-top: 1px solid var(--v2-border-border-muted, #2a2a2a); }
button[data-action="${MARK}"][data-state="recording"] svg { animation: ${MARK}-pulse 1.2s ease-in-out infinite; }
button[data-action="${MARK}"][data-state="transcribing"] svg { animation: ${MARK}-spin 0.9s linear infinite; }
@keyframes ${MARK}-pulse { 50% { opacity: 0.45; } }
@keyframes ${MARK}-spin { to { transform: rotate(360deg); } }
`

/** The composer editor that shares a form with the element, if any. */
export function editorNear(element: Element): HTMLElement | undefined {
  return element.closest("form")?.querySelector<HTMLElement>(EDITOR) ?? undefined
}

/** Inserts text into a composer editor as typing would, at its end. Used where the plugin API has no composer. */
export function typeInto(editor: HTMLElement, text: string): void {
  editor.focus()
  const selection = window.getSelection()
  if (selection) {
    const range = document.createRange()
    range.selectNodeContents(editor)
    range.collapse(false)
    selection.removeAllRanges()
    selection.addRange(range)
  }
  const existing = editor.textContent ?? ""
  document.execCommand("insertText", false, (existing && !/\s$/.test(existing) ? " " : "") + text)
}

/** A small popover above the button, styled with the app's theme variables. */
function openMenu(anchor: HTMLElement, { choices, actions }: Menu): () => void {
  const menu = document.createElement("div")
  menu.className = `${MARK}-menu`
  menu.setAttribute("role", "menu")
  const heading = document.createElement("div")
  heading.setAttribute("role", "presentation")
  heading.textContent = "Speech recognition model"
  menu.append(heading)
  const close = () => {
    menu.remove()
    document.removeEventListener("pointerdown", outside, true)
    document.removeEventListener("keydown", key, true)
    window.removeEventListener("blur", close)
  }
  const add = (item: MenuItem, role: string) => {
    const row = document.createElement("button")
    row.type = "button"
    row.setAttribute("role", role)
    if (role === "menuitemradio") row.setAttribute("aria-checked", String(item.checked))
    const label = document.createElement("span")
    label.textContent = item.label
    const mark = document.createElement("span")
    mark.textContent = item.checked ? "✓" : ""
    row.append(label, mark)
    row.addEventListener("click", () => {
      close()
      item.run()
    })
    menu.append(row)
  }
  for (const item of choices) add(item, "menuitemradio")
  if (actions.length) menu.append(document.createElement("hr"))
  for (const item of actions) add(item, "menuitem")
  const outside = (event: Event) => {
    if (!menu.contains(event.target as Node)) close()
  }
  const key = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  }
  document.body.append(menu)
  const rect = anchor.getBoundingClientRect()
  const width = menu.offsetWidth
  menu.style.left = `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`
  menu.style.top = `${Math.max(8, rect.top - menu.offsetHeight - 6)}px`
  document.addEventListener("pointerdown", outside, true)
  document.addEventListener("keydown", key, true)
  window.addEventListener("blur", close)
  menu.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus()
  return close
}

export function mountSendButton(options: SendButtonOptions): void {
  const buttons = new Set<HTMLButtonElement>()
  let closeMenu: (() => void) | undefined

  const paint = (button: HTMLButtonElement) => {
    const state = options.busy() && options.status() === "idle" ? "transcribing" : options.status()
    const title =
      state === "recording" ? "Stop and transcribe" : state === "transcribing" ? "Transcribing…" : `Dictation (${options.label()}) · Ctrl+Shift+Space · Right-click to choose a model`
    button.dataset.state = state
    button.setAttribute("aria-label", title)
    button.title = title
    button.setAttribute("aria-pressed", String(state === "recording"))
    button.disabled = state === "transcribing"
    const icon = state === "recording" ? ICONS.stop : state === "transcribing" ? ICONS.busy : ICONS.mic
    button.innerHTML = `<svg data-slot="icon-svg" width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${icon}</svg>`
  }

  const create = (slot: Element) => {
    const button = document.createElement("button")
    button.type = "button"
    button.dataset.action = MARK
    button.dataset.component = "icon-button-v2"
    button.dataset.size = "normal"
    button.dataset.variant = "neutral" // the app's filled icon button: own background and shadow
    button.className = "size-7 rounded-md p-[6px]"
    button.addEventListener("mousedown", (event) => event.preventDefault()) // keep the caret in the prompt
    button.addEventListener("click", (event) => {
      event.preventDefault()
      event.stopPropagation()
      options.toggle(editorNear(button))
    })
    button.addEventListener("contextmenu", (event) => {
      event.preventDefault()
      event.stopPropagation()
      closeMenu?.()
      closeMenu = openMenu(button, options.menu())
    })
    slot.before(button)
    buttons.add(button)
    paint(button)
  }

  const scan = () => {
    for (const button of buttons) if (!button.isConnected) buttons.delete(button)
    for (const actions of document.querySelectorAll(ACTIONS)) {
      // Send sits in the group directly, or inside a tooltip wrapper once it is enabled; place the
      // microphone before whichever child of the group holds it.
      const submit = actions.querySelector(SUBMIT)
      const slot = submit && [...actions.children].find((child) => child.contains(submit))
      if (!slot) continue
      const mine = actions.querySelector<HTMLButtonElement>(`:scope > [data-action="${MARK}"]`)
      if (!mine) create(slot)
      else if (mine.nextElementSibling !== slot) slot.before(mine)
    }
  }

  // A timer rather than requestAnimationFrame: Chromium pauses frames in a window that is not painting,
  // and the composer may mount then. The slow interval catches a composer re-rendered without a mutation
  // we see, e.g. when the app replaces the action group while switching sessions.
  let timer: ReturnType<typeof setTimeout> | undefined
  const observer = new MutationObserver(() => {
    if (timer) return
    timer = setTimeout(() => {
      timer = undefined
      scan()
    }, 30)
  })
  observer.observe(document.body, { childList: true, subtree: true })
  const interval = setInterval(scan, 1000)
  scan()

  createEffect(() => {
    options.status()
    options.busy()
    options.label()
    for (const button of buttons) paint(button)
  })

  onCleanup(() => {
    closeMenu?.()
    observer.disconnect()
    if (timer) clearTimeout(timer)
    clearInterval(interval)
    for (const button of buttons) button.remove()
    buttons.clear()
  })
}
