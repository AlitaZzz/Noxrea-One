/**
 * 画布渐进渲染基准采集（开发环境，可复现）。
 *
 * 用法：
 *   NOXREA_BENCH_USERNAME=... NOXREA_BENCH_PASSWORD=... \
 *     node scripts/perf/canvas-render-benchmark.mjs --scenarios all --out .claude/perf/canvas-render-benchmark.json
 *
 * 行为：
 * 1. 登录开发后端，创建临时画布项目（每个场景一个，结束后删除）；
 * 2. 直接写入合成文档（不触碰既有项目），用本机 Chrome 无头模式打开 /canvas/:id；
 * 3. 采集 rAF 帧间隔、longtask、节点层级计数（full / preview / shell）与全量挂载耗时。
 *
 * 依赖：本机 Chrome/Chromium、开发后端（默认 http://127.0.0.1:9211）与前端（http://localhost:3000）、
 * 根 .env 的 DATABASE_URL（用于写入合成文档，项目本身经公开 API 创建 / 删除）。
 * 仅用于开发环境校准，不进入生产构建。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");

const BASE_URL = process.env.NOXREA_BASE_URL || "http://localhost:3000";
const API_URL = process.env.NOXREA_API_URL || "http://127.0.0.1:9211";
const USERNAME = process.env.NOXREA_BENCH_USERNAME;
const PASSWORD = process.env.NOXREA_BENCH_PASSWORD;
let TOKEN = process.env.NOXREA_BENCH_TOKEN;
const CHROME_PATH = process.env.NOXREA_CHROME_PATH || findChrome();
const args = parseArgs(process.argv.slice(2));
const OUT = args.out || path.join(ROOT, ".claude", "perf", "canvas-render-benchmark.json");
const SETTLE_MS = Number(args.settle || 1600);
const TIMEOUT_MS = Number(args.timeout || 15000);

function parseArgs(argv) {
  const result = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith("--")) continue;
    const name = key.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) result[name] = "true";
    else {
      result[name] = next;
      i += 1;
    }
  }
  return result;
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate));
}

function readEnvValue(name) {
  const file = path.join(ROOT, ".env");
  if (!existsSync(file)) return undefined;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match && match[1] === name) return match[2].trim();
  }
  return undefined;
}

const DATABASE_URL = process.env.DATABASE_URL || readEnvValue("DATABASE_URL");
if (!CHROME_PATH) throw new Error("找不到 Chrome/Chromium，可通过 NOXREA_CHROME_PATH 指定");
if (!DATABASE_URL) throw new Error("缺少 DATABASE_URL（用于写入合成画布文档）");

const DATA_IMAGE =
  "data:image/svg+xml;charset=utf-8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#334155"/><circle cx="320" cy="200" r="96" fill="#94a3b8"/></svg>',
  );

const NODE_TYPES = ["text", "image", "video", "audio", "director", "timeline"];
const TYPE_NAMES = {
  text: "text-node",
  image: "image-node",
  video: "video-node",
  audio: "audio-node",
  director: "director-node",
  timeline: "timeline-node",
};

function makeNode(kind, index, x, y) {
  const base = {
    id: `bench_${kind}_${index}`,
    type: TYPE_NAMES[kind],
    position: { x, y },
    style: { width: 320, height: 240 },
  };
  switch (kind) {
    case "text":
      return {
        ...base,
        data: {
          label: `Text ${index}`,
          content: `<p>Benchmark text node ${index} with some content for Tiptap.</p>`,
          plainText: `Benchmark text node ${index} with some content for Tiptap.`,
        },
      };
    case "image":
      return {
        ...base,
        data: {
          label: `Image ${index}`,
          src: DATA_IMAGE,
          source: "upload",
          naturalWidth: 640,
          naturalHeight: 400,
          lockAspectRatio: true,
        },
      };
    case "video":
      return { ...base, data: { label: `Video ${index}`, src: "" } };
    case "audio":
      return { ...base, data: { label: `Audio ${index}`, src: "", duration: 12 } };
    case "director":
      return { ...base, data: { label: `Director ${index}` } };
    case "timeline":
      return { ...base, data: { label: `Timeline ${index}` } };
    default:
      throw new Error(`unknown node kind ${kind}`);
  }
}

function buildDocument(kinds, zoom, viewport) {
  const cols = kinds.length <= 24 ? 6 : kinds.length <= 40 ? 7 : 20;
  const gapX = 360;
  const gapY = 280;
  const nodes = kinds.map((kind, index) =>
    makeNode(kind, index, (index % cols) * gapX, Math.floor(index / cols) * gapY),
  );
  return {
    nodes,
    edges: [],
    viewport,
    minimapVisible: false,
    snapEnabled: false,
    agentModel: null,
  };
}

function scenarios() {
  const list = [];
  const typeList = (kind, count) => Array.from({ length: count }, () => kind);
  for (const kind of NODE_TYPES) {
    list.push({
      name: `full-${kind}`,
      kinds: typeList(kind, 24),
      viewport: { x: 80, y: 60, zoom: 0.5 },
      expect: "full",
    });
  }
  for (const kind of NODE_TYPES) {
    list.push({
      name: `preview-${kind}`,
      kinds: typeList(kind, 24),
      viewport: { x: 80, y: 60, zoom: 0.1 },
      expect: "preview",
    });
  }
  for (const kind of NODE_TYPES) {
    list.push({
      name: `force-${kind}`,
      kinds: typeList(kind, 24),
      viewport: { x: 80, y: 60, zoom: 0.1 },
      expect: "force",
    });
  }
  list.push({
    name: "force-1-text",
    kinds: typeList("text", 1),
    viewport: { x: 80, y: 60, zoom: 0.1 },
    expect: "force",
  });
  list.push({
    name: "force-1-timeline",
    kinds: typeList("timeline", 1),
    viewport: { x: 80, y: 60, zoom: 0.1 },
    expect: "force",
  });
  for (const kind of NODE_TYPES) {
    list.push({
      name: `remount-${kind}`,
      kinds: typeList(kind, 24),
      viewport: { x: 80, y: 60, zoom: 0.1 },
      expect: "remount",
    });
  }
  const mixed35 = Array.from({ length: 35 }, (_, index) => NODE_TYPES[index % NODE_TYPES.length]);
  list.push({
    name: "full-mixed-35",
    kinds: mixed35,
    viewport: { x: 60, y: 40, zoom: 0.4 },
    expect: "full",
  });
  const mixed600 = Array.from({ length: 600 }, (_, index) => NODE_TYPES[index % NODE_TYPES.length]);
  list.push({
    name: "overview-mixed-600",
    kinds: mixed600,
    viewport: { x: 80, y: 80, zoom: 0.1 },
    expect: "progressive",
  });
  return list;
}

async function api(pathname, options = {}) {
  const response = await fetch(`${API_URL}${pathname}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${TOKEN}`,
      ...(options.headers || {}),
    },
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`${options.method || "GET"} ${pathname} -> ${response.status} ${JSON.stringify(body).slice(0, 300)}`);
  }
  return body;
}

async function login() {
  if (TOKEN) return TOKEN;
  if (!USERNAME || !PASSWORD) {
    throw new Error("需要 NOXREA_BENCH_TOKEN 或 NOXREA_BENCH_USERNAME / NOXREA_BENCH_PASSWORD");
  }
  const response = await fetch(`${API_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(`登录失败：${response.status}`);
  return body.data.access_token;
}

async function launchChrome() {
  const profile = mkdtempSync(path.join(tmpdir(), "noxrea-canvas-bench-"));
  const child = spawn(
    CHROME_PATH,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      "--window-size=1440,900",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  const portFile = path.join(profile, "DevToolsActivePort");
  const deadline = Date.now() + 15000;
  while (!existsSync(portFile)) {
    if (Date.now() > deadline) throw new Error("Chrome 启动超时");
    await sleep(100);
  }
  const [port] = readFileSync(portFile, "utf8").trim().split(/\r?\n/);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find((target) => target.type === "page");
  if (!page) throw new Error("找不到 Chrome page target");
  const cdp = await connectCdp(page.webSocketDebuggerUrl);
  return {
    cdp,
    async close() {
      cdp.close();
      child.kill();
      await sleep(200);
      rmSync(profile, { recursive: true, force: true });
    },
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function connectCdp(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  let nextId = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(JSON.stringify(message.error)));
      else resolve(message.result);
      return;
    }
    if (message.method) {
      for (const listener of listeners.get(message.method) || []) listener(message.params);
    }
  });
  return {
    send(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    on(method, listener) {
      if (!listeners.has(method)) listeners.set(method, []);
      listeners.get(method).push(listener);
    },
    waitEvent(method, timeoutMs = 30000) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`等待 ${method} 超时`)), timeoutMs);
        const listener = (params) => {
          clearTimeout(timer);
          const list = listeners.get(method) || [];
          const index = list.indexOf(listener);
          if (index >= 0) list.splice(index, 1);
          resolve(params);
        };
        this.on(method, listener);
      });
    },
    close() {
      ws.close();
    },
  };
}

const COLLECTOR_SCRIPT = `
(() => {
  const state = window.__canvasBench = {
    raf: [],
    longtasks: [],
    samples: [],
    errors: [],
    startedAt: performance.now(),
  };
  const loop = (time) => {
    state.raf.push(time);
    if (state.raf.length < 6000) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) state.longtasks.push({ start: entry.startTime, duration: entry.duration });
    }).observe({ entryTypes: ["longtask"] });
  } catch {}
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        state.longtasks.push({ start: entry.startTime, duration: entry.duration, loaf: true });
      }
    }).observe({ type: "long-animation-frame", buffered: true });
  } catch {}
  window.addEventListener("error", (event) => state.errors.push(String(event.message || event.error)));
  window.addEventListener("unhandledrejection", (event) => state.errors.push(String(event.reason)));
  const sample = () => {
    const wrappers = document.querySelectorAll(".react-flow__node").length;
    const preview = document.querySelectorAll('.react-flow__node [data-render-level="preview"]').length;
    const shell = document.querySelectorAll('.react-flow__node [data-render-level="shell"]').length;
    state.samples.push({
      t: performance.now(),
      wrappers,
      preview,
      shell,
      full: Math.max(0, wrappers - preview - shell),
      videos: document.querySelectorAll(".react-flow__node video").length,
      editors: document.querySelectorAll(".react-flow__node [data-text-editor]").length,
    });
  };
  sample();
  setInterval(sample, 50);
})();
`;

function summarize(result) {
  const { samples, raf, longtasks, errors } = result;
  const last = samples[samples.length - 1] || { wrappers: 0, preview: 0, shell: 0, full: 0 };
  const ready = samples.find((sample) => sample.wrappers >= result.expectedNodes);
  const fullAll = samples.find(
    (sample) => sample.wrappers >= result.expectedNodes && sample.full >= result.expectedNodes,
  );
  const previewAll = samples.find(
    (sample) => sample.wrappers >= result.expectedNodes && sample.preview >= result.expectedNodes,
  );
  const endT = result.endedAt;
  const frames = [];
  for (let i = 1; i < raf.length; i += 1) {
    if (raf[i] <= result.navigationStartedAt) continue;
    if (raf[i] > endT) break;
    frames.push(raf[i] - raf[i - 1]);
  }
  const sorted = [...frames].sort((a, b) => a - b);
  const pct = (p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0);
  const longDuringLoad = longtasks.filter(
    (entry) => entry.start >= result.navigationStartedAt && entry.start <= (fullAll?.t ?? ready?.t ?? endT),
  );
  const fullSpanMs = fullAll && ready ? Math.max(0, fullAll.t - ready.t) : null;
  return {
    scenario: result.name,
    expect: result.expect,
    nodeCount: result.expectedNodes,
    readyMs: ready ? round(ready.t - result.navigationStartedAt) : null,
    fullAllMs: fullAll ? round(fullAll.t - result.navigationStartedAt) : null,
    previewAllMs: previewAll ? round(previewAll.t - result.navigationStartedAt) : null,
    fullSpanMs: fullSpanMs === null ? null : round(fullSpanMs),
    frameCount: frames.length,
    frameP50Ms: round(pct(0.5)),
    frameP95Ms: round(pct(0.95)),
    frameMaxMs: round(sorted[sorted.length - 1] ?? 0),
    framesOver12ms: frames.filter((d) => d > 12).length,
    framesOver33ms: frames.filter((d) => d > 33).length,
    longTaskCount: longDuringLoad.length,
    longTaskTotalMs: round(longDuringLoad.reduce((sum, entry) => sum + entry.duration, 0)),
    longTaskMaxMs: round(Math.max(0, ...longDuringLoad.map((entry) => entry.duration))),
    counts: { wrappers: last.wrappers, full: last.full, preview: last.preview, shell: last.shell },
    media: { videos: last.videos, editors: last.editors },
    errors: errors.slice(0, 5),
  };
}

function round(value) {
  return Math.round(value * 100) / 100;
}

async function measureForcedSelection(cdp, nodeCount) {
  await cdp.send("Runtime.evaluate", {
    expression: `(() => {
      window.__force = { start: null, doneAt: null, raf: [], selected: null };
      const force = window.__force;
      const loop = (t) => {
        force.raf.push(t);
        if (!force.doneAt) requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
      const check = () => {
        if (force.doneAt !== null) return;
        const wrappers = document.querySelectorAll(".react-flow__node").length;
        const fallback = document.querySelectorAll(".react-flow__node [data-render-level]").length;
        if (wrappers >= ${nodeCount} && fallback === 0) {
          force.doneAt = performance.now();
          return;
        }
        setTimeout(check, 10);
      };
      force.start = performance.now();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true, cancelable: true }));
      force.selected = document.querySelectorAll(".react-flow__node.selected").length;
      check();
    })()`,
    returnByValue: true,
  });
  const deadline = Date.now() + TIMEOUT_MS;
  for (;;) {
    const probe = await cdp.send("Runtime.evaluate", {
      expression: `(() => {
        const f = window.__force;
        return { doneAt: f?.doneAt ?? null, start: f?.start ?? null, selected: f?.selected ?? null };
      })()`,
      returnByValue: true,
    });
    const value = probe.result.value;
    if (value?.doneAt !== null && value?.doneAt !== undefined) {
      const raw = await cdp.send("Runtime.evaluate", {
        expression: "window.__force",
        returnByValue: true,
      });
      const force = raw.result.value;
      const frames = [];
      for (let i = 1; i < force.raf.length; i += 1) {
        if (force.raf[i] < force.start) continue;
        if (force.raf[i] > force.doneAt + 120) break;
        frames.push(force.raf[i] - force.raf[i - 1]);
      }
      const bench = await cdp.send("Runtime.evaluate", {
        expression: "window.__canvasBench.longtasks",
        returnByValue: true,
      });
      const longtasks = (bench.result.value || []).filter(
        (entry) => entry.start + entry.duration >= force.start && entry.start <= force.doneAt + 120,
      );
      return {
        selected: force.selected,
        mountMs: round(force.doneAt - force.start),
        frameCount: frames.length,
        frameMaxMs: round(Math.max(0, ...frames)),
        longTaskCount: longtasks.length,
        longTaskTotalMs: round(longtasks.reduce((sum, entry) => sum + entry.duration, 0)),
        longTaskMaxMs: round(Math.max(0, ...longtasks.map((entry) => entry.duration))),
        doneAt: force.doneAt,
      };
    }
    if (Date.now() > deadline) {
      return { selected: value?.selected ?? null, mountMs: null, timedOut: true, doneAt: null };
    }
    await sleep(20);
  }
}

async function measurePreviewRemount(cdp, nodeCount) {
  await cdp.send("Runtime.evaluate", {
    expression: `(() => {
      window.__remount = { start: null, doneAt: null, raf: [] };
      const remount = window.__remount;
      const loop = (t) => {
        remount.raf.push(t);
        if (!remount.doneAt) requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
      const check = () => {
        if (remount.doneAt !== null) return;
        const wrappers = document.querySelectorAll(".react-flow__node").length;
        const preview = document.querySelectorAll('.react-flow__node [data-render-level="preview"]').length;
        if (wrappers >= ${nodeCount} && preview >= ${nodeCount}) {
          remount.doneAt = performance.now();
          return;
        }
        setTimeout(check, 10);
      };
      remount.start = performance.now();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      check();
    })()`,
    returnByValue: true,
  });
  const deadline = Date.now() + TIMEOUT_MS;
  for (;;) {
    const probe = await cdp.send("Runtime.evaluate", {
      expression: "window.__remount?.doneAt ?? null",
      returnByValue: true,
    });
    const doneAt = probe.result.value;
    if (doneAt !== null && doneAt !== undefined) {
      const raw = await cdp.send("Runtime.evaluate", {
        expression: "window.__remount",
        returnByValue: true,
      });
      const remount = raw.result.value;
      const frames = [];
      for (let i = 1; i < remount.raf.length; i += 1) {
        if (remount.raf[i] < remount.start) continue;
        if (remount.raf[i] > remount.doneAt + 120) break;
        frames.push(remount.raf[i] - remount.raf[i - 1]);
      }
      const bench = await cdp.send("Runtime.evaluate", {
        expression: "window.__canvasBench.longtasks",
        returnByValue: true,
      });
      const longtasks = (bench.result.value || []).filter(
        (entry) => entry.start + entry.duration >= remount.start && entry.start <= remount.doneAt + 120,
      );
      return {
        mountMs: round(remount.doneAt - remount.start),
        frameCount: frames.length,
        frameMaxMs: round(Math.max(0, ...frames)),
        longTaskCount: longtasks.length,
        longTaskTotalMs: round(longtasks.reduce((sum, entry) => sum + entry.duration, 0)),
        longTaskMaxMs: round(Math.max(0, ...longtasks.map((entry) => entry.duration))),
      };
    }
    if (Date.now() > deadline) return { mountMs: null, timedOut: true };
    await sleep(20);
  }
}

async function runScenario({ cdp, db, scenario }) {
  const project = await api("/api/canvas/projects", {
    method: "POST",
    body: JSON.stringify({ name: `PERF ${scenario.name}` }),
  });
  const projectId = project.data.id;
  try {
    const document = buildDocument(scenario.kinds, scenario.viewport.zoom, scenario.viewport);
    await db.query("UPDATE canvas_projects SET canvas_data = $1, node_count = $2 WHERE id = $3", [
      JSON.stringify(document),
      scenario.kinds.length,
      projectId,
    ]);

    await cdp.send("Page.navigate", { url: "about:blank" });
    await sleep(150);
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: COLLECTOR_SCRIPT });
    const load = cdp.waitEvent("Page.loadEventFired", TIMEOUT_MS + 5000);
    await cdp.send("Page.navigate", {
      url: `${BASE_URL}/canvas/${projectId}?bench=${Date.now()}`,
    });
    await load;
    // 采集脚本在 document 起点注入，时间轴与 performance.now() 同一基准
    const navigationStartedAt = 0;

    const deadline = Date.now() + TIMEOUT_MS;
    let done = false;
    while (Date.now() < deadline) {
      const probe = await cdp.send("Runtime.evaluate", {
        expression: `(() => {
          const s = window.__canvasBench?.samples || [];
          const last = s[s.length - 1];
          if (!last) return null;
          return { wrappers: last.wrappers, full: last.full, preview: last.preview, shell: last.shell, t: last.t };
        })()`,
        returnByValue: true,
      });
      const value = probe.result.value;
      if (value) {
        if (scenario.expect === "full" && value.full >= scenario.kinds.length) {
          done = true;
          break;
        }
        if (
          (scenario.expect === "preview" || scenario.expect === "force" || scenario.expect === "remount") &&
          value.preview >= scenario.kinds.length
        ) {
          done = true;
          break;
        }
        if (
          scenario.expect === "progressive" &&
          value.wrappers >= scenario.kinds.length &&
          value.preview + value.shell > 0
        ) {
          done = true;
          break;
        }
      }
      await sleep(100);
    }
    await sleep(SETTLE_MS);
    let forced = null;
    if (scenario.expect === "force" || scenario.expect === "remount") {
      forced = await measureForcedSelection(cdp, scenario.kinds.length);
    }
    const remount = scenario.expect === "remount"
      ? await measurePreviewRemount(cdp, scenario.kinds.length)
      : null;
    const collected = await cdp.send("Runtime.evaluate", {
      expression: "window.__canvasBench",
      returnByValue: true,
    });
    const raw = collected.result.value;
    const endedAt = forced?.doneAt ?? raw.samples[raw.samples.length - 1]?.t ?? navigationStartedAt;
    return {
      ...summarize({
        ...raw,
        name: scenario.name,
        expect: scenario.expect,
        expectedNodes: scenario.kinds.length,
        navigationStartedAt,
        endedAt,
        settled: done,
      }),
      ...(forced ? { forced } : {}),
      ...(remount ? { remount } : {}),
      settled: done,
    };
  } finally {
    await api(`/api/canvas/projects/${projectId}`, { method: "DELETE" }).catch(() => {});
  }
}

async function main() {
  TOKEN = await login();
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  const chrome = await launchChrome();
  try {
    const { cdp } = chrome;
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send("Network.setCookie", {
      name: "leosa-auth-token",
      value: TOKEN,
      url: `${BASE_URL}/`,
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    });
    const selected = args.scenarios && args.scenarios !== "all"
      ? new Set(args.scenarios.split(","))
      : null;
    const results = [];
    for (const scenario of scenarios()) {
      if (selected && !selected.has(scenario.name)) continue;
      const result = await runScenario({ cdp, db, scenario });
      results.push(result);
      console.log(
        `${result.scenario.padEnd(20)} ready=${result.readyMs}ms fullAll=${result.fullAllMs}ms span=${result.fullSpanMs}ms p95=${result.frameP95Ms}ms max=${result.frameMaxMs}ms long=${result.longTaskCount}/${result.longTaskTotalMs}ms${result.forced ? ` force=${result.forced.mountMs}ms(${result.forced.longTaskCount}/${result.forced.longTaskTotalMs}ms)` : ""} counts=${JSON.stringify(result.counts)}`,
      );
    }
    writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), baseUrl: BASE_URL, results }, null, 2));
    console.log(`结果已写入 ${OUT}`);
  } finally {
    await chrome.close();
    await db.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
