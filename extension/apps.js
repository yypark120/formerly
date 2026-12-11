// Applications, saved answers, settings and first-run setup. Everything reads and writes chrome.storage.local.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const h = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const store = { get: (d) => chrome.storage.local.get(d), set: (o) => chrome.storage.local.set(o) };
const T = window.__jaTrack;
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "");
const STATUS = { submitted: "Submitted", attempted: "Submit clicked", started: "Started" };
let saidTimer = null;
const said = (t) => { $("#saved").textContent = t; clearTimeout(saidTimer); saidTimer = setTimeout(() => ($("#saved").textContent = ""), 2500); };

// ---------- theme ----------
async function applyTheme(t) {
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  $$(".seg button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.t === (t || "auto"))));
}
$$(".seg button").forEach((b) => (b.onclick = () => { store.set({ theme: b.dataset.t }); applyTheme(b.dataset.t); }));

// ---------- tabs ----------
function showTab(id) {
  $$("[role=tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === id)));
  $$("[role=tabpanel]").forEach((p) => (p.hidden = p.id !== id));
}
$$("[role=tab]").forEach((b) => (b.onclick = () => { history.replaceState(null, "", "#" + b.dataset.tab); showTab(b.dataset.tab); }));

// ---------- applications ----------
let APPS = [];
function renderApps() {
  const q = $("#q").value.trim().toLowerCase(), st = $("#status").value;
  const rows = APPS.filter((a) => (!st || a.status === st) && (!q || `${a.company} ${a.title}`.toLowerCase().includes(q)));
  $("#appsEmpty").hidden = APPS.length > 0; $("#appList").hidden = !rows.length;
  const sub = APPS.filter((a) => a.status === "submitted").length;
  $("#count").textContent = APPS.length ? `${APPS.length} application${APPS.length > 1 ? "s" : ""} · ${sub} submitted` : "";
  $("#appList").innerHTML = rows.map((a) => `<button class="item" data-id="${h(a.id)}"><span class="t">${h(a.title || "Untitled role")}</span><span class="r"><span class="st ${h(a.status)}">${h(STATUS[a.status] || a.status)}</span><br>${h(fmtDate(a.submitted || a.started))}</span><span class="m">${h(a.company || "")}${a.variant ? " · " + h(a.variant) : ""}${a.ats && a.ats !== "generic" ? " · " + h(a.ats) : ""}${a.imported ? " · imported" : ""}</span></button>`).join("");
}
$("#q").oninput = renderApps; $("#status").onchange = renderApps;
$("#appList").onclick = (e) => { const b = e.target.closest(".item"); if (b) openApp(b.dataset.id); };
let current = null;
function openApp(id) {
  const a = APPS.find((x) => x.id === id); if (!a) return; current = a;
  $("#dTitle").textContent = a.title || "Untitled role";
  $("#dMeta").textContent = [a.company, STATUS[a.status], a.submitted ? "submitted " + fmtDate(a.submitted) : "started " + fmtDate(a.started), a.variant && "resume: " + a.variant].filter(Boolean).join(" · ");
  const qa = (a.answers || []).map((x) => `<div class="qa"><div class="q">${h(x.q)}</div><div class="a">${h(x.a)}</div></div>`).join("");
  $("#dBody").innerHTML = (a.cover_letter ? `<h2 style="margin-top:14px">Cover letter</h2><div class="qa"><div class="a">${h(a.cover_letter)}</div></div>` : "") +
    (qa ? `<h2 style="margin-top:14px">Answers sent</h2>${qa}` : `<p class="hint">No answers recorded. They're saved when you click the form's submit button.</p>`);
  $("#dOpen").href = a.url || "#"; $("#dOpen").hidden = !a.url;
  $("#dStatus").value = a.status;
  $("#drawer").hidden = $("#scrim").hidden = false; $("#dClose").focus();
}
const closeDrawer = () => { $("#drawer").hidden = $("#scrim").hidden = true; current = null; };
$("#dClose").onclick = closeDrawer; $("#scrim").onclick = closeDrawer;
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#drawer").hidden) closeDrawer(); });
$("#dStatus").onchange = async () => { if (!current) return; current.status = $("#dStatus").value; if (current.status === "submitted" && !current.submitted) current.submitted = new Date().toISOString(); await store.set({ apps: APPS }); renderApps(); };
$("#dDelete").onclick = async () => { if (!current || !confirm(`Delete ${current.title} at ${current.company}?`)) return; APPS = APPS.filter((a) => a !== current); await store.set({ apps: APPS }); closeDrawer(); renderApps(); };

function download(name, text, type) { const u = URL.createObjectURL(new Blob([text], { type })); const a = document.createElement("a"); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); }
const csvCell = (v) => { const s = String(v == null ? "" : v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
$("#exportCsv").onclick = () => {
  const cols = ["company", "title", "status", "started", "submitted", "variant", "ats", "url"];
  download(`applications-${new Date().toISOString().slice(0, 10)}.csv`, [cols.join(",")].concat(APPS.map((a) => cols.map((c) => csvCell(a[c])).join(","))).join("\n"), "text/csv");
};
$("#exportJson").onclick = () => download(`applications-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(APPS, null, 2), "application/json");
function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ",") { row.push(cell); cell = ""; } else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = (rows.shift() || []).map((x) => x.trim().toLowerCase());
  return rows.filter((r) => r.some((x) => x.trim())).map((r) => Object.fromEntries(head.map((k, i) => [k, (r[i] || "").trim()])));
}
$("#importFile").onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return; const text = await f.text(); e.target.value = "";
  let rows; try { rows = /\.json$/i.test(f.name) ? JSON.parse(text) : parseCsv(text); } catch (err) { return alert("Couldn't read that file: " + err.message); }
  if (!Array.isArray(rows)) return alert("Expected a list of applications.");
  let n = 0;
  for (const r of rows) {
    const company = r.company || r.Company || "", title = r.title || r.role || r.Role || r.Title || "";
    if (!company && !title) continue;
    const url = r.url || r.link || r.URL || "";
    const date = r.submitted || r.date || r.applied || r["date applied"] || r.started || "";
    const key = url ? T.jobKey(url) : `imported:${T.companyKey(company)}:${title.toLowerCase()}`;
    if (APPS.some((a) => a.key === key || (a.companyKey === T.companyKey(company) && (a.title || "").toLowerCase() === title.toLowerCase()))) continue;
    const iso = date && !isNaN(Date.parse(date)) ? new Date(date).toISOString() : new Date().toISOString();
    APPS.push({ id: r.id || crypto.randomUUID(), key, url, company, companyKey: T.companyKey(company), title, status: r.status && STATUS[r.status] ? r.status : "submitted", started: iso, submitted: iso, imported: true, variant: r.variant || "", answers: r.answers || [] });
    n++;
  }
  APPS.sort((a, b) => Date.parse(b.submitted || b.started) - Date.parse(a.submitted || a.started));
  await store.set({ apps: APPS }); renderApps(); alert(`Imported ${n} application${n === 1 ? "" : "s"}.`);
};

// ---------- saved answers ----------
let LEARNED = [];
function renderAnswers() {
  $("#ansEmpty").hidden = LEARNED.length > 0; $("#ansList").hidden = !LEARNED.length;
  $("#ansList").innerHTML = LEARNED.map((r, i) => `<div class="ans"><div class="q">${h(r.q)}</div><textarea rows="${Math.min(8, Math.max(1, Math.ceil(String(r.text).length / 90)))}" data-i="${i}" aria-label="Saved answer">${h(r.text)}</textarea><div class="meta"><span>${h(r.kind)}${r.company ? " · only at " + h(r.company) : ""} · saved ${h(fmtDate(r.saved))}</span><span class="sp"></span><button class="btn ghost danger" data-del="${i}">Delete</button></div></div>`).join("");
}
$("#ansList").addEventListener("change", async (e) => { const t = e.target.closest("textarea[data-i]"); if (!t) return; LEARNED[+t.dataset.i].text = t.value; await store.set({ learned: LEARNED }); said("Saved."); });
$("#ansList").addEventListener("click", async (e) => { const b = e.target.closest("[data-del]"); if (!b) return; LEARNED.splice(+b.dataset.del, 1); await store.set({ learned: LEARNED }); renderAnswers(); });

// ---------- profile ----------
const P = window.JAProfile;
let BASE = null, M0 = null, M = null, FOLDER = false;
const clone = (o) => JSON.parse(JSON.stringify(o));
// A fresh install has only profile.example.json: start from it with every personal value blanked.
function blankFrom(ex) {
  const p = clone(ex || {});
  p.identity = { phone_country: (ex.identity || {}).phone_country, phone_type: (ex.identity || {}).phone_type };
  p.address = {}; p.location = {}; p.education = {}; p.experience = [];
  for (const k of ["work_authorized", "sponsorship", "us_citizen", "relocate", "onsite", "start_date", "internship_term", "graduating_2028", "enrolled_student", "prior_employment"]) delete (p.answers || {})[k];
  p.resume = { default: "general", attach_as: "", variants: { general: { label: "Resume", file: "resumes/Resume.pdf" } } };
  return p;
}
async function loadBase() {
  const { profileOverride } = await store.get({ profileOverride: null });
  const fetchJson = (f) => fetch(chrome.runtime.getURL(f)).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const folder = await fetchJson("profile.json"); FOLDER = !!folder && !P.isExample(folder);
  BASE = profileOverride || (FOLDER ? folder : blankFrom(await fetchJson("profile.example.json")));
  M0 = P.toModel(BASE); M = clone(M0);
  const src = profileOverride ? "Saved in this browser." : FOLDER ? "Using profile.json from the extension folder." : "Not set up yet.";
  $("#profileState").textContent = src; $("#profileClear").hidden = !(profileOverride && FOLDER);
  const { resumeFiles } = await store.get({ resumeFiles: {} });
  $$("[data-attach]").forEach((c) => (c.checked = !FOLDER && !Object.keys(resumeFiles).length));
  renderProfile();
}
function renderProfile() {
  $$(".pform").forEach((box) => P.renderSections(box, box.dataset.sections.split(","), M));
  P.renderExperience($("#xpList"), M);
  const n = M.experience.length;
  $$("[data-xp-count]").forEach((e) => (e.textContent = n ? `Found ${n} job${n > 1 ? "s" : ""} for work-history sections. Review them in the Profile tab after setup.` : ""));
  renderResumes();
}
let pTimer = null;
const psaid = (t) => { $("#psaved").textContent = t; said(t); };
function saveProfile(now) {
  clearTimeout(pTimer);
  const go = async () => {
    const p = P.apply(BASE, M, M0); await store.set({ profileOverride: p });
    psaid("Profile saved."); $("#profileState").textContent = "Saved in this browser."; $("#profileClear").hidden = !FOLDER;
  };
  if (now) return go();
  pTimer = setTimeout(go, 500);
}
document.addEventListener("input", (e) => {
  const f = e.target.closest(".pform [data-k]"); if (!f) return;
  M[f.dataset.k] = f.value.trim();
  $$(`.pform [data-k="${f.dataset.k}"]`).forEach((o) => { if (o !== f) o.value = f.value; });
  saveProfile();
});
document.addEventListener("change", (e) => { if (e.target.closest(".pform select[data-k]")) e.target.dispatchEvent(new Event("input", { bubbles: true })); });
$("#xpList").addEventListener("input", (e) => {
  const f = e.target.closest("[data-x]"); if (!f) return;
  const i = +f.closest(".xp").dataset.i, path = f.dataset.x.split(".");
  const v = f.type === "checkbox" ? f.checked : f.value.trim();
  if (path.length === 2) M.experience[i][path[0]][path[1]] = v; else M.experience[i][path[0]] = v;
  if (f.dataset.x === "current") { if (v) M.experience[i].end = { month: "", year: "" }; P.renderExperience($("#xpList"), M); }
  saveProfile();
});
$("#xpList").addEventListener("change", (e) => { if (e.target.matches("select[data-x], input[type=checkbox][data-x]")) e.target.dispatchEvent(new Event("input", { bubbles: true })); });
$("#xpList").addEventListener("click", (e) => {
  if (e.target.closest("[data-xadd]")) {
    M.experience.push({ title: "", company: "", location: "", start: { month: "", year: "" }, end: { month: "", year: "" }, current: false, description: "" });
    P.renderExperience($("#xpList"), M); $$("#xpList .xp").pop().querySelector("input").focus(); saveProfile();
  }
  const d = e.target.closest("[data-xdel]");
  if (d) { M.experience.splice(+d.dataset.xdel, 1); P.renderExperience($("#xpList"), M); saveProfile(); }
});
const b64 = (buf) => { const u = new Uint8Array(buf); let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
async function parseFile(file, scope) {
  const outs = $$("[data-parse-out]");
  if (!file || !/\.(pdf|docx)$/i.test(file.name)) { outs.forEach((o) => (o.textContent = "Use a PDF or a Word .docx file. Older .doc files: save as .docx or PDF first.")); return; }
  outs.forEach((o) => (o.textContent = "Reading " + file.name + "…"));
  try {
    const buf = await file.arrayBuffer();
    const lines = await P.resumeLines(buf.slice(0));
    const found = P.parseResume(lines);
    // A resume with a different name is a different person: clear what the old profile said about them.
    if (found.first_name && (M.first_name || M.last_name) && (found.first_name.toLowerCase() !== M.first_name.toLowerCase() || (found.last_name || "").toLowerCase() !== M.last_name.toLowerCase())) {
      for (const sec of ["contact", "education", "location"]) for (const [k] of P.SECTIONS[sec].fields) M[k] = "";
      M.experience = [];
    }
    const keys = Object.keys(found).filter((k) => k !== "experience" && found[k]);
    for (const k of keys) M[k] = found[k];
    if (found.experience.length) M.experience = found.experience;
    const attach = scope && scope.querySelector("[data-attach]");
    if (attach && attach.checked) await addToLibrary(file, buf, lines);
    renderProfile(); await saveProfile(true);
    const n = found.experience.length;
    outs.forEach((o) => (o.textContent = keys.length || n
      ? `Filled ${keys.length} field${keys.length === 1 ? "" : "s"}${n ? ` and ${n} job${n > 1 ? "s" : ""}` : ""} from ${file.name}. Check them below.`
      : "Couldn't read text from this file (a scanned PDF is an image). Fill the fields in by hand."));
  } catch (err) { outs.forEach((o) => (o.textContent = "Couldn't read this file: " + String(err.message || err).slice(0, 120))); }
}
document.addEventListener("change", (e) => { const inp = e.target.closest("input[data-parse]"); if (!inp) return; parseFile(inp.files[0], inp.closest(".card, .step")); inp.value = ""; });
$$("[data-drop]").forEach((z) => {
  z.addEventListener("dragover", (e) => { e.preventDefault(); z.classList.add("over"); });
  z.addEventListener("dragleave", () => z.classList.remove("over"));
  z.addEventListener("drop", (e) => { e.preventDefault(); z.classList.remove("over"); parseFile(e.dataTransfer.files[0], z.closest(".card, .step")); });
});
let ROLES = null;
const rolesData = async () => ROLES || (ROLES = await fetch(chrome.runtime.getURL("roles.json")).then((r) => r.json()).catch(() => ({ families: [] })));
const famLabel = (id) => ((ROLES && ROLES.families.find((f) => f.id === id)) || {}).label || id;
// Resume library: any number of PDFs, each matched to postings by its own text plus optional keywords.
async function addToLibrary(file, buf, lines) {
  buf = buf || await file.arrayBuffer();
  lines = lines || await P.resumeLines(buf.slice(0)).catch(() => []);
  const text = lines.map((l) => l.text).join("\n");
  const id = "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const { resumeLib, resumeFiles } = await store.get({ resumeLib: [], resumeFiles: {} });
  const label = file.name.replace(/\.(pdf|docx)$/i, "").replace(/[_-]+/g, " ").replace(/\b(resume|cv)\b/gi, "").split(/\s+/).filter((w) => !M || ![M.first_name, M.last_name, M.preferred_name].some((n) => n && n.toLowerCase() === w.toLowerCase())).join(" ").trim() || "Resume";
  const fams = T.families(await rolesData(), label, text).slice(0, 3).map((f) => f.id);
  resumeLib.push({ id, name: file.name, label, keywords: "", terms: T.terms(text), fams, added: Date.now() });
  resumeFiles[id] = { name: file.name, b64: b64(buf) };
  await store.set({ resumeLib, resumeFiles });
  return id;
}
async function renderResumes() {
  await rolesData();
  const { resumeFiles, resumeLib } = await store.get({ resumeFiles: {}, resumeLib: [] });
  const vars = FOLDER ? (BASE && BASE.resume && BASE.resume.variants) || {} : {};
  const folderRows = Object.entries(vars).map(([k, v]) => `<div class="row"><span class="rv">${h(v.label || k)}</span><span class="pill-s">${resumeFiles[k] ? "Uploaded: " + h(resumeFiles[k].name) : "Folder: " + h(v.file || "none")}</span><span class="sp"></span><label class="btn" tabindex="0">Replace file<input type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" data-var="${h(k)}" hidden></label>${resumeFiles[k] ? `<button class="btn ghost" data-unvar="${h(k)}">Remove</button>` : ""}</div>`).join("");
  const libRows = resumeLib.map((e, i) => `<div class="lib" data-li="${i}"><div class="grid">
      <label>Name<input data-l="label" value="${h(e.label)}"></label>
      <label>Use for <span class="hint">(optional keywords, comma-separated)</span><input data-l="keywords" value="${h(e.keywords)}" placeholder="e.g. data, analytics, sql"></label></div>
      <div class="row"><span class="pill-s">${h(e.name)} · ${Object.keys(e.terms || {}).length ? (e.fams && e.fams.length ? "Looks like: " + h(e.fams.map(famLabel).join(", ")) : "text read") : "no text found: matching uses keywords only"}</span><span class="sp"></span><button class="btn ghost danger" data-ldel="${i}">Remove</button></div></div>`).join("");
  const opts = [...Object.entries(vars).map(([k, v]) => [k, v.label || k]), ...resumeLib.map((e) => [e.id, e.label || e.name])];
  const { resumeDefault } = await store.get({ resumeDefault: "" });
  const defRow = opts.length > 1 ? `<div class="row defrow"><label for="resumeDefault"><b>Default resume</b> <span class="hint">used when no resume clearly fits a posting</span></label><span class="sp"></span><select id="resumeDefault"><option value="">${FOLDER ? "As set in routing.json" : "First uploaded"}</option>${opts.map(([k, l]) => `<option value="${h(k)}"${k === resumeDefault ? " selected" : ""}>${h(l)}</option>`).join("")}</select></div>` : "";
  $("#resumeRows").innerHTML = defRow + (folderRows ? `<p class="hint">From the extension folder (routing.json picks between these):</p>${folderRows}` : "")
    + (libRows || (!folderRows ? `<p class="hint">No resumes yet.</p>` : ""))
    + `<div class="row"><label class="btn pri" tabindex="0">Add resumes (PDF or Word)<input type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" multiple data-libadd hidden></label><span class="hint" id="libOut" aria-live="polite"></span></div>`;
}
$("#resumeRows").addEventListener("change", async (e) => {
  if (e.target.id === "resumeDefault") { await store.set({ resumeDefault: e.target.value }); psaid("Default resume saved."); return; }
  const add = e.target.closest("input[data-libadd]"); if (!add) return;
  const files = [...add.files]; add.value = "";
  for (const f of files) { $("#libOut").textContent = "Reading " + f.name + "…"; await addToLibrary(f); }
  psaid(files.length > 1 ? `Added ${files.length} resumes.` : "Resume added."); renderResumes();
});
let libTimer = null;
$("#resumeRows").addEventListener("input", (e) => {
  const f = e.target.closest("input[data-l]"); if (!f) return; const i = +f.closest(".lib").dataset.li;
  clearTimeout(libTimer); libTimer = setTimeout(async () => { const { resumeLib } = await store.get({ resumeLib: [] }); if (!resumeLib[i]) return; resumeLib[i][f.dataset.l] = f.value.trim(); await store.set({ resumeLib }); psaid("Saved."); }, 400);
});
$("#resumeRows").addEventListener("click", async (e) => {
  const d = e.target.closest("[data-ldel]"); if (!d) return;
  const { resumeLib, resumeFiles } = await store.get({ resumeLib: [], resumeFiles: {} }); const [gone] = resumeLib.splice(+d.dataset.ldel, 1);
  if (gone) delete resumeFiles[gone.id];
  const { resumeDefault } = await store.get({ resumeDefault: "" });
  await store.set({ resumeLib, resumeFiles, ...(gone && resumeDefault === gone.id ? { resumeDefault: "" } : {}) }); renderResumes();
});
async function loadProfile(file) {
  if (!file) return;
  try {
    const p = JSON.parse(await file.text());
    if (!p.identity || !p.resume) throw new Error("missing identity or resume sections");
    await store.set({ profileOverride: p }); psaid("Profile loaded."); loadBase();
  } catch (e) { alert("That profile didn't load: " + e.message); }
}
$("#profileFile").onchange = (e) => { loadProfile(e.target.files[0]); e.target.value = ""; };
$("#profileClear").onclick = async () => {
  if (!confirm("Discard the profile saved in this browser and use profile.json from the extension folder?")) return;
  await chrome.storage.local.remove("profileOverride"); loadBase();
};
$("#profileExport").onclick = () => {
  const p = P.apply(BASE, M, M0); const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(p, null, 2)], { type: "application/json" })); a.download = "profile.json"; a.click();
};
$("#resumeRows").addEventListener("change", async (e) => {
  const inp = e.target.closest("input[data-var]"); if (!inp || !inp.files[0]) return;
  const f = inp.files[0];
  const { resumeFiles } = await store.get({ resumeFiles: {} }); resumeFiles[inp.dataset.var] = { name: f.name, b64: b64(await f.arrayBuffer()) };
  await store.set({ resumeFiles }); psaid("Resume saved."); renderResumes();
});
$("#resumeRows").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-unvar]"); if (!b) return;
  const { resumeFiles } = await store.get({ resumeFiles: {} }); delete resumeFiles[b.dataset.unvar]; await store.set({ resumeFiles }); renderResumes();
});

