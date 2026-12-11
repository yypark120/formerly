// Service worker: serves local config + PDFs to content scripts (no web_accessible_resources, no network).
const load = async (p) => (await fetch(chrome.runtime.getURL(p))).json();
let cache = null;
const files = new Map(); // spec.file -> { name, b64 }, so each PDF is read and encoded once per worker lifetime
async function config() {
  if (!cache) {
    // A profile loaded in Settings wins over profile.json in the folder (so nobody has to edit extension files).
    const { profileOverride } = await chrome.storage.local.get({ profileOverride: null });
    // Without a saved profile or a folder profile.json, use none: the example profile's made-up values must
    // never be typed into someone's real application.
    cache = { profile: profileOverride || await load("profile.json").catch(async () => ({ ...(await load("profile.example.json")), identity: {}, address: {}, location: {}, education: {}, experience: [], _blank: true })), fieldmap: await load("fieldmap.json"), routing: await load("routing.json"), roles: await load("roles.json").catch(() => ({ families: [] })) };
    // Resumes uploaded in the Profile tab join the profile's resume list; with no folder resumes they are the list.
    const { resumeLib, resumeDefault } = await chrome.storage.local.get({ resumeLib: [], resumeDefault: "" });
    if (resumeLib.length) {
      const r = cache.profile.resume = { ...(cache.profile.resume || {}) }; r.variants = { ...(r.variants || {}) };
      for (const e of resumeLib) r.variants[e.id] = { label: e.label || e.name, file: "", lib: true, keywords: e.keywords || "", terms: e.terms || {}, fams: e.fams || [] };
      if (!r.variants[r.default] || (!r.variants[r.default].lib && !r.variants[r.default].file)) r.default = resumeLib[0].id;
      if (r.variants.general && !r.variants.general.lib && r.default !== "general") delete r.variants.general;
    }
    // The user's "default resume" choice (Profile tab) is used whenever nothing matches clearly.
    const rr = cache.profile.resume;
    if (resumeDefault && rr && rr.variants && rr.variants[resumeDefault]) { cache.profile.resume = { ...rr, default: resumeDefault, userDefault: true }; }
  }
  return cache;
}
chrome.storage.onChanged.addListener((c, area) => { if (area === "local" && (c.profileOverride || c.resumeFiles || c.resumeLib || c.resumeDefault)) { cache = null; files.clear(); } });
async function file(which, variant) {
  const { profile } = await config();
  const r = profile.resume;
  const spec = which === "transcript" ? r.transcript : r.variants[variant] || r.variants[r.default];
  if (!spec) return { error: `no ${which} configured` };
  // A PDF uploaded in Settings wins over the file in the folder.
  if (which === "resume") {
    const { resumeFiles } = await chrome.storage.local.get({ resumeFiles: {} });
    const key = r.variants[variant] ? variant : r.default, up = resumeFiles[key];
    if (up) return { name: r.attach_as || up.name, b64: up.b64 };
  }
  const name = which === "transcript" ? (spec.attach_as || "Transcript.pdf") : (r.attach_as || spec.file.split("/").pop());
  const hit = files.get(spec.file); if (hit) return { name, b64: hit };
  const res = await fetch(chrome.runtime.getURL(spec.file)).catch(() => null);
  if (!res || !res.ok) {
    // No folder file for this role: use the default uploaded resume, then any uploaded one, so a single
    // uploaded PDF covers every role.
    if (which === "resume") {
      const { resumeFiles } = await chrome.storage.local.get({ resumeFiles: {} });
      const up = resumeFiles[r.default] || Object.values(resumeFiles)[0];
      if (up) return { name: r.attach_as || up.name, b64: up.b64 };
    }
    return { error: which === "resume" ? "no resume yet: upload one in the Profile tab" : `${spec.file} not found in extension folder` };
  }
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

const ENGINE = ["track.js", "content.js"]; // helpers first, then the engine

// Load the full engine into every frame of a tab (no-op where it is already loaded).
async function injectAll(tabId) {
  try { await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ENGINE }); }
  catch (e) { await chrome.scripting.executeScript({ target: { tabId }, files: ENGINE }).catch(() => {}); }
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
      return reply(chrome.scripting.executeScript({ target: { tabId: sender.tab.id, frameIds: [sender.frameId] }, files: ENGINE }).then(() => ({ ok: true })));
    case "main-click": // the page's own world: some sites (Jobvite) ignore clicks from the extension's world
      if (!sender.tab || !/^\[data-formerly-next\]$/.test(msg.selector)) return false;
      return reply(chrome.scripting.executeScript({ target: { tabId: sender.tab.id, frameIds: [sender.frameId] }, world: "MAIN", func: (sel) => { const b = document.querySelector(sel); if (b) b.click(); return !!b; }, args: [msg.selector] }).then((r) => ({ ok: !!(r && r[0] && r[0].result) })));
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
    case "popup-detect": return reply(detectTab(msg.tabId));
    // ---- application log, saved answers, submission tracking (all local; see store below) ----
    case "app-start": return reply(appStart(msg.app, sender.tab && sender.tab.id));
    case "app-dupes": return reply(appDupes(msg.app));
    case "submit-attempt": return reply(submitAttempt(msg.app, sender.tab && sender.tab.id));
    case "app-submitted": if (sender.tab) chrome.storage.session.remove("sess_" + sender.tab.id); return reply(markSubmitted(msg.key, msg.how));
    case "learned-get": return reply(get("learned").then((l) => l || []));
    case "learned-save": return reply(learnSave(msg.items));
    case "session-check": return reply(sessionCheck(sender.tab && sender.tab.id, msg.host));
    case "everywhere-state": return reply(Promise.all([hasAllSites(), chrome.storage.local.get({ pillEverywhere: true })]).then(([g, s]) => ({ on: g && s.pillEverywhere, granted: g })));
    case "everywhere-off": return reply(chrome.storage.local.set({ pillEverywhere: false }).then(() => chrome.permissions.remove({ origins: ALL_SITES })).then(() => ({ ok: true }), () => ({ ok: true })));
    case "open-apps": chrome.tabs.create({ url: chrome.runtime.getURL("apps.html") + (msg.hash || "") }); return false;
  }
  return false;
});

