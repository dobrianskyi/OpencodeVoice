const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const { MODELS, RUNE_MODELS, isRuneModelId } = require("./models.ts");
const { encodeBytes } = require("./wire.ts");

const LIMIT = 120;
const DEFAULT_MODEL = "english";
const MIC_ICON = "mic";
const WAVE_ICON = "mic-wave";
const BUTTON_KEY = "voice-mic";
const SEND_ICON = "send";
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

// Two base64 digits for each 12-bit value: one table lookup per 1.5 bytes.
const PAIRS = [];
for (let i = 0; i < 4096; i++) PAIRS.push(alphabet[i >> 6] + alphabet[i & 63]);

/** Base64 of `bytes`; padded only when `last`, so pieces of a multiple of 3 bytes join into one string. */
function base64(bytes, last = true) {
    const pieces = [];
    let chunk = "";
    const n = bytes.length;
    const whole = n - (n % 3);
    for (let i = 0; i < whole; i += 3) {
        const v = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
        chunk += PAIRS[v >> 12] + PAIRS[v & 4095];
        if (chunk.length >= 16384) { pieces.push(chunk); chunk = ""; }
    }
    if (n > whole && last) {
        const a = bytes[whole], b = n - whole > 1 ? bytes[whole + 1] : 0;
        chunk += alphabet[a >> 2] + alphabet[((a & 3) << 4) | (b >> 4)] + (n - whole > 1 ? alphabet[(b & 15) << 2] : "=") + "=";
    }
    return pieces.join("") + chunk;
}

// Rune stops a plugin that runs 250 ms without awaiting: a long recording is encoded and sent in pieces.
const PIECE = 24576; // bytes, a multiple of 3
const SLICE = 30; // ms of work between yields
const WIRE_PIECE = 65536; // bytes per encodeBytes call

