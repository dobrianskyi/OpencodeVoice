"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/models.ts
var models_exports = {};
__export(models_exports, {
  MODELS: () => MODELS,
  MODEL_IDS: () => MODEL_IDS,
  RUNE_MODELS: () => RUNE_MODELS,
  isModelId: () => isModelId,
  isRuneModelId: () => isRuneModelId
});
function isRuneModelId(value) {
  return typeof value === "string" && Object.hasOwn(RUNE_MODELS, value);
}
var MODELS, MODEL_IDS, isModelId, RUNE_MODELS;
var init_models = __esm({
  "src/models.ts"() {
    "use strict";
    MODELS = {
      russian: {
        file: "gigaam-v3-e2e-rnnt-Q8_0.gguf",
        name: "gigaam-v3",
        repo: "handy-computer/gigaam-v3-e2e-rnnt-gguf",
        short: "RU",
        label: "\u0420\u0443\u0441\u0441\u043A\u0438\u0439 \xB7 GigaAM v3"
      },
      european: {
        file: "parakeet-ultra-Q8_0.gguf",
        name: "parakeet-ultra",
        repo: "handy-computer/parakeet-ultra-gguf",
        short: "EU",
        label: "\u0415\u0432\u0440\u043E\u043F\u0435\u0439\u0441\u043A\u0438\u0435 \u044F\u0437\u044B\u043A\u0438 \xB7 Parakeet Ultra"
      },
      english: {
        file: "parakeet-tdt-0.6b-v2-Q8_0.gguf",
        name: "parakeet-v2",
        repo: "handy-computer/parakeet-tdt-0.6b-v2-gguf",
        short: "EN",
        label: "English \xB7 Parakeet TDT v2"
      }
    };
    MODEL_IDS = Object.keys(MODELS);
    isModelId = (value) => Object.hasOwn(MODELS, value);
    RUNE_MODELS = {
      english: "English \xB7 Parakeet TDT v2",
      european: "Multilingual \xB7 Parakeet Ultra"
    };
  }
});

// src/wire.ts
var wire_exports = {};
__export(wire_exports, {
  decodeBytes: () => decodeBytes,
  encodeBytes: () => encodeBytes
});
function encodeBytes(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    text += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + 8192, bytes.length)));
  }
  return text.replace(/[\\\n\r]/g, (char) => ESCAPES[char]);
}
function decodeBytes(line) {
  return Buffer.from(line.replace(/\\([\\nr])/g, (_, char) => UNESCAPES[char]), "latin1");
}
var ESCAPES, UNESCAPES;
var init_wire = __esm({
  "src/wire.ts"() {
    "use strict";
    ESCAPES = { "\\": "\\\\", "\n": "\\n", "\r": "\\r" };
    UNESCAPES = { "\\": "\\", n: "\n", r: "\r" };
  }
});

