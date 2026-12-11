"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// src/rune-worker.ts
var import_node_os2 = require("node:os");
var import_node_path3 = __toESM(require("node:path"), 1);
var import_node_readline = require("node:readline");

// src/engine.ts
var import_node_child_process = require("node:child_process");
var import_node_fs = require("node:fs");
var import_node_os = require("node:os");
var import_node_path = __toESM(require("node:path"), 1);
var RATE = 16e3;
function searchDirectories(env, extra) {
  const home = env.HOME || (0, import_node_os.homedir)();
  const data = env.XDG_DATA_HOME || import_node_path.default.join(home, ".local", "share");
  const dirs2 = [
    extra,
    env.OPENCODE_VOICE_DIR,
    import_node_path.default.join(data, "opencode-voice"),
    "/usr/lib/rivplayer",
    import_node_path.default.join(data, "openchat-desktop", "speech")
  ];
  return [...new Set(dirs2.filter((dir) => !!dir).map(expandHome(home)))];
}
var expandHome = (home) => (dir) => dir === "~" || dir.startsWith("~/") ? import_node_path.default.join(home, dir.slice(1)) : dir;
function findFile(name, dirs2) {
  for (const dir of dirs2) {
    const file = import_node_path.default.join(dir, name);
    try {
      if ((0, import_node_fs.statSync)(file).isFile()) return file;
    } catch {
    }
  }
  return void 0;
}
function wave(pcm) {
  const length = pcm.length & ~1;
  const out = new Uint8Array(44 + length);
  const view = new DataView(out.buffer);
  const ascii = (offset, text) => {
    for (let i = 0; i < text.length; i++) out[offset + i] = text.charCodeAt(i);
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + length, true);
  ascii(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, length, true);
  out.set(pcm.subarray(0, length), 44);
  return out;
}
function transcript(stdout) {
  const start = stdout.indexOf("{");
  if (start < 0) throw new Error("Wavo returned no transcript.");
  const value = JSON.parse(stdout.slice(start));
  if (typeof value.text !== "string") throw new Error("Wavo returned no transcript.");
  return value.text.trim();
}
var SILENT = "\u0417\u0432\u0443\u043A \u043D\u0435 \u0437\u0430\u043F\u0438\u0441\u0430\u043D. \u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u043C\u0438\u043A\u0440\u043E\u0444\u043E\u043D \u0438 \u0433\u043E\u0432\u043E\u0440\u0438\u0442\u0435 \u043F\u043E\u0441\u043B\u0435 \u043D\u0430\u0436\u0430\u0442\u0438\u044F \u043A\u043D\u043E\u043F\u043A\u0438.";
function saveWave(pcm) {
  if (pcm.length < RATE) throw new Error(SILENT);
  const dir = (0, import_node_fs.mkdtempSync)(import_node_path.default.join((0, import_node_os.tmpdir)(), "opencode-voice-"));
  const wav = import_node_path.default.join(dir, "audio.wav");
  (0, import_node_fs.writeFileSync)(wav, wave(pcm));
  return { wav, dispose: () => (0, import_node_fs.rmSync)(dir, { recursive: true, force: true }) };
}
function recognize(wavo, model, wav, signal) {
  return new Promise((resolve, reject) => {
    const child = (0, import_node_child_process.spawn)(wavo, ["run", model, wav, "--json"], {
      env: { ...process.env, HF_HUB_OFFLINE: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      signal
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => stdout += chunk);
    child.stderr.setEncoding("utf8").on("data", (chunk) => stderr += chunk);
    child.once("error", reject);
    child.once("close", (code) => {
      if (code !== 0) {
        const detail = stderr.split("\n").filter((line) => line && !line.startsWith("WARNING")).slice(-3).join(" ");
        reject(new Error(`Wavo exited with code ${code}${detail ? `: ${detail}` : ""}`));
        return;
      }
      try {
        resolve(transcript(stdout));
      } catch (cause) {
        reject(cause);
      }
    });
  });
}
function hasProgram(name, env = process.env) {
  return (env.PATH ?? "/usr/bin:/bin").split(":").some((dir) => dir && (0, import_node_fs.existsSync)(import_node_path.default.join(dir, name)));
}
var REVISION = "local";
function linkCache(hub, models) {
  for (const model of models) {
    const root = import_node_path.default.join(hub, `models--${model.repo.replace("/", "--")}`);
    const snapshot = import_node_path.default.join(root, "snapshots", REVISION);
    const link = import_node_path.default.join(snapshot, import_node_path.default.basename(model.file));
    (0, import_node_fs.mkdirSync)(import_node_path.default.join(root, "refs"), { recursive: true });
    (0, import_node_fs.mkdirSync)(snapshot, { recursive: true });
    (0, import_node_fs.writeFileSync)(import_node_path.default.join(root, "refs", "main"), REVISION);
    let current;
    try {
      current = (0, import_node_fs.readlinkSync)(link);
    } catch {
    }
    if (current === model.file) continue;
    (0, import_node_fs.rmSync)(link, { force: true });
    (0, import_node_fs.symlinkSync)(model.file, link);
  }
}

// src/models.ts
var MODELS = {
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
var MODEL_IDS = Object.keys(MODELS);
var RUNE_MODELS = {
  english: "English \xB7 Parakeet TDT v2",
  european: "Multilingual \xB7 Parakeet Ultra"
};
function isRuneModelId(value) {
  return typeof value === "string" && Object.hasOwn(RUNE_MODELS, value);
}

// src/server.ts
var import_node_child_process2 = require("node:child_process");
var import_node_crypto = require("node:crypto");
var import_node_fs2 = require("node:fs");
var import_node_net = require("node:net");
var import_node_path2 = __toESM(require("node:path"), 1);
var WATCHDOG = `parent=$1; shift
"$@" &
server=$!
trap 'kill "$server" 2>/dev/null; exit 0' TERM INT HUP
while kill -0 "$parent" 2>/dev/null && kill -0 "$server" 2>/dev/null; do sleep 1; done
kill "$server" 2>/dev/null
wait "$server" 2>/dev/null`;
var IDLE_MS = 30 * 60 * 1e3;
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = (0, import_node_net.createServer)();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => port ? resolve(port) : reject(new Error("no free port")));
    });
  });
}
var WavoServer = class {
  child;
  ready;
  key = (0, import_node_crypto.randomBytes)(24).toString("hex");
  idle;
  wavo;
  cache;
  models;
  log;
  constructor(wavo, cache2, models, log) {
    this.wavo = wavo;
    this.cache = cache2;
    this.models = models;
    this.log = log;
  }
  /** Whether it runs with this binary and model set; main replaces it when either changes. */
  matches(wavo, models) {
    return wavo === this.wavo && JSON.stringify(models) === JSON.stringify(this.models);
  }
  /** The server's base URL, starting it if needed. */
  start() {
    this.touch();
    this.ready ??= this.launch().catch((cause) => {
      this.stop();
      throw cause;
    });
    return this.ready;
  }
  /** Loads a model into memory with half a second of silence, so the next transcription is fast. */
  async warm(name, signal) {
    const silence = new Uint8Array(RATE);
    await this.post(name, new Blob([wave(silence)], { type: "audio/wav" }), signal);
  }
  async transcribe(name, wav, signal) {
    return (await this.post(name, new Blob([(0, import_node_fs2.readFileSync)(wav)], { type: "audio/wav" }), signal)).trim();
  }
  stop() {
    if (this.idle) clearTimeout(this.idle);
    this.idle = void 0;
    this.ready = void 0;
    const child = this.child;
    this.child = void 0;
    if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  }
  touch() {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      this.log("stopping idle wavo server");
      this.stop();
    }, IDLE_MS);
    this.idle.unref?.();
  }
  async post(name, audio, signal) {
    const url = await this.start();
    const form = new FormData();
    form.set("model", name);
    form.set("response_format", "json");
    form.set("file", audio, "audio.wav");
    const response = await fetch(`${url}/v1/audio/transcriptions`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.key}` },
      body: form,
      signal
    });
    const body = await response.json().catch(() => ({}));
    this.touch();
    if (!response.ok || typeof body.text !== "string")
      throw new Error(`Wavo server: ${body.error?.message ?? `HTTP ${response.status}`}`);
    return body.text;
  }
  async launch() {
    const hub = import_node_path2.default.join(this.cache, "hub");
    linkCache(hub, this.models);
    const port = await freePort();
    const args = ["serve", ...this.models.map((model) => model.name), "--host", "127.0.0.1", "--port", String(port)];
    const [command, argv] = hasProgram("setpriv") ? ["setpriv", ["--pdeathsig", "TERM", "--", this.wavo, ...args]] : ["/bin/sh", ["-c", WATCHDOG, "opencode-voice-watchdog", String(process.pid), this.wavo, ...args]];
    const child = (0, import_node_child_process2.spawn)(
      command,
      argv,
      {
        env: { ...process.env, HF_HUB_CACHE: hub, HF_HUB_OFFLINE: "1", WAVO_API_KEY: this.key },
        stdio: ["ignore", "pipe", "pipe"]
      }
    );
    this.child = child;
    const url = `http://127.0.0.1:${port}`;
    return new Promise((resolve, reject) => {
      let output = "";
      const timeout = setTimeout(() => fail(new Error("Wavo server did not start in 20 s")), 2e4);
      let settled = false;
      const done = () => {
        settled = true;
        clearTimeout(timeout);
        output = output.slice(-2e3);
      };
      const fail = (cause) => {
        done();
        reject(cause);
      };
      const read = (chunk) => {
        output = (output + chunk.toString()).slice(-4e3);
        if (!settled && output.includes("listening on")) {
          done();
          this.log("wavo server started", { port });
          resolve(url);
        }
      };
      child.stdout?.on("data", read);
      child.stderr?.on("data", read);
      child.once("error", fail);
      child.once("exit", (code, signal) => {
        if (this.child === child) {
          this.child = void 0;
          this.ready = void 0;
        }
        const detail = output.split("\n").filter((line) => line && !line.startsWith("WARNING")).slice(-2).join(" ");
        fail(new Error(`Wavo server exited (${code ?? signal})${detail ? `: ${detail}` : ""}`));
      });
    });
  }
};

