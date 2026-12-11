// Formerly engine. Runs in ATS pages (and their iframes). Local only: no network calls.
// Never clicks Submit (it may press a multi-step form's Next / Save and Continue), never presses Enter in form fields (one Workday search-box exception),
// never touches passwords / CAPTCHAs / account creation, never writes essays.
(() => {
  if (window.__jobAutofillLoaded) return;
  window.__jobAutofillLoaded = true;

  const VERSION = (() => { try { return chrome.runtime && chrome.runtime.getManifest ? chrome.runtime.getManifest().version : ""; } catch (e) { return ""; } })();
  let CFG = null;
  const TRACE = [];
  let LAST = []; // what the last fill set, for verify()
  let running = null;
  const UNDO = new Map(); // el -> previous value of fields the last fill changed
  let FILE_EL = null; // the resume input the last fill attached to
  let ATTACHED = null; // resume variant this extension last attached on this page
  let PENDING = null; // { variant, mo } while a switch waits for the user to remove the current file
  const TK = () => window.__jaTrack || null; // helpers from track.js
  let LEARNED = null; // answers the user saved on earlier applications
  let APP = null; // this application: { key, url, host, company, companyKey, title, ats, variant }
  let STEP = 1, STEP_SIG = "", LAST_RUN_END = 0, WATCHING = false;
  // Ids of controls the work/education filler owns: Workday re-renders those blocks, so the elements change but the ids stay.
  let DATE_GAPS = [], DATE_NOTES = [];
  let REP_IDS = new Set();
  const WHY_CO = /\bwhy\b.{0,40}\b(us|company|join|work (at|for|here)|interested in (this|our))\b/;
  let handled = new WeakSet(); // fields this run has dealt with; reset every run so emptied fields get refilled

  // ---------- small utils ----------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) =>
    String(s || "")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "") // "Résumé" reads as "resume"
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/\(required\)|\*|✱/gi, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  const textOf = (n) => (n ? (n.innerText || n.textContent || "").trim() : "");
  const get = (obj, path) => path.split(".").reduce((o, k) => (o == null ? o : o[k]), obj);
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Compiled-regex cache: rules are compiled once per page instead of once per field per pass.
  const RX = new Map();
  const rx = (src, flags = "i") => { const k = flags + "\u0000" + src; let r = RX.get(k); if (!r) { r = new RegExp(src, flags); RX.set(k, r); } return r; };
  // Resolve when the page stops changing (quietMs with no DOM mutations), or after maxMs.
  // needChange: wait for at least one mutation first (e.g. Lever parsing an uploaded resume).
  const waitQuiet = (maxMs, quietMs, needChange = false) => new Promise((res) => {
    let qt = null;
    const finish = () => { obs.disconnect(); clearTimeout(qt); clearTimeout(mt); res(); };
    const obs = new MutationObserver(() => { clearTimeout(qt); qt = setTimeout(finish, quietMs); });
    obs.observe(document.body || document.documentElement, { childList: true, subtree: true, characterData: true });
    const mt = setTimeout(finish, maxMs);
    if (!needChange) qt = setTimeout(finish, quietMs);
  });
  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none";
  };

  async function config() {
    if (!CFG) CFG = await chrome.runtime.sendMessage({ type: "config" });
    if (!CFG || CFG.error) throw new Error("config load failed: " + (CFG && CFG.error));
    return CFG;
  }

  // ---------- ATS + company + title ----------
  function detectAts(fm) {
    const h = location.hostname;
    for (const [name, a] of Object.entries(fm.ats)) if (rx(a.hosts).test(h)) return name;
    return "generic";
  }
  function companyHints() {
    const segs = location.pathname.split("/").filter(Boolean);
    const q = new URLSearchParams(location.search);
    return norm([q.get("for"), segs[0], location.hostname.split(".")[0], document.title].join(" "));
  }
  function jobTitle(fm, ats) {
    const sel = fm.ats[ats] && fm.ats[ats].title;
    // Selectors are listed best first; querySelectorAll on the whole list would return page order instead.
    if (sel) for (const one of sel.split(/,(?![^\[]*\])/)) for (const el of document.querySelectorAll(one)) { const t = textOf(el); if (t && t.length < 160) return t; }
    return document.title || "";
  }

  // ---------- resume routing (WHICH_RESUME.md) ----------
  function route(routing, title, text) {
    // Resumes uploaded in the Profile tab (the library) are matched by their own text and keywords.
    const vars = (CFG && CFG.profile && CFG.profile.resume && CFG.profile.resume.variants) || {};
    const lib = Object.entries(vars).filter(([, v]) => v.lib);
    if (lib.length) return libraryRoute(lib, title, text);
    const t = norm(title);
    const hits = routing.title_rules.filter((r) => rx(r.re).test(t)).map((r) => r.variant);
    const fams = [...new Set(hits)];
    const ex = [...new Set(routing.title_rules.filter((r) => r.exclusive && rx(r.re).test(t)).map((r) => r.variant))];
    if (ex.length === 1) return { variant: ex[0], reason: `title "${title}" → ${ex[0]} (specific family)` };
    if (fams.length === 1) return { variant: fams[0], reason: `title "${title}" → ${fams[0]}` };
    const pool = fams.length ? fams : Object.keys(routing.verb_rules);
    const body = norm(text).slice(0, 40000);
    const scores = {};
    for (const v of pool) scores[v] = (body.match(rx(routing.verb_rules[v], "gi")) || []).length;
    const best = pool.slice().sort((a, b) => scores[b] - scores[a] || routing.tie_order.indexOf(a) - routing.tie_order.indexOf(b))[0];
    if (fams.length > 1) return { variant: best, reason: `title spans ${fams.join("+")}; posting verbs ${JSON.stringify(scores)} → ${best}` };
    if (scores[best] >= 3) return { variant: best, reason: `title unmatched; posting verbs ${JSON.stringify(scores)} → ${best}` };
    const r = CFG && CFG.profile && CFG.profile.resume, def = r && r.userDefault ? r.default : routing.default;
    return { variant: def, reason: `no clear match → your default resume (${(r && r.variants && r.variants[def] && r.variants[def].label) || def})` };
  }

  const groupOf = (id) => { const f = ((CFG && CFG.roles && CFG.roles.families) || []).find((x) => x.id === id); return f ? f.group : null; };
  function libraryRoute(lib, title, text) {
    if (lib.length === 1) return { variant: lib[0][0], reason: "your only uploaded resume" };
    const T = TK(), t = norm(title), body = norm(text).slice(0, 40000);
    // The posting's role family (from roles.json) favors resumes tagged with the same family.
    const pf = T ? T.families(CFG.roles, title, text).slice(0, 3) : [];
    const scored = lib.map(([id, v]) => {
      const kws = String(v.keywords || "").split(",").map((k) => norm(k)).filter(Boolean);
      const kt = kws.filter((k) => t.includes(k)), kb = kws.filter((k) => body.includes(k));
      const f = T ? T.fit(v.terms, title, text) : { score: 0, shared: [] };
      const tagged = new Set([...(v.fams || []), ...(T ? T.families(CFG.roles, v.label || "", "").filter((x) => x.title).map((x) => x.id) : [])]);
      const fam = pf.findIndex((p) => tagged.has(p.id));
      // No resume for the exact family: a resume from the same group (data science → data analytics) still fits better than none.
      const near = fam < 0 && pf.length && [...tagged].some((x) => groupOf(x) && groupOf(x) === groupOf(pf[0].id));
      const famBonus = fam < 0 ? (near ? 5 : 0) : [30, 15, 8][fam];
      return { id, label: v.label || id, kt, fam: fam < 0 ? (near ? pf[0].label : null) : pf[fam].label, score: kt.length * 1000 + kb.length * 5 + famBonus + f.score, shared: f.shared };
    }).sort((a, b) => b.score - a.score);
    const b = scored[0];
    if (!b.score) { const d = CFG.profile.resume.default || b.id; return { variant: d, reason: `no clear match → your default resume (${(CFG.profile.resume.variants[d] || {}).label || d})` }; }
    return { variant: b.id, reason: b.kt.length ? `title matches your keyword “${b.kt[0]}” → ${b.label}` : b.fam ? `${b.fam} role → ${b.label}` : `posting fits ${b.label} best (${b.shared.join(", ")})` };
  }

  // ---------- question text ----------
  const CONTROL_SEL = "input:not([type=hidden]), select, textarea, [role=combobox], button[aria-haspopup=listbox]";
  // Open shadow roots too: SmartRecruiters builds its whole form from web components.
  function deepAll(root, sel) {
    const out = [...root.querySelectorAll(sel)];
    if (!hasShadow()) return out;
    for (const n of root.querySelectorAll("*")) if (n.shadowRoot && !/^job-autofill/.test(n.id)) out.push(...deepAll(n.shadowRoot, sel)); // never our own panel
    return out;
  }
  // Single-page apps add their components late, so look again at most once a second until some appear.
  let SHADOW = false, SHADOW_AT = 0;
  function hasShadow() {
    if (SHADOW || Date.now() - SHADOW_AT < 1000) return SHADOW;
    SHADOW_AT = Date.now();
    for (const n of document.querySelectorAll("*")) if (n.shadowRoot && !/^job-autofill/.test(n.id)) return (SHADOW = true);
    return false;
  }
  const deepText = (n) => (n.textContent || "") + (hasShadow() ? deepAll(n, "*").filter((x) => x.shadowRoot).map((x) => x.shadowRoot.textContent || "").join(" ") : "");
  const rootOf = (el) => { const r = el.getRootNode && el.getRootNode(); return r && r.querySelector ? r : document; };
  const up = (n) => n.parentElement || (n.parentNode && n.parentNode.host) || null;
  function ownLabel(el) {
    const parts = [];
    const lb = el.getAttribute("aria-labelledby");
    const root = rootOf(el);
    if (lb) parts.push(lb.split(/\s+/).map((id) => textOf(root.getElementById ? root.getElementById(id) : document.getElementById(id))).join(" "));
    if (el.id) {
      try { const l = root.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) parts.push(textOf(l)); } catch (e) {}
    }
    if (!parts.join("").trim()) { const w = el.closest("label"); if (w) parts.push(textOf(w)); }
    if (!parts.join("").trim() && el.getAttribute("aria-label")) parts.push(el.getAttribute("aria-label"));
    let t = parts.join(" ");
    // A <label> wrapped around a <select> also holds every option ("Race Decline Hispanic White ..."): drop them.
    if (el.tagName === "SELECT") for (const o of el.options) if (o.text.trim()) t = t.replace(o.text.trim(), " ");
    return t.replace(/\s+/g, " ").trim();
  }
  // Largest ancestor that holds no form controls other than `members`.
  function container(members) {
    let node = up(members[0]), best = node || members[0];
    if (!node) return best;
    const set = new Set(members);
    for (let i = 0; node && i < 8 && node !== document.body; i++, node = up(node)) {
      const ctrls = deepAll(node, CONTROL_SEL).filter((c) => !set.has(c) && c.type !== "file" ? visible(c) : false);
      if (ctrls.length) break;
      best = node;
    }
    return best;
  }
  function groupQuestion(members, optionTexts) {
    const fs = members[0].closest("fieldset");
    if (fs) { const lg = fs.querySelector("legend"); if (lg && textOf(lg)) return textOf(lg); }
    const rg = members[0].closest("[role=radiogroup],[role=group]");
    if (rg) { const t = ownLabel(rg); if (t) return t; }
    const box = container(members);
    // Ashby: <label>Question</label><div>[Yes][No]</div>, the label pointing at the field wrapper.
    for (let n = box, i = 0; n && i < 2; n = n.parentElement, i++) {
      const s = n.previousElementSibling;
      if (s && s.tagName === "LABEL" && !s.querySelector(CONTROL_SEL) && textOf(s)) return textOf(s);
    }
    for (const cand of box.querySelectorAll("label, legend, [class*=label i], [class*=question i], [class*=title i], p, span, div")) {
      if (members.some((m) => cand.contains(m))) continue;
      const t = textOf(cand);
      if (t && !optionTexts.some((o) => norm(o) === norm(t)) && t.length > 2) return t;
    }
    let t = textOf(box);
    for (const m of members) if (m.tagName === "SELECT") t = t.replace(textOf(m), " ");
    for (const o of optionTexts) t = t.replace(o, " ");
    t = t.trim();
    // Shared heading above a pair of controls (e.g. "Start Date" over Month + Year selects)
    const head = headingAbove(box);
    return (head && !norm(t).includes(norm(head)) ? head + " " : "") + t;
  }
  function headingAbove(box) {
    for (let n = box, i = 0; n && i < 4; n = n.parentElement, i++) {
      for (let s = n.previousElementSibling, j = 0; s && j < 2; s = s.previousElementSibling, j++) {
        if (s.querySelector && s.querySelector(CONTROL_SEL)) break;
        const t = textOf(s);
        if (t && t.length < 80) return t;
      }
    }
    return "";
  }
  function fileQuestion(el) {
    const up = el.id && document.getElementById("upload-label-" + el.id);
    if (up && textOf(up)) return textOf(up);
    const own = ownLabel(el);
    if (own && !/^(attach|upload|choose|browse|drop|select)\b/i.test(own.trim())) return own;
    const g = groupQuestion([el], []).replace(/\b(attach|dropbox|google drive|enter manually|accepted file types.*)/gi, " ").replace(/\s+/g, " ").trim();
    return g || own || "";
  }
  function fieldQuestion(el) {
    if (el.type === "file") return fileQuestion(el);
    let own = ownLabel(el);
    if (el.tagName === "SELECT" && own && norm(own) === norm(textOf(el))) own = "";
    // Workday labels its dropdown buttons "Select One Required"; the question is in the fieldset legend.
    if (own && /^(select one|select|choose one|choose)( required)?$/.test(norm(own))) own = "";
    if (own && own.length > 1) return own;
    const ph = (el.placeholder || (el.tagName === "SELECT" && el.options[0] && !el.options[0].value ? el.options[0].text : "") || "").replace(/\.\.\.|…/g, "").trim();
    const g = groupQuestion([el], []);
    const q = (g + (ph && !/^(type here|select|choose|search)/i.test(ph) && !norm(g).includes(norm(ph)) ? " " + ph : "")).trim();
    return q || el.name || el.id || "";
  }
  function isRequired(el, rawQ) {
    return !!(el.required || el.getAttribute("aria-required") === "true" || /\*|✱|\(required\)/i.test(rawQ));
  }

  // ---------- answers ----------
  function resolve(profile, rule, company) {
    let a;
    if (rule.compose) {
      a = {};
      for (const [k, p] of Object.entries(rule.compose)) a[k] = get(profile, p);
    } else {
      const v = get(profile, rule.answer) ?? rule.default;
      if (v == null) return null;
      if (typeof v === "string") a = { text: v, choices: [v] };
      else if (typeof v === "number") a = { text: String(v), numeric: v, choices: [String(v)] };
      else if (Array.isArray(v)) a = { text: v[0], choices: v };
      else a = { ...v };
    }
    // "Ethnicity" can list races or just Hispanic / Not Hispanic: offer both answers' choices.
    if (rule.also && a) { const w = get(profile, rule.also); if (w) a = { ...a, choices: [...(a.choices || []), ...(typeof w === "string" ? [w] : Array.isArray(w) ? w : w.choices || [w.text])] }; }
    if (a.enabled === false) return null;
    if (a.text == null && a.choices) a.text = a.choices[0];
    if (!a.choices && a.text != null) a.choices = [a.text];
    if (a.yes_if_company && a.yes_if_company.some((c) => new RegExp(`\\b${esc(c)}\\b`).test(company)))
      a = { ...a, text: "Yes", choices: ["Yes"], check: true };
    return a;
  }
  // Yes/No answers worked out from the profile rather than stored: "graduate before July 2028?", "live in the Chicago area?"
  function computedAnswer(profile, nq) {
    const yn = (id, yes) => ({ rule: { id }, ans: { text: yes ? "Yes" : "No", choices: [yes ? "Yes" : "No"], check: yes } });
    const T = TK(), e = profile.education || {};
    const g = nq.match(/\bgraduat\w*\b.{0,40}?\b(before|by|prior to|after)\s+(?:([a-z]+)\.?\s+)?(\d{4})\b/);
    if (g && e.end_year && T) {
      const want = +g[3] * 12 + (g[2] && T.monthNum(g[2]) ? T.monthNum(g[2]) : g[1] === "after" ? 12 : 1);
      const have = +e.end_year * 12 + (T.monthNum(e.end_month) || 6);
      return yn("grad_before", g[1] === "after" ? have > want : g[1] === "by" ? have <= want : have < want);
    }
    // "Is your graduation date between December 2027 and August 2028?"
    const b = nq.match(/\bgraduat\w*\b.{0,40}?\bbetween\s+(?:([a-z]+)\.?\s+)?(\d{4})\s+(?:and|-|to)\s+(?:([a-z]+)\.?\s+)?(\d{4})\b/);
    if (b && e.end_year && T) {
      const lo = +b[2] * 12 + (b[1] && T.monthNum(b[1]) ? T.monthNum(b[1]) : 1), hi = +b[4] * 12 + (b[3] && T.monthNum(b[3]) ? T.monthNum(b[3]) : 12);
      const have = +e.end_year * 12 + (T.monthNum(e.end_month) || 6);
      return yn("grad_between", have >= lo && have <= hi);
    }
    // "Did you graduate?" / "Have you graduated?": not until the graduation date has passed.
    if (/^(did|have) you graduate(d)?\b/.test(nq) && e.end_year && T) {
      const now = new Date(), have = +e.end_year * 12 + (T.monthNum(e.end_month) || 6);
      return yn("graduated", have <= now.getFullYear() * 12 + now.getMonth() + 1);
    }
    const a = nq.match(/\b(?:live|reside|located|based) (?:in|near|around) (?:the )?([a-z .'-]{2,40}?) (?:area|metro|metropolitan area|region)\b/);
    if (a && !/\b(united states|u\.?s\.?a?|country)\b/.test(a[1])) {
      const loc = norm([profile.location && profile.location.text, ...((profile.location && profile.location.choices) || []), profile.address && profile.address.city].filter(Boolean).join(" | "));
      return yn("lives_in", loc.includes(norm(a[1])));
    }
    return null;
  }
  function matchRule(fm, profile, q, kind, el, ats, company) {
    // selector rules first
    const sel = fm.ats[ats] && fm.ats[ats].selectors;
    if (sel) for (const [css, path] of Object.entries(sel)) {
      try { if (el && el.matches(css)) { const r = fm.rules.find((x) => x.answer === path) || { answer: path }; return { rule: r, ans: resolve(profile, r, company) }; } } catch (e) {}
    }
    const nq = norm(q);
    if (!nq) return null;
    if (rx(fm.skip).test(nq)) return { skip: true };
    if (kind === "text" && nq.length > 200) return null;
    const calc = kind !== "text" && computedAnswer(profile, nq); // Yes/No questions only
    if (calc) return calc;
    // The question itself (up to its first "?") decides before any aside after it: "Do you have the legal
    // right to work in the U.S.? ... We do not offer visa sponsorship" is a work-authorization question.
    const q1 = nq.indexOf("?") > 15 ? nq.slice(0, nq.indexOf("?") + 1) : null;
    for (const t of q1 && q1.length < nq.length ? [q1, nq] : [nq]) {
      for (const r of fm.rules) {
        if (r.kinds && !r.kinds.includes(kind)) continue;
        if (!rx(r.re).test(t)) continue;
        if (r.not && rx(r.not).test(nq)) continue;
        if (r.maxlen && nq.length > r.maxlen) continue;
        return { rule: r, ans: resolve(profile, r, company) };
      }
    }
    return null;
  }

  // ---------- answer bank (approved essay answers only) ----------
  function bankAnswer(profile, q, variant, el) {
    const bank = profile.answer_bank && profile.answer_bank.entries;
    if (!bank) return null;
    const nq = norm(q);
    if (/\b(link|url|video|loom|youtube|upload)\b/.test(nq)) return null; // asks for a link or file, not prose
    if (/\bwhy\b.{0,40}\b(us|company|join|work (at|for|here)|interested in (this|our))\b/.test(nq)) return null; // company-specific: always written fresh
    // Behavioral prompts that need a specific story (conflict, failure, criticism) never get a stock answer.
    if (/\b(disagre|conflict|confront|tension|clash|difficult (person|people|coworker|co-worker|teammate|colleague|manager|client|stakeholder)|fail|mistake|weakness|critici|negative feedback|feedback you (received|got)|push(ed)? back|didn.t go (well|as planned))/.test(nq)) return null;
    for (const b of bank) {
      if (!b.approved) continue;
      if (b.variants && !b.variants.includes(variant)) continue;
      if (!rx(b.match).test(nq)) continue;
      if (b.not && rx(b.not).test(nq)) continue;
      const words = b.text.split(/\s+/).length;
      const wl = nq.match(/(\d{2,4})\s*words?/); if (wl && words > +wl[1]) return { tooLong: `${words} words > limit ${wl[1]}` };
      const cl = nq.match(/(\d{3,5})\s*char/); const ml = el.maxLength > 0 ? el.maxLength : cl ? +cl[1] : 0;
      if (ml && b.text.length > ml) return { tooLong: `${b.text.length} chars > limit ${ml}` };
      return { id: b.id, text: b.text };
    }
    return null;
  }

  // ---------- option matching ----------
  function nums(s) { return (s.match(/\d+(\.\d+)?/g) || []).map(Number); }
  function pickOption(opts, ans) {
    const list = opts.map((o) => ({ ...o, n: norm(o.text) })).filter((o) => o.n && !/^(select|choose|--|please select|no answer$)/.test(o.n));
    if (ans.numeric != null) {
      let v = ans.numeric, best = null, bestW = 1e9;
      // A GPA ending in .x9 rounds up to the next tenth: 3.79 counts as 3.8.
      if (v < 5 && /^\d\.\d9$/.test(String(v))) v = Math.round(v * 10) / 10;
      for (const o of list) {
        const ns = nums(o.n); if (!ns.length) continue;
        let lo = -1e9, hi = 1e9;
        if (ns.length >= 2) {
          lo = Math.min(ns[0], ns[1]); hi = Math.max(ns[0], ns[1]);
          // "3.5-3.7" next to "3.8-4.0": a one-decimal range runs up to the next tenth, so 3.79 lands in 3.5-3.7.
          if (/^\d+\.\d$/.test(String(hi)) && !/\d\.\d{2}/.test(o.n)) hi += 0.0999;
        }
        else if (/\+|above|higher|greater|or more|at least|over/.test(o.n)) lo = ns[0];
        else if (/below|less|under|lower/.test(o.n)) hi = ns[0];
        else if (ns[0] === v) { lo = hi = v; } else continue;
        if (v >= lo && v <= hi && hi - lo < bestW) { best = o; bestW = hi - lo; }
      }
      if (best) return best;
      // Single-value lists (4.0, 3.9, 3.8 ...): take the nearest within 0.05 (skill: "nearest option").
      let near = null, d = 0.051;
      for (const o of list) { if (!/^\d(\.\d+)?$/.test(o.n)) continue; const x = Math.abs(Number(o.n) - v); if (x < d) { near = o; d = x; } }
      if (near) return near;
    }
    const cands = (ans.choices || []).filter(Boolean).map(norm);
    for (const c of cands) { const o = list.find((x) => x.n === c); if (o) return o; }
    // Among partial matches take the shortest: "United States" should pick "United States of America", not "United States Minor Outlying Islands".
    const shortest = (re) => list.filter((x) => re.test(x.n)).sort((a, b) => a.n.length - b.n.length)[0];
    for (const c of cands) { const o = shortest(new RegExp(`^${esc(c)}\\b`)); if (o) return o; }
    for (const c of cands) { if (c.length < 4) continue; const o = shortest(new RegExp(`\\b${esc(c)}\\b`)); if (o) return o; }
    return null;
  }

  // ---------- low-level setters ----------
  // Chrome skips focus and blur events while the window is in the background, and some sites
  // (Workday) only keep a typed value when the field loses focus. Send the events ourselves then.
  function focusIn(el) {
    el.focus();
    if (!document.hasFocus()) { el.dispatchEvent(new FocusEvent("focus")); el.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); }
  }
  function commit(el) {
    if (!el.blur) return;
    el.blur();
    if (!document.hasFocus()) { el.dispatchEvent(new FocusEvent("blur")); el.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); }
  }
  function setNative(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function key(el, k, code) {
    for (const t of ["keydown", "keyup"]) el.dispatchEvent(new KeyboardEvent(t, { key: k, code: k, keyCode: code, which: code, bubbles: true, cancelable: true }));
  }
  // Char-by-char typing for autocompletes that listen to key events (Lever location).
  async function typeChars(el, text) {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    set.call(el, "");
    for (const ch of text) {
      const kc = ch.toUpperCase().charCodeAt(0);
      const o = { key: ch, code: "Key" + ch.toUpperCase(), keyCode: kc, which: kc, bubbles: true, cancelable: true };
      el.dispatchEvent(new KeyboardEvent("keydown", o));
      el.dispatchEvent(new KeyboardEvent("keypress", o));
      set.call(el, el.value + ch);
      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: ch, inputType: "insertText" }));
      el.dispatchEvent(new KeyboardEvent("keyup", o));
    }
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function realClick(el) {
    // A web component's click handler often sits inside its shadow root; a real click lands on the innermost element.
    for (let i = 0; el.shadowRoot && i < 5; i++) {
      const r = el.getBoundingClientRect(), inner = r.width && el.shadowRoot.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      if (!inner || inner === el) break;
      el = inner;
    }
    const o = { bubbles: true, cancelable: true, composed: true, view: window, button: 0 }; // composed: reaches listeners on shadow hosts
    el.dispatchEvent(new PointerEvent("pointerdown", o));
    el.dispatchEvent(new MouseEvent("mousedown", o));
    el.dispatchEvent(new PointerEvent("pointerup", o));
    el.dispatchEvent(new MouseEvent("mouseup", o));
    // A mouse click reports detail 1 (el.click() reports 0, which BambooHR's menus treat as a keyboard
    // click and ignore). Dispatching a click event still runs the default action (toggle, follow, submit).
    el.dispatchEvent(new PointerEvent("click", { ...o, detail: 1, isPrimary: true, pointerType: "mouse" }));
  }
  const isSubmitish = (el) => (el.tagName === "BUTTON" ? el.getAttribute("type") === "submit" : el.type === "submit") || /^(submit|apply|send|next|continue|save|sign ?in|log ?in|create account)\b/i.test(textOf(el));

  // ---------- fillers ----------
  async function fillText(el, ans) {
    let v = ans.text;
    if (el.type === "date" && ans.date) v = ans.date;
    if (v == null || v === "") return false;
    if (el.type === "number" && !/^\d+(\.\d+)?$/.test(v)) return false;
    // Workday phone etc. want digits only when pattern says so
    if (el.type === "tel" && el.closest("[class*=iti], .intl-tel-input")) v = String(v).replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
    const auto = el.getAttribute("aria-autocomplete") === "list" || el.id === "location-input";
    if (norm(el.value) === norm(v) && !auto) return true;
    focusIn(el);
    if (auto && ans.search) {
      await typeChars(el, ans.search);
      const o = await waitOptions(el, 3000);
      TRACE.push(`auto ${el.id || el.name}: typed=${el.value} opts=${o.map((x) => x.text).join(";").slice(0, 120)}`);
      const m = o.length && pickOption(o, ans);
      if (m) { realClick(m.el); await sleep(80); commit(el); return true; }
      setNative(el, v);
    } else setNative(el, v);
    commit(el);
    if (/date|mm\/|\/yyyy/i.test(el.placeholder + " " + el.type + " " + (el.getAttribute("aria-haspopup") || ""))) { key(document.activeElement || el, "Escape", 27); document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); document.body.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); }
    return norm(el.value) === norm(v) || !!el.value;
  }

  function fillSelect(el, ans) {
    const opts = [...el.options].map((o) => ({ el: o, text: o.text || o.value }));
    const m = pickOption(opts, ans);
    if (!m) return false;
    if (el.value === m.el.value) return true;
    setNative(el, m.el.value);
    return el.value === m.el.value;
  }

  function listboxFor(el) {
    const id = el.getAttribute("aria-controls") || el.getAttribute("aria-owns");
    if (id) {
      const r = rootOf(el);
      // SmartRecruiters keeps the menu in an outer component's shadow root, not the input's own.
      const lb = (r.getElementById ? r.getElementById(id) : null) || document.getElementById(id) || (hasShadow() ? deepAll(document, `[id="${CSS.escape(id)}"]`)[0] : null);
      if (lb) return lb;
    }
    const boxes = [...document.querySelectorAll("[role=listbox], .select__menu, [class*=menu-list], .dropdown-results, [data-automation-id=activeListContainer]")].filter(visible);
    return boxes[boxes.length - 1] || null;
  }
  function currentOptions(el) {
    const lb = listboxFor(el);
    let nodes = lb ? [...lb.querySelectorAll("[role=option], spl-select-option, [class*=option]:not([class*=options])")] : [];
    if (!nodes.length && el.id === "location-input") nodes = [...document.querySelectorAll(".dropdown-location, .dropdown-results > *")];
    return nodes.filter(visible).map((n) => ({ el: n, text: textOf(n) })).filter((o) => o.text && !/^(loading|no options|no results|searching)/i.test(o.text));
  }
  async function waitOptions(el, ms, stableMs = 120) {
    const t0 = performance.now(); let last = "", stableSince = 0, opts = [];
    while (performance.now() - t0 < ms) {
      opts = currentOptions(el);
      const sig = opts.map((o) => o.text).join("|");
      if (opts.length) { if (sig === last) { if (performance.now() - stableSince > stableMs) return opts; } else { last = sig; stableSince = performance.now(); } }
      await sleep(25);
    }
    return opts;
  }
  function comboValue(el) {
    // react-widgets (Paylocity): the div itself is the combobox and shows its value inside.
    if (el.tagName === "DIV" && el.getAttribute("role") === "combobox") return textOf(el.querySelector(".rw-input, [class*=value]") || el).replace(/^--$/, "");
    const ctl = el.closest("[class*=control]") || el.closest("[class*=container]") || el.closest("[class*=select]");
    const sv = ctl && ctl.querySelector("[class*=single-value], [class*=singleValue], [class*=multi-value__label]");
    if (sv) return textOf(sv);
    if (el.tagName === "BUTTON") return textOf(el);
    return el.value || "";
  }
  async function fillCombo(el, ans, retry = true) {
    const cur = comboValue(el);
    if (cur && pickOption([{ el, text: cur }], ans)) return true;
    if (el.tagName === "BUTTON" || el.getAttribute("role") === "combobox" && el.tagName !== "INPUT") {
      realClick(el);
    } else {
      focusIn(el);
      const ctl = el.closest("[class*=control]");
      if (ctl) ctl.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      key(el, "ArrowDown", 40);
    }
    // Button dropdowns (BambooHR, Workday) may animate their menu in; returns as soon as options show.
    let opts = await waitOptions(el, el.tagName === "BUTTON" ? 1500 : 700, 40);
    let m = opts.length ? pickOption(opts, ans) : null;
    if (!m && el.tagName === "INPUT") {
      const term = ans.search || (ans.choices && ans.choices[0]) || ans.text;
      if (term) {
        setNative(el, term);
        if (el.getAttribute("data-automation-id") === "searchBox" || el.getAttribute("data-uxi-widget-type") === "selectinput") key(el, "Enter", 13); // Workday prompt search; does not submit
        opts = await waitOptions(el, 2500);
        m = opts.length ? pickOption(opts, ans) : null;
        // The first search term can filter out the right option ("I am not a protected veteran" hides
        // "I am not a veteran"). Clear it and read the full list again.
        if (!m) { setNative(el, ""); key(el, "ArrowDown", 40); opts = await waitOptions(el, 700, 40); m = opts.length ? pickOption(opts, ans) : null; }
      }
    }
    if (m) { m.el.scrollIntoView({ block: "nearest" }); realClick(m.el); await sleep(30); }
    else { if (el.tagName === "INPUT" && el.value) setNative(el, ""); key(el, "Escape", 27); }
    commit(el);
    // Eightfold: the previous question's menu can still be closing, so the click may land there. Check, then retry once.
    if (m && retry && el.tagName === "INPUT" && !comboValue(el)) { key(el, "Escape", 27); await sleep(250); return fillCombo(el, ans, false); }
    return !!m;
  }

  async function fillRadios(radios, ans, labels) {
    const opts = radios.map((r, i) => ({ el: r, text: labels[i] }));
    const m = pickOption(opts, ans);
    if (!m) return false;
    if (m.el.checked) return true;
    m.el.click();
    if (!m.el.checked) { const l = m.el.closest("label") || (m.el.id && document.querySelector(`label[for="${CSS.escape(m.el.id)}"]`)); if (l) l.click(); }
    return m.el.checked;
  }
  async function fillButtons(btns, ans) {
    const opts = btns.map((b) => ({ el: b, text: textOf(b) }));
    const m = pickOption(opts, ans);
    if (!m || isSubmitish(m.el)) return false;
    const on = (b) => b.getAttribute("aria-pressed") === "true" || b.getAttribute("aria-checked") === "true" || /(^|[_-])(active|selected|checked)/i.test(b.className);
    if (on(m.el)) return true; // Ashby: second click toggles off
    // A button with no type submits its form when clicked; make it a plain button first.
    if (m.el.form && !m.el.hasAttribute("type")) m.el.setAttribute("type", "button");
    realClick(m.el);
    await sleep(30);
    return true;
  }
  function fillCheck(el, want) {
    if (el.checked === want) return true;
    el.click();
    if (el.checked !== want) { const l = el.closest("label") || (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)); if (l) l.click(); }
    return el.checked === want;
  }
  async function attachFile(input, file) {
    const b = atob(file.b64); const bytes = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) bytes[i] = b.charCodeAt(i);
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], file.name, { type: /\.docx$/i.test(file.name) ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/pdf", lastModified: Date.now() }));
    input.files = dt.files;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    if (input.files.length === 1) return true;
    // Some sites (Workday) upload on change, then empty the input and list the file by name instead.
    const box = input.closest("form") || document.body;
    return !!(await waitFor(() => deepText(box).includes(file.name), 4000));
  }

  // ---------- field discovery ----------
  function discover(root) {
    const fields = [];
    const all = deepAll(root, "input, select, textarea, [role=combobox], button");
    const radiosByName = new Map(), checksByName = new Map(), btnGroups = new Map();
    for (const el of all) {
      if (handled.has(el) || (el.id && REP_IDS.has(el.id))) continue;
      if (el.closest("#job-autofill-panel")) continue;
      const tag = el.tagName;
      // A button with no type attribute reports type "submit"; only an explicit one counts (Ashby's Yes/No have none).
      const type = (tag === "BUTTON" ? el.getAttribute("type") || "button" : el.type || "").toLowerCase();
      if (el.disabled || el.readOnly && tag !== "BUTTON" && el.getAttribute("role") !== "combobox") continue;
      if (type === "password" || type === "hidden" || type === "submit" || type === "image" || type === "reset") continue;
      if (el.closest("iframe, [class*=captcha i], [id*=captcha i]")) continue;
      if (/requiredInput|dummy/i.test(el.className) || (el.getAttribute("aria-hidden") === "true" && !((type === "radio" || type === "checkbox") && el.closest("label"))) || // Workable hides the real radio inside its visible label
       /^iti-\d+__search/.test(el.id)) continue;
      if (type === "file") { fields.push({ kind: "file", el }); continue; }
      if (tag === "BUTTON") {
        if (el.getAttribute("aria-haspopup") === "listbox") { if (visible(el)) fields.push({ kind: "choice", sub: "combo", el }); continue; }
        const t = norm(textOf(el));
        if (/^(yes|no)\b/.test(t) && t.length < 40) {
          const p = el.parentElement; if (!btnGroups.has(p)) btnGroups.set(p, []); btnGroups.get(p).push(el);
        }
        continue;
      }
      if (!visible(el) && !(type === "radio" || type === "checkbox")) continue;
      if (type === "radio") { const k = el.name || el.closest("[role=radiogroup],fieldset") || el; if (!radiosByName.has(k)) radiosByName.set(k, []); radiosByName.get(k).push(el); continue; }
      if (type === "checkbox") { const k = el.name || el; if (!checksByName.has(k)) checksByName.set(k, []); checksByName.get(k).push(el); continue; }
      if (tag === "SELECT") { fields.push({ kind: "choice", sub: "select", el }); continue; }
      if (el.getAttribute("role") === "combobox" && !(el.id === "location-input")) {
        if (tag === "INPUT" || !el.querySelector("input")) fields.push({ kind: "choice", sub: "combo", el });
        continue;
      }
      if (tag === "TEXTAREA" || tag === "INPUT") fields.push({ kind: "text", el });
    }
    const optLabel = (r) => textOf(r.closest("label")) || (r.id && textOf(document.querySelector(`label[for="${CSS.escape(r.id)}"]`))) || r.getAttribute("aria-label") || r.value;
    for (const g of radiosByName.values()) {
      if (!g.some((r) => visible(r) || visible(r.closest("label") || r.parentElement))) continue;
      fields.push({ kind: "choice", sub: "radio", els: g, labels: g.map(optLabel) });
    }
    for (const g of checksByName.values()) {
      if (!g.some((r) => visible(r) || visible(r.closest("label") || r.parentElement))) continue;
      if (g.length === 1) fields.push({ kind: "check", el: g[0], label: optLabel(g[0]) });
      else fields.push({ kind: "choice", sub: "checks", els: g, labels: g.map(optLabel) });
    }
    for (const g of btnGroups.values()) if (g.length >= 2 && g.some(visible)) fields.push({ kind: "choice", sub: "buttons", els: g });
    const first = (f) => (f.els ? f.els[0] : f.el);
    return fields.sort((a, b) => (first(a).compareDocumentPosition(first(b)) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  }

  // ---------- main ----------
  async function run(opts = {}) {
    const t0 = performance.now();
    handled = new WeakSet(); REP_IDS = new Set();
    const { profile, fieldmap: fm, routing } = await config();
    if (profile._blank || !(profile.identity && (profile.identity.email || profile.identity.first_name))) {
      chrome.runtime.sendMessage({ type: "open-apps", hash: "#setup" }).catch(() => {});
      throw new Error("Set up your profile first. The setup screen just opened in a new tab.");
    }
    if (!LEARNED) { try { LEARNED = (await chrome.runtime.sendMessage({ type: "learned-get" })) || []; } catch (e) { LEARNED = []; } }
    const ats = detectAts(fm);
    const atsCfg = fm.ats[ats] || {};
    const company = companyHints();
    const title = opts.title || jobTitle(fm, ats);
    const routed = opts.variant && opts.variant !== "auto"
      ? { variant: opts.variant, reason: "manual override" }
      : route(routing, title, opts.text ? opts.text : textOf(document.body));
    const report = { version: VERSION, ats, title, routed_from: opts.text ? "posting text provided" : "page text", variant: routed.variant, reason: routed.reason, filled: [], unfilled: [], skipped: [], review: [], cover_letters: [], ms: 0, frame: window === top ? "top" : "iframe" };
    // Shared hook with the cover-letter skill: never filled here; marked for the skill.
    const coverField = (el, type, label) => {
      el.setAttribute("data-autofill-cover-letter", "pending");
      report.cover_letters.push({ type, label: String(label).slice(0, 120), selector: el.id ? "#" + CSS.escape(el.id) : '[data-autofill-cover-letter="pending"]', required: isRequired(el, label) });
    };
    const done = (f, q, value) => {
      // A later pass filled a field an earlier pass could not (its options were still loading): drop the stale miss.
      // Match by element, or by question text: Handshake shows hidden backing inputs on the first pass.
      const els = f && (f.els || [f.el]), k = qKey(q);
      report.unfilled = report.unfilled.filter((u) => !(els && u.els.some((e) => els.includes(e))) && !(k && qKey(u.q) === k));
      report.filled.push({ q: q.slice(0, 90), value: value == null ? "" : String(value).slice(0, 60) });
    };
    // A hidden twin of a question already filled (Handshake keeps backing inputs holding option ids) is not a miss.
    const miss = (f, q, why, el) => (el && report.filled.some((x) => qKey(x.q) === qKey(q)) && isFilled({ el, els: f && f.els ? f.els : [el], sub: f && f.sub })) ? report.skipped.push({ q: ("duplicate: " + q).slice(0, 90) }) : report.unfilled.push({ q: q.slice(0, 120), why, required: !!(el && isRequired(el, q)), el, els: f && f.els ? f.els : el ? [el] : [], sub: f && f.sub, kind: f && f.kind, labels: f && f.labels });

    // Workday hides the preferred-name fields behind a checkbox. Tick it only when the profile has a
    // preferred name that differs from the legal first name.
    const pn = profile.identity && profile.identity.preferred_name;
    if (atsCfg.preferred_toggle && pn && norm(pn) !== norm(profile.identity.first_name || "")) {
      const box = document.querySelector(atsCfg.preferred_toggle);
      if (box) handled.add(box);
      if (box && !box.checked && box.offsetParent !== null) { realClick(box); await sleep(600); }
    }
    // Self-identification forms ask for the date signed: today's date.
    if (atsCfg.today_dates) {
      const now = new Date(), parts = { year: String(now.getFullYear()), month: String(now.getMonth() + 1).padStart(2, "0"), day: String(now.getDate()).padStart(2, "0") };
      const els = [...document.querySelectorAll(atsCfg.today_dates)].filter((e) => e.offsetParent !== null);
      els.forEach((e) => handled.add(e));
      const todo = els.filter((e) => !e.value).sort((a, b) => (/year/i.test(b.id) ? 1 : 0) - (/year/i.test(a.id) ? 1 : 0));
      let n = 0;
      for (const e of todo) { const k = /year/i.test(e.id) ? "year" : /month/i.test(e.id) ? "month" : /day/i.test(e.id) ? "day" : null; if (k && await fillText(e, { text: parts[k] })) n++; }
      if (n) done(null, "Date signed", `${parts.month}/${parts.day}/${parts.year}`);
    }
    // 1) files first: parsers (Lever) overwrite fields, so we fill text after.
    const files = discover(document).filter((f) => f.kind === "file");
    let waitAfterFiles = 0, RESUME_DONE = false;
    for (const f of files) {
      handled.add(f.el);
      if (!f.el.isConnected) continue;
      const own = norm(fieldQuestion(f.el) + " " + (f.el.id || "") + " " + (f.el.name || ""));
      const around = norm(textOf(container([f.el])).slice(0, 200));
      const COVER = /cover\s*letter|letter of (interest|intent|motivation)|motivation(al)? letter/;
      const classify = (t) => (COVER.test(t) ? "cover" : /transcript/.test(t) ? "transcript" : /resume|\bcv\b/.test(t) ? "resume" : null);
      // The site's resume input is the first element its selector matches (Jobvite's selector is just input[type=file]).
      // Not when that input is labeled for a transcript or cover letter (Handshake drops the resume input once one is attached).
      const labeled = classify(own) || classify(around);
      const primary = atsCfg.resume && f.el === files.map((x) => x.el).find((x) => x.matches(atsCfg.resume.split(",")[0]))
        && !(labeled && labeled !== "resume" && !/resume|\bcv\b/.test(own + " " + around));
      if (atsCfg.ignore_files && !primary && rx(atsCfg.ignore_files).test(around)) { report.skipped.push({ q: "autofill-from-resume upload (ignored)" }); continue; }
      let which = primary ? "resume" : classify(own) || classify(around) || (atsCfg.resume && f.el.matches(atsCfg.resume) && /attach|upload/.test(around) ? "resume" : null);
      // One resume per form: a second upload that is "resume" only by the catch-all selector (Jobvite's
      // Additional Files) stays empty.
      if (which === "resume" && !primary && RESUME_DONE && !classify(own) && !classify(around)) { report.skipped.push({ q: "extra upload (left empty)" }); continue; }
      if (which === "cover") { const cl = fieldQuestion(f.el) || "Cover letter"; coverField(f.el, "file", cl); miss(f, cl.replace(/\s*\*\s*$/, "") + " upload" + (/\*/.test(cl) ? "*" : ""), "manual (cover letter)", f.el); continue; }
      if (!which) { const q = fieldQuestion(f.el) || "File upload"; if (isRequired(f.el, q)) miss(f, q, "unknown upload", f.el); else report.skipped.push({ q: q.slice(0, 90) }); continue; }
      if (f.el.files && f.el.files.length) { if (which === "resume") RESUME_DONE = true; done(f, which, "already attached"); continue; }
      if (which === "resume" && rx(esc(profile.resume.attach_as)).test(textOf(container([f.el])))) { RESUME_DONE = true; done(f, "resume", "already attached"); continue; }
      const file = await chrome.runtime.sendMessage({ type: "file", which, variant: routed.variant });
      if (!file || file.error) { miss(f, (fieldQuestion(f.el) || which).slice(0, 100), (file ? file.error : "file missing") + (which === "transcript" ? " (transcript: attach by hand)" : ""), f.el); continue; }
      if (await attachFile(f.el, file)) { if (which === "resume") { RESUME_DONE = true; FILE_EL = f.el; ATTACHED = routed.variant; } LAST.push({ kind: "file", els: [f.el], expect: file.name, q: which }); done(f, which, file.name + (which === "resume" ? ` (${routed.variant})` : "")); waitAfterFiles = Math.max(waitAfterFiles, atsCfg.resume_wait_ms || 0); }
      else miss(f, which, "attach failed", f.el);
    }
    if (waitAfterFiles) await waitQuiet(waitAfterFiles, 400, true);

    LAST = [];
    UNDO.clear();
    try { await fillRepeaters(profile, report, done); } catch (e) { TRACE.push("repeaters: " + e); }
    let lastChoice = "";
    const PART_DONE = new WeakSet();
    // 2) repeated passes so dependent questions (e.g. race after Hispanic) get filled
    for (let pass = 0; pass < 5; pass++) {
      const fields = discover(document).filter((f) => f.kind !== "file");
      if (!fields.length) break;
      let answered = 0;
      for (const f of fields) {
        const els = (f.els || [f.el]).filter((e) => e.isConnected);
        if (!els.length) continue;
        els.forEach((e) => handled.add(e));
        const el = els[0];
        let rawQ;
        if (f.kind === "check") rawQ = (ownLabel(el) || f.label || "") + " " + (f.label === ownLabel(el) ? groupQuestion([el], [f.label]) : "");
        else if (f.sub === "radio" || f.sub === "checks") rawQ = groupQuestion(els, f.labels);
        else if (f.sub === "buttons") rawQ = groupQuestion(els, els.map(textOf));
        else rawQ = fieldQuestion(el);
        rawQ = rawQ.trim();
        // Split date boxes (MM / DD / YYYY) carry no question of their own; it sits several levels up.
        const part = f.kind === "text" ? datePart(el) : null;
        if (part) { if (PART_DONE.has(el)) continue; const q = splitDateQuestion(el); if (q) rawQ = q; }
        if (/cover\s*letter|letter of (interest|intent|motivation)|motivation(al)? letter/i.test(rawQ) && f.kind === "text") { coverField(el, "text", rawQ); miss(f, rawQ, "manual (cover letter)", el); continue; }
        let m = matchRule(fm, profile, rawQ, f.kind, el, ats, company);
        if (m && m.skip) { report.skipped.push({ q: rawQ.slice(0, 90) }); continue; }
        const isEssay = f.kind === "text" && (el.tagName === "TEXTAREA" || norm(rawQ).length > 60);
        if (isEssay && (!m || !m.ans || (m.rule && !["outside", "relatives", "if_yes_followup", "heard"].includes(m.rule.id)))) {
          const b = bankAnswer(profile, rawQ, routed.variant, el);
          if (b && b.text) {
            snap(f, els);
            if (await fillText(el, { text: b.text })) { done(f, rawQ, `answer bank: ${b.id}`); LAST.push({ kind: "text", els: [el], expect: b.text, q: rawQ }); continue; }
          } else if (b && b.tooLong) { miss(f, rawQ, `essay / free text (yours); bank answer too long: ${b.tooLong}`, el); continue; }
        }
        if (!m || !m.ans) { const L = learnedFor(rawQ, f, el); if (L) m = { ans: { text: L.text, choices: [L.text], check: f.kind === "check" ? /^(checked|true|yes)$/i.test(L.text) : undefined }, rule: { id: "learned" } }; }
        if (!m || !m.ans) {
          const why = f.kind === "text" && el.tagName === "TEXTAREA" ? "essay / free text (yours)" : "no standing answer";
          if (f.kind === "check" && !isRequired(el, rawQ)) { report.skipped.push({ q: rawQ.slice(0, 90) }); continue; }
          if (f.kind === "text" && el.value && el.tagName !== "TEXTAREA") { report.review.push({ q: rawQ.slice(0, 90), value: el.value.slice(0, 40), el }); continue; }
          miss(f, rawQ || el.name || "(unlabeled)", why, el);
          continue;
        }
        const { ans, rule } = m;
        // Inside a work-history entry, "City", "State", "Start Date" belong to that job, not to the applicant.
        if (["addr1", "city", "state", "zip", "county", "country", "location", "start_date", "phone"].includes(rule.id) && inJobEntry(el)) { report.skipped.push({ q: ("work entry: " + rawQ).slice(0, 90) }); continue; }
        if (rule.id === "if_yes_followup") {
          if (!/^no\b/i.test(lastChoice || "")) { miss(f, rawQ, "follow-up to a Yes answer (yours)", el); continue; }
        } else if (f.kind === "text" && el.tagName === "TEXTAREA" && !["outside", "relatives", "learned", "heard"].includes(rule.id)) { miss(f, rawQ, "essay / free text (yours)", el); continue; }
        let ok = false, val = "";
        // A checkbox that is one option of a group ("Yes, I have…" / "No, I do not…" / "I do not want to answer")
        // is ticked only when its own label starts with the answer.
        let checkWant = ans.check != null ? ans.check : /^yes/i.test(ans.text || "");
        if (f.kind === "check" && ans.check == null) {
          const own = norm(ownLabel(el)), grp = el.closest("fieldset, [role=group]");
          const opts = [...new Set([ans.text, ...(ans.choices || [])].filter(Boolean).map(norm))];
          if (own && grp && grp.querySelectorAll("input[type=checkbox]").length >= 2 && !rx(rule.re || "$^").test(own.split(" ").slice(0, 3).join(" ")))
            checkWant = opts.some((c) => own === c || own.startsWith(c + " "));
        }
        snap(f, els);
        const tf = performance.now();
        try {
          if (part) {
            // Fill every box of the date before leaving it: Rippling clears a part that loses focus while the others are empty.
            const grp = dateGroup(el), vals = grp.map((e) => datePartValue(ans, datePart(e)));
            if (vals.every(Boolean)) {
              grp.forEach((e, i) => { focusIn(e); setNative(e, vals[i]); PART_DONE.add(e); handled.add(e); });
              commit(grp[grp.length - 1]); await sleep(50);
              ok = grp.every((e) => e.value); val = vals.join("/");
            }
          }
          else if (f.kind === "text") { ok = await fillText(el, ans); val = ans.text; }
          else if (f.kind === "check") {
            ok = fillCheck(el, checkWant); val = checkWant ? "checked" : "left unchecked";
          } else if (f.sub === "select") { ok = fillSelect(el, ans); val = el.selectedOptions[0] && el.selectedOptions[0].text; }
          else if (f.sub === "combo") {
            ok = await fillCombo(el, ans); val = comboValue(el);
            // An address box with suggestions still takes free text when none of them matches.
            if (!ok && rule.id === "addr1" && el.tagName === "INPUT") { ok = await fillText(el, { text: ans.text }); val = ans.text; }
          }
          else if (f.sub === "radio") { ok = await fillRadios(els, ans, f.labels); val = f.labels[els.findIndex((r) => r.checked)]; }
          else if (f.sub === "buttons") { ok = await fillButtons(els, ans); val = ans.text; }
          else if (f.sub === "checks") {
            if (rule.id !== "sanctions" && rule.id !== "consent") { miss(f, rawQ, "multi-select (yours)", el); continue; }
            const m2 = pickOption(els.map((c, i) => ({ el: c, text: f.labels[i] })), ans);
            ok = !!m2 && fillCheck(m2.el, true); val = m2 && m2.text;
          }
        } catch (e) { ok = false; val = String(e).slice(0, 60); }
        const dt = performance.now() - tf; if (dt > 250) TRACE.push(`slow ${Math.round(dt)}ms ${f.sub || f.kind}: ${rawQ.slice(0, 40)}`);
        if (ok) answered++;
        if (ok && f.kind === "choice") { lastChoice = String(val || ans.text || ""); }
        if (ok && !part) LAST.push({ kind: f.kind, sub: f.sub, els, expect: f.kind === "check" ? checkWant : val, q: rawQ });
        if (ok) done(f, rawQ, rule.id === "learned" ? "saved answer: " + val : val); else miss(f, rawQ, `no matching option for ${rule.id || rule.answer}`, el);
      }
      if (!answered) break; // nothing answered that could reveal a follow-up question (Eightfold shows phone type only after the number)
      await waitQuiet(pass === 0 ? 200 : 120, 60);
    }

    report.ms = Math.round(performance.now() - t0);
    report.step = STEP;
    renderPanel(report);
    try { recordApp(report); watchSubmit(); watchSteps(routed.variant); } catch (e) { TRACE.push("track: " + e); }
    LAST_RUN_END = Date.now(); STEP_SIG = stepSig();
    if (!opts.noAdvance) maybeAdvance(report, atsCfg).catch((e) => TRACE.push("advance: " + e));
    const out = { ...report, unfilled: report.unfilled.map(({ el, els, ...r }) => r), review: report.review.map(({ el, ...r }) => r) };
    out.trace = TRACE.splice(0);
    out.summary = `filled ${report.filled.length} / unfilled ${report.unfilled.length} (${report.unfilled.filter((u) => u.required).length} required) · ${report.variant} · ${report.ms} ms`;
    try { chrome.runtime.sendMessage({ type: "report", report: out }); } catch (e) {}
    return out;
  }

  // ---------- work-history entries ----------
  function inJobEntry(el) {
    for (let c = up(el), i = 0; c && i < 6; c = up(c), i++) {
      const ctrls = deepAll(c, CONTROL_SEL);
      if (ctrls.length > 20) return false;
      if (ctrls.some((x) => x !== el && /^(company|employer|organi[sz]ation)( name)?$/.test(labelFor(x)))) return true;
    }
    return false;
  }

  // ---------- split date boxes ----------
  function datePart(el) {
    const l = norm(el.getAttribute("aria-label") || el.placeholder || ownLabel(el) || "");
    return /^(month|mm)$/.test(l) ? "month" : /^(day|dd)$/.test(l) ? "day" : /^(year|yyyy)$/.test(l) ? "year" : null;
  }
  // The month/day/year boxes that make up one date, in page order.
  function dateGroup(el) {
    for (let c = el.parentElement, i = 0; c && i < 6; c = c.parentElement, i++) {
      const g = [...c.querySelectorAll("input")].filter((e) => datePart(e));
      if (g.length >= 2) return g;
    }
    return [el];
  }
  function splitDateQuestion(el) {
    for (let c = el.parentElement, i = 0; c && i < 10; c = c.parentElement, i++) {
      const t = (c.textContent || "").replace(/[\/\s]+/g, " ").trim();
      if (t.length >= 4) return t.slice(0, 200);
    }
    return "";
  }
  // "2027-05-17" or "May 17, 2027" / "May 2027" -> the one part this box wants.
  function datePartValue(ans, part) {
    let y, m, d;
    if (ans.date && /^\d{4}-\d{2}-\d{2}$/.test(ans.date)) [y, m, d] = ans.date.split("-");
    else {
      const T = TK(), mt = String(ans.text || "").match(/([a-z]+)\.?\s+(?:(\d{1,2}),?\s+)?(\d{4})/i);
      const mn = mt && T && T.monthNum(mt[1]);
      if (mn) { m = String(mn).padStart(2, "0"); d = (mt[2] || "01").padStart(2, "0"); y = mt[3]; }
    }
    if (!y) return null;
    return part === "month" ? m : part === "day" ? d : y;
  }

  // ---------- saved answers (learned from what the user typed) ----------
  const kindOf = (f) => (f.kind === "check" ? "check" : f.kind === "text" ? "text" : f.kind === "file" ? null : "choice");
  const cleanQ = (q) => String(q || "").replace(/\s*\*\s*$/, "").trim();
  // A dropdown's empty state ("–Select–", "Select...", "--") is never an answer to save or reuse.
  // Question key for matching the same question across passes (digits and spacing vary).
  const qKey = (q) => norm(String(q || "")).replace(/[\d\s]+/g, " ").trim().slice(0, 60);
  // Option ids and 0/1 flags are not answers ("4001523004"); years are.
  const ID_LIKE = /^(0|1|\d{5,})$/;
  const PLACEHOLDER = /^[\s\-–—.]*((please )?(select|choose)( one| an option)?)?[\s\-–—.…]*$/i;
  function learnedFor(rawQ, f, el) {
    const T = TK(); if (!T || !LEARNED || !LEARNED.length) return null;
    const kind = kindOf(f); if (!kind) return null;
    const q = cleanQ(rawQ), nq = norm(q);
    let best = null, bs = 0;
    for (const r of LEARNED) {
      if (r.kind !== kind) continue;
      const sc = r.nq === nq ? 1 : T.jaccard(r.q, q);
      if (sc > bs) { bs = sc; best = r; }
    }
    if (!best || bs < 0.8 || PLACEHOLDER.test(best.text)) return null;
    // Answers tied to one company ("Why Acme?") are reused only at that company.
    if (best.company && APP && best.company !== APP.companyKey) return null;
    if (kind === "text") {
      const words = best.text.split(/\s+/).length;
      const wl = nq.match(/(\d{2,4})\s*words?/); if (wl && words > +wl[1]) return null;
      if (el.maxLength > 0 && best.text.length > el.maxLength) return null;
    }
    return best;
  }
  // What the user entered in a field, as text (for saving answers and recording a submission).
  function valueOf(u) {
    const els = (u.els && u.els.length ? u.els : [u.el]).filter((e) => e && e.isConnected);
    if (!els.length) return "";
    const el = els[0];
    if (u.sub === "radio") { const i = els.findIndex((x) => x.checked); return i < 0 ? "" : (u.labels && u.labels[i]) || ownLabel(els[i]) || els[i].value; }
    if (u.sub === "checks") return els.map((x, i) => (x.checked ? (u.labels && u.labels[i]) || ownLabel(x) : null)).filter(Boolean).join("; ");
    if (u.sub === "buttons") { const b = els.find((x) => x.getAttribute("aria-pressed") === "true" || x.getAttribute("aria-checked") === "true" || /\b(selected|active|checked)\b/i.test(x.className)); return b ? textOf(b) : ""; }
    if (u.sub === "combo") return comboValue(el) || "";
    if (el.type === "checkbox") return el.checked ? "checked" : "";
    if (el.type === "file") return el.files && el.files[0] ? el.files[0].name : textOf(container([el])).match(/[\w .()-]+\.(pdf|docx?)/i)?.[0] || "";
    if (el.tagName === "SELECT") { const o = el.selectedOptions[0]; return o && el.value ? o.text.trim() : ""; }
    return el.value || "";
  }
  // Fields the user touched (real input, change or click; Formerly's own events are untrusted). Only these
  // are remembered, so values from Formerly or a site's resume parser are never saved as the user's answers.
  const TOUCHED = [];
  for (const t of ["input", "change", "click"]) document.addEventListener(t, (e) => { if (e.isTrusted && !(e.target.closest && e.target.closest("[id^=job-autofill]"))) { TOUCHED.push(e.composedPath()[0] || e.target); if (TOUCHED.length > 300) TOUCHED.shift(); } }, true);
  const touched = (u) => { const els = (u.els && u.els.length ? u.els : [u.el]).filter((e) => e && e.isConnected); if (!els.length) return false; const box = container(els); return TOUCHED.some((t) => els.includes(t) || els.some((e) => e.contains(t)) || (box && box.contains(t))); };
  const rememberable = (u) => { const k = kindOf(u); return !!k && !/cover letter|multi-select/.test(u.why) && u.sub !== "checks"; };
  let remTimer = null;
  function saveRemembered() {
    const r = PANEL && PANEL.report; if (!r || !PANEL.remember) return;
    const items = [];
    r.unfilled.forEach((u, i) => {
      if (!PANEL.remember.get(i) || !rememberable(u) || !isFilled(u) || !touched(u)) return;
      const text = valueOf(u); if (!text || PLACEHOLDER.test(text) || ID_LIKE.test(text.trim())) return;
      // Formerly filled this question itself: that is its own answer, not one the user gave.
      if (r.filled.some((x) => qKey(x.q) === qKey(u.q))) return;
      const q = cleanQ(u.q), nq = norm(q);
      const coSpecific = WHY_CO.test(nq) || (APP && APP.company && text.toLowerCase().includes(APP.company.toLowerCase()));
      items.push({ q, nq, kind: kindOf(u), text, company: coSpecific && APP ? APP.companyKey : null });
    });
    if (!items.length) return;
    chrome.runtime.sendMessage({ type: "learned-save", items }).then(() => {
      for (const it of items) { const i = LEARNED.findIndex((x) => x.nq === it.nq && x.kind === it.kind); if (i >= 0) LEARNED[i] = { ...LEARNED[i], ...it }; else LEARNED.unshift(it); }
    }).catch(() => {});
  }
  const scheduleRemember = () => { clearTimeout(remTimer); remTimer = setTimeout(saveRemembered, 1500); };

  // ---------- application log: start, duplicates, submission ----------
  function recordApp(report) {
    const T = TK(); if (!T) return;
    const company = T.company();
    APP = { key: T.jobKey(location.href), url: location.href.split("#")[0], host: location.hostname, company, companyKey: T.companyKey(company), title: T.clean(report.title || document.title).replace(/^job application for\s+/i, "").replace(new RegExp("\\s+(at|@|-|–|—|\\|)\\s+" + company.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ".*$", "i"), "").slice(0, 160), ats: report.ats, variant: ATTACHED || report.variant };
    chrome.runtime.sendMessage({ type: "app-start", app: APP }).catch(() => {});
    chrome.runtime.sendMessage({ type: "app-dupes", app: APP }).then((d) => { if (PANEL && PANEL.showDupes) PANEL.showDupes(d || []); }).catch(() => {});
  }
  // Questions and answers as they stand on the page right now.
  function snapshot() {
    const keep = handled, keepRep = REP_IDS; handled = new WeakSet(); REP_IDS = new Set();
    const out = [];
    try {
      for (const f of discover(document)) {
        const els = f.els || [f.el]; const el = els[0];
        let q = f.sub === "radio" || f.sub === "checks" ? groupQuestion(els, f.labels) : f.sub === "buttons" ? groupQuestion(els, els.map(textOf)) : fieldQuestion(el);
        q = cleanQ(q); const v = valueOf({ ...f, els });
        if (q && v) out.push({ q: q.slice(0, 200), a: String(v).slice(0, 5000) });
      }
    } finally { handled = keep; REP_IDS = keepRep; }
    return out;
  }
  const SUBMIT_RE = /^\s*(submit( (my |your )?application)?|apply( now)?|send( (my )?application)?|complete( (my )?application)?|finish( (my )?application)?|submit and apply)\s*$/i;
  let submitWatched = false;
  function watchSubmit() {
    if (submitWatched) return; submitWatched = true;
    let last = 0;
    const fire = () => {
      if (!APP || Date.now() - last < 3000) return; last = Date.now();
      saveRemembered();
      const app = { ...APP, variant: ATTACHED || APP.variant, answers: snapshot(), cover_letter: PANEL && PANEL.coverText || null };
      chrome.runtime.sendMessage({ type: "submit-attempt", app }).catch(() => {});
      // Single-page forms (Greenhouse, Lever, Ashby) show their confirmation in place.
      const t0 = Date.now();
      const tick = () => { const T = TK(); if (T && T.isSuccess()) return chrome.runtime.sendMessage({ type: "app-submitted", key: app.key, how: "confirmation on page" }).catch(() => {}); if (Date.now() - t0 < 60000) setTimeout(tick, 1000); };
      setTimeout(tick, 1000);
    };
    document.addEventListener("click", (e) => {
      if (e.composedPath().some((n) => n.id === "job-autofill-panel" || n.id === "job-autofill-launcher")) return;
      const b = e.target.closest && e.target.closest("button, input[type=submit], [role=button], a");
      if (!b) return;
      const t = (b.value && b.tagName === "INPUT" ? b.value : textOf(b)) || b.getAttribute("aria-label") || "";
      if (SUBMIT_RE.test(t)) fire();
    }, true);
    document.addEventListener("submit", (e) => { if (e.target && e.target.querySelector && e.target.querySelector("input, textarea, select")) fire(); }, true);
  }

  // ---------- multi-step forms (Workday and other one-page apps) ----------
  // Field signature of the current step: ids/names/labels of visible fields.
  function stepSig() {
    // Dropdown buttons count too: Workday question pages are mostly buttons, with no text fields.
    const head = [...document.querySelectorAll("h2, h3")].find((h) => h.offsetParent && !h.closest("#job-autofill-panel") && /\S/.test(h.textContent));
    return deepAll(document, "input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea, button[aria-haspopup=listbox]")
      .filter((e) => e.offsetParent && !e.closest("#job-autofill-panel"))
      .map((e) => e.id || e.name || ownLabel(e)).filter(Boolean).slice(0, 200)
      .concat(["exp", "edu"].filter((k) => addButton(k)).map((k) => "add:" + k))
      .concat(head ? ["h:" + norm(textOf(head)).slice(0, 60)] : []).join("|");
  }
  function watchSteps(variant) {
    if (WATCHING) return; WATCHING = true;
    let t = null;
    const check = async () => {
      t = null;
      // Too soon after a run (or during one): look again shortly rather than dropping the change.
      if (running || Date.now() - LAST_RUN_END < 1500) { t = setTimeout(check, 1000); return; }
      const T = TK(); if (T && T.isSuccess()) return;
      const sig = stepSig(); if (!sig || sig === STEP_SIG) return;
      const before = new Set(STEP_SIG.split("|")), now = sig.split("|");
      const fresh = now.filter((x) => !before.has(x));
      // A new step either brings several new fields, or replaces the old page outright (e.g. a Workday
      // "My Experience" step that starts with only an upload and "Add" buttons). A follow-up question that
      // appears under an answer adds one or two fields and keeps the rest, so it does not count.
      const kept = now.filter((x) => before.has(x)).length;
      const newHead = now.find((x) => x.startsWith("h:")), oldHead = [...before].find((x) => x.startsWith("h:"));
      const replaced = (before.size >= 3 && kept === 0 && fresh.length >= 1) || (newHead && oldHead && newHead !== oldHead && fresh.length >= 2);
      if (!replaced && (fresh.length < 3 || fresh.length < now.length / 2)) return;
      const { autoSteps } = await chrome.storage.local.get({ autoSteps: true }).catch(() => ({ autoSteps: true }));
      if (!autoSteps) { STEP_SIG = sig; return; }
      await waitQuiet(1500, 500);
      STEP++;
      guarded({ variant: ATTACHED || variant });
    };
    new MutationObserver(() => { if (!t) t = setTimeout(check, 800); }).observe(document.body || document.documentElement, { childList: true, subtree: true });
  }

  // ---------- next page ----------
  // After a step is filled with nothing required left, press the site's Next / Save and Continue.
  // Never a Submit, Apply or Review button: the last page always stays with the user.
  let ADVANCES = 0;
  const NEXT_OK = /^(save (and|&) continue|continue|next|next step|save and next)$/;
  const NEXT_NEVER = /submit|apply|send|finish|review|complete|sign/;
  function emptyRequired() {
    const sel = "input[required], input[aria-required=true], select[required], select[aria-required=true], textarea[required], textarea[aria-required=true], button[aria-haspopup=listbox]";
    for (const el of deepAll(document, sel)) {
      if (el.offsetParent === null || el.closest("#job-autofill-panel, #job-autofill-pill, #job-autofill-launcher") || el.disabled) continue;
      if (el.tagName === "BUTTON") { if (/required/i.test(el.getAttribute("aria-label") || "") && /^select one$/i.test(textOf(el).trim())) return el; continue; }
      if (el.type === "radio") { if (el.name && !document.querySelector(`input[type=radio][name="${CSS.escape(el.name)}"]:checked`)) return el; continue; }
      if (!isFilled({ el, els: [el] })) return el;
    }
    return null;
  }
  async function maybeAdvance(report, atsCfg) {
    if (!atsCfg.multi_step || !atsCfg.next || window !== top) return;
    const { autoNext } = await chrome.storage.local.get({ autoNext: true }).catch(() => ({ autoNext: true }));
    if (!autoNext) return;
    const say = (t, bad) => PANEL && PANEL.say && PANEL.say(t, bad);
    const btn = [...document.querySelectorAll(atsCfg.next)].find((b) => b.offsetParent !== null && !b.disabled);
    if (!btn) return;
    const label = norm(textOf(btn) || btn.getAttribute("aria-label") || "").replace(/^[^a-z]+|[^a-z]+$/g, ""); // "Next →"
    if (NEXT_NEVER.test(label)) { say("Last step. Review the application, then submit it yourself."); return; }
    if (!NEXT_OK.test(label)) return;
    const req = report.unfilled.filter((u) => u.required && !isFilled(u));
    if (req.length) { say(`${req.length} required ${req.length === 1 ? "field needs" : "fields need"} you before the next page.`); return; }
    // Check the page itself too: a field the run skipped or the site reset must not be left behind.
    const empty = emptyRequired();
    if (empty) { say(`“${(fieldQuestion(empty) || "A required field").replace(/\s*\*\s*$/, "").slice(0, 60)}” still needs an answer before the next page.`); return; }
    if (ADVANCES >= 15) return;
    say("Everything required is filled. Going to the next page…");
    // Wait for the page to hold still (Jobvite keeps re-rendering after an upload); stop if the user starts editing.
    let sig = "";
    for (let i = 0; ; i++) {
      sig = stepSig();
      await sleep(1500);
      if (PANEL && PANEL.report !== report) return;
      if (stepSig() === sig) break;
      if (i === 2) { say("The page is still changing. Click its next button when it's ready.", true); return; }
    }
    ADVANCES++;
    // The next step shows fields that weren't on screen before; a rejected click only hides or keeps them.
    const CTRL = "input:not([type=hidden]):not([type=file]), select, textarea, button[aria-haspopup=listbox]";
    const before = new Set(deepAll(document, CTRL).filter(visible));
    const moved = () => deepAll(document, CTRL).some((e) => visible(e) && !before.has(e) && !e.closest("#job-autofill-panel"));
    realClick(btn);
    // Jobvite rejects the first Next (it re-checks the resume and collapses the form) and accepts the next one;
    // retry for ~20 s from the page's own world, unless the page moves on or the user starts editing.
    for (let i = 0; i < 5; i++) {
      await sleep(4000);
      if (moved() || !btn.isConnected || (PANEL && PANEL.report !== report)) break;
      btn.setAttribute("data-formerly-next", "1");
      try { await chrome.runtime.sendMessage({ type: "main-click", selector: "[data-formerly-next]" }); } catch (e) {}
      btn.removeAttribute("data-formerly-next");
    }
    await sleep(1000);
    if (!moved()) say("The site didn't move on. Check the page for errors, then click its next button.", true);
  }

  // ---------- repeating sections: work experience and education ----------
  const REP = {
    exp: { anchor: /job title|position title|^title$|^position$|role title/, partner: /company|employer|organi[sz]ation/, add: /^\+?\s*add( another| more| a)?( work| job| professional)?( experience| position| job| employment| employer)?\s*$/i, head: /work experience|employment|work history|experience/i,
      fields: [["current", /currently (work|employed)|i (currently )?work here|current (job|role|position|employer)|present/], ["description", /description|responsibilit|duties|summary|accomplish/], ["start", /\bfrom\b|start/], ["end", /^to\b|\bto$|end date|until|^end/], ["title", /job title|position|title|role/], ["company", /company|employer|organi[sz]ation/], ["location", /location|city/]] },
    edu: { anchor: /school|university|college|institution/, partner: /degree/, add: /^\+?\s*add( another| more| an?)?( education| school| degree)?\s*$/i, head: /education/i,
      fields: [["current", /still (a )?student|still in school|currently (enrolled|attending|studying)|in progress/], ["gpa", /gpa|grade average|overall result/], ["start", /\bfrom\b|start|first year/], ["end", /^to\b|\bto$|end|graduat|last year/], ["field", /field of study|major|discipline|area of study/], ["degree", /degree/], ["school", /school|university|college|institution/]] },
  };
  function eduEntries(profile) {
    if (Array.isArray(profile.education_history) && profile.education_history.length) return profile.education_history;
    const e = profile.education; if (!e) return [];
    const one = (x) => (Array.isArray(x) ? x : x ? [x] : []);
    return [{ school: one(e.school)[0], school_choices: one(e.school), degree: one(e.degree)[0], degree_choices: one(e.degree), field: one(e.discipline)[0] || e.major_text, field_choices: one(e.discipline), gpa: e.gpa_text, start: { month: e.start_month, year: e.start_year }, end: { month: e.end_month, year: e.end_year } }];
  }
  // A <select> with no label of its own often names itself in its empty first option ("Month...", "Year...").
  const selectHint = (el) => { const t = el.tagName === "SELECT" && el.options[0] && !el.options[0].value ? el.options[0].text.replace(/[.…]+$/, "").trim() : ""; return /^(month|year|day)$/i.test(t) ? t : ""; };
  const labelFor = (el) => norm(ownLabel(el) || el.getAttribute("aria-label") || el.placeholder || selectHint(el) || el.getAttribute("data-for") || el.name || el.id || ""); // data-for: Paylocity
  // Text of the nearest labelled wrapper: Ashby puts "Start Date" on a div holding the month and year selects.
  function wrapperLabel(el) {
    for (let n = el.parentElement, i = 0; n && i < 4; n = n.parentElement, i++) {
      if (!n.id) continue;
      try { const l = document.querySelector(`label[for="${CSS.escape(n.id)}"]`); if (l) return textOf(l); } catch (e) {}
    }
    return "";
  }
  function blocks(kind) {
    const R = REP[kind];
    const ctrls = [...document.querySelectorAll(CONTROL_SEL)].filter((e) => e.offsetParent !== null && !e.closest("#job-autofill-panel"));
    const anchors = ctrls.filter((e) => R.anchor.test(labelFor(e)) && e.tagName !== "BUTTON");
    const others = ctrls.filter((e) => e.tagName !== "BUTTON" && Object.entries(REP).some(([k, r]) => k !== kind && r.anchor.test(labelFor(e))));
    const out = [];
    for (const a of anchors) {
      let c = a.parentElement, best = null;
      for (let i = 0; i < 8 && c && c !== document.body; i++, c = c.parentElement) {
        const n = anchors.filter((x) => c.contains(x)).length;
        if (n > 1) break;
        // With a single entry nothing above stops the climb, so also stop at the section's own "Add" button
        // or at another kind of section (a lone education block must not swallow the work-experience list).
        if (others.some((x) => c.contains(x)) || [...c.querySelectorAll("button, [role=button], a")].some((b) => !b.contains(a) && Object.values(REP).some((r) => r.add.test((textOf(b) || b.getAttribute("aria-label") || "").trim())))) break;
        if ([...c.querySelectorAll(CONTROL_SEL)].some((x) => x !== a && R.partner.test(labelFor(x)))) best = c;
      }
      if (best && !out.includes(best)) out.push(best);
    }
    return out;
  }
  // The heading of the section a button sits in ("Education" for Workday's bare "Add" button).
  function sectionTitle(b) {
    let c = b.parentElement;
    for (let i = 0; i < 6 && c; i++, c = c.parentElement) {
      const lb = c.getAttribute("aria-labelledby"); const byId = lb && document.getElementById(lb.split(/\s+/)[0]);
      if (byId) return textOf(byId);
      const hd = c.querySelector("h1,h2,h3,h4,h5,legend,[role=heading]");
      if (hd) return textOf(hd);
    }
    return "";
  }
  function addButton(kind, near) {
    const R = REP[kind];
    const btns = [...document.querySelectorAll("button, [role=button], a")].filter((b) => b.offsetParent !== null && !b.closest("#job-autofill-panel") && R.add.test((textOf(b) || b.getAttribute("aria-label") || "").trim()));
    if (!btns.length) return null;
    // Prefer the button inside or right after this section.
    const scoped = btns.filter((b) => { let c = b.parentElement; for (let i = 0; i < 6 && c; i++, c = c.parentElement) if (R.head.test((c.querySelector("h1,h2,h3,h4,h5,legend,[role=heading]") || {}).textContent || "")) return true; return false; });
    const list = scoped.length ? scoped : btns;
    const generic = list.filter((b) => /experience|education|school|position|employ/i.test(textOf(b) + (b.getAttribute("aria-label") || "")));
    return (generic[0] || (near ? list.find((b) => near.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) : null) || list[0]) || null;
  }
  // react-datepicker month picker (Workable): typing is discarded on blur, so step to the year and click the month.
  async function pickMonthYear(el, month, year) {
    focusIn(el); el.click();
    const pop = await waitFor(() => document.querySelector(".react-datepicker"), 1500);
    const hdr = pop && pop.querySelector(".react-datepicker-year-header");
    if (!hdr) return false;
    const yr = () => +((document.querySelector(".react-datepicker-year-header") || {}).textContent || 0);
    for (let i = 0; i < 20 && yr() !== year; i++) {
      const nav = document.querySelector(yr() > year ? ".react-datepicker__navigation--previous" : ".react-datepicker__navigation--next");
      if (!nav) break;
      nav.click(); await sleep(60);
    }
    const cell = yr() === year && document.querySelector(`.react-datepicker__month-${month - 1}`);
    if (!cell || /disabled/.test(cell.className)) { key(el, "Escape", 27); commit(el); return "no-year"; }
    cell.click(); await sleep(150);
    return !!el.value;
  }
  async function setDate(ctrls, which, d) {
    if (!d || !d.year) return false;
    const T = TK(); const mn = T ? T.monthNum(d.month) : null; const mm = mn ? String(mn).padStart(2, "0") : "01";
    let ok = false;
    // Year before month: Workday clears a month that loses focus while its year is still empty.
    ctrls = [...ctrls].sort((a, b) => (/year/.test(labelFor(b)) ? 1 : 0) - (/year/.test(labelFor(a)) ? 1 : 0));
    for (const el of ctrls) {
      const l = labelFor(el) + " " + norm(textOf(container([el])).slice(0, 80));
      if (/month/.test(labelFor(el)) && mn) ok = (el.tagName === "SELECT" ? fillSelect(el, { text: T.MONTHS[mn - 1], choices: [T.MONTHS[mn - 1], T.MONTHS[mn - 1].slice(0, 3), mm, String(mn)] }) : await fillText(el, { text: mm })) || ok;
      else if (/year/.test(labelFor(el))) {
        const y = el.tagName === "SELECT" ? fillSelect(el, { text: String(d.year), choices: [String(d.year)] }) : await fillText(el, { text: String(d.year) });
        // A year the list doesn't offer (graduation 2028, options end at 2027) stays blank and is reported.
        if (!y) DATE_GAPS.push(`${which === "end" ? "End" : "Start"} year: ${d.year} is not an option`);
        ok = y || ok;
      }
      else if (el.type === "month") ok = await fillText(el, { text: `${d.year}-${mm}` }) || ok;
      else if (el.type === "date") ok = await fillText(el, { text: `${d.year}-${mm}-01` }) || ok;
      else if (el.tagName === "INPUT" && el.closest(".react-datepicker-wrapper") && mn) {
        const r = await pickMonthYear(el, mn, +d.year);
        if (r === "no-year") DATE_GAPS.push(`${which === "end" ? "End" : "Start"} year: ${d.year} is not an option`);
        ok = r === true || ok;
      }
      else if (el.tagName === "INPUT") { const ph = (el.placeholder || "").toUpperCase(); ok = await fillText(el, { text: /^YYYY$/.test(ph) ? String(d.year) : `${mm}/${d.year}` }) || ok; }
      void l;
    }
    return ok;
  }
  async function fillBlock(kind, block, entry) {
    const R = REP[kind];
    const ctrls = [...block.querySelectorAll(CONTROL_SEL)].filter((e) => e.offsetParent !== null);
    ctrls.forEach((e) => { handled.add(e); if (e.id) REP_IDS.add(e.id); });
    const dates = { start: [], end: [] };
    let n = 0, curBox = null;
    for (const el of ctrls) {
      if (el.tagName === "BUTTON" && !el.getAttribute("aria-haspopup")) continue;
      const own = labelFor(el);
      // Month/Year sub-fields take their meaning (From/To) from the group around them.
      // Workday wraps each date in a group that only reads "MM / YYYY"; its ids say startDate / endDate.
      const idHint = /start-?date|first-?year/i.test(el.id) ? " start" : /end-?date|last-?year/i.test(el.id) ? " end date" : "";
      const ctx = /^(month|year|mm|yyyy)$/.test(own) ? norm(wrapperLabel(el) + " " + textOf(el.closest("fieldset, [role=group]") || container([el])).slice(0, 60)) + " " + own + idHint : own;
      const key = (R.fields.find(([, re]) => re.test(ctx)) || [])[0];
      if (!key) continue;
      if (key === "start" || key === "end") { dates[key].push(el); continue; }
      const v = entry[key];
      if (key === "current") { if (el.type === "checkbox") { curBox = el; fillCheck(el, !!entry.current); n++; } continue; }
      if (v == null || v === "") continue;
      const ans = { text: String(v), choices: entry[key + "_choices"] || [String(v)] };
      const sub = el.tagName === "SELECT" ? "select" : el.getAttribute("role") === "combobox" || el.getAttribute("aria-haspopup") || el.getAttribute("data-uxi-widget-type") === "selectinput" ? "combo" : "text";
      const ok = sub === "select" ? fillSelect(el, ans) : sub === "combo" ? await fillCombo(el, ans) : await fillText(el, ans);
      if (ok) n++;
    }
    if (await setDate(dates.start, "start", entry.start)) n++;
    if (!entry.current) {
      const before = DATE_GAPS.length;
      if (await setDate(dates.end, "end", entry.end)) n++;
      // The list stops before a future graduation year (2028, options end at 2027): tick "Still Student?" instead.
      const T = TK(), d = entry.end || {}, now = new Date(), mn = T && d.month ? T.monthNum(d.month) || 12 : 12;
      const future = +d.year > now.getFullYear() || (+d.year === now.getFullYear() && mn > now.getMonth() + 1);
      if (kind === "edu" && curBox && future && DATE_GAPS.slice(before).some((g) => /^End/.test(g)) && fillCheck(curBox, true)) {
        DATE_GAPS = DATE_GAPS.filter((g, i) => i < before || !/^End/.test(g));
        DATE_NOTES.push(`Still a student (graduation ${d.year} is not listed)`);
      }
    }
    return n;
  }
  async function fillRepeaters(profile, report, done) {
    const sets = { exp: Array.isArray(profile.experience) ? profile.experience : [], edu: eduEntries(profile) };
    for (const kind of ["exp", "edu"]) {
      const entries = sets[kind].slice(0, 6); if (!entries.length) continue;
      let bl = blocks(kind);
      // Plain education fields (no repeating section) are handled by the normal rules; only use the repeater
      // when entries exist or the page offers an explicit "Add education" button.
      if (!bl.length && kind === "edu") { const b = addButton(kind); if (!b || !/educat|school|degree/i.test(textOf(b) + " " + (b.getAttribute("aria-label") || "") + " " + sectionTitle(b))) continue; }
      for (let i = 0; i < entries.length; i++) {
        if (i >= bl.length) {
          const add = addButton(kind, bl[bl.length - 1]); if (!add) break;
          add.click(); await waitQuiet(2000, 400, true);
          bl = blocks(kind); if (i >= bl.length) break;
        }
        DATE_GAPS = []; DATE_NOTES = [];
        const n = await fillBlock(kind, bl[i], entries[i]);
        for (const g of DATE_NOTES) done(null, `${kind === "exp" ? "Work experience" : "Education"} ${i + 1} · ${g}`, "checked");
        for (const g of DATE_GAPS) report.unfilled.push({ q: `${kind === "exp" ? "Work experience" : "Education"} ${i + 1} · ${g}`, why: "pick by hand", required: false, els: [] });
        if (n) { const e = entries[i]; done(null, (kind === "exp" ? "Work experience " : "Education ") + (i + 1), kind === "exp" ? `${e.title || ""} · ${e.company || ""}` : `${e.school || ""}`); }
      }
    }
  }

  // ---------- cover letters ----------
  function coverFromTemplate(tpl) {
    const T = TK(); const p = CFG && CFG.profile ? CFG.profile.identity || {} : {};
    const vars = { company: (APP && APP.company) || (T ? T.company() : ""), title: (APP && APP.title) || document.title, date: new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }), name: p.full_name || [p.first_name, p.last_name].filter(Boolean).join(" "), first_name: p.first_name || "", last_name: p.last_name || "" };
    return String(tpl).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  }
  function coverFileName() {
    const p = CFG && CFG.profile ? CFG.profile.identity || {} : {};
    const co = ((APP && APP.company) || "Company").replace(/[^\w]+/g, "_").replace(/^_|_$/g, "");
    return [p.last_name, p.first_name, "Cover_Letter", co].filter(Boolean).join("_") + ".pdf";
  }

  // ---------- undo / re-attach / next ----------
  function snap(f, els) {
    if (f.sub === "combo" || f.sub === "buttons") return; // custom widgets: no reliable way to restore
    for (const el of els) if (!UNDO.has(el)) UNDO.set(el, { checked: el.checked, value: el.value, sel: el.tagName === "SELECT" ? el.selectedIndex : null });
  }
  function undo() {
    let n = 0;
    for (const [el, s] of [...UNDO].reverse()) {
      if (!el.isConnected) continue;
      if (el.type === "checkbox" || el.type === "radio") {
        if (el.checked === s.checked) continue;
        if (el.type === "checkbox" || s.checked) el.click();
        else { el.checked = false; el.dispatchEvent(new Event("change", { bubbles: true })); }
      } else if (el.tagName === "SELECT") {
        if (el.selectedIndex === s.sel) continue;
        el.selectedIndex = s.sel; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
      } else { if (el.value === s.value) continue; setNative(el, s.value); }
      n++;
    }
    UNDO.clear(); LAST = LAST.filter((r) => r.kind === "file");
    return n;
  }
  // ---------- resume switching ----------
  // An empty upload field for the resume (not a cover letter or transcript), if the page shows one.
  function resumeInput() {
    return [...document.querySelectorAll("input[type=file]")].find((i) => {
      if (i.files && i.files.length) return false;
      const t = norm((i.id || "") + " " + (i.name || "") + " " + (i.getAttribute("aria-label") || "") + " " + textOf(container([i])).slice(0, 200));
      return /resume|\bcv\b/.test(t) && !/cover\s*letter|transcript/.test(t);
    }) || null;
  }
  // The site's own "remove file" control next to an attached resume (Greenhouse, Ashby, Workday and similar chips).
  function resumeRemoveButton() {
    const name = rx(esc((CFG && CFG.profile.resume.attach_as) || "resume"));
    for (const b of document.querySelectorAll("button, [role=button]")) {
      if (b.closest("#job-autofill-panel, #job-autofill-pill, #job-autofill-launcher")) continue;
      const lab = norm((b.getAttribute("aria-label") || "") + " " + (b.title || "") + " " + (b.textContent || "").trim().slice(0, 20));
      if (!/remove|delete|clear|^\W*[×✕x]\W*$/.test(lab) || /cover|transcript/.test(lab)) continue;
      let c = b.parentElement;
      for (let i = 0; i < 5 && c; i++, c = c.parentElement) {
        const t = c.textContent || "";
        if (t.length > 600) break;
        if (/cover letter|transcript/i.test(t)) break;
        if (name.test(t) || /resume|\bcv\b/i.test(t) && /\.(pdf|docx?)\b/i.test(t)) return b;
      }
    }
    return null;
  }
  const waitFor = (fn, ms) => new Promise((res) => { const t0 = Date.now(); const tick = () => { const v = fn(); if (v || Date.now() - t0 > ms) return res(v || null); setTimeout(tick, 100); }; tick(); });
  async function attachVariant(input, variant) {
    const file = await chrome.runtime.sendMessage({ type: "file", which: "resume", variant });
    if (!file || file.error) return { error: file ? file.error : "file missing" };
    if (!(await attachFile(input, file))) return { error: "attach failed" };
    FILE_EL = input; ATTACHED = variant;
    const r = LAST.find((x) => x.kind === "file" && x.q === "resume"); if (r) r.expect = file.name;
    return { ok: true, name: file.name };
  }
  function cancelPending() { if (PENDING) { PENDING.mo.disconnect(); clearTimeout(PENDING.timer); PENDING = null; } }
  // Swap the attached resume for another variant. Only ever runs because the user picked one.
  async function switchResume(variant, onPendingDone) {
    cancelPending();
    // 1) The upload field is still there (Lever, plain forms): replace its file.
    if (FILE_EL && FILE_EL.isConnected && FILE_EL.type === "file") return attachVariant(FILE_EL, variant);
    // 2) An empty upload field is showing: attach to it.
    let input = resumeInput();
    if (input) return attachVariant(input, variant);
    // 3) The site shows a file chip: use its remove control, wait for the upload field, attach.
    const rm = resumeRemoveButton();
    if (rm) {
      rm.click();
      input = await waitFor(resumeInput, 3000);
      if (input) return attachVariant(input, variant);
    }
    // 4) No remove control found: wait (up to 2 min) for the user to remove the file, then attach the variant they picked.
    const mo = new MutationObserver(() => { const i = resumeInput(); if (!i || !PENDING) return; cancelPending(); attachVariant(i, variant).then(onPendingDone); });
    mo.observe(document.documentElement, { childList: true, subtree: true });
    PENDING = { variant, mo, timer: setTimeout(() => { cancelPending(); onPendingDone && onPendingDone({ error: "timed out" }); }, 120000) };
    return { pending: true };
  }
  const reattach = (variant) => switchResume(variant);
  function requiredEmpty() {
    const out = [];
    for (const el of document.querySelectorAll("input:not([type=hidden]):not([type=file]):not([type=radio]):not([type=checkbox]), select, textarea")) {
      if (!visible(el) || el.disabled || el.closest("#job-autofill-panel") || /requiredInput/i.test(el.className)) continue;
      const q = fieldQuestion(el);
      if (!isRequired(el, q)) continue;
      const v = el.getAttribute("role") === "combobox" ? comboValue(el) : el.value;
      if (!v) out.push({ el, q: q.replace(/\s*\*\s*$/, "").slice(0, 90) });
    }
    return out;
  }
  function isFilled(u) {
    const els = (u.els && u.els.length ? u.els : [u.el]).filter((e) => e && e.isConnected);
    if (!els.length) return false;
    const el = els[0];
    if (u.sub === "radio" || u.sub === "checks") return els.some((x) => x.checked);
    if (u.sub === "buttons") return els.some((x) => x.getAttribute("aria-pressed") === "true" || x.getAttribute("aria-checked") === "true" || /\b(selected|active|checked)\b/i.test(x.className));
    if (el.type === "checkbox") {
      if (el.checked) return true;
      // One box of a pick-one group ("Yes…" / "No…" / "I do not want to answer"): any ticked box answers it.
      const grp = el.closest("fieldset, [role=group]");
      return !!(grp && grp.querySelectorAll("input[type=checkbox]").length >= 2 && grp.querySelector("input[type=checkbox]:checked"));
    }
    if (el.type === "file") return !!(el.files && el.files.length);
    // Workday multi-select: the search box stays empty; the choice shows as a selected item beside it.
    if (el.getAttribute("data-uxi-widget-type") === "selectinput") { const box = el.closest("[data-automation-id^=formField]"); if (box && box.querySelector("[data-automation-id=selectedItem]")) return true; }
    if (el.tagName === "SELECT") { const t = (el.selectedOptions[0] && el.selectedOptions[0].text) || ""; return !!el.value && !PLACEHOLDER.test(t.trim()) && !/^(select|choose|please|--)/i.test(t.trim()) && !(el.selectedIndex === 0 && /^no answer$/i.test(t.trim())); }
    if (u.sub === "combo" || el.getAttribute("role") === "combobox") { const v = comboValue(el); return !!v && !PLACEHOLDER.test(v.trim()); }
    const v = String(el.value || "").trim(); return !!v && !PLACEHOLDER.test(v);
  }
  function focusEl(el) {
    if (!el || !el.isConnected) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    try { el.focus({ preventScroll: true }); } catch (e) {}
    const t = el.type === "radio" || el.type === "checkbox" || el.type === "file" ? container([el]) : el.closest("[class*=control]") || el;
    const prev = t.style.boxShadow; t.style.boxShadow = "0 0 0 4px rgba(22,19,15,.35)"; setTimeout(() => (t.style.boxShadow = prev), 1200);
  }
  let lastNext = null;
  function nextField() {
    const targets = PANEL
      ? PANEL.report.unfilled.filter((u) => !isFilled(u)).sort((a, b) => b.required - a.required).map((u) => (u.els && u.els[0]) || u.el)
      : requiredEmpty().map((x) => x.el);
    const live = targets.filter((e) => e && e.isConnected);
    if (!live.length) return false;
    const el = live[(live.indexOf(lastNext) + 1) % live.length];
    lastNext = el; focusEl(el);
    return true;
  }

  // ---------- on-page panel ----------
  // Theme follows the page, not the OS: ATS pages are almost always light, and dark glass over white reads as a black slab.
  const pageIsDark = () => {
    for (const el of [document.body, document.documentElement]) {
      if (!el) continue;
      const m = getComputedStyle(el).backgroundColor.match(/[\d.]+/g);
      if (m && (m[3] === undefined || +m[3] > 0.5)) return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2] < 128;
    }
    return false;
  };
  // Sit above reCAPTCHA's bottom-right badge when the page has one.
  const bottomOffset = () => { const b = document.querySelector(".grecaptcha-badge"); return b && b.getBoundingClientRect().width > 0 && getComputedStyle(b).visibility !== "hidden" ? 90 : 16; };
  // Saved theme ("auto" | "light" | "dark"), shared with the popup and the on-page button.
  let THEME = "auto";
  const isDark = () => THEME === "dark" || (THEME === "auto" && pageIsDark());
  const applyTheme = () => { for (const x of [PANEL, LAUNCHER]) if (x && x.wrap) x.wrap.classList.toggle("dark", isDark()); if (LAUNCHER) LAUNCHER.syncTheme(); };
  try {
    chrome.storage.local.get({ theme: "auto" }).then((o) => { THEME = o.theme; applyTheme(); }, () => {});
    chrome.storage.onChanged.addListener((c, area) => { if (area === "local" && c.theme) { THEME = c.theme.newValue || "auto"; applyTheme(); } });
  } catch (e) {}
  // Keep an injected node on the page: React/Remix hydration on some ATS pages removes foreign nodes under <html>.
  const keepAttached = (node, alive) => {
    let t = null;
    const mo = new MutationObserver(() => { if (t) return; t = setTimeout(() => { t = null; if (!(() => { try { return !!chrome.runtime.id; } catch (e) { return false; } })()) { node.remove(); return mo.disconnect(); } if (!alive()) return mo.disconnect(); if (!node.isConnected) document.documentElement.appendChild(node); }, 50); });
    mo.observe(document.documentElement, { childList: true, subtree: true });
    return mo;
  };
  // UI font (Geist, OFL): loaded from bytes so pages can't read extension files and font-src CSP doesn't apply.
  const loadFont = () => Promise.resolve(); // System font now; the Geist loader below is unused.
  const loadFontGeist = () => window.__jaFont || (window.__jaFont = chrome.runtime.sendMessage({ type: "font" }).then((r) => {
    if (!r || !r.b64 || [...document.fonts].some((f) => f.family.replace(/"/g, "") === "Autofill Sans")) return;
    const b = atob(r.b64); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    const ff = new FontFace("Autofill Sans", u.buffer, { weight: "100 900" });
    return ff.load().then(() => document.fonts.add(ff));
  }).catch(() => {}));
  let PANEL = null;
  const h = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const outlineTarget = (el) => (el.type === "radio" || el.type === "checkbox" || el.type === "file" ? container([el]) : el.closest("[class*=control]") || el);
  function closePanel(restorePill) {
    if (!PANEL) return;
    cancelPending();
    document.removeEventListener("input", PANEL.onEdit, true); document.removeEventListener("change", PANEL.onEdit, true); document.removeEventListener("click", PANEL.onEdit, true);
    document.querySelectorAll("[data-job-autofill=unfilled]").forEach((e) => { e.style.outline = ""; e.removeAttribute("data-job-autofill"); });
    if (PANEL.keep) PANEL.keep.disconnect();
    PANEL.host.remove(); PANEL = null;
    if (restorePill === true && window.__jobAutofillPill) window.__jobAutofillPill.show();
  }
  const UI_CSS = `
      :host{all:initial}
      .wrap{--glass:rgba(250,250,252,.74);--glass2:rgba(118,118,128,.1);--glass3:rgba(118,118,128,.18);--edge:rgba(255,255,255,.7);--sheen:rgba(255,255,255,.55);--ink:#1d1d1f;--ink2:#424245;--ink3:#6e6e73;--rule:rgba(0,0,0,.09);--bad:#c0392b;--btn:#1d1d1f;--btnfg:#fff;
        --shadow:0 0 0 .5px rgba(0,0,0,.1),0 1px 0 rgba(255,255,255,.8) inset,0 18px 44px -10px rgba(20,20,50,.3);
        --blur:blur(28px) saturate(1.9);
        --sans:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",system-ui,sans-serif;--mono:ui-monospace,"SF Mono",Menlo,monospace;--ease:cubic-bezier(.2,.8,.2,1)}
      .wrap.dark{--glass:rgba(38,38,44,.74);--glass2:rgba(118,118,128,.24);--glass3:rgba(118,118,128,.36);--edge:rgba(255,255,255,.12);--sheen:rgba(255,255,255,.07);--ink:#f5f5f7;--ink2:#d1d1d6;--ink3:#aeaeb2;--rule:rgba(255,255,255,.1);--bad:#ff8a80;--btn:#f5f5f7;--btnfg:#1c1c1e;
        --shadow:0 0 0 .5px rgba(0,0,0,.5),0 1px 0 rgba(255,255,255,.08) inset,0 18px 44px -10px rgba(0,0,0,.65)}
      .p,.pill{position:fixed;right:16px;bottom:var(--ja-bottom,16px);z-index:2147483647;font:400 13px/1.45 var(--sans);color:var(--ink);-webkit-font-smoothing:antialiased;
        background:linear-gradient(160deg,var(--sheen),transparent 40%),var(--glass);-webkit-backdrop-filter:var(--blur);backdrop-filter:var(--blur);border:1px solid var(--edge);box-shadow:var(--shadow)}.p .bar i,.lbar i{background:#f5a524}
      .p{width:348px;max-height:min(72vh,640px);display:flex;flex-direction:column;border-radius:16px;overflow:hidden;animation:in .25s var(--ease)}
      @keyframes in{from{opacity:0;transform:translateY(6px)}}
      .hd{display:flex;align-items:center;gap:8px;padding:13px 12px 9px 16px}.hd b{flex:1;font-size:14px;font-weight:600;letter-spacing:-.01em}
      .tag{font:600 12px/1.2 var(--sans);color:var(--ink2);font-weight:400;color:var(--ink3)}
      .ib{border:0;background:none;color:var(--ink3);font:500 17px/1 var(--sans);cursor:pointer;padding:4px 7px;border-radius:8px;transition:background .2s var(--ease)}.ib:hover{background:var(--glass2);color:var(--ink)}
      .bar{height:3px;margin:0 16px;background:var(--rule);border-radius:999px;overflow:hidden}.bar i{display:block;height:100%;background:var(--ink);border-radius:999px;transition:width .5s var(--ease)}
      .cnt{padding:8px 16px 4px;color:var(--ink2)}.cnt b{color:var(--ink);font-weight:600}.cnt .n{font-variant-numeric:tabular-nums}.cnt .r{color:var(--bad);font-weight:600}
      .res{display:flex;align-items:center;gap:8px;padding:6px 16px 12px;border-bottom:1px solid var(--rule)}
      .res span{font:600 12px/1.2 var(--sans);color:var(--ink2)}
      .res select{flex:1;min-width:0;font:600 13px var(--sans);color:var(--ink);background:var(--glass2);border:0;box-shadow:0 0 0 1px var(--rule);border-radius:7px;padding:7px 8px;cursor:pointer}
      .res select option{color:#16130f;background:#fff}
      .msg{padding:8px 16px 0;color:var(--ink3);font-size:12px}.msg:empty{display:none}.msg.bad{color:var(--bad)}
      .att{padding:6px 16px 0;color:var(--ink2);font-size:12px}.att:empty{display:none}.att b{color:var(--ink);font-weight:600}
      .dup{margin:8px 12px 0;padding:8px 10px;border-radius:7px;background:rgba(180,83,42,.1);box-shadow:0 0 0 1px rgba(180,83,42,.35) inset;color:var(--ink);font-size:12px;line-height:1.4}.dup b{font-weight:600;color:var(--bad)}
      .rem{display:flex;align-items:center;gap:6px;margin-top:6px;font-size:11.5px;color:var(--ink2);cursor:pointer}.rem input{margin:0;accent-color:var(--ink)}.need li:not(.done) .rem{display:none}
      .lnk{font:inherit;font-weight:500;color:var(--ink2);background:none;border:0;border-radius:5px;padding:2px 4px;margin:-2px -4px;text-decoration:none;cursor:pointer;transition:color .15s var(--ease),background .15s var(--ease)}
      .ft .lnk{margin:-2px 0}
      .lnk:hover{color:var(--ink);background:var(--glass2)}
      .msg button.cn{font:inherit;font-weight:500;color:var(--ink);background:none;border:0;padding:0 0 0 6px;text-decoration:none;cursor:pointer}
      .body{overflow:auto;padding:2px 0 6px}
      .st,details summary{display:flex;align-items:center;gap:8px;padding:13px 16px 5px;font:600 12px/1.2 var(--sans);color:var(--ink2)}
      details summary{cursor:pointer;list-style:none}details summary::-webkit-details-marker{display:none}details summary::before{content:"▸";font-size:10px;transition:transform .2s var(--ease)}details[open] summary::before{transform:rotate(90deg)}
      ul{list-style:none;margin:0;padding:0}
      li{display:flex;gap:9px;align-items:flex-start;padding:6px 16px;cursor:pointer;transition:background .15s var(--ease)}li:hover{background:var(--glass2)}
      li .d{flex:none;width:12px;text-align:center;color:var(--bad);font:600 13px/1.45 var(--sans)}
      li .q{flex:1;min-width:0;font-weight:500;letter-spacing:-.01em}li .w{display:block;font-weight:400;font-size:12px;letter-spacing:0;color:var(--ink3)}
      li.done .d{color:var(--ink3)}li.done .q{color:var(--ink3);text-decoration:line-through;text-decoration-color:var(--rule)}
      details li{cursor:default}details li:hover{background:none}details li .d{color:var(--ink3)}
      .chk{margin:8px 16px 2px;padding:11px 12px;border-radius:12px;background:var(--glass2);box-shadow:0 0 0 1px var(--rule)}.chk:empty{display:none}
      .chk .ok,.chk .bad{font-weight:600;letter-spacing:0}.chk .ok{color:var(--ink)}.chk .bad{color:var(--bad)}.chk li{padding:4px 0}.chk li:hover{background:none}
      .act{display:flex;gap:6px;padding:10px 12px 10px;border-top:1px solid var(--rule)}
      .act button{flex:1 1 auto;white-space:nowrap;font:600 12.5px/1.2 var(--sans);padding:9px 8px;border-radius:7px;border:0;background:var(--glass2);color:var(--ink);box-shadow:0 0 0 1px var(--rule);cursor:pointer;transition:transform .2s var(--ease),background .2s var(--ease)}
      .act button:hover{background:var(--glass3)}.act button:active{transform:none}
      .act .pri{background:var(--btn);color:var(--btnfg);box-shadow:none}.act .pri:hover{background:var(--btn);opacity:.9}
      .ft{padding:0 16px 11px;font-size:11.5px;color:var(--ink3)}.ft .n{font-variant-numeric:tabular-nums}
      .pill{display:none;align-items:stretch;padding:0;border-radius:12px;cursor:pointer;font-weight:600;overflow:hidden;color:var(--ink)}
      .pill span{padding:10px 12px 10px 14px}.pill .pc{padding:10px 14px 10px 12px;border-left:1px solid var(--rule);font:600 12px/1.2 var(--sans);font-variant-numeric:tabular-nums;display:flex;align-items:center}
      .min .p{display:none}.min .pill{display:flex}
      button:focus-visible,select:focus-visible,li:focus-visible{outline:3px solid rgba(10,100,214,.45);outline-offset:1px}
      @media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
      @media (prefers-reduced-transparency:reduce){.p,.pill{background:var(--glass3);-webkit-backdrop-filter:none;backdrop-filter:none}}
      .p.launch{top:12px;bottom:auto;width:340px;padding-bottom:4px}
      .lb{padding:2px 14px 10px;overflow:auto}
      .ver{font:500 11px var(--mono);color:var(--ink3)}
      .seg{display:flex;padding:2px;border-radius:7px;background:var(--glass2);box-shadow:0 0 0 1px var(--rule)}
      .seg button{border:0;background:none;padding:4px 8px;font:600 11px/1 var(--sans);color:var(--ink3);border-radius:7px;cursor:pointer}
      .seg button:hover{color:var(--ink)}.seg button[aria-pressed=true]{background:var(--glass3);color:var(--ink);box-shadow:0 0 0 1px var(--rule)}
      .card{background:var(--glass2);border-radius:12px;box-shadow:0 0 0 1px var(--rule);padding:10px 12px;margin:2px 0 4px}
      .card .t{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.card .m{color:var(--ink3);font-size:12.5px}.card .m b{color:var(--ink2)}
      .lab{display:block;font:600 12px/1.2 var(--sans);color:var(--ink2);margin:12px 0 6px}
      .row{display:flex;gap:6px}.row select{flex:1;min-width:0;font:600 13px var(--sans);color:var(--ink);background:var(--glass2);border:0;box-shadow:0 0 0 1px var(--rule);border-radius:7px;padding:7px 8px;cursor:pointer}
      .row select option{color:#16130f;background:#fff}
      .btn{font:600 13px/1 var(--sans);cursor:pointer;border-radius:7px;border:0;box-shadow:0 0 0 1px var(--rule);background:var(--glass2);color:var(--ink);padding:8px 12px;transition:background .2s var(--ease)}.btn:hover{background:var(--glass3)}
      .go{display:flex;width:100%;margin-top:10px;padding:0;border:0;border-radius:7px;background:var(--btn);color:var(--btnfg);cursor:pointer;overflow:hidden;font:600 13.5px/1 var(--sans);letter-spacing:-.01em}
      .go span{flex:1;padding:12px 14px;text-align:left}.go kbd{padding:12px;border-left:1px solid color-mix(in srgb,var(--btnfg) 20%,transparent);font:500 12px/1 var(--mono);opacity:.65}
      .go:disabled{opacity:.6;cursor:default}
      .sw{display:flex;align-items:center;gap:8px;margin-top:12px;font-size:12.5px;color:var(--ink2);cursor:pointer}.sw input{accent-color:var(--ink);margin:0}
      .lf{margin-top:10px;padding-top:9px;border-top:1px solid var(--rule);font-size:11.5px;color:var(--ink3)}.lf kbd{font:500 11px var(--mono);border-radius:5px;box-shadow:0 0 0 1px var(--rule);padding:1px 5px}.lf.menus{display:flex;align-items:center;justify-content:space-between;white-space:nowrap}
      .lbar{height:3px;background:var(--rule);border-radius:999px;overflow:hidden;margin:8px 0}.lbar i{display:block;height:100%;background:var(--ink);border-radius:999px}
      .card ul{list-style:none;margin:4px 0 0;padding:0}.card li{padding:2px 0;cursor:default}.card li:hover{background:none}
      .dr{display:inline-flex;gap:6px;margin-top:5px;flex-wrap:wrap}
      .dr button{font:600 11.5px/1 var(--sans);border:0;border-radius:8px;padding:5px 9px;cursor:pointer;background:var(--glass3);color:var(--ink);box-shadow:0 0 0 1px var(--rule)}
      .dr button.ins{background:var(--btn);color:var(--btnfg);box-shadow:none}
      .draft{display:block;margin-top:5px;padding:7px 9px;border-radius:7px;background:var(--glass2);box-shadow:0 0 0 1px var(--rule);font-size:12px;line-height:1.45;color:var(--ink2);white-space:pre-wrap;max-height:120px;overflow:auto;cursor:text}
      .st .sp{flex:1}.st button{font:600 11px/1 var(--sans);letter-spacing:.02em;text-transform:none;border:0;border-radius:7px;padding:4px 8px;cursor:pointer;background:var(--glass3);color:var(--ink);box-shadow:0 0 0 1px var(--rule)}
      `;
  function renderPanel(report) {
    closePanel();
    loadFont();
    const host = document.createElement("div"); host.id = "job-autofill-panel";
    const sh = host.attachShadow({ mode: "open" });
    const variants = (CFG && CFG.profile.resume.variants) || {};
    const vLabel = (v) => (variants[v] && variants[v].label) || v;
    const order = report.unfilled.map((u, i) => i).sort((a, b) => report.unfilled[b].required - report.unfilled[a].required);
    sh.innerHTML = `<style>${UI_CSS}</style>
      <div class="wrap${isDark() ? " dark" : ""}">
      <div class="p" role="dialog" aria-label="Formerly">
        <div class="hd"><b>Formerly</b><span class="tag">${h(report.ats)}</span><button class="ib th" title="Theme: auto" aria-label="Switch theme">◐</button><button class="ib mn" title="Minimize" aria-label="Minimize">–</button><button class="ib x" title="Close" aria-label="Close">×</button></div>
        <div class="bar"><i style="width:0"></i></div>
        <div class="cnt" aria-live="polite"></div>
        <div class="res"><span>Resume</span><select aria-label="Resume variant">${Object.keys(variants).map((v) => `<option value="${h(v)}"${v === (ATTACHED || report.variant) ? " selected" : ""}>${h(vLabel(v))}</option>`).join("")}</select></div>
        <div class="att"></div>
        <div class="dup" role="status" hidden></div>
        <div class="msg" aria-live="polite">${h("Picked by " + (/manual/.test(report.reason) ? "you" : /posting/.test(report.reason) ? "the posting's wording" : /title/.test(report.reason) ? "the job title" : "default") + ". Change it above if it's wrong.")}</div>
        <div class="body">
          ${report.unfilled.length ? `<div class="st">Needs you<span class="sp"></span></div><ul class="need">${order.map((i) => `<li tabindex="0" data-i="${i}"><span class="d">${report.unfilled[i].required ? "*" : "•"}</span><span class="q">${h(report.unfilled[i].q.replace(/\s*\*\s*$/, "").slice(0, 90))}<span class="w">${h(report.unfilled[i].why)}</span>${draftable(report.unfilled[i]) ? `<span class="dslot" data-k="${i}"></span>` : ""}${rememberable(report.unfilled[i]) ? `<label class="rem"><input type="checkbox" data-rem="${i}" checked> Remember this answer</label>` : ""}</span></li>`).join("")}</ul>` : ""}
          ${report.review.length ? `<div class="st">Check these (site prefilled)</div><ul class="rev">${report.review.map((r, i) => `<li tabindex="0" data-r="${i}"><span class="d" style="color:var(--mut)">?</span><span class="q">${h(r.q.slice(0, 70))}<span class="w">${h(r.value)}</span></span></li>`).join("")}</ul>` : ""}
          <div class="chk" aria-live="polite"></div>
          ${report.filled.length ? `<details><summary>Filled (${report.filled.length})</summary><ul>${report.filled.map((f) => `<li><span class="d">✓</span><span class="q">${h(f.q.slice(0, 70))}<span class="w">${h(f.value)}</span></span></li>`).join("")}</ul></details>` : ""}
        </div>
        <div class="act"><button class="pri nx" title="Alt+Shift+N">Next field</button><button class="fa" title="Fill the form again (⌥⇧F): refills empty fields and re-attaches a removed resume">Fill again</button><button class="vf" title="Re-read every filled field and list required fields still empty">Check fields</button><button class="un" title="Put every field back the way it was before the last fill">Undo</button></div>
        <div class="ft"><span class="n">${report.step > 1 ? `Step ${report.step} · ` : ""}${report.ms} ms</span> · Never submits. <button class="lnk apps">Applications</button></div>
      </div>
      <button class="pill" aria-label="Open Formerly"><span>Formerly</span><b class="pc"></b></button>
      </div>`;
    const $ = (s) => sh.querySelector(s);
    const wrap = $(".wrap"), msg = $(".msg");
    const say = (t, bad) => { msg.textContent = t; msg.classList.toggle("bad", !!bad); };
    const refresh = () => {
      if (PANEL && PANEL.showAtt) PANEL.showAtt();
      if (PANEL && PANEL.remember && PANEL.host === host) scheduleRemember();
      let doneN = 0, reqLeft = 0;
      report.unfilled.forEach((u, i) => {
        const ok = isFilled(u); if (ok) doneN++; else if (u.required) reqLeft++;
        const li = sh.querySelector(`li[data-i="${i}"]`); if (li) { li.classList.toggle("done", ok); li.querySelector(".d").textContent = ok ? "✓" : u.required ? "*" : "•"; }
        const t = u.el && u.el.isConnected ? outlineTarget(u.el) : null;
        if (t) { if (ok) { t.style.outline = ""; t.removeAttribute("data-job-autofill"); } else { t.style.outline = "2px solid #b4532a"; t.style.outlineOffset = "2px"; t.setAttribute("data-job-autofill", "unfilled"); } }
      });
      const total = report.filled.length + report.unfilled.length, done = report.filled.length + doneN, left = report.unfilled.length - doneN;
      $(".bar i").style.width = (total ? Math.round((100 * done) / total) : 100) + "%";
      $(".cnt").innerHTML = left ? `<b class="n">${done}/${total}</b> done · ${left} left${reqLeft ? ` · <span class="r">${reqLeft} required</span>` : ""}` : `<b>All ${total} done.</b> Run “Check fields”.`;
      $(".pc").textContent = left ? `${left} left` : "✓"; $(".pc").style.color = reqLeft ? "var(--bad)" : "var(--ok)";
      try { chrome.runtime.sendMessage({ type: "progress", done, total, left: report.unfilled.filter((u) => !isFilled(u)).map((u) => u.q.slice(0, 60)) }); } catch (e) {}
    };
    let tm = null;
    const onEdit = (e) => { if (e.composedPath && e.composedPath().includes(host)) return; clearTimeout(tm); tm = setTimeout(refresh, 150); };
    document.addEventListener("input", onEdit, true); document.addEventListener("change", onEdit, true); document.addEventListener("click", onEdit, true);
    PANEL = { host, report, onEdit, refresh, say };
    PANEL.wrap = wrap;
    DRAFTS.clear();
    PANEL.remember = new Map(report.unfilled.map((u, i) => [i, true]));
    PANEL.showDupes = (list) => {
      const box = $(".dup"); const sent = (d) => /^(submitted|oa|interview|offer|rejected|withdrawn)$/.test(d.status); const same = list.find((d) => d.sameJob && sent(d));
      const others = list.filter((d) => !d.sameJob && sent(d));
      if (!same && !others.length) { box.hidden = true; return; }
      const fmt = (d) => new Date(d.date).toLocaleDateString(undefined, { month: "short", day: "numeric" });
      box.innerHTML = same ? `<b>Already applied</b> to this job on ${h(fmt(same))}.` : `<b>Applied before at ${h(others[0].company)}:</b> ${others.slice(0, 2).map((d) => `${h(d.title)} (${h(fmt(d))})`).join("; ")}${others.length > 2 ? ` +${others.length - 2} more` : ""}.`;
      box.hidden = false;
    };
    chrome.storage.local.get({ coverTemplate: "" }).then(({ coverTemplate }) => {
      if (!PANEL || PANEL.host !== host) return;
      PANEL.coverTpl = coverTemplate || "";
      PANEL.renderDrafts();
    }).catch(() => {});
    PANEL.renderDrafts = () => sh.querySelectorAll(".dslot").forEach((slot) => {
      const i = +slot.dataset.k, d = DRAFTS.get(i);
      const u = report.unfilled[i], cover = /cover letter/.test(u.why), file = cover && ((u.els && u.els[0]) || u.el || {}).type === "file";
      if (!d) slot.innerHTML = cover && PANEL.coverTpl ? `<span class="dr"><button class="tpl" data-k="${i}">Use template</button></span>` : "";
      else if (d.status === "ready") slot.innerHTML = `<span class="draft" tabindex="0">${h(d.text)}</span><span class="dr"><button class="ins" data-k="${i}">${file ? "Attach as PDF" : "Insert"}</button><button class="dis" data-k="${i}">Dismiss</button></span>${d.note ? `<span class="w">${h(d.note)}</span>` : ""}`;
      else if (d.status === "inserted") slot.innerHTML = `<span class="w">${file ? `Attached ${h(d.fileName || "the letter")} as a PDF.` : "Draft inserted."} Read it over before you submit.</span>`;
    });
    PANEL.keep = keepAttached(host, () => PANEL && PANEL.host === host);
    const pick = (li) => {
      if (li.dataset.i != null) { const u = report.unfilled[+li.dataset.i]; focusEl((u.els && u.els[0]) || u.el); }
      else if (li.dataset.r != null) focusEl(report.review[+li.dataset.r].el);
      else if (li.dataset.e != null) focusEl(PANEL.empties[+li.dataset.e].el);
    };
    sh.addEventListener("click", (e) => {
      const rem = e.target.closest("input[data-rem]"); if (rem) { e.stopPropagation(); PANEL.remember.set(+rem.dataset.rem, rem.checked); if (rem.checked) scheduleRemember(); return; }
      if (e.target.closest(".apps")) { e.stopPropagation(); chrome.runtime.sendMessage({ type: "open-apps" }).catch(() => {}); return; }
      const b = e.target.closest("button[data-k]");
      if (b) { e.stopPropagation(); const i = +b.dataset.k;
        if (b.classList.contains("tpl")) { DRAFTS.set(i, { status: "ready", text: coverFromTemplate(PANEL.coverTpl), note: "From your template. Edit the details for this company." }); PANEL.renderDrafts(); }
        else if (b.classList.contains("ins")) insertDraft(i);
        else if (b.classList.contains("dis")) { DRAFTS.delete(i); PANEL.renderDrafts(); }
        return; }
      if (e.target.closest(".draft")) return;
      const li = e.target.closest("li[data-i],li[data-r],li[data-e]"); if (li) pick(li); });
    sh.addEventListener("keydown", (e) => { if (e.target.closest && e.target.closest("button, .draft")) return; const li = e.target.closest && e.target.closest("li[data-i],li[data-r],li[data-e]"); if (li && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); pick(li); } });
    $(".x").onclick = () => closePanel(true);
    const thBtn = $(".th"), thIcon = { auto: "◐", light: "☀", dark: "☾" };
    const showTh = () => { thBtn.textContent = thIcon[THEME] || "◐"; thBtn.title = "Theme: " + THEME + " (click to change)"; };
    showTh();
    thBtn.onclick = () => { THEME = { auto: "light", light: "dark", dark: "auto" }[THEME] || "auto"; showTh(); applyTheme(); try { chrome.storage.local.set({ theme: THEME }); } catch (e) {} };
    $(".mn").onclick = () => { wrap.classList.add("min"); $(".pill").focus(); };
    $(".pill").onclick = () => { wrap.classList.remove("min"); refresh(); };
    $(".fa").onclick = async () => { const b = $(".fa"); b.disabled = true; b.textContent = "Filling…"; try { await guarded({ variant: report.variant }); } catch (e) { say("Fill failed: " + e, true); b.disabled = false; b.textContent = "Fill again"; } };
    $(".nx").onclick = () => { if (!nextField()) say("No empty fields left. Run “Check fields”."); };
    $(".un").onclick = () => { const n = undo(); say(n ? `Restored ${n} field${n > 1 ? "s" : ""}. Dropdown widgets and the resume stay as they are.` : "Nothing to undo."); refresh(); };
    $(".vf").onclick = () => {
      const v = verify(); const empties = requiredEmpty();
      for (const u of report.unfilled) { const el = (u.els && u.els[0]) || u.el; if (u.required && !isFilled(u) && !empties.some((x) => x.el === el)) empties.push({ el, q: u.q.replace(/\s*\*\s*$/, "") }); }
      PANEL.empties = empties; const ok = !v.mismatches.length && !empties.length;
      const box = $(".chk");
      if (ok && !v.page_errors.length) box.innerHTML = `<span class="ok">Ready.</span> ${v.checked} filled fields unchanged, no required field empty. Submit when you're happy with it.`;
      else box.innerHTML = `<span class="bad">Fix these first.</span><ul>${v.mismatches.map((m) => `<li><span class="d">!</span><span class="q">${h(m.q)}<span class="w">${h(m.why || `expected “${m.expected}”, now “${m.now}”`)}</span></span></li>`).join("")}${empties.map((x, i) => `<li tabindex="0" data-e="${i}"><span class="d">*</span><span class="q">${h(x.q)}<span class="w">required, empty</span></span></li>`).join("")}${v.page_errors.map((t) => `<li><span class="d">!</span><span class="q">${h(t)}<span class="w">page error</span></span></li>`).join("")}</ul>`;
      box.scrollIntoView({ block: "nearest" });
    };
    // The user may remove the file on the page: then nothing is attached any more.
    const showAtt = () => {
      if (ATTACHED && !(FILE_EL && FILE_EL.isConnected && FILE_EL.files && FILE_EL.files.length) && resumeInput()) ATTACHED = null;
      $(".att").innerHTML = ATTACHED ? `Attached: <b>${h(vLabel(ATTACHED))}</b>` : FILE_EL ? "No resume attached." : "";
    };
    PANEL.showAtt = showAtt; showAtt();
    const sel = $(".res select");
    const finish = (v, r) => {
      if (!PANEL || PANEL.host !== host) return;
      if (!r || r.error) { say("Couldn't attach " + vLabel(v) + ": " + ((r && r.error) || "unknown error") + ".", true); sel.value = ATTACHED || report.variant; sel.disabled = false; return; }
      report.variant = v; sel.disabled = false; showAtt();
      say(`Switched to ${vLabel(v)}. ${report.ats === "lever" ? "Lever may re-parse it and change other fields, so run" : "Run"} “Check fields” before you submit.`);
    };
    sel.onchange = async () => {
      const v = sel.value;
      if (v === ATTACHED) { cancelPending(); say(""); return; }
      say("Switching to " + vLabel(v) + "…"); sel.disabled = true;
      const r = await switchResume(v, (res) => finish(v, res));
      if (r.pending) {
        sel.disabled = false;
        msg.innerHTML = `Remove the current resume on the page to switch to <b>${h(vLabel(v))}</b>.<button class="cn">Cancel</button>`; msg.classList.remove("bad");
        $(".cn").onclick = () => { cancelPending(); sel.value = ATTACHED || report.variant; say(""); };
        return;
      }
      finish(v, r);
    };
    host.style.setProperty("--ja-bottom", bottomOffset() + "px");
    document.documentElement.appendChild(host);
    if (window.__jobAutofillPill) window.__jobAutofillPill.hide(); else { const pill = document.getElementById("job-autofill-pill"); if (pill) pill.remove(); }
    refresh();
  }

  // ---------- cover letter from the user's template (shown in the panel; you insert) ----------
  const DRAFTS = new Map(); // unfilled index -> { id, status, text, note }
  const draftable = (u) => {
    const el = (u && ((u.els && u.els[0]) || u.el)) || null;
    return !!(el && /cover letter/.test(u.why) && (el.type === "file" || el.tagName === "TEXTAREA" || el.tagName === "INPUT"));
  };
  async function insertDraft(i) {
    const d = DRAFTS.get(i), u = PANEL && PANEL.report.unfilled[i]; if (!d || !d.text || !u) return;
    const el = (u.els && u.els[0]) || u.el; if (!el || !el.isConnected) return;
    snap({}, [el]);
    if (el.type === "file") {
      const T = TK(); if (!T) return;
      const name = coverFileName();
      if (await attachFile(el, { name, b64: T.pdf(d.text, { title: name.replace(/\.pdf$/, "") }) })) { DRAFTS.set(i, { ...d, status: "inserted", fileName: name }); PANEL.coverText = d.text; }
    } else if (await fillText(el, { text: d.text })) { DRAFTS.set(i, { ...d, status: "inserted" }); if (/cover letter/.test(u.why)) PANEL.coverText = d.text; }
    PANEL.renderDrafts(); PANEL.refresh();
  }

  // ---------- launcher (toolbar icon): a glass card on the page itself ----------
  let LAUNCHER = null;
  let LAUNCHER_HID_PILL = false; // the launcher tucks the on-page button away while it is open
  let LAUNCHER_MIN_PANEL = null; // ...and minimizes an open panel, restoring it on close
  function closeLauncher() {
    if (!LAUNCHER) return;
    document.removeEventListener("mousedown", LAUNCHER.out, true); document.removeEventListener("keydown", LAUNCHER.esc, true);
    LAUNCHER.host.remove(); LAUNCHER = null;
    if (LAUNCHER_HID_PILL) { LAUNCHER_HID_PILL = false; if (window.__jobAutofillPill) window.__jobAutofillPill.show(); }
    if (LAUNCHER_MIN_PANEL) { if (PANEL && PANEL.host === LAUNCHER_MIN_PANEL && PANEL.wrap) PANEL.wrap.classList.remove("min"); LAUNCHER_MIN_PANEL = null; }
  }
  async function toggleLauncher() {
    if (LAUNCHER) return closeLauncher();
    if (window.__jobAutofillPill && document.getElementById("job-autofill-pill")) { LAUNCHER_HID_PILL = true; window.__jobAutofillPill.hide(true); }
    if (PANEL && PANEL.wrap && !PANEL.wrap.classList.contains("min")) { PANEL.wrap.classList.add("min"); LAUNCHER_MIN_PANEL = PANEL.host; }
    loadFont();
    const { profile, fieldmap: fm, routing } = await config();
    const variants = (profile.resume && profile.resume.variants) || {}, vLabel = (v) => (variants[v] && variants[v].label) || v;
    let det = null;
    if (hasForm()) { const ats = detectAts(fm), title = jobTitle(fm, ats); det = { ats, title, ...route(routing, title, textOf(document.body)) }; }
    else if (document.querySelector("iframe")) { try { det = await chrome.runtime.sendMessage({ type: "launcher-detect" }); } catch (e) {} if (det && det.error) det = null; }
    const why = (r) => /manual/.test(r || "") ? "you" : /posting/.test(r || "") ? "the posting's wording" : /title/.test(r || "") ? "the job title" : "default";
    const atsName = (a) => a === "generic" ? "Form" : a[0].toUpperCase() + a.slice(1);
    const { showPill } = await chrome.storage.local.get({ showPill: true }).catch(() => ({ showPill: true }));
    const pillEverywhere = ((await chrome.runtime.sendMessage({ type: "everywhere-state" }).catch(() => null)) || {}).on || false;
    let prog = "";
    if (PANEL) {
      const r = PANEL.report, left = r.unfilled.filter((u) => !isFilled(u)), total = r.filled.length + r.unfilled.length, done = total - left.length;
      prog = `<div class="card"><div><b>${done}/${total}</b> done · ${h(vLabel(r.variant))}</div><div class="lbar"><i style="width:${total ? Math.round(100 * done / total) : 100}%"></i></div>${left.length ? `<div class="m">Still needs you:</div><ul>${left.slice(0, 5).map((u) => `<li>${h(u.q.replace(/\s*\*\s*$/, "").slice(0, 60))}</li>`).join("")}${left.length > 5 ? `<li class="m">+${left.length - 5} more</li>` : ""}</ul>` : `<div class="m">All filled. Run “Check fields” in the panel.</div>`}</div>`;
    }
    const host = document.createElement("div"); host.id = "job-autofill-launcher";
    const sh = host.attachShadow({ mode: "open" });
    sh.innerHTML = `<style>${UI_CSS}</style><div class="wrap${isDark() ? " dark" : ""}"><div class="p launch" role="dialog" aria-label="Formerly">
      <div class="hd"><b>Formerly</b><div class="seg" role="group" aria-label="Theme"><button data-t="auto">Auto</button><button data-t="light">Light</button><button data-t="dark">Dark</button></div><span class="ver">v${h(VERSION)}</span><button class="ib x" title="Close" aria-label="Close">×</button></div>
      <div class="lb">
        <div class="card">${det && det.variant ? `<div class="t" title="${h(det.title)}">${h(det.title || document.title)}</div><div class="m">${h(atsName(det.ats))} · <b>${h(vLabel(det.variant))}</b></div><div class="m" style="font-size:11.5px">Picked by ${h(why(det.reason))}</div>` : `<div class="m">No application form found on this page yet. Fill still tries the generic rules.</div>`}</div>
        <span class="lab">Resume</span>
        <div class="row"><select class="v" aria-label="Resume variant"><option value="auto">Auto${det && det.variant ? " → " + h(vLabel(det.variant)) : ""}</option>${Object.keys(variants).map((v) => `<option value="${h(v)}">${h(vLabel(v))}</option>`).join("")}</select><button class="btn pv" title="Open this resume PDF">Preview</button></div>
        <button class="go"><span>${PANEL ? "Fill form again" : "Fill form"}</span><kbd>⌥⇧F</kbd></button>
        ${prog}
        <label class="sw"><input type="checkbox" class="pill-t"${showPill ? " checked" : ""}> Show the Fill form button on job forms</label>
        <label class="sw"><input type="checkbox" class="pill-e"${pillEverywhere ? " checked" : ""}> Also on company career sites</label>
        <div class="lf"><kbd>⌥⇧F</kbd> fill form · <kbd>⌥⇧N</kbd> next field · never submits</div>
        <div class="lf menus"><button class="lnk la" data-h="#apps">Applications</button><span>·</span><button class="lnk la" data-h="#answers">Saved answers</button><span>·</span><button class="lnk la" data-h="#settings">Settings</button><span>·</span><button class="lnk la" data-h="#setup">Setup guide</button></div>
      </div></div></div>`;
    const $ = (q) => sh.querySelector(q);
    const syncTheme = () => sh.querySelectorAll(".seg button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.t === THEME)));
    sh.querySelectorAll(".seg button").forEach((b) => (b.onclick = () => { THEME = b.dataset.t; try { chrome.storage.local.set({ theme: THEME }); } catch (e) {} applyTheme(); }));
    $(".x").onclick = closeLauncher;
    $(".pill-t").onchange = (e) => { try { chrome.storage.local.set({ showPill: e.target.checked }); } catch (er) {} };
    // Turning this on needs Chrome's permission for all sites, which a page can't ask for: open Settings.
    $(".pill-e").onchange = (e) => {
      if (e.target.checked) { e.target.checked = false; chrome.runtime.sendMessage({ type: "open-apps", hash: "#settings" }).catch(() => {}); closeLauncher(); }
      else chrome.runtime.sendMessage({ type: "everywhere-off" }).catch(() => {});
    };
    sh.querySelectorAll(".la").forEach((b) => (b.onclick = () => { chrome.runtime.sendMessage({ type: "open-apps", hash: b.dataset.h }).catch(() => {}); closeLauncher(); }));
    $(".pv").onclick = () => { const v = $(".v").value === "auto" ? (det && det.variant) || profile.resume.default : $(".v").value; chrome.runtime.sendMessage({ type: "open-resume", variant: v }).catch(() => {}); };
    $(".go").onclick = async () => {
      const go = $(".go"); go.disabled = true; go.firstChild.textContent = "Filling…";
      const variant = $(".v").value;
      try { if (hasForm()) await guarded({ variant }); else await chrome.runtime.sendMessage({ type: "launcher-fill", variant }); } catch (e) {}
      closeLauncher();
    };
    const out = (e) => { if (!e.composedPath().includes(host)) closeLauncher(); };
    const esc = (e) => { if (e.key === "Escape") closeLauncher(); };
    document.addEventListener("mousedown", out, true); document.addEventListener("keydown", esc, true);
    LAUNCHER = { host, wrap: $(".wrap"), out, esc, syncTheme };
    syncTheme();
    keepAttached(host, () => LAUNCHER && LAUNCHER.host === host);
    document.documentElement.appendChild(host);
    $(".go").focus({ preventScroll: true });
  }

  const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  function monthYear(v) {
    const t = norm(v); const y = (t.match(/\b(19|20)\d{2}\b/) || [])[0]; if (!y) return null;
    const mi = MONTHS.findIndex((m) => t.includes(m)); if (mi >= 0) return `${mi + 1}/${y}`;
    const n = t.match(/^(\d{1,2})[\/\-.](\d{1,2}[\/\-.])?(19|20)\d{2}$/) || t.match(/^(19|20)\d{2}-(\d{2})/);
    if (!n) return null; return t.startsWith(y) ? `${+t.slice(5, 7)}/${y}` : `${+n[1]}/${y}`;
  }
  const sameMonthYear = (a, b) => { const x = monthYear(String(a)), y = monthYear(String(b)); return !!x && x === y; };

  // Re-read everything the last fill set, plus any required field that is still empty. No clicks, no typing.
  function verify() {
    const mismatches = [];
    for (const r of LAST) {
      const el = r.els[0];
      if (!el || !el.isConnected) { if (r.kind !== "file") mismatches.push({ q: r.q.slice(0, 90), why: "field re-rendered; check it" }); continue; }
      if (el.disabled || el.getAttribute("aria-disabled") === "true" || (el.closest("[aria-disabled=true], [disabled]") && r.kind !== "file")) continue; // e.g. end date after "Still Student"
      let cur = "", ok = true;
      if (r.kind === "file") { cur = (el.files && el.files[0] && el.files[0].name) || ""; ok = !!cur || rx(esc(r.expect)).test(textOf(container([el]))); }
      else if (r.kind === "check") { cur = el.checked; ok = el.checked === r.expect; }
      else if (r.sub === "radio" || r.sub === "checks") { ok = r.els.some((x) => x.checked); cur = ok ? "selected" : "none"; }
      else if (r.sub === "select") { cur = el.selectedOptions[0] ? el.selectedOptions[0].text : ""; ok = norm(cur) === norm(r.expect); }
      else if (r.sub === "combo") { cur = comboValue(el); ok = !!cur && (!r.expect || norm(cur).includes(norm(r.expect)) || norm(r.expect).includes(norm(cur))); }
      else if (r.sub === "buttons") { ok = true; cur = "clicked"; }
      else { cur = el.value; ok = !!cur && (norm(cur) === norm(r.expect) || norm(cur).replace(/\D/g, "") === norm(r.expect).replace(/\D/g, "") || (el.getAttribute("aria-autocomplete") === "list" || el.id === "location-input")); }
      if (!ok && sameMonthYear(r.expect, cur)) ok = true; // date pickers reformat "May 2028" as 05/01/2028
      if (!ok && r.sub === "combo" && !cur) { const ph = el.closest("[class*=control]") || el.parentElement; if (ph && /placeholder/i.test(ph.innerHTML) && !visible(el)) continue; }
      if (!ok) mismatches.push({ q: r.q.slice(0, 90), expected: String(r.expect).slice(0, 40), now: String(cur).slice(0, 40) });
    }
    const empty = requiredEmpty().map((x) => x.q);
    const errors = [...document.querySelectorAll("[class*=error i]:not(:empty), [role=alert]:not(:empty)")].filter(visible).map((e) => textOf(e).slice(0, 80)).filter(Boolean).slice(0, 8);
    return { checked: LAST.length, mismatches, required_empty: empty, page_errors: errors, ok: !mismatches.length && !empty.length };
  }

  function hasForm() { return document.querySelectorAll("input:not([type=hidden]), select, textarea").length >= 3; }

  async function guarded(opts) {
    if (running) return running;
    running = run(opts).finally(() => setTimeout(() => (running = null), 0));
    return running;
  }

  // ---------- triggers ----------
  chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
    if (!msg) return false;
    if (msg.type === "launcher") { if (window === top) { toggleLauncher().catch((e) => console.warn("[job-autofill]", e)); sendResponse({ ok: true }); } return false; }
    if (msg.type === "next") { if (PANEL || hasForm()) { const ok = nextField(); if (ok) sendResponse({ ok }); } return false; }
    if (!hasForm()) return false;
    if (msg.type === "fill") { guarded(msg).then(sendResponse, (e) => sendResponse({ error: String(e) })); return true; }
    if (msg.type === "detect") {
      config().then(({ fieldmap: fm, routing }) => {
        const ats = detectAts(fm); const title = jobTitle(fm, ats);
        sendResponse({ ats, title, ...route(routing, title, textOf(document.body)), frame: window === top ? "top" : "iframe" });
      }, (e) => sendResponse({ error: String(e) }));
      return true;
    }
    return false;
  });

  // Page trigger (Claude via ardia / Claude in Chrome): the page posts {__jobAutofill:"run"} and listens for the result.
  // On known ATS hosts stub.js owns the listener and loads this engine on demand; elsewhere the engine listens itself.
  async function onPageMessage(e, allowed) {
    const d = e.data;
    if (!d || typeof d !== "object" || !d.__jobAutofill || d.__jobAutofill === "result" || d.__jobAutofill === "pong") return;
    if (e.source !== window && e.source !== window.parent) return;
    // Same gate as stub.js: page scripts may only drive the engine when the user allowed automation.
    if (!allowed) { const { pageTrigger } = await chrome.storage.local.get({ pageTrigger: false }).catch(() => ({ pageTrigger: false })); if (!pageTrigger) return; }
    const reply = (payload) => (e.source || window).postMessage({ __jobAutofill: d.__jobAutofill === "ping" ? "pong" : "result", id: d.id, ...payload }, "*");
    if (d.__jobAutofill === "ping") return reply({ version: VERSION, hasForm: hasForm(), frame: window === top ? "top" : "iframe" });
    if (d.__jobAutofill === "verify") return reply({ verify: verify() });
    if (d.__jobAutofill === "run") {
      if (!hasForm()) { if (window === top) relayToFrames(d, reply); return; }
      guarded({ variant: d.variant, title: d.title, text: d.text }).then((r) => reply({ report: r }), (err) => reply({ error: String(err) + ' ' + (err && err.stack || '').slice(0, 400) }));
    }
  }
  window.__jobAutofill = { run: guarded, verify, handlePage: onPageMessage, reattach, next: nextField, undo, launcher: toggleLauncher, version: VERSION };
  if (!window.__jobAutofillStub) window.addEventListener("message", onPageMessage);
  // Top page without a form (e.g. a company careers page embedding a Greenhouse iframe): forward to child frames.
  function relayToFrames(d, reply) {
    const frames = [...document.querySelectorAll("iframe")];
    if (!frames.length) return reply({ error: "no form found on this page" });
    const onMsg = (ev) => { if (ev.data && ev.data.__jobAutofill === "result" && ev.data.id === d.id) { window.removeEventListener("message", onMsg); reply(ev.data); } };
    window.addEventListener("message", onMsg);
    frames.forEach((f) => { try { f.contentWindow.postMessage(d, "*"); } catch (e) {} });
  }
})();
