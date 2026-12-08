// Fidelity run: shows every scene in the library on one monitor of a TEST host and records how it went.
// The host must run with DevTools on 127.0.0.1:<port> and the Wallpapers menu open (dev.ps1 -DevTools -Menu).
//
//   node run.mjs --out <dir> --monitor MSI1462 [--port 9333] [--log <host.log>] [--only key1,key2] [--retry | --again]
// --monitor is the monitor's model id, as the menu shows it.
//
// Per scene, one JSON line in <out>/results.jsonl (finished scenes are skipped on a restart, so the run can resume):
// state (running / failed / timeout / interrupted), load time, the page's diagnostics with their level, exceptions
// and failed requests seen after the page was found, measured fps, and three JPEG captures (img/<id>-a|b|c.jpg:
// 3 s after "running", 1 s later for motion, and at 10 s once lazy assets have loaded). --retry re-runs the scenes
// whose last result was not "running"; --again re-runs every chosen scene (after a fix). Captures of Workshop wallpapers belong to their authors: keep <out> out of git.
import fs from "node:fs";
import path from "node:path";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const out = arg("--out"), model = arg("--monitor"), port = +arg("--port", 9333), logFile = arg("--log");
const only = arg("--only")?.split(",");
const retry = process.argv.includes("--retry"), again = process.argv.includes("--again");
if (!out || !model) { console.error("usage: node run.mjs --out <dir> --monitor <model id> [--port] [--log] [--only] [--retry]"); process.exit(2); }
fs.mkdirSync(path.join(out, "img"), { recursive: true });
const resultsFile = path.join(out, "results.jsonl");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const withTimeout = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error(`timeout: ${what}`); })]);

async function targets() {
  return withTimeout(fetch(`http://127.0.0.1:${port}/json`).then(r => r.json()), 5000, "target list");
}

/** A DevTools session on one page target. Every call times out; events are collected while connected. */
async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await withTimeout(new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; }), 5000, "connect");
  let id = 0; const waiting = new Map(); const events = [];
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); }
    else if (d.method) events.push(d);
  };
  const send = (method, params = {}, ms = 10000) => withTimeout(new Promise(r => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); }), ms, method);
  const evaluate = async (expression, ms = 10000) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, ms);
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
    return r.result?.result?.value;
  };
  return { send, evaluate, events, close: () => ws.close() };
}

const sceneTargets = async () => (await targets()).filter(t => t.type === "page" && t.url.includes("/scene.html"));

async function main() {
  const menuT = (await targets()).find(t => t.type === "page" && t.url.includes("/menu/index.html"));
  if (!menuT) throw new Error("open the Wallpapers menu on the test host (dev.ps1 -Menu)");
  const menu = await connect(menuT);
  const state = await menu.evaluate(`call("state").then(s => s)`, 20000);
  const device = state.monitors.find(m => m.model === model)?.device;
  if (!device) throw new Error(`no monitor ${model}; there are ${state.monitors.map(m => m.model).join(", ")}`);
  const items = state.library.filter(i => i.supported && (i.type === "scene" || i.type === "preset") && (!only || only.includes(i.key)));
  const done = new Map();
  if (fs.existsSync(resultsFile))
    for (const line of fs.readFileSync(resultsFile, "utf8").split("\n").filter(Boolean)) { const r = JSON.parse(line); done.set(r.key, r); }
  const todo = items.filter(i => again ? true : retry ? done.get(i.key)?.state !== "running" : !done.has(i.key));
  console.log(`${items.length} scenes, ${todo.length} to run`);

  for (const [n, item] of todo.entries()) {
    const r = { key: item.key, title: item.title, type: item.type, at: new Date().toISOString() };
    const t0 = Date.now();
    const logStart = logFile && fs.existsSync(logFile) ? fs.statSync(logFile).size : 0;
    let page = null;
    try {
      const before = new Set((await sceneTargets()).map(t => t.id));
      await menu.evaluate(`call("assign", ${JSON.stringify({ device, key: item.key })}).then(() => "ok")`, 30000);
      // The new monitor window has a new scene page: wait for a target that wasn't there before.
      let target = null;
      for (let i = 0; i < 60 && !target; i++) { target = (await sceneTargets()).find(t => !before.has(t.id)); if (!target) await sleep(250); }
      if (!target) throw new Error("no new scene page appeared");
      page = await connect(target);
      await page.send("Runtime.enable"); await page.send("Network.enable"); await page.send("Log.enable");
      let st = null;
      const deadline = Date.now() + 90000;
      while (Date.now() < deadline) {
        st = await page.evaluate(`window.laioScene ? laioScene.state : "none"`).catch(() => "none");
        if (st === "running" || st === "failed") break;
        await sleep(250);
      }
      r.state = st === "running" || st === "failed" ? st : "timeout";
      r.foundMs = Date.now() - t0;
      if (r.state === "running") {
        const capture = async name => {
          const shot = await page.send("Page.captureScreenshot", { format: "jpeg", quality: 72, clip: { x: 0, y: 0, width: 1920, height: 1080, scale: 0.5 } }, 15000);
          fs.writeFileSync(path.join(out, "img", `${item.key.replace(/[^\w.-]/g, "_")}-${name}.jpg`), Buffer.from(shot.result.data, "base64"));
        };
        await sleep(3000); await capture("a");
        await sleep(1000); await capture("b");
        await sleep(6000); await capture("c");
        r.fps = await page.evaluate(`laioScene.inst.stats?.fps ?? null`).catch(() => null);
      }
      const info = await page.evaluate(`JSON.stringify({ loadMs: laioScene.loadMs ?? null, error: laioScene.error ?? null, diag: laioScene.diag || [] })`).catch(() => null);
      Object.assign(r, info ? JSON.parse(info) : {});
      r.exceptions = page.events.filter(e => e.method === "Runtime.exceptionThrown").map(e => (e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text || "").slice(0, 300));
      r.failedRequests = page.events.filter(e => e.method === "Network.loadingFailed" && !e.params.canceled).map(e => e.params.errorText).slice(0, 20);
      r.consoleErrors = page.events.filter(e => e.method === "Log.entryAdded" && e.params.entry.level === "error").map(e => `${e.params.entry.text} ${e.params.entry.url || ""}`.slice(0, 300)).slice(0, 20);
      // A lock or anything else that paused the monitor makes this run meaningless: mark it for a retry.
      const mon = (await menu.evaluate(`call("state").then(s => s.monitors)`, 20000)).find(m => m.device === device);
      if (mon?.paused) r.state = "interrupted";
    } catch (e) {
      r.state = r.state && r.state !== "running" ? r.state : "harness-error";
      r.harnessError = String(e.message || e);
    } finally {
      page?.close();
    }
    if (logFile && fs.existsSync(logFile)) {
      const buf = fs.readFileSync(logFile);
      r.hostLog = buf.subarray(logStart).toString("utf8").split(/\r?\n/).filter(l => /scene|fail|error|crash|renderer/i.test(l)).slice(0, 20);
    }
    r.totalMs = Date.now() - t0;
    fs.appendFileSync(resultsFile, JSON.stringify(r) + "\n");
    console.log(`[${n + 1}/${todo.length}] ${r.state} ${r.loadMs ?? "-"} ms ${item.key} ${item.title}`);
  }
  menu.close();
}

main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
