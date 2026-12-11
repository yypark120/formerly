// Lightweight content script. On known ATS hosts it answers pings and shows the on-page "Formerly"
// button when a form appears. On other https sites (company career pages) it stays silent unless the
// URL or title looks like a job page and the form passes a stricter application check. The full
// engine (content.js) loads only when needed.
(() => {
  if (window.__jobAutofillStub) return;
  const ATS = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|rippling\.com|myworkdayjobs\.com|myworkdaysite\.com|workday\.com|icims\.com|successfactors\.(com|eu)|taleo\.net|oraclecloud\.com|smartrecruiters\.com|jobvite\.com|workable\.com|bamboohr\.com|breezy\.hr|applytojob\.com|paylocity\.com|dayforcehcm\.com|eightfold\.ai|joinhandshake\.com)$/i;
  const KNOWN = ATS.test(location.hostname) || location.hostname === "127.0.0.1";
  const JOBISH = /career|job|apply|applicat|position|opening|recruit|talent|hiring|vacanc|internship/i;
  if (!KNOWN && !JOBISH.test(location.href + " " + document.title)) return;
  window.__jobAutofillStub = true;
  // False once the extension is reloaded or updated: this copy of the script can no longer reach it.
  const extAlive = () => { try { return !!(typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id); } catch (e) { return false; } };
  if (!extAlive()) return;
  if (document.contentType && !/html/i.test(document.contentType)) return;
  // UI left by a previous copy of the extension (before an update) can't work any more. Hide and rename it too,
  // because the old copy's watcher may re-append it.
  if (!window.__jobAutofill) for (const id of ["job-autofill-pill", "job-autofill-panel", "job-autofill-launcher"]) { const n = document.getElementById(id); if (n) { n.id = id + "-stale"; n.style.setProperty("display", "none", "important"); n.remove(); } }
  const VERSION = (() => { try { return chrome.runtime && chrome.runtime.getManifest ? chrome.runtime.getManifest().version : ""; } catch (e) { return ""; } })();
  const isTop = window === top;
  // Counts controls inside open shadow roots too (SmartRecruiters' form is all web components).
  const deep = (root, sel) => { const out = [...root.querySelectorAll(sel)]; for (const n of root.querySelectorAll("*")) if (n.shadowRoot && !/^job-autofill/.test(n.id)) out.push(...deep(n.shadowRoot, sel)); return out; };
  const fields = () => deep(document, "input:not([type=hidden]):not([type=search]):not([type=submit]):not([type=button]), select, textarea");
  // Off-ATS pages need more than three inputs: an email field plus a resume upload or "apply / application" wording.
  const looksLikeApplication = () => {
    if (fields().length < 4 || !document.querySelector("input[type=email], input[name*=email i], input[id*=email i], input[autocomplete=email]")) return false;
    const file = [...document.querySelectorAll("input[type=file]")].some((f) => /resume|cv|curriculum/i.test((f.closest("label, fieldset, div") || f).textContent + f.name + f.id + (f.getAttribute("aria-label") || "")));
    const words = /submit (your |my )?application|apply (now|for this)|application form|resume|curriculum vitae/i.test((document.querySelector("form") || document.body || {}).innerText || "");
    return file || words;
  };
  // A job board's own search page (keyword box plus filter dropdowns) is not an application.
  const isJobSearch = () => deep(document, "input").some((e) => e.offsetParent && (e.type === "search" || /search (for )?(jobs|positions|openings|roles)|keyword/i.test((e.placeholder || "") + " " + (e.getAttribute("aria-label") || "")))) && !deep(document, "input[type=email], input[type=tel], input[type=file]").length;
  const hasForm = () => KNOWN ? fields().length >= 3 && !isJobSearch() : looksLikeApplication();
  const isLogin = () => [...document.querySelectorAll("input[type=password]")].some((e) => e.offsetParent);

  async function engine() {
    if (window.__jobAutofill) return window.__jobAutofill;
    const r = await chrome.runtime.sendMessage({ type: "inject" });
    if (!r || r.error || !window.__jobAutofill) throw new Error("engine load failed: " + ((r && r.error) || "unknown"));
    return window.__jobAutofill;
  }

  // Page trigger for browser-automation tools: answer pings here; load the engine for run / verify.
  // Off unless the user turns on "Allow automation" in Settings: any script on a page can post these messages,
  // and a run's reply carries the filled values.
  window.addEventListener("message", async (e) => {
    const d = e.data;
    if (!d || typeof d !== "object" || !d.__jobAutofill || d.__jobAutofill === "result" || d.__jobAutofill === "pong") return;
    if (e.source !== window && e.source !== window.parent) return;
    if (!extAlive()) return;
    const { pageTrigger } = await chrome.storage.local.get({ pageTrigger: false }).catch(() => ({ pageTrigger: false }));
    if (!pageTrigger) return;
    if (window.__jobAutofill) return window.__jobAutofill.handlePage(e);
    if (d.__jobAutofill === "ping") return (e.source || window).postMessage({ __jobAutofill: "pong", id: d.id, version: VERSION, hasForm: hasForm(), frame: isTop ? "top" : "iframe" }, "*");
    if (d.__jobAutofill === "run" || d.__jobAutofill === "verify")
      engine().then((api) => api.handlePage(e), (err) => (e.source || window).postMessage({ __jobAutofill: "result", id: d.id, error: String(err) }, "*"));
  });

  // UI font (Geist, OFL): loaded from bytes so pages can't read extension files and font-src CSP doesn't apply.
  const loadFont = () => Promise.resolve(); // System font now.
  const loadFontGeist = () => window.__jaFont || (window.__jaFont = chrome.runtime.sendMessage({ type: "font" }).then((r) => {
    if (!r || !r.b64 || [...document.fonts].some((f) => f.family.replace(/"/g, "") === "Autofill Sans")) return;
    const b = atob(r.b64); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    const ff = new FontFace("Autofill Sans", u.buffer, { weight: "100 900" });
    return ff.load().then(() => document.fonts.add(ff));
  }).catch(() => {}));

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
  // Keep an injected node on the page: React/Remix hydration on some ATS pages removes foreign nodes under <html>.
  const keepAttached = (node, alive) => {
    let t = null;
    const mo = new MutationObserver(() => { if (t) return; t = setTimeout(() => { t = null; if (!extAlive()) { node.remove(); return mo.disconnect(); } if (!alive()) return mo.disconnect(); if (!node.isConnected) document.documentElement.appendChild(node); }, 50); });
    mo.observe(document.documentElement, { childList: true, subtree: true });
    return mo;
  };

  let THEME = "auto";
  chrome.storage.onChanged.addListener((c, area) => {
    if (area !== "local" || !c.theme || !pill) return;
    THEME = c.theme.newValue || "auto";
    const b = pill && pill.shadowRoot && pill.shadowRoot.querySelector(".b"); if (b) b.classList.toggle("dark", THEME === "dark" || (THEME === "auto" && pageIsDark()));
  });
  // On-page button: one click fills the form. Hidden on login pages, tiny iframes, and once the panel is up.
  let pill = null, shown = false, dismissed = false, ON = false;
  // Multi-page application systems: when the previous page of this application was filled in this tab,
  // fill the next page as soon as its form appears. Single-page boards (Greenhouse, Lever...) don't need this.
  const MULTI = /myworkdayjobs|myworkdaysite|workday\.com|icims|taleo|successfactors|oraclecloud|dayforcehcm|paylocity|eightfold/i;
  let autoTried = false;
  async function autoContinue() {
    if (autoTried || !isTop || !MULTI.test(location.hostname)) return; autoTried = true;
    const s = await chrome.runtime.sendMessage({ type: "session-check", host: location.hostname }).catch(() => null);
    if (!s) return;
    try { await (await engine()).run({ variant: s.variant }); } catch (e) {}
  }
  // The panel hides this button while it is open and shows it again when closed.
  window.__jobAutofillPill = { show: () => { if (ON) showPill(); }, hide: (animate) => { if (!pill) return; const p = pill; pill = null; const b = p.shadowRoot && p.shadowRoot.querySelector(".b"); if (animate && b && !matchMedia("(prefers-reduced-motion: reduce)").matches) { b.classList.add("out"); setTimeout(() => p.remove(), 180); } else p.remove(); } };
  function showPill() {
    if (pill || dismissed || document.getElementById("job-autofill-panel") || innerWidth < 360 || innerHeight < 300 || isLogin() || !hasForm()) return;
    shown = true;
    autoContinue();
    pill = document.createElement("div"); pill.id = "job-autofill-pill";
    const sh = pill.attachShadow({ mode: "open" });
    sh.innerHTML = `<style>
      :host{all:initial}
      .b{--glass:rgba(250,250,252,.74);--edge:rgba(255,255,255,.7);--sheen:rgba(255,255,255,.55);--ink:#1d1d1f;--rule:rgba(0,0,0,.1);--sh:0 0 0 .5px rgba(0,0,0,.1),0 1px 0 rgba(255,255,255,.8) inset,0 14px 36px -8px rgba(20,20,50,.3);
        position:fixed;right:16px;bottom:var(--ja-bottom,16px);z-index:2147483646;display:flex;align-items:stretch;border-radius:12px;background:linear-gradient(150deg,var(--sheen),transparent 45%),var(--glass);-webkit-backdrop-filter:blur(32px) saturate(1.9);backdrop-filter:blur(32px) saturate(1.9);border:1px solid var(--edge);box-shadow:var(--sh);color:var(--ink);
        font:600 13px/1 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased;overflow:hidden;animation:in .4s cubic-bezier(.22,1,.36,1)}
      .b.dark{--glass:rgba(38,38,44,.74);--edge:rgba(255,255,255,.12);--sheen:rgba(255,255,255,.07);--ink:#f5f5f7;--rule:rgba(255,255,255,.12);--sh:0 0 0 .5px rgba(0,0,0,.5),0 1px 0 rgba(255,255,255,.08) inset,0 14px 36px -8px rgba(0,0,0,.65)}
      @keyframes in{from{opacity:0;transform:translateY(8px) scale(.98)}}
      .b.out{opacity:0;transform:translateY(8px) scale(.96);transition:opacity .18s,transform .18s cubic-bezier(.22,1,.36,1)}
      button{font:inherit;color:inherit;background:none;border:0;cursor:pointer;display:flex;align-items:center;gap:8px;transition:background .2s}
      button:hover{background:rgba(127,127,127,.1)}
      .go{padding:11px 14px}.go svg{width:15px;height:15px}
      .k{padding:0 12px;border-left:1px solid var(--rule);font-weight:500;font-size:12px;opacity:.75;display:flex;align-items:center}
      .x{padding:0 12px;border-left:1px solid var(--rule);opacity:.55;font-size:15px}.x:hover{opacity:1}
      button:focus-visible{outline:2px solid var(--ink);outline-offset:-4px;border-radius:9px}
      @media (prefers-reduced-motion:reduce){.b{animation:none}}
      @media (prefers-reduced-transparency:reduce){.b{background:var(--glass);-webkit-backdrop-filter:none;backdrop-filter:none}}</style>
      <div class="b${THEME === "dark" || (THEME === "auto" && pageIsDark()) ? " dark" : ""}"><button class="go" title="Fill this form (⌥⇧F)"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v9M4 7.5 8 11.5l4-4M3 14h10"/></svg><span class="t">Fill form</span></button><span class="k">⌥⇧F</span><button class="x" title="Hide on this page" aria-label="Hide the Fill form button">×</button></div>`;
    const xBtn = sh.querySelector(".x"), go = sh.querySelector(".go");
    if (!xBtn || !go) { pill = null; return; }
    xBtn.onclick = () => { dismissed = true; pill.remove(); pill = null; };
    const node = pill; keepAttached(node, () => pill === node && !document.getElementById("job-autofill-panel"));
    go.onclick = async () => {
      const label = go.querySelector(".t");
      if (!extAlive()) { if (label) label.textContent = "Extension updated. Reload the page."; return; }
      if (label) label.textContent = "Filling…"; go.disabled = true;
      try { await (await engine()).run({ variant: "auto" }); } catch (err) {
        if (!extAlive() || /context invalidated/i.test(String(err))) { if (label) label.textContent = "Extension updated. Reload the page."; return; }
        if (label) label.textContent = /set up your profile/i.test(String(err)) ? "Set up your profile first" : "Fill failed. Click the toolbar icon.";
        go.disabled = false; console.warn("[job-autofill]", err); return;
      }
      if (pill) { pill.remove(); pill = null; }
    };
    pill.style.setProperty("--ja-bottom", bottomOffset() + "px");
    document.documentElement.appendChild(pill);
    loadFont();
  }
  chrome.storage.local.get({ showPill: true, pillEverywhere: true, theme: "auto" }).then(({ showPill: on, pillEverywhere, theme }) => {
    THEME = theme;
    if (!on || (!KNOWN && !pillEverywhere)) return;
    ON = true;
    showPill();
    if (shown) return;
    // Single-page apps (Workday, Ashby) render the form late: watch for it, throttled, for up to 60 s.
    let t = null;
    const mo = new MutationObserver(() => { if (t) return; t = setTimeout(() => { t = null; if (!extAlive()) return mo.disconnect(); showPill(); if (shown) mo.disconnect(); }, 500); });
    mo.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => mo.disconnect(), 60000);
  }, () => {});
})();