// ---------- settings ----------
const DEF = { showPill: true, pillEverywhere: true, autoSteps: true, pageTrigger: false, coverTemplate: "", ai: { enabled: false, tool: "", provider: "", model: "", key: "", base: "", facts: "", style: "", plain: true } };

// AI tools: each maps to one of the two request formats the background speaks (Anthropic Messages, or
// OpenAI-style /chat/completions). Steps are what the user does on that tool's own site.
const LINK = (u, t) => `<a href="https://${u}" target="_blank" rel="noopener">${t || u}</a>`;
const TOOLS = {
  none: { name: "No AI", provider: "", steps: [], note: "The extension fills forms, attaches resumes and logs applications without AI. You can turn drafting on later in Settings." },
  builtin: { name: "Chrome's built-in AI", provider: "builtin", key: false, noModel: true,
    steps: ["Nothing to install or sign up for: Chrome runs a small Gemini Nano model on your computer.", "Press Test. The first time, Chrome downloads the model once in the background; keep this tab open until it finishes.", "It needs desktop Chrome 138 or later on a recent computer with plenty of free disk space. The status below says whether yours can run it."],
    note: "Free and private: drafts never leave your computer. The model is small, so drafts are short and plain; review them before inserting." },
  ollama: { name: "Ollama", provider: "openai", base: "http://localhost:11434/v1", key: false, model: "", modelHint: "The name you pulled, e.g. llama3.1. Leave empty for llama3.1.",
    steps: [`Install Ollama from ${LINK("ollama.com")} and open it. It's free.`, "In Terminal, download a model: <code>ollama pull llama3.1</code> (or any model you prefer).", "Keep Ollama running and press Test.", "If Test reports HTTP 403, Ollama is blocking browser extensions. Quit Ollama, then run <code>OLLAMA_ORIGINS=\"chrome-extension://*\" ollama serve</code> and test again."],
    note: "Free and private: drafts never leave your computer. Bigger models write better drafts and need more memory." },
  lmstudio: { name: "LM Studio", provider: "openai", base: "http://localhost:1234/v1", key: false, model: "", modelHint: "Required. The model identifier LM Studio shows for the loaded model.",
    steps: [`Install ${LINK("lmstudio.ai", "LM Studio")} (free) and download a model in it.`, "Open the Developer tab, load the model and start the server (port 1234).", "Enter the model identifier below and press Test."],
    note: "Free and private: drafts never leave your computer." },
  gemini: { name: "Gemini (free tier)", provider: "openai", base: "https://generativelanguage.googleapis.com/v1beta/openai", key: true, model: "", modelHint: "Required. A model AI Studio lists as available on the free tier.",
    steps: [`Open ${LINK("aistudio.google.com", "Google AI Studio")} and sign in with a Google account. No payment method is needed for the free tier.`, "Choose Get API key, create a key and copy it.", "Paste it below, enter a model name, and press Test."],
    note: "Free within Google's rate limits. Drafts go to Google, and on the free tier Google may use what you send to improve its products, so this option is less private than the ones that run on your computer. Check AI Studio's current terms." },
};
const toolOf = (ai) => (ai.tool && TOOLS[ai.tool] ? ai.tool : "");
let AI = { ...DEF.ai };