// Toolbar icon: open the glass launcher on injectable https:// pages, and pre-arm popup.html for browser pages
// (New Tab, chrome://, chrome-extension://, Web Store, http://) so a single click always opens the menu.
const canLaunchUrl = (u) => /^https:\/\//i.test(u || "") && !/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)\//i.test(u || "");
function syncActionPopup(tab) {
  if (!tab || tab.id == null) return;
  chrome.action.setPopup({ tabId: tab.id, popup: canLaunchUrl(tab.url) ? "" : "popup.html" }).catch(() => {});
}
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.url !== undefined || info.status === "loading") syncActionPopup(tab || { id: tabId, url: info.url });
});
chrome.tabs.onActivated.addListener(({ tabId }) => { chrome.tabs.get(tabId).then(syncActionPopup, () => {}); });
chrome.runtime.onStartup.addListener(() => { chrome.tabs.query({}).then((ts) => ts.forEach(syncActionPopup), () => {}); });
chrome.tabs.query({}).then((ts) => ts.forEach(syncActionPopup), () => {});

chrome.action.onClicked.addListener(async (tab) => {
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ENGINE });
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

// "Also on company career sites": the button on any HTTPS page with a form. That needs access to all
// sites, which is an optional permission the user grants from Settings or the toolbar menu. While it is
// granted and the setting is on, stub.js is registered for every HTTPS page outside the listed job sites.
const ALL_SITES = ["https://*/*"];
const JOB_SITES = chrome.runtime.getManifest().host_permissions.filter((h) => !ALL_SITES.includes(h));
const hasAllSites = () => chrome.permissions.contains({ origins: ALL_SITES });
async function syncEverywhere() {
  const [{ pillEverywhere }, granted, reg] = await Promise.all([
    chrome.storage.local.get({ pillEverywhere: true }), hasAllSites(),
    chrome.scripting.getRegisteredContentScripts({ ids: ["everywhere"] }).catch(() => []),
  ]);
  const want = granted && pillEverywhere;
  if (want && !reg.length) await chrome.scripting.registerContentScripts([{ id: "everywhere", matches: ALL_SITES, excludeMatches: JOB_SITES, js: ["stub.js"], runAt: "document_idle", allFrames: false, persistAcrossSessions: true }]).catch(() => {});
  if (!want && reg.length) await chrome.scripting.unregisterContentScripts({ ids: ["everywhere"] }).catch(() => {});
  return want;
}
chrome.permissions.onAdded.addListener((p) => { if ((p.origins || []).some((o) => ALL_SITES.includes(o))) chrome.storage.local.set({ pillEverywhere: true }).then(syncEverywhere); });
chrome.permissions.onRemoved.addListener(() => { syncEverywhere(); });
chrome.storage.onChanged.addListener((c, area) => { if (area === "local" && c.pillEverywhere) syncEverywhere(); });
chrome.runtime.onStartup.addListener(() => { syncEverywhere(); });

