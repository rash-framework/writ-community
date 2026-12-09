// Minimal headless-Chromium driver over CDP (no Playwright installed). One Chromium per simulated user.
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
const BIN = process.env.CHROMIUM ?? `${homedir()}/.cache/ms-playwright/chromium_headless_shell-1148/chrome-linux/headless_shell`; // CHROMIUM: any Chrome or Chromium, as on CI
let port = 9400 + Math.floor(Math.random() * 400);
export async function launch(cookies, url) {
  const p = port++, proc = spawn(BIN, [`--remote-debugging-port=${p}`, `--user-data-dir=${mkdtempSync(tmpdir() + "/cdp-")}`, "--headless", "--no-sandbox", "--window-size=1400,1000", "about:blank"], { stdio: "ignore" });
  let tabs; for (let i = 0; i < 150 && !tabs; i++) { await new Promise((r) => setTimeout(r, 200)); tabs = await fetch(`http://localhost:${p}/json`).then((r) => r.json()).catch(() => null); } // a cold first start can take over 10 s
  if (!tabs) { proc.kill(); throw new Error(`Chrome did not start: ${BIN} (set CHROMIUM)`); }
  const ws = new WebSocket(tabs.find((t) => t.type === "page").webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  let id = 0; const wait = new Map(), events = []; ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) wait.get(d.id)?.(d); else events.push(d); }; // events: what the page reported (errors, failed requests), for the tests to check
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; wait.set(i, (d) => (d.error ? rej(new Error(JSON.stringify(d.error))) : res(d.result))); ws.send(JSON.stringify({ id: i, method, params })); });
  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable"); await send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 1000, deviceScaleFactor: 1, mobile: false });
  for (const c of cookies) await send("Network.setCookie", c);
  await send("Page.navigate", { url });
  const ev = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + " " + (r.exceptionDetails.exception?.description ?? "")); return r.result.value; };
  const until = async (expr, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(expr).catch(() => false)) return true; await new Promise((r) => setTimeout(r, 150)); } throw new Error("timeout: " + expr); };
  const shot = async (file) => (await import("node:fs")).writeFileSync(file, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
  return { send, ev, until, shot, events, close: () => { ws.close(); proc.kill(); } };
}