// src/rune.cjs
var plugin = require("@opencode/plugin");
var ui = require("@opencode/ui");
var { MODELS: MODELS2, RUNE_MODELS: RUNE_MODELS2, isRuneModelId: isRuneModelId2 } = (init_models(), __toCommonJS(models_exports));
var { encodeBytes: encodeBytes2 } = (init_wire(), __toCommonJS(wire_exports));
var LIMIT = 120;
var DEFAULT_MODEL = "english";
var MIC_ICON = "mic";
var WAVE_ICON = "mic-wave";
var BUTTON_KEY = "voice-mic";
var SEND_ICON = "send";
var alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
var PAIRS = [];
for (let i = 0; i < 4096; i++) PAIRS.push(alphabet[i >> 6] + alphabet[i & 63]);
function base64(bytes, last = true) {
  const pieces = [];
  let chunk = "";
  const n = bytes.length;
  const whole = n - n % 3;
  for (let i = 0; i < whole; i += 3) {
    const v = bytes[i] << 16 | bytes[i + 1] << 8 | bytes[i + 2];
    chunk += PAIRS[v >> 12] + PAIRS[v & 4095];
    if (chunk.length >= 16384) {
      pieces.push(chunk);
      chunk = "";
    }
  }
  if (n > whole && last) {
    const a = bytes[whole], b = n - whole > 1 ? bytes[whole + 1] : 0;
    chunk += alphabet[a >> 2] + alphabet[(a & 3) << 4 | b >> 4] + (n - whole > 1 ? alphabet[(b & 15) << 2] : "=") + "=";
  }
  return pieces.join("") + chunk;
}
var PIECE = 24576;
var SLICE = 30;
var WIRE_PIECE = 65536;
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
        "-c",
        'PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"; export PATH; exec node "$@"',
        "opencode-voice",
        `${app.PluginDataDir()}/worker.cjs`,
        String(app.PluginOptions().directory ?? "")
      ],
      keepStdin: true
    });
    worker = child;
    child.Output.Connect((stream, line) => {
      if (stream !== "stdout" || reply?.child !== child) return;
      try {
        const result = JSON.parse(line);
        if (result.error) reply.reject(new Error(result.error));
        else reply.resolve(result.text);
      } catch (error) {
        reply.reject(error);
      }
    });
    child.Exited.Connect(({ error }) => {
      if (worker === child) worker = void 0;
      if (reply?.child === child) reply.reject(new Error(error || "Wavo exited. Check the plugin and Node.js installation."));
    });
    return child;
  }
  let fastWire;
  function canEncodeFast() {
    if (fastWire === void 0) {
      try {
        const probe = new Uint8Array([0, 10, 13, 92, 200, 255]);
        fastWire = encodeBytes2(probe) === "\0\\n\\r\\\\\xC8\xFF";
      } catch {
        fastWire = false;
      }
    }
    return fastWire;
  }
  async function sendAudio(child, modelId, bytes) {
    const put = (text) => {
      if (!child.Write(text)) throw new Error("Could not contact the Wavo process.");
    };
    let start = Date.now();
    if (canEncodeFast()) {
      put(JSON.stringify({ action: "transcribe", model: modelId, encoding: "latin1", size: bytes.length }) + "\n");
      for (let i = 0; i < bytes.length; i += WIRE_PIECE) {
        put(encodeBytes2(bytes.subarray(i, Math.min(i + WIRE_PIECE, bytes.length))));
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
    }).finally(() => {
      reply = void 0;
    });
  }
  async function request(method, path, body, options) {
    const response = await server.RequestAsync(method, path, body, options);
    if (!response.ok) throw new Error(response.json?.message || response.error || `HTTP ${response.status}`);
    return response.json;
  }
  const sameModel = (a, b) => a?.id === b.id && a?.providerID === b.providerID && (a?.variant || void 0) === b.variant;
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
      const model2 = picked ? { id: picked.modelId, providerID: picked.providerId, ...picked.variant ? { variant: picked.variant } : {} } : void 0;
      let sessionId = tab.kind === "session" ? tab.sessionId : void 0;
      if (!sessionId) {
        const created = await request(
          "POST",
          "/api/session",
          { location: { directory: composer.Directory() }, ...model2 ? { model: model2 } : {} },
          options
        );
        sessionId = created.data.id;
      } else if (model2) {
        const info = (await request("GET", `/api/session/${server.EncodeUri(sessionId)}`, void 0, options))?.data;
        if (!sameModel(info?.model, model2)) await request("POST", `/api/session/${server.EncodeUri(sessionId)}/model`, { model: model2 }, options);
      }
      await request(
        "POST",
        `/api/session/${server.EncodeUri(sessionId)}/prompt`,
        { text, ...composer.Delivery() === "queue" ? { delivery: "queue" } : {} },
        options
      );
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
      if (bytes.length < 16e3) throw new Error("No audio recorded. Check your microphone.");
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
      job = void 0;
      changed.Fire();
    }
  }
  async function toggle() {
    if (job) return finish(job);
    if (!composer.Active()) return;
    const current = {
      status: "starting",
      tab: activeTab(),
      directory: composer.Directory(),
      model: selectedModel()
    };
    job = current;
    changed.Fire();
    try {
      const capture = await audio.StartCaptureAsync({ sampleRate: 16e3, channels: 1, format: "pcm16", maxSeconds: LIMIT });
      if (job !== current) {
        capture?.Cancel();
        return;
      }
      if (!capture) throw new Error("Microphone capture is unavailable in this build of Rune.");
      current.capture = capture;
      current.status = "recording";
      current.timer = task.delay(LIMIT, () => finish(current));
      try {
        write(getWorker(), { action: "warm", model: current.model });
      } catch {
      }
      changed.Fire();
    } catch (error) {
      if (job !== current) return;
      current.capture?.Cancel();
      current.timer?.cancel();
      job = void 0;
      changed.Fire();
      toast.Error("Voice dictation", String(error.message || error));
    }
  }
  function stopAndSend() {
    if (job?.status === "recording") {
      job.send = true;
      return finish(job);
    }
    if (job) return;
    if (composer.Active()) return submit();
  }
  function cancel() {
    if (!job || job.status === "transcribing") return false;
    job.timer?.cancel();
    job.capture?.Cancel();
    job = void 0;
    changed.Fire();
  }
  function selectedModel() {
    const value = model.Get();
    return isRuneModelId2(value) ? value : DEFAULT_MODEL;
  }
  const modelOptions = Object.entries(RUNE_MODELS2).map(([value, label]) => ({ value, label }));
  async function chooseModel() {
    const selected = await dialog.SelectAsync({
      title: "Dictation model",
      value: selectedModel(),
      options: modelOptions
    });
    if (isRuneModelId2(selected)) model.Set(selected);
  }
  function setModel(id) {
    if (!isRuneModelId2(id)) return;
    model.Set(id);
    toast.Info("Dictation model", RUNE_MODELS2[id]);
  }
  async function openMenu() {
    const current = selectedModel();
    const picked = await menu.OpenAsync({
      anchorKey: BUTTON_KEY,
      side: "bottom",
      align: "start",
      minWidth: 240,
      label: "Voice dictation",
      items: [
        { kind: "group", title: "Dictation model" },
        ...modelOptions.map(({ value, label }) => ({ id: `model:${value}`, title: label, checked: value === current })),
        { kind: "separator" },
        { id: "settings", title: "Dictation settings\u2026", icon: "outline-sliders" }
      ]
    });
    if (picked?.startsWith("model:")) setModel(picked.slice(6));
    else if (picked === "settings") layout.OpenSettings("dictation");
  }
  const menuError = (error) => toast.Error("Voice dictation", String(error.message || error));
  const icon = () => job?.status === "recording" ? WAVE_ICON : MIC_ICON;
  function draftButton() {
    const status = job?.status;
    const recording = status === "recording";
    const busy = status === "starting" || status === "transcribing";
    return ui.row({
      key: "draft-dictation",
      gap: 0,
      align: "center",
      h: 28,
      radius: 6,
      clip: 6,
      fill: recording ? "status-danger-bg" : "surface-1",
      border: recording ? "status-danger" : "border-weak"
    }, [
      ui.frame({
        key: BUTTON_KEY,
        direction: "row",
        h: "full",
        w: 28,
        center: true,
        cursor: busy ? "default" : "pointer",
        hover: busy ? void 0 : "surface-hover",
        press: "surface-press",
        disabled: busy,
        role: "button",
        label: recording ? "Stop dictation" : "Start dictation",
        help: recording ? "Stop and insert \xB7 Esc cancels" : `Dictate \xB7 ${RUNE_MODELS2[selectedModel()]}`,
        onPress: () => {
          toggle();
        },
        onContextMenu: () => {
          openMenu().catch(menuError);
        }
      }, [
        busy ? ui.loader({ size: 14 }) : ui.icon(icon(), { size: 16, color: recording ? "status-danger" : "icon-base" })
      ]),
      ui.frame({
        key: "draft-send",
        direction: "row",
        h: "full",
        w: 28,
        center: true,
        cursor: "pointer",
        fill: "surface-inverse",
        role: "button",
        label: recording ? "Stop and send" : "Send",
        help: recording ? "Stop, insert the text and send it" : "Send the message",
        onPress: () => {
          stopAndSend();
        }
      }, [ui.icon(SEND_ICON, { size: 15, color: "bg-base" })])
    ]);
  }
  tabs.Changed.Connect(() => changed.Fire());
  model.Changed.Connect(() => changed.Fire());
  ctx.AddCommand({
    id: "toggle",
    title: "Voice dictation: Start / stop recording",
    bind: "ctrl+shift+space",
    editable: true,
    slash: { name: "dictate" },
    run: toggle
  });
  ctx.AddCommand({
    id: "cancel",
    title: "Voice dictation: Cancel recording",
    bind: "escape",
    editable: true,
    enabled: () => job?.status === "starting" || job?.status === "recording",
    run: cancel
  });
  ctx.AddCommand({ id: "model", title: "Voice dictation: Choose model", run: chooseModel });
  ctx.AddComposerPill({
    id: "mic",
    order: 0,
    show: () => {
      changed.Version();
      const status = job?.status;
      return {
        // The host colors only icons, never a label, and an icon pads the capsule for a label it lacks. So the
        // states are emoji, all one width so the capsule keeps its size: white, a red square while recording,
        // an hourglass while transcribing.
        label: status === "transcribing" ? "\u23F3" : status === "recording" || status === "starting" ? "\u{1F7E5}" : "\u26AA",
        tone: status === "recording" || status === "starting" ? "danger" : void 0,
        title: status === "recording" ? "Stop dictation and insert the text" : `Voice dictation \xB7 ${RUNE_MODELS2[selectedModel()]}`
      };
    },
    run: () => {
      if (job?.status !== "starting" && job?.status !== "transcribing") toggle();
    }
  });
  ctx.AddComposerPill({
    id: "send",
    order: 1,
    show: () => {
      changed.Version();
      const recording = job?.status === "recording";
      return {
        label: "\u2191",
        title: recording ? "Stop, insert the text and send it" : "Send the message"
      };
    },
    run: () => {
      stopAndSend();
    }
  });
  ctx.AddSlot({
    id: "draft-mic",
    at: "new-session.composer.after",
    render: (view) => view.Memo("draft-mic", `${changed.Version()}:${model.Version()}`, draftButton)
  });
  const modelSelect = () => ui.select({ value: selectedModel(), options: modelOptions, onChange: (event) => {
    if (isRuneModelId2(event.value)) model.Set(event.value);
  } });
  ctx.AddSetting({
    id: "dictation-model-row",
    title: "Voice dictation model",
    description: "The offline speech model the dictation buttons above the composer use.",
    keywords: "voice dictation model speech wavo parakeet english multilingual microphone \u0433\u043E\u043B\u043E\u0441 \u0434\u0438\u043A\u0442\u043E\u0432\u043A\u0430 \u043C\u043E\u0434\u0435\u043B\u044C",
    render: (view) => view.Memo("model-row", model.Version(), modelSelect)
  });
  ctx.AddSettingsPage({
    id: "dictation",
    title: "Voice dictation",
    icon: MIC_ICON,
    entries: [{
      id: "dictation-model",
      title: "Voice dictation model",
      description: "English or multilingual speech recognition",
      keywords: "voice dictation model speech wavo parakeet english multilingual microphone \u0433\u043E\u043B\u043E\u0441 \u0434\u0438\u043A\u0442\u043E\u0432\u043A\u0430 \u043C\u043E\u0434\u0435\u043B\u044C"
    }],
    description: "Offline speech recognition with Wavo. Text is inserted as a draft and never sent automatically.",
    render: (view) => view.Memo("settings", model.Version(), () => ui.settingsList({}, [
      ui.settingsRow(
        { id: "dictation-model", title: "Model", description: "Also from the command palette: Voice dictation: Choose model." },
        modelSelect()
      ),
      ui.settingsRow(
        { id: "dictation-shortcut", title: "Start / stop", description: "Click the mic, or press the shortcut. Esc cancels a recording." },
        ui.keybind({ command: `${ctx.id}.toggle` })
      )
    ]))
  });
});