// After an install, update or reload, scripts already running in open tabs are cut off from the
// extension, so their buttons stop working. Put a fresh stub into every open tab the manifest covers.
chrome.runtime.onInstalled.addListener(async (d) => {
  // First install, or an update for someone who never finished setup: open the setup screen.
  // AI drafting was removed in 2.1; drop any stored provider settings and keys.
  chrome.storage.local.remove("ai").catch(() => {});
  const { setupDone } = await chrome.storage.local.get({ setupDone: false });
  if (d.reason === "install" || (d.reason === "update" && !setupDone)) chrome.tabs.create({ url: chrome.runtime.getURL("apps.html#setup") });
  await syncEverywhere();
  const tabs = await chrome.tabs.query({ url: ["https://*/*"] });
  for (const t of tabs) chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ["stub.js"] }).catch(() => {});
});


// ---------- local store: applications + saved answers ----------
// Everything lives in chrome.storage.local on this machine. The Applications page exports it as CSV or JSON
// (to import into Notion, a spreadsheet or any tracker) and imports earlier applications for duplicate checks.
const get = async (k) => (await chrome.storage.local.get(k))[k];
const put = (k, v) => chrome.storage.local.set({ [k]: v });
let lock = Promise.resolve();
// Statuses after the form was sent. Anything else (started, attempted) is still in progress.
const SENT = new Set(["submitted", "oa", "interview", "offer", "rejected", "withdrawn"]);
const withApps = (fn) => (lock = lock.then(async () => { const apps = (await get("apps")) || []; const r = await fn(apps); await put("apps", apps); return r; }, () => {}));