module.exports = plugin.defineWindow((ctx) => {
    const audio = ctx.GetService("Audio");
    const app = ctx.GetService("App");
    const composer = ctx.GetService("Composer");
    const process = ctx.GetService("Process");
    const toast = ctx.GetService("Toast");
    const tabs = ctx.GetService("Tabs");
    const dialog = ctx.GetService("Dialog");
    const menu = ctx.GetService("Menu");
    const layout = ctx.GetService("Layout");
    const server = ctx.GetService("Server");
    const model = ctx.GetService("Store").Value("model", DEFAULT_MODEL);
    const changed = ctx.CreateSignal();
    let job;
    let worker;
    let reply;

    function write(child, value) {
        if (!child.Write(JSON.stringify(value) + "\n")) throw new Error("Could not contact the Wavo process.");
    }

    function getWorker() {
        if (worker?.Running()) return worker;
        const child = process.Spawn({
            program: "/bin/sh",
            args: [
                "-c", 'PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"; export PATH; exec node "$@"',
                "opencode-voice", `${app.PluginDataDir()}/worker.cjs`,
                String(app.PluginOptions().directory ?? ""),
            ],
            keepStdin: true,
        });
        worker = child;
        child.Output.Connect((stream, line) => {
            if (stream !== "stdout" || reply?.child !== child) return;
            try {
                const result = JSON.parse(line);
                if (result.error) reply.reject(new Error(result.error));
                else reply.resolve(result.text);
            } catch (error) { reply.reject(error); }
        });
        child.Exited.Connect(({ error }) => {
            if (worker === child) worker = undefined;
            if (reply?.child === child) reply.reject(new Error(error || "Wavo exited. Check the plugin and Node.js installation."));
        });
        return child;
    }

    /** encodeBytes works where the engine takes a typed array in Function.prototype.apply; checked once. */
    let fastWire;
    function canEncodeFast() {
        if (fastWire === undefined) {
            try {
                const probe = new Uint8Array([0, 10, 13, 92, 200, 255]);
                fastWire = encodeBytes(probe) === "\u0000\\n\\r\\\\\u00c8\u00ff";
            } catch { fastWire = false; }
        }
        return fastWire;
    }

    /** Writes the audio for the worker in pieces, pausing whenever a slice of work is used up. */
    async function sendAudio(child, modelId, bytes) {
        const put = (text) => { if (!child.Write(text)) throw new Error("Could not contact the Wavo process."); };
        let start = Date.now();
        if (canEncodeFast()) {
            put(JSON.stringify({ action: "transcribe", model: modelId, encoding: "latin1", size: bytes.length }) + "\n");
            for (let i = 0; i < bytes.length; i += WIRE_PIECE) {
                put(encodeBytes(bytes.subarray(i, Math.min(i + WIRE_PIECE, bytes.length))));
                if (Date.now() - start > SLICE) {
                    await task.wait();
                    start = Date.now();
                }
            }
            put("\n");
            return;
        }
        put(`{"action":"transcribe","model":${JSON.stringify(modelId)},"pcm":"`);
        for (let i = 0; i < bytes.length; i += PIECE) {
            const end = Math.min(i + PIECE, bytes.length);
            put(base64(bytes.subarray ? bytes.subarray(i, end) : bytes.slice(i, end), end === bytes.length));
            if (Date.now() - start > SLICE) {
                await task.wait();
                start = Date.now();
            }
        }
        put('"}\n');
    }

    function recognize(current, bytes) {
        const child = getWorker();
        return new Promise((resolve, reject) => {
            reply = { child, resolve, reject };
            sendAudio(child, current.model, bytes).catch(reject);
        }).finally(() => { reply = undefined; });
    }

    async function request(method, path, body, options) {
        const response = await server.RequestAsync(method, path, body, options);
        if (!response.ok) throw new Error(response.json?.message || response.error || `HTTP ${response.status}`);
        return response.json;
    }

    const sameModel = (a, b) => a?.id === b.id && a?.providerID === b.providerID && (a?.variant || undefined) === b.variant;

    /**
     * Sends the composer's text through the server API, as the app's own send would: to the active session (with
     * the composer's model and delivery mode), or, from a draft, to a session created in the draft's folder.
     */
    let sending = false;
    async function submit() {
        if (sending) return;
        const text = composer.Text();
        if (!text.trim()) {
            toast.Info("Nothing to send", "The message is empty.");
            return;
        }
        const tab = tabs.List().find((item) => item.active);
        if (!tab) return;
        sending = true;
        changed.Fire();
        try {
            const options = { server: tab.server };
            const picked = composer.Model();
            const model = picked ? { id: picked.modelId, providerID: picked.providerId, ...(picked.variant ? { variant: picked.variant } : {}) } : undefined;
            let sessionId = tab.kind === "session" ? tab.sessionId : undefined;
            if (!sessionId) {
                const created = await request("POST", "/api/session",
                    { location: { directory: composer.Directory() }, ...(model ? { model } : {}) }, options);
                sessionId = created.data.id;
            } else if (model) {
                const info = (await request("GET", `/api/session/${server.EncodeUri(sessionId)}`, undefined, options))?.data;
                if (!sameModel(info?.model, model)) await request("POST", `/api/session/${server.EncodeUri(sessionId)}/model`, { model }, options);
            }
            await request("POST", `/api/session/${server.EncodeUri(sessionId)}/prompt`,
                { text, ...(composer.Delivery() === "queue" ? { delivery: "queue" } : {}) }, options);
            if (composer.Text() === text) composer.SetText("");
            if (tab.kind !== "session") {
                tabs.Open({ server: tab.server, sessionId });
                tabs.Close(tab.id);
            }
        } catch (error) {
            toast.Error("Could not send the message", String(error.message || error));
        } finally {
            sending = false;
            changed.Fire();
        }
    }

    const activeTab = () => tabs.List().find((tab) => tab.active)?.id;

    async function finish(current) {
        if (job !== current || current.status !== "recording") return;
        current.timer?.cancel();
        current.status = "transcribing";
        changed.Fire();
        try {
            const bytes = await current.capture.StopAsync();
            if (bytes.length < 16000) throw new Error("No audio recorded. Check your microphone.");
            const text = await recognize(current, bytes);
            if (!text) {
                toast.Info("No speech recognized");
            } else if (activeTab() === current.tab && composer.Active() && composer.Directory() === current.directory) {
                composer.InsertText(text);
                composer.Focus();
                if (current.send) {
                    await task.wait();
                    await submit();
                }
            } else {
                ctx.GetService("System").CopyText(text);
                toast.Info("Dictation copied to clipboard", "The active composer changed during recording.");
            }
        } catch (error) {
            toast.Error("Voice dictation", String(error.message || error));
        } finally {
            job = undefined;
            changed.Fire();
        }
    }

    async function toggle() {
        if (job) return finish(job);
        if (!composer.Active()) return;
        const current = {
            status: "starting", tab: activeTab(), directory: composer.Directory(),
            model: selectedModel(),
        };
        job = current;
        changed.Fire();
        try {
            const capture = await audio.StartCaptureAsync({ sampleRate: 16000, channels: 1, format: "pcm16", maxSeconds: LIMIT });
            if (job !== current) { capture?.Cancel(); return; }
            if (!capture) throw new Error("Microphone capture is unavailable in this build of Rune.");
            current.capture = capture;
            current.status = "recording";
            current.timer = task.delay(LIMIT, () => finish(current));
            try { write(getWorker(), { action: "warm", model: current.model }); } catch {}
            changed.Fire();
        } catch (error) {
            if (job !== current) return;
            current.capture?.Cancel();
            current.timer?.cancel();
            job = undefined;
            changed.Fire();
            toast.Error("Voice dictation", String(error.message || error));
        }
    }

    /** The send button: while recording, stop, insert the text and send; otherwise send the composer as it is. */
    function stopAndSend() {
        if (job?.status === "recording") {
            job.send = true;
            return finish(job);
        }
        if (job) return; // starting or transcribing: the text is on its way
        if (composer.Active()) return submit();
    }

    function cancel() {
        if (!job || job.status === "transcribing") return false;
        job.timer?.cancel();
        job.capture?.Cancel();
        job = undefined;
        changed.Fire();
    }

    function selectedModel() {
        const value = model.Get();
        return isRuneModelId(value) ? value : DEFAULT_MODEL;
    }

    const modelOptions = Object.entries(RUNE_MODELS).map(([value, label]) => ({ value, label }));

    async function chooseModel() {
        const selected = await dialog.SelectAsync({
            title: "Dictation model", value: selectedModel(), options: modelOptions,
        });
        if (isRuneModelId(selected)) model.Set(selected);
    }

    function setModel(id) {
        if (!isRuneModelId(id)) return;
        model.Set(id);
        toast.Info("Dictation model", RUNE_MODELS[id]);
    }

    // The model menu, beside the draft's mic (the session pills have a menu of their own).
    async function openMenu() {
        const current = selectedModel();
        const picked = await menu.OpenAsync({
            anchorKey: BUTTON_KEY, side: "bottom", align: "start", minWidth: 240, label: "Voice dictation",
            items: [
                { kind: "group", title: "Dictation model" },
                ...modelOptions.map(({ value, label }) => ({ id: `model:${value}`, title: label, checked: value === current })),
                { kind: "separator" },
                { id: "settings", title: "Dictation settings…", icon: "outline-sliders" },
            ],
        });
        if (picked?.startsWith("model:")) setModel(picked.slice(6));
        else if (picked === "settings") layout.OpenSettings("dictation");
    }
    const menuError = (error) => toast.Error("Voice dictation", String(error.message || error));

    const icon = () => (job?.status === "recording" ? WAVE_ICON : MIC_ICON);

    // The draft has no pill row: the same two controls as a compact rectangle under its composer.
    function draftButton() {
        const status = job?.status;
        const recording = status === "recording";
        const busy = status === "starting" || status === "transcribing";
        return ui.row({ key: "draft-dictation", gap: 0, align: "center", h: 28, radius: 6, clip: 6,
            fill: recording ? "status-danger-bg" : "surface-1", border: recording ? "status-danger" : "border-weak" }, [
            ui.frame({
                key: BUTTON_KEY, direction: "row", h: "full", w: 28, center: true, cursor: busy ? "default" : "pointer",
                hover: busy ? undefined : "surface-hover", press: "surface-press", disabled: busy,
                role: "button", label: recording ? "Stop dictation" : "Start dictation",
                help: recording ? "Stop and insert · Esc cancels" : `Dictate · ${RUNE_MODELS[selectedModel()]}`,
                onPress: () => { toggle(); }, onContextMenu: () => { openMenu().catch(menuError); },
            }, [
                busy ? ui.loader({ size: 14 })
                    : ui.icon(icon(), { size: 16, color: recording ? "status-danger" : "icon-base" }),
            ]),
            ui.frame({
                key: "draft-send", direction: "row", h: "full", w: 28, center: true, cursor: "pointer",
                fill: "surface-inverse", role: "button", label: recording ? "Stop and send" : "Send",
                help: recording ? "Stop, insert the text and send it" : "Send the message", onPress: () => { stopAndSend(); },
            }, [ui.icon(SEND_ICON, { size: 15, color: "bg-base" })]),
        ]);
    }
    tabs.Changed.Connect(() => changed.Fire());
    model.Changed.Connect(() => changed.Fire());

    ctx.AddCommand({ id: "toggle", title: "Voice dictation: Start / stop recording",
        bind: "ctrl+shift+space", editable: true, slash: { name: "dictate" }, run: toggle });
    ctx.AddCommand({ id: "cancel", title: "Voice dictation: Cancel recording", bind: "escape",
        editable: true, enabled: () => job?.status === "starting" || job?.status === "recording", run: cancel });
    ctx.AddCommand({ id: "model", title: "Voice dictation: Choose model", run: chooseModel });
    // Sessions: two icon-only pills above the composer: the mic, and send beside it.
    ctx.AddComposerPill({
        id: "mic", order: 0,
        show: () => {
            changed.Version();
            const status = job?.status;
            // Text only, like the send pill: the host draws a one-glyph label as a square capsule.
            return {
                // The host colors only icons, never a label, and an icon pads the capsule for a label it lacks. So the
                // states are emoji, all one width so the capsule keeps its size: white, a red square while recording,
                // an hourglass while transcribing.
                label: status === "transcribing" ? "⏳" : status === "recording" || status === "starting" ? "🟥" : "⚪",
                tone: status === "recording" || status === "starting" ? "danger" : undefined,
                title: status === "recording" ? "Stop dictation and insert the text" : `Voice dictation · ${RUNE_MODELS[selectedModel()]}`,
            };
        },
        run: () => { if (job?.status !== "starting" && job?.status !== "transcribing") toggle(); },
    });
    ctx.AddComposerPill({
        id: "send", order: 1,
        show: () => {
            changed.Version();
            const recording = job?.status === "recording";
            // Text only: with an icon and an empty label the host still pads a label's room on the right.
            return { label: "↑",
                title: recording ? "Stop, insert the text and send it" : "Send the message" };
        },
        run: () => { stopAndSend(); },
    });    ctx.AddSlot({ id: "draft-mic", at: "new-session.composer.after",
        render: (view) => view.Memo("draft-mic", `${changed.Version()}:${model.Version()}`, draftButton) });    const modelSelect = () => ui.select({ value: selectedModel(), options: modelOptions, onChange: (event) => {
        if (isRuneModelId(event.value)) model.Set(event.value);
    } });
    // A row in Settings → Plugins, where a plugin's options are looked for first.
    ctx.AddSetting({ id: "dictation-model-row", title: "Voice dictation model",
        description: "The offline speech model the dictation buttons above the composer use.",
        keywords: "voice dictation model speech wavo parakeet english multilingual microphone голос диктовка модель",
        render: (view) => view.Memo("model-row", model.Version(), modelSelect) });
    ctx.AddSettingsPage({ id: "dictation", title: "Voice dictation", icon: MIC_ICON,
        entries: [{ id: "dictation-model", title: "Voice dictation model", description: "English or multilingual speech recognition",
            keywords: "voice dictation model speech wavo parakeet english multilingual microphone голос диктовка модель" }],
        description: "Offline speech recognition with Wavo. Text is inserted as a draft and never sent automatically.",
        render: (view) => view.Memo("settings", model.Version(), () => ui.settingsList({}, [
            ui.settingsRow({ id: "dictation-model", title: "Model", description: "Also from the command palette: Voice dictation: Choose model." },
                modelSelect()),
            ui.settingsRow({ id: "dictation-shortcut", title: "Start / stop", description: "Click the mic, or press the shortcut. Esc cancels a recording." },
                ui.keybind({ command: `${ctx.id}.toggle` })),
        ])) });
});