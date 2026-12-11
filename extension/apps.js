// Applications, saved answers, settings and first-run setup. Everything reads and writes chrome.storage.local.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const h = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const store = { get: (d) => chrome.storage.local.get(d), set: (o) => chrome.storage.local.set(o) };
const T = window.__jaTrack;
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "");
// Application stages, in order. The extension sets the first three; the user sets the rest when they hear back.
const STATUS = { started: "Started", attempted: "Submit clicked", submitted: "Submitted", oa: "Assessment", interview: "Interview", offer: "Offer", rejected: "Rejected", withdrawn: "Withdrawn" };
const SENT = new Set(["submitted", "oa", "interview", "offer", "rejected", "withdrawn"]);
const statusOptions = () => Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("");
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
// Resumes uploaded in the Profile tab are logged by id; show their label instead.
let VARNAMES = {};
const varName = (v) => VARNAMES[v] || v;
function renderApps() {
  const q = $("#q").value.trim().toLowerCase(), st = $("#status").value;
  const rows = APPS.filter((a) => (!st || a.status === st) && (!q || `${a.company} ${a.title}`.toLowerCase().includes(q)));
  $("#appsEmpty").hidden = APPS.length > 0; $("#appList").hidden = !rows.length;
  const sub = APPS.filter((a) => SENT.has(a.status)).length, iv = APPS.filter((a) => a.status === "interview" || a.status === "offer").length;
  $("#count").textContent = APPS.length ? `${APPS.length} application${APPS.length > 1 ? "s" : ""} · ${sub} submitted${iv ? ` · ${iv} interview${iv > 1 ? "s" : ""}` : ""}` : "";
  renderStats();
  $("#appList").innerHTML = rows.map((a) => `<button class="item" data-id="${h(a.id)}"><span class="t">${h(a.title || "Untitled role")}</span><span class="r"><span class="st ${h(a.status)}">${h(STATUS[a.status] || a.status)}</span><br>${h(fmtDate(a.submitted || a.started))}</span><span class="m">${h(a.company || "")}${a.variant ? " · " + h(varName(a.variant)) : ""}${a.ats && a.ats !== "generic" ? " · " + h(a.ats) : ""}${a.imported ? " · imported" : ""}</span></button>`).join("");
}
// Results by resume: how often each resume moved forward. Counted only from applications that were sent.
function renderStats() {
  const by = {};
  for (const a of APPS) {
    if (!SENT.has(a.status)) continue;
    const r = (by[a.variant || ""] ||= { sent: 0, fwd: 0, iv: 0, offer: 0 });
    r.sent++;
    if (["oa", "interview", "offer"].includes(a.status)) r.fwd++;
    if (a.status === "interview" || a.status === "offer") r.iv++;
    if (a.status === "offer") r.offer++;
  }
  const rows = Object.entries(by).sort((x, y) => y[1].sent - x[1].sent);
  const heard = APPS.some((a) => ["oa", "interview", "offer", "rejected"].includes(a.status));
  $("#stats").hidden = !rows.length || !heard;
  if ($("#stats").hidden) return;
  const pct = (n, d) => (d ? Math.round((100 * n) / d) + "%" : "–");
  $("#statsBody").innerHTML = rows.map(([v, r]) => `<tr><td>${h(v ? varName(v) : "No resume recorded")}</td><td>${r.sent}</td><td>${r.fwd}</td><td>${r.iv}</td><td>${r.offer}</td><td>${pct(r.fwd, r.sent)}</td></tr>`).join("");
}
$("#status").innerHTML = `<option value="">All</option>${statusOptions()}`;
$("#dStatus").innerHTML = statusOptions();
$("#q").oninput = renderApps; $("#status").onchange = renderApps;
$("#appList").onclick = (e) => { const b = e.target.closest(".item"); if (b) openApp(b.dataset.id); };
let current = null;
function openApp(id) {
  const a = APPS.find((x) => x.id === id); if (!a) return; current = a;
  $("#dTitle").textContent = a.title || "Untitled role";
  $("#dMeta").textContent = [a.company, STATUS[a.status], a.submitted ? "submitted " + fmtDate(a.submitted) : "started " + fmtDate(a.started), a.variant && "resume: " + varName(a.variant)].filter(Boolean).join(" · ");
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
$("#dStatus").onchange = async () => {
  if (!current) return;
  current.status = $("#dStatus").value; current.updated = new Date().toISOString();
  if (SENT.has(current.status) && !current.submitted) current.submitted = current.updated;
  await store.set({ apps: APPS }); renderApps();
  $("#dMeta").textContent = [current.company, STATUS[current.status], current.submitted ? "submitted " + fmtDate(current.submitted) : "started " + fmtDate(current.started), current.variant && "resume: " + varName(current.variant)].filter(Boolean).join(" · ");
};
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
const DEF = { showPill: true, pillEverywhere: true, autoSteps: true, autoNext: true, pageTrigger: false, coverTemplate: "" };

async function loadSettings() {
  const s = await store.get(DEF);
  for (const k of ["showPill", "autoSteps", "autoNext", "pageTrigger"]) $("#" + k).checked = s[k];
  $("#pillEverywhere").checked = (await chrome.runtime.sendMessage({ type: "everywhere-state" }).catch(() => ({}))).on || false;
  $("#coverTemplate").value = s.coverTemplate;
}
// Company career sites need access to all sites, an optional permission Chrome asks the user for here.
$("#pillEverywhere").onchange = async (e) => {
  if (e.target.checked) {
    const ok = await chrome.permissions.request({ origins: ["https://*/*"] }).catch(() => false);
    e.target.checked = ok;
    if (ok) { await store.set({ pillEverywhere: true }); said("Saved."); }
  } else { await chrome.runtime.sendMessage({ type: "everywhere-off" }).catch(() => {}); said("Saved."); }
};
for (const k of ["showPill", "autoSteps", "autoNext", "pageTrigger"]) $("#" + k).onchange = (e) => { store.set({ [k]: e.target.checked }); said("Saved."); };
let tplTimer = null;
$("#coverTemplate").oninput = () => { clearTimeout(tplTimer); tplTimer = setTimeout(() => { store.set({ coverTemplate: $("#coverTemplate").value }); said("Saved."); }, 500); };
$("#rerunSetup").onclick = () => openSetup();

// ---------- backup and restore ----------
// One JSON file with everything in extension storage: profile, uploaded resumes, applications, saved
// answers and settings. Restoring replaces what's here.
$("#backup").onclick = async () => {
  const data = await chrome.storage.local.get(null);
  const file = { formerly_backup: 1, version: chrome.runtime.getManifest().version, exported: new Date().toISOString(), data };
  download(`Formerly backup ${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(file), "application/json");
  said("Backup downloaded.");
};
async function restore(input) {
  const f = input.files && input.files[0]; input.value = "";
  if (!f) return;
  let file;
  try { file = JSON.parse(await f.text()); } catch (e) { alert("That file isn't a Formerly backup."); return; }
  if (!file || file.formerly_backup !== 1 || !file.data || typeof file.data !== "object") { alert("That file isn't a Formerly backup."); return; }
  const n = (file.data.apps || []).length;
  if (!confirm(`Replace everything in Formerly with this backup from ${fmtDate(file.exported)}? It has ${n} application${n === 1 ? "" : "s"}. What's here now will be lost.`)) return;
  delete file.data.ai;
  await chrome.storage.local.clear();
  await chrome.storage.local.set({ ...file.data, setupDone: true });
  location.hash = "#apps"; location.reload();
}
$("#restoreFile").onchange = (e) => restore(e.target);
$("#sRestoreFile").onchange = (e) => restore(e.target);
$("#wipe").onclick = async () => { if (!confirm("Delete every application and saved answer? Settings stay.")) return; await store.set({ apps: [], learned: [] }); APPS = []; LEARNED = []; renderApps(); renderAnswers(); said("Deleted."); };

// ---------- setup ----------
let step = 0;
function showStep(n) {
  step = Math.max(0, Math.min(3, n));
  $$(".step").forEach((s) => (s.hidden = +s.dataset.s !== step));
  $$(".steps i").forEach((i, k) => i.classList.toggle("on", k <= step));
  $("#sBack").hidden = step === 0; $("#sNext").textContent = step === 3 ? "Done" : step === 0 ? "Get started" : "Next";
  $(".sbody").scrollTop = 0;
}
function openSetup(at) { $("#setup").hidden = false; showStep(at || 0); $("#sNext").focus(); }
$("#openSetup").onclick = () => openSetup();
async function closeSetup() {
  $("#setup").hidden = true; await store.set({ setupDone: true });
  if (/^#setup/.test(location.hash)) { history.replaceState(null, "", "#apps"); showTab("apps"); }
}
$("#sNext").onclick = () => (step === 3 ? closeSetup() : showStep(step + 1));
$("#sBack").onclick = () => showStep(step - 1);
$("#sSkip").onclick = closeSetup;
$("#setup").addEventListener("keydown", (e) => { if (e.key === "Escape") closeSetup(); });

// ---------- boot ----------
(async () => {
  const s = await store.get({ theme: "auto", apps: [], learned: [], setupDone: false, resumeLib: [] });
  applyTheme(s.theme); APPS = s.apps; LEARNED = s.learned;
  VARNAMES = Object.fromEntries(s.resumeLib.map((e) => [e.id, e.label || e.name]));
  renderApps(); renderAnswers(); loadSettings(); loadBase();
  const tab = location.hash.slice(1);
  showTab(["apps", "profile", "answers", "settings"].includes(tab) ? tab : "apps");
  if (tab === "setup" || !s.setupDone) openSetup();
  chrome.storage.onChanged.addListener((c, area) => {
    if (area !== "local") return;
    if (c.resumeLib) { VARNAMES = Object.fromEntries((c.resumeLib.newValue || []).map((e) => [e.id, e.label || e.name])); renderApps(); }
    if (c.apps) { APPS = c.apps.newValue || []; renderApps(); }
    if (c.learned && document.activeElement.tagName !== "TEXTAREA") { LEARNED = c.learned.newValue || []; renderAnswers(); }
    if (c.theme) applyTheme(c.theme.newValue);
  });
})();