function renderAiForms() {
  const t = toolOf(AI);
  $$(".ai-form").forEach((box) => {
    const where = box.dataset.ai, T = TOOLS[t];
    const chips = Object.entries(TOOLS).filter(([k]) => where === "setup" || k !== "none")
      .map(([k, v]) => `<button type="button" class="chip" role="radio" aria-checked="${k === t || (!t && k === "none" && where === "setup" && AI.picked)}" data-tool="${k}">${h(v.name)}</button>`).join("");
    let body = "";
    if (T && t !== "none") {
      body = `<ol class="guide">${T.steps.map((x) => `<li>${x}</li>`).join("")}</ol>
        <div class="grid">
          ${T.key ? `<label class="wide">API key<input data-f="key" type="password" autocomplete="off" placeholder="Stored only in this browser" value="${h(AI.key)}"></label>` : ""}
          ${T.noModel ? "" : `<label class="wide">Model<input data-f="model" placeholder="${h(t === "ollama" ? "llama3.1" : "model name")}" value="${h(AI.model)}"><span class="hint">${h(T.modelHint)}</span></label>`}
          ${where === "settings" && t !== "builtin" ? `<label class="wide">Base URL<input data-f="base" placeholder="${h(T.base || "")}" value="${h(AI.base || T.base || "")}"></label>` : ""}
        </div>
        ${t === "builtin" ? `<p class="hint bstat" aria-live="polite">Checking whether this browser can run it…</p>` : ""}
        <p class="hint">${h(T.note)}</p>`;
    } else if (t === "none" || (!t && where === "setup" && AI.picked)) body = `<p class="hint">${h(TOOLS.none.note)}</p>`;
    else if (where === "settings") body = `<p class="hint">Pick the AI you use to see how to connect it.</p>`;
    box.innerHTML = `<div class="chips" role="radiogroup" aria-label="Which AI do you use?">${chips}</div>${body}`;
  });
  if (t === "builtin") builtinStatus().then((m) => $$(".bstat").forEach((e) => (e.textContent = m)));
  const showFacts = t && t !== "none";
  $(".sfacts").hidden = !showFacts;
}
document.addEventListener("click", (e) => {
  const c = e.target.closest(".ai-form .chip"); if (!c) return;
  const k = c.dataset.tool, T = TOOLS[k];
  if (k === "none") { AI = { ...AI, tool: "none", enabled: false, picked: true }; }
  else {
    const changed = AI.tool !== k;
    AI = { ...AI, tool: k, provider: T.provider, base: T.base || (changed ? "" : AI.base), model: changed ? "" : AI.model, key: changed && toolOf(AI) !== k ? (T.key ? "" : "") : AI.key, enabled: true, picked: true };
  }
  $("#aiEnabled").checked = AI.enabled;
  renderAiForms(); saveAi();
  const box = c.closest(".ai-form"); const f = box.querySelector("input[data-f]"); if (f) f.focus(); else box.querySelector(`.chip[data-tool="${k}"]`).focus();
});
document.addEventListener("input", (e) => {
  const f = e.target.closest(".ai-form input[data-f]"); if (!f) return;
  AI[f.dataset.f] = f.value.trim();
  $$(`.ai-form input[data-f="${f.dataset.f}"]`).forEach((o) => { if (o !== f) o.value = f.value; });
  saveAi();
});

