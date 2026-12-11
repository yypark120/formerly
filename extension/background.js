// Service worker: serves local config + PDFs to content scripts (no web_accessible_resources, no network).
const load = async (p) => (await fetch(chrome.runtime.getURL(p))).json();
let cache = null;
const files = new Map(); // spec.file -> { name, b64 }, so each PDF is read and encoded once per worker lifetime
async function config() {
  if (!cache) cache = { profile: await load("profile.json").catch(() => load("profile.example.json")), fieldmap: await load("fieldmap.json"), routing: await load("routing.json") };
  return cache;
}
async function file(which, variant) {
  const { profile } = await config();
  const r = profile.resume;
  const spec = which === "transcript" ? r.transcript : r.variants[variant] || r.variants[r.default];
  if (!spec) return { error: `no ${which} configured` };
  const name = which === "transcript" ? (spec.attach_as || "Transcript.pdf") : (r.attach_as || spec.file.split("/").pop());
  const hit = files.get(spec.file); if (hit) return { name, b64: hit };
  const res = await fetch(chrome.runtime.getURL(spec.file)).catch(() => null);
  if (!res || !res.ok) return { error: `${spec.file} not found in extension folder` };
  const buf = new Uint8Array(await res.arrayBuffer());
  let s = ""; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  const b64 = btoa(s); files.set(spec.file, b64);
  return { name, b64 };
}

let fontB64 = null;
async function font() {
  if (!fontB64) {
    const buf = new Uint8Array(await (await fetch(chrome.runtime.getURL("fonts/Geist-Variable.woff2"))).arrayBuffer());
    let s = ""; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    fontB64 = btoa(s);
  }
  return { b64: fontB64 };
}

// Load the full engine into every frame of a tab (no-op where it is already loaded).
async function injectAll(tabId) {
  try { await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ["content.js"] }); }
  catch (e) { await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] }).catch(() => {}); }
}
async function fillTab(tabId, variant) {
  await injectAll(tabId);
  return chrome.tabs.sendMessage(tabId, { type: "fill", variant: variant || "auto" });
}
async function detectTab(tabId) {
  await injectAll(tabId);
  return chrome.tabs.sendMessage(tabId, { type: "detect" });
}
self.fillTab = fillTab;

chrome.runtime.onMessage.addListener((msg, sender, send) => {
  const reply = (p) => { p.then(send, (e) => send({ error: String(e && e.message || e) })); return true; };
  switch (msg.type) {
    case "config": return reply(config());
    case "file": return reply(file(msg.which, msg.variant));
    case "font": return reply(font());
    case "inject": // from stub.js: load the engine into the asking frame only
      if (!sender.tab) return false;
      return reply(chrome.scripting.executeScript({ target: { tabId: sender.tab.id, frameIds: [sender.frameId] }, files: ["content.js"] }).then(() => ({ ok: true })));
    case "report":
      if (sender.tab) chrome.storage.session.set({ ["report_" + sender.tab.id]: msg.report });
      return false;
    case "progress":
      if (sender.tab) {
        const k = "report_" + sender.tab.id;
        chrome.storage.session.get(k).then((o) => { if (o[k]) chrome.storage.session.set({ [k]: { ...o[k], live: { done: msg.done, total: msg.total, left: msg.left } } }); });
      }
      return false;
    case "popup-fill": return reply(fillTab(msg.tabId, msg.variant));
    case "launcher-fill": return sender.tab ? reply(fillTab(sender.tab.id, msg.variant)) : false;
    case "launcher-detect": return sender.tab ? reply(detectTab(sender.tab.id)) : false;
    case "open-resume":
      config().then(({ profile }) => { const v = profile.resume.variants[msg.variant] || profile.resume.variants[profile.resume.default]; if (v) chrome.tabs.create({ url: chrome.runtime.getURL(v.file), index: sender.tab ? sender.tab.index + 1 : undefined }); });
      return false;
    case "draft-request": return reply(bridge("POST", "/requests", { items: msg.items, context: msg.context }));
    case "draft-poll": return reply(bridge("GET", "/requests?ids=" + encodeURIComponent(msg.ids.join(","))));
    case "draft-ack": bridge("POST", "/ack", { id: msg.id, status: msg.status }).catch(() => {}); return false;
    case "popup-detect": return reply(detectTab(msg.tabId));
  }
  return false;
});

// Local MCP bridge (autofill/bridge/server.mjs, started by Claude Code): queues questions for Claude to draft.
const BRIDGE = "http://127.0.0.1:8770";
async function bridge(method, path, body) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 4000);
  try {
    const r = await fetch(BRIDGE + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, signal: ctl.signal });
    if (!r.ok) return { error: "bridge HTTP " + r.status };
    return await r.json();
  } catch (e) { return { error: "not reachable on 127.0.0.1:8770" }; }
  finally { clearTimeout(t); }
}

// Toolbar icon: open the glass launcher on the page itself. Pages extensions can't touch (chrome://, Web Store)
// get the plain popup instead.
chrome.action.onClicked.addListener(async (tab) => {
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
    await chrome.tabs.sendMessage(tab.id, { type: "launcher" }, { frameId: 0 });
  } catch (e) {
    await chrome.action.setPopup({ tabId: tab.id, popup: "popup.html" });
    chrome.action.openPopup().catch(() => {});
  }
});

chrome.commands.onCommand.addListener(async (cmd) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  if (cmd === "fill") fillTab(tab.id, "auto").catch(() => {});
  if (cmd === "next") { await injectAll(tab.id); chrome.tabs.sendMessage(tab.id, { type: "next" }).catch(() => {}); }
});

// After an install, update or reload, scripts already running in open tabs are cut off from the
// extension, so their buttons stop working. Put a fresh stub into every open tab the manifest covers.
chrome.runtime.onInstalled.addListener(async () => {
  const tabs = await chrome.tabs.query({ url: ["https://*/*"] });
  for (const t of tabs) chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ["stub.js"] }).catch(() => {});
});