async function appStart(app, tabId) {
  const r = await withApps((apps) => {
    let a = apps.find((x) => x.key === app.key && !SENT.has(x.status));
    if (!a) { a = { id: crypto.randomUUID(), status: "started", started: new Date().toISOString(), ...app }; apps.unshift(a); }
    else Object.assign(a, { title: app.title || a.title, company: app.company || a.company, variant: app.variant || a.variant, updated: new Date().toISOString() });
    return a;
  });
  if (tabId != null) chrome.storage.session.set({ ["sess_" + tabId]: { host: app.host, variant: app.variant, key: app.key, t: Date.now() } });
  return r;
}
async function appDupes(app) {
  const apps = (await get("apps")) || [];
  const ck = app.companyKey;
  const same = apps.filter((a) => a.key !== app.key || SENT.has(a.status)).filter((a) => (ck && a.companyKey === ck) || a.key === app.key);
  return same.map((a) => ({ title: a.title, company: a.company, status: a.status, date: a.submitted || a.started, url: a.url, sameJob: a.key === app.key, sim: sim(a.title, app.title) }))
    .sort((x, y) => y.sameJob - x.sameJob || y.sim - x.sim).slice(0, 6);
}
function sim(a, b) {
  const t = (s) => new Set(String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length > 2 && !/^(the|and|for|with|intern|internship|summer|job|role)$/.test(w)));
  const A = t(a), B = t(b); if (!A.size || !B.size) return 0; let n = 0; for (const w of A) if (B.has(w)) n++; return n / (A.size + B.size - n);
}
// The user clicked a submit button. Keep the answers they sent; confirm once a success page shows.
async function submitAttempt(app, tabId) {
  const a = await withApps((apps) => {
    let x = apps.find((y) => y.key === app.key && !SENT.has(y.status));
    if (!x) { x = { id: crypto.randomUUID(), status: "started", started: new Date().toISOString() }; apps.unshift(x); }
    Object.assign(x, app, { status: SENT.has(x.status) ? x.status : "attempted", attempted: new Date().toISOString() });
    return x;
  });
  if (tabId != null) chrome.storage.session.set({ ["pend_" + tabId]: { key: app.key, t: Date.now() } });
  return a;
}
async function markSubmitted(key, how) {
  const a = await withApps((apps) => {
    const x = apps.find((y) => y.key === key && !SENT.has(y.status)) || apps.find((y) => y.key === key);
    if (x && !SENT.has(x.status)) Object.assign(x, { status: "submitted", submitted: new Date().toISOString(), confirmed_by: how || "success page" });
    return x;
  });
  return a || { error: "not found" };
}
// After a submit click the site may load a separate confirmation page: check each new page in that tab for 15 min.
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== "complete" || !/^https:/.test(tab.url || "")) return;
  const k = "pend_" + tabId, p = (await chrome.storage.session.get(k))[k];
  if (!p) return;
  if (Date.now() - p.t > 15 * 60e3) return chrome.storage.session.remove(k);
  for (const wait of [800, 2500, 6000]) {
    await new Promise((r) => setTimeout(r, wait));
    const [res] = await chrome.scripting.executeScript({ target: { tabId }, files: ["track.js"] }).then(() => chrome.scripting.executeScript({ target: { tabId }, func: () => window.__jaTrack.isSuccess() })).catch(() => [{}]);
    if (res && res.result) { chrome.storage.session.remove([k, "sess_" + tabId]); markSubmitted(p.key, "confirmation page"); return; }
  }
});
chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove(["pend_" + tabId, "sess_" + tabId]));
// Multi-page forms (Taleo, iCIMS, some Workday tenants): a fill in this tab on this host in the last 30 min
// means the next page of the same application should fill itself too.
async function sessionCheck(tabId, host) {
  if (tabId == null) return null;
  const k = "sess_" + tabId, s = (await chrome.storage.session.get(k))[k];
  if (!s || s.host !== host || Date.now() - s.t > 30 * 60e3) return null;
  const { autoSteps } = await chrome.storage.local.get({ autoSteps: true });
  return autoSteps ? s : null;
}
async function learnSave(items) {
  const list = (await get("learned")) || [];
  for (const it of items || []) {
    if (!it || !it.q || it.text == null || /^[\s\-–—.]*((please )?(select|choose)( one| an option)?)?[\s\-–—.…]*$/i.test(String(it.text))) continue; // empty or a dropdown placeholder
    const i = list.findIndex((x) => x.nq === it.nq && x.kind === it.kind);
    const row = { id: i >= 0 ? list[i].id : crypto.randomUUID(), q: it.q, nq: it.nq, kind: it.kind, text: String(it.text).slice(0, 5000), company: it.company || null, saved: new Date().toISOString(), uses: i >= 0 ? list[i].uses || 0 : 0 };
    if (i >= 0) list[i] = row; else list.unshift(row);
  }
  await put("learned", list.slice(0, 1000));
  return { ok: true, count: list.length };
}