async function loadSettings() {
  const s = await store.get(DEF);
  for (const k of ["showPill", "pillEverywhere", "autoSteps", "pageTrigger"]) $("#" + k).checked = s[k];
  $("#coverTemplate").value = s.coverTemplate;
  AI = { ...DEF.ai, ...s.ai }; AI.tool = toolOf(AI) || AI.tool;
  $("#aiEnabled").checked = AI.enabled; $("#aiPlain").checked = AI.plain !== false; $("#aiFacts").value = AI.facts; $("#aiStyle").value = AI.style; $("#sFacts").value = AI.facts;
  renderAiForms();
}
for (const k of ["showPill", "pillEverywhere", "autoSteps", "pageTrigger"]) $("#" + k).onchange = (e) => { store.set({ [k]: e.target.checked }); said("Saved."); };
let tplTimer = null;
$("#coverTemplate").oninput = () => { clearTimeout(tplTimer); tplTimer = setTimeout(() => { store.set({ coverTemplate: $("#coverTemplate").value }); said("Saved."); }, 500); };
let aiTimer = null;
const saveAi = () => { clearTimeout(aiTimer); aiTimer = setTimeout(() => { const { picked, ...ai } = AI; store.set({ ai }); said("Saved."); }, 300); };
$("#aiPlain").onchange = (e) => { AI.plain = e.target.checked; saveAi(); };
$("#aiEnabled").onchange = (e) => { AI.enabled = e.target.checked; if (AI.enabled && (!AI.tool || AI.tool === "none")) AI.tool = ""; renderAiForms(); saveAi(); };
for (const [id, k] of [["aiFacts", "facts"], ["aiStyle", "style"], ["sFacts", "facts"]]) $("#" + id).addEventListener("input", (e) => { AI[k] = e.target.value; if (k === "facts") { if (id !== "aiFacts") $("#aiFacts").value = e.target.value; if (id !== "sFacts") $("#sFacts").value = e.target.value; } saveAi(); });
const BUILTIN_MSG = { available: "Ready: this browser can run it.", downloadable: "This browser can run it. Press Test to download the model (one time).", downloading: "The model is downloading. Keep this tab open.", unavailable: "This browser or computer can't run Chrome's built-in AI. Ollama or LM Studio work on most computers." };
async function builtinStatus() {
  if (typeof LanguageModel === "undefined") return "This browser doesn't include Chrome's built-in AI (it needs desktop Chrome 138 or later). Ollama or LM Studio work on most computers.";
  try { return BUILTIN_MSG[await LanguageModel.availability()] || "Unknown status."; } catch (e) { return "Couldn't check: " + e.message; }
}
// Downloading the built-in model needs a click on this page, so Test starts it here before the first draft.
async function ensureBuiltin(out) {
  if (typeof LanguageModel === "undefined") throw new Error("this browser doesn't include Chrome's built-in AI");
  const a = await LanguageModel.availability();
  if (a === "unavailable") throw new Error("this browser or computer can't run Chrome's built-in AI");
  if (a === "available") return;
  out.textContent = "Downloading the model…";
  const session = await LanguageModel.create({ monitor(m) { m.addEventListener("downloadprogress", (e) => (out.textContent = `Downloading the model… ${Math.round(e.loaded * 100)}%`)); } });
  session.destroy();
}
async function testAi(out) {
  const T = TOOLS[toolOf(AI)];
  if (!T || toolOf(AI) === "none") { out.textContent = "Pick the AI you use first."; return; }
  if (T.key && !AI.key) { out.textContent = "Paste your API key first."; return; }
  if (T.modelHint && /Required/.test(T.modelHint) && !AI.model) { out.textContent = "Enter a model name first."; return; }
  if (!AI.facts.trim()) { out.textContent = "Add a few facts about yourself first (your resume text works)."; return; }
  clearTimeout(aiTimer); const { picked, ...ai } = AI; await store.set({ ai });
  if (AI.tool === "builtin") { try { await ensureBuiltin(out); } catch (e) { out.textContent = "Can't use it: " + e.message + "."; return; } }
  out.textContent = "Drafting…";
  const r = await chrome.runtime.sendMessage({ type: "draft-test" }).catch((e) => ({ error: String(e) }));
  out.textContent = !r ? "No reply." : r.error === "setup" ? "Turn drafting on and finish the steps above first." : r.error ? "Error: " + r.error : r.needs_you ? "Connected. (The model asked for more facts: " + r.needs_you + ")" : "Connected: “" + r.text.slice(0, 160) + "”";
}
$("#aiTest").onclick = () => testAi($("#aiTestOut"));
$("#sTest").onclick = () => testAi($("#sTestOut"));
$("#rerunSetup").onclick = () => openSetup();
$("#wipe").onclick = async () => { if (!confirm("Delete every application and saved answer? Settings stay.")) return; await store.set({ apps: [], learned: [] }); APPS = []; LEARNED = []; renderApps(); renderAnswers(); said("Deleted."); };

