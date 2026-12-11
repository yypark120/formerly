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
    case "draft": return reply(draft(msg.item, msg.context));
    case "draft-test": return reply(draft({ kind: "answer", question: "In one sentence, what is your most recent role?", field: "short text", limit: {} }, { job_title: "Test", company: "Test", site: "settings", posting: "" }));
    case "popup-detect": return reply(detectTab(msg.tabId));
    // ---- application log, saved answers, submission tracking (all local; see store below) ----
    case "app-start": return reply(appStart(msg.app, sender.tab && sender.tab.id));
    case "app-dupes": return reply(appDupes(msg.app));
    case "submit-attempt": return reply(submitAttempt(msg.app, sender.tab && sender.tab.id));
    case "app-submitted": if (sender.tab) chrome.storage.session.remove("sess_" + sender.tab.id); return reply(markSubmitted(msg.key, msg.how));
    case "learned-get": return reply(get("learned").then((l) => l || []));
    case "learned-save": return reply(learnSave(msg.items));
    case "session-check": return reply(sessionCheck(sender.tab && sender.tab.id, msg.host));
    case "open-apps": chrome.tabs.create({ url: chrome.runtime.getURL("apps.html") + (msg.hash || "") }); return false;
  }
  return false;
});

// ---------- drafting (optional; off until the user adds a key in Settings) ----------
// One request per question, to the free model the user picked: Chrome's built-in model, a local server
// (Ollama, LM Studio) or an OpenAI-compatible endpoint such as Gemini's free tier.
// Only the question, the posting text and the user's own facts are sent.
const DRAFT_RULES = `You draft answers for the user's job application. Write in the first person as the user.
Use only facts from the user's FACTS below. Never invent employers, titles, dates, numbers, tools or outcomes.
Plain, specific, no filler or cliches. Respect any word or character limit. Output only the answer text.
For "why this company / role" questions, tie the user's real experience to the posting.
Write the way a capable person writes when they're being direct: plain declarative sentences, concrete nouns and verbs, specific facts over adjectives. Don't open by restating the question, don't use em dashes, don't announce enthusiasm ("I'm excited/thrilled/passionate"), don't use "not only … but also" or "it's not X, it's Y" contrasts, don't stack three adjectives, don't ask rhetorical questions, and don't end on a sentence that sums up or sloganizes what you already said.
If the FACTS don't cover what the question needs (a specific personal story, a preference, salary, availability, anything only the user knows), reply with exactly one line: NEEDS_YOU: <what the user should supply>.`;
const COVER_RULES = `Write a cover letter: about 250-350 words, plain text, no address block or date line. Open with "Dear <Company> team," (or the hiring manager if the posting names one), name the role, give two short paragraphs tying specific facts to what the posting asks for, close in one or two sentences, and sign with the user's name from FACTS.`;
// Plain-writing check: a local scan for phrasing that reads as machine-written. A draft with hits gets one
// revision pass that names each problem; a clean draft costs nothing extra.
const TICS = [
  [/\s—\s|\w—\w/g, "em dash: use a comma, period or parentheses"],
  [/\bI(?:'m| am) (?:so |truly |really )?(?:excited|thrilled|passionate|eager|delighted)\b[^.]*/gi, "announced enthusiasm: show interest through a specific reason"],
  [/\b(?:delve|delving|tapestry|testament to|pivotal|seamless(?:ly)?|robust|synerg\w*|leverag\w+|spearhead\w*|fast-paced|ever-evolving|cutting-edge|game-chang\w+|unwavering|invaluable|holistic|myriad|plethora|realm|landscape of|navigate the|foster(?:ing)?|underscore[sd]?|showcas\w+|align(?:s|ed)? (?:perfectly )?with my)\b/gi, "stock wording: use a plain, specific word"],
  [/\bnot only\b[^.]*\bbut also\b/gi, "\"not only … but also\": state both points plainly"],
  [/\b(?:it'?s|this is|that'?s) not (?:just |merely |only )?[^.,;]{1,40}[,;—]\s*(?:it'?s|but)\b/gi, "\"not X, it's Y\" contrast: say what it is"],
  [/\b(?:in today'?s|in an era of|at the intersection of|i believe that|i am confident that|i would be a great fit|make a meaningful impact|hit the ground running|wear many hats)\b[^.]*/gi, "cliché: replace with a concrete fact"],
  [/[^.!?]*\?(?=\s|$)/g, "rhetorical question: make it a statement"],
];
function tics(text) {
  const hits = [];
  for (const [re, why] of TICS) for (const m of String(text).matchAll(re)) { const q = m[0].trim().slice(0, 90); if (q && !hits.some((h) => h.q === q)) hits.push({ q, why }); }
  return hits.slice(0, 8);
}
async function plainPass(ai, ask, text) {
  const hits = tics(text); if (!hits.length) return { text, fixed: 0 };
  const fix = `${ask}\n\nDRAFT:\n${text}\n\nRevise the draft. Fix only these problems and leave the rest alone:\n${hits.map((h) => `- "${h.q}" (${h.why})`).join("\n")}\nKeep every fact, the meaning and any length limit. Output only the revised text.`;
  try {
    const out = String((await callModel(ai, fix)) || "").trim();
    if (!out || /^NEEDS_YOU:/m.test(out)) return { text, fixed: 0 };
    return { text: out, fixed: hits.length - tics(out).length > 0 ? hits.length - tics(out).length : 0 };
  } catch (e) { return { text, fixed: 0 }; }
}
async function draft(item, ctx) {
  const { ai = {} } = await chrome.storage.local.get({ ai: {} });
  if (!ai.enabled || !["builtin", "openai"].includes(ai.provider) || (ai.tool === "gemini" && !ai.key)) return { error: "setup" };
  // The built-in model has a small context window, so it gets shorter excerpts.
  const small = ai.provider === "builtin";
  if (!String(ai.facts || "").trim()) return { error: "add your facts in Settings first, so drafts have something true to draw on" };
  const lim = item.limit || {};
  const ask = [
    `FACTS (the only source of truth):\n${String(ai.facts).slice(0, small ? 5000 : 30000)}`,
    ai.style ? `WRITING STYLE (match it):\n${String(ai.style).slice(0, small ? 800 : 4000)}` : "",
    `JOB: ${ctx.job_title || ""}${ctx.company ? " at " + ctx.company : ""}\nPOSTING (excerpt):\n${String(ctx.posting || "").slice(0, small ? 2000 : 8000)}`,
    item.kind === "cover_letter" ? COVER_RULES : `QUESTION (${item.field}): ${item.question}${lim.words ? `\nLimit: ${lim.words} words.` : ""}${lim.chars ? `\nLimit: ${lim.chars} characters.` : ""}`,
  ].filter(Boolean).join("\n\n");
  let text;
  try { text = await callModel(ai, ask); }
  catch (e) { return { error: String(e.message || e).slice(0, 200) }; }
  text = String(text || "").trim();
  const m = text.match(/^NEEDS_YOU:\s*(.*)$/m);
  if (m && text.length < 400) return { needs_you: m[1].trim() || "your facts don't cover this" };
  if (!text) return { error: "empty reply" };
  let plainNote = "";
  if (ai.plain !== false) { const p = await plainPass(ai, ask, text); text = p.text; if (p.fixed) plainNote = `Plain-writing check fixed ${p.fixed} phrase${p.fixed > 1 ? "s" : ""}.`; }
  if (plainNote && !(lim.words && text.split(/\s+/).length > lim.words) && !(lim.chars && text.length > lim.chars)) return { text, note: plainNote };
  if (lim.words && text.split(/\s+/).length > lim.words) return { text, note: `Over the ${lim.words}-word limit. Trim it before inserting.` };
  if (lim.chars && text.length > lim.chars) return { text, note: `Over the ${lim.chars}-character limit. Trim it before inserting.` };
  return { text };
}
const timed = (ms) => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };
const callModel = (ai, ask) => (ai.provider === "builtin" ? callBuiltin(ask) : callOpenAICompatible(ai, ask));
// Chrome's built-in model (Prompt API) is exposed to documents, not to this service worker, so it runs in an
// offscreen document.
async function callBuiltin(ask) {
  if (!(await chrome.offscreen.hasDocument().catch(() => false)))
    await chrome.offscreen.createDocument({ url: "offscreen.html", reasons: ["DOM_PARSER"], justification: "Run Chrome's built-in language model (Prompt API), which is only available to documents." }).catch((e) => { if (!/single offscreen/i.test(String(e))) throw e; });
  const r = await chrome.runtime.sendMessage({ type: "ja-offscreen-prompt", system: DRAFT_RULES, ask });
  if (!r || r.error) throw new Error((r && r.error) || "the built-in model didn't answer");
  return r.text;
}
async function callOpenAICompatible(ai, ask) {
  const base = String(ai.base || "http://localhost:11434/v1").replace(/\/$/, "");
  const r = await fetch(base + "/chat/completions", { method: "POST", headers: { "content-type": "application/json", ...(ai.key ? { authorization: "Bearer " + ai.key } : {}) },
    body: JSON.stringify({ model: ai.model || "llama3.1", messages: [{ role: "system", content: DRAFT_RULES }, { role: "user", content: ask }] }), signal: timed(120000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && (j.error.message || j.error)) || "HTTP " + r.status + " from " + base);
  return j.choices && j.choices[0] && j.choices[0].message ? j.choices[0].message.content : "";
}

// Toolbar icon: open the glass launcher on the page itself. Pages extensions can't touch (chrome://, Web Store)
// get the plain popup instead.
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

// After an install, update or reload, scripts already running in open tabs are cut off from the
// extension, so their buttons stop working. Put a fresh stub into every open tab the manifest covers.
chrome.runtime.onInstalled.addListener(async (d) => {
  // First install, or an update for someone who never finished setup: open the setup screen.
  const { setupDone } = await chrome.storage.local.get({ setupDone: false });
  if (d.reason === "install" || (d.reason === "update" && !setupDone)) chrome.tabs.create({ url: chrome.runtime.getURL("apps.html#setup") });
  const tabs = await chrome.tabs.query({ url: ["https://*/*"] });
  for (const t of tabs) chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ["stub.js"] }).catch(() => {});
});


// ---------- local store: applications + saved answers ----------
// Everything lives in chrome.storage.local on this machine. The Applications page exports it as CSV or JSON
// (to import into Notion, a spreadsheet or any tracker) and imports earlier applications for duplicate checks.
const get = async (k) => (await chrome.storage.local.get(k))[k];
const put = (k, v) => chrome.storage.local.set({ [k]: v });
let lock = Promise.resolve();
const withApps = (fn) => (lock = lock.then(async () => { const apps = (await get("apps")) || []; const r = await fn(apps); await put("apps", apps); return r; }, () => {}));

async function appStart(app, tabId) {
  const r = await withApps((apps) => {
    let a = apps.find((x) => x.key === app.key && x.status !== "submitted");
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
  const same = apps.filter((a) => a.key !== app.key || a.status === "submitted").filter((a) => (ck && a.companyKey === ck) || a.key === app.key);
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
    let x = apps.find((y) => y.key === app.key && y.status !== "submitted");
    if (!x) { x = { id: crypto.randomUUID(), status: "started", started: new Date().toISOString() }; apps.unshift(x); }
    Object.assign(x, app, { status: x.status === "submitted" ? "submitted" : "attempted", attempted: new Date().toISOString() });
    return x;
  });
  if (tabId != null) chrome.storage.session.set({ ["pend_" + tabId]: { key: app.key, t: Date.now() } });
  return a;
}
async function markSubmitted(key, how) {
  const a = await withApps((apps) => {
    const x = apps.find((y) => y.key === key && y.status !== "submitted") || apps.find((y) => y.key === key);
    if (x && x.status !== "submitted") Object.assign(x, { status: "submitted", submitted: new Date().toISOString(), confirmed_by: how || "success page" });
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
    if (!it || !it.q || it.text == null || String(it.text).trim() === "") continue;
    const i = list.findIndex((x) => x.nq === it.nq && x.kind === it.kind);
    const row = { id: i >= 0 ? list[i].id : crypto.randomUUID(), q: it.q, nq: it.nq, kind: it.kind, text: String(it.text).slice(0, 5000), company: it.company || null, saved: new Date().toISOString(), uses: i >= 0 ? list[i].uses || 0 : 0 };
    if (i >= 0) list[i] = row; else list.unshift(row);
  }
  await put("learned", list.slice(0, 1000));
  return { ok: true, count: list.length };
}