// src/wire.ts
var UNESCAPES = { "\\": "\\", n: "\n", r: "\r" };
function decodeBytes(line) {
  return Buffer.from(line.replace(/\\([\\nr])/g, (_, char) => UNESCAPES[char]), "latin1");
}

// src/rune-worker.ts
var dirs = searchDirectories(process.env, process.argv[2]);
var cache = import_node_path3.default.join(process.env.XDG_CACHE_HOME || import_node_path3.default.join((0, import_node_os2.homedir)(), ".cache"), "opencode-voice", "rune-hf");
var server;
var warm;
var shutdown = new AbortController();
var send = (result) => process.stdout.write(`${JSON.stringify(result)}
`);
async function handle({ action, model }, audio) {
  if (!isRuneModelId(model)) throw new Error("Unknown Wavo model.");
  const wavo = findFile("wavo", dirs);
  const selected = MODELS[model];
  const file = findFile(selected.file, dirs);
  if (!wavo || !file) {
    throw new Error(`Could not find ${wavo ? selected.file : "wavo"}. Run ./install.sh --no-config --models ${model}.`);
  }
  const models = Object.keys(RUNE_MODELS).flatMap((id) => {
    const spec = MODELS[id];
    const local = findFile(spec.file, dirs);
    return local ? [{ name: spec.name, repo: spec.repo, file: local }] : [];
  });
  if (!server?.matches(wavo, models)) {
    server?.stop();
    server = new WavoServer(wavo, cache, models, () => {
    });
    warm = void 0;
  }
  const current = server;
  if (action === "warm") {
    warm = { model, done: current.warm(selected.name, AbortSignal.timeout(3e4)).catch(() => {
    }) };
    return;
  }
  if (!audio) throw new Error("No audio received.");
  const saved = saveWave(audio);
  try {
    if (warm?.model === model) await warm.done;
    let text;
    try {
      text = await current.transcribe(selected.name, saved.wav, AbortSignal.any([shutdown.signal, AbortSignal.timeout(45e3)]));
    } catch {
      current.stop();
      text = await recognize(wavo, file, saved.wav, AbortSignal.any([shutdown.signal, AbortSignal.timeout(9e4)]));
    }
    send({ text });
  } finally {
    saved.dispose();
    warm = void 0;
  }
}
async function run() {
  const input = (0, import_node_readline.createInterface)({ input: process.stdin, crlfDelay: Infinity });
  let header;
  for await (const line of input) {
    let request;
    try {
      if (header) {
        request = header;
        header = void 0;
        const audio = decodeBytes(line);
        if (audio.length !== request.size) throw new Error(`Audio arrived damaged (${audio.length} of ${request.size} bytes).`);
        await handle(request, audio);
        continue;
      }
      request = JSON.parse(line);
      if (request.action === "transcribe" && request.encoding === "latin1") {
        header = request;
        continue;
      }
      await handle(request, request.pcm ? Buffer.from(request.pcm, "base64") : void 0);
    } catch (error) {
      if (request?.action === "transcribe") send({ error: error instanceof Error ? error.message : String(error) });
    }
  }
  shutdown.abort();
  server?.stop();
}
void run();