// ---------- setup ----------
let step = 0;
function showStep(n) {
  step = Math.max(0, Math.min(4, n));
  $$(".step").forEach((s) => (s.hidden = +s.dataset.s !== step));
  $$(".steps i").forEach((i, k) => i.classList.toggle("on", k <= step));
  $("#sBack").hidden = step === 0; $("#sNext").textContent = step === 4 ? "Done" : step === 0 ? "Get started" : "Next";
  $(".sbody").scrollTop = 0;
}
function openSetup(at) { $("#setup").hidden = false; showStep(at || 0); $("#sNext").focus(); }
$("#openSetup").onclick = () => openSetup();
async function closeSetup() {
  $("#setup").hidden = true; await store.set({ setupDone: true });
  if (/^#setup/.test(location.hash)) { history.replaceState(null, "", "#apps"); showTab("apps"); }
}
$("#sNext").onclick = () => (step === 4 ? closeSetup() : showStep(step + 1));
$("#sBack").onclick = () => showStep(step - 1);
$("#sSkip").onclick = closeSetup;
$("#setup").addEventListener("keydown", (e) => { if (e.key === "Escape") closeSetup(); });

// ---------- boot ----------
(async () => {
  const s = await store.get({ theme: "auto", apps: [], learned: [], setupDone: false });
  applyTheme(s.theme); APPS = s.apps; LEARNED = s.learned;
  renderApps(); renderAnswers(); loadSettings(); loadBase();
  const tab = location.hash.slice(1);
  showTab(["apps", "profile", "answers", "settings"].includes(tab) ? tab : "apps");
  if (tab === "setup-ai") openSetup(4); else if (tab === "setup" || !s.setupDone) openSetup();
  chrome.storage.onChanged.addListener((c, area) => {
    if (area !== "local") return;
    if (c.apps) { APPS = c.apps.newValue || []; renderApps(); }
    if (c.learned && document.activeElement.tagName !== "TEXTAREA") { LEARNED = c.learned.newValue || []; renderAnswers(); }
    if (c.theme) applyTheme(c.theme.newValue);
  });
})();
