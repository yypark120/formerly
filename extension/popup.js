const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// Plain-language routing reason (the engine's reason string carries raw verb scores).
const why = (r) => /manual/.test(r || "") ? "you picked it" : /posting/.test(r || "") ? "the posting's wording" : /title/.test(r || "") ? "the job title" : "the default";
(async () => {
  // Theme: Auto follows the system here and the page's background on job sites.
  const setTheme = (t) => {
    if (t === "auto") document.documentElement.removeAttribute("data-theme"); else document.documentElement.dataset.theme = t;
    document.querySelectorAll("#theme button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.t === t)));
  };
  setTheme((await chrome.storage.local.get({ theme: "auto" })).theme);
  document.querySelectorAll("#theme button").forEach((b) => (b.onclick = () => { setTheme(b.dataset.t); chrome.storage.local.set({ theme: b.dataset.t }); }));
  $("ver").textContent = "v" + chrome.runtime.getManifest().version;
  document.querySelectorAll(".la").forEach((b) => (b.onclick = () => { chrome.tabs.create({ url: chrome.runtime.getURL("apps.html") + b.dataset.h }); window.close(); }));
  const cfg = await chrome.runtime.sendMessage({ type: "config" }).catch(() => null);
  const profile = (cfg && cfg.profile) || { resume: { variants: {}, default: "" } };
  const variants = (profile.resume && profile.resume.variants) || {};
  const label = (v) => (variants[v] && variants[v].label) || v;
  $("v").innerHTML = `<option value="auto">Auto</option>` + Object.keys(variants).map((v) => `<option value="${esc(v)}">${esc(label(v))}</option>`).join("");
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  let detected = null;

  // Last report for this tab, with live progress from the page panel.
  const showReport = (r) => {
    if (!r) return;
    const live = r.live || { done: r.filled.length, total: r.filled.length + r.unfilled.length, left: r.unfilled.map((u) => u.q.slice(0, 60)) };
    const pct = live.total ? Math.round((100 * live.done) / live.total) : 100;
    $("out").hidden = false;
    $("out").innerHTML = `<div><b class="n">${live.done}/${live.total}</b> done · ${esc(label(r.variant))}</div><div class="bar"><i style="width:${pct}%"></i></div>` +
      (live.left.length ? `<div class="mut">Still needs you:</div><ul>${live.left.slice(0, 8).map((q) => `<li>${esc(q)}</li>`).join("")}${live.left.length > 8 ? `<li class="mut">+${live.left.length - 8} more</li>` : ""}</ul>` : `<div class="mut">All filled. Use “Final check” on the page.</div>`);
  };
  const k = tab && tab.id != null ? "report_" + tab.id : null;
  if (k) showReport((await chrome.storage.session.get(k))[k]);

  if (!tab || tab.id == null) {
    $("det").innerHTML = `<span class="mut">Can't read this page (browser pages and the Web Store are off limits).</span>`;
  } else try {
    const d = await chrome.runtime.sendMessage({ type: "popup-detect", tabId: tab.id });
    if (d && !d.error && d.variant) {
      detected = d.variant;
      $("det").innerHTML = `<div class="t" title="${esc(d.title)}">${esc(d.title || "(no title found)")}</div><div class="mut">${esc(d.ats === "generic" ? "Form" : d.ats[0].toUpperCase() + d.ats.slice(1))} · <b>${esc(label(d.variant))}</b></div><div class="mut" style="font-size:11.5px">Picked by ${esc(why(d.reason))}</div>`;
      $("v").options[0].textContent = `Auto → ${label(d.variant)}`;
    } else $("det").innerHTML = `<span class="mut">No application form found in this tab yet. Fill still tries the generic rules.</span>`;
  } catch (e) { $("det").innerHTML = `<span class="mut">Can't read this page (browser pages and the Web Store are off limits).</span>`; }

  $("pv").onclick = () => {
    const v = $("v").value === "auto" ? detected || (profile.resume && profile.resume.default) : $("v").value;
    if (variants[v] && variants[v].file) chrome.tabs.create({ url: chrome.runtime.getURL(variants[v].file) });
    else chrome.tabs.create({ url: chrome.runtime.getURL("apps.html#profile") });
  };
  const { showPill } = await chrome.storage.local.get({ showPill: true });
  $("pill").checked = showPill;
  $("pill").onchange = () => chrome.storage.local.set({ showPill: $("pill").checked });
  $("pillAll").checked = (await chrome.runtime.sendMessage({ type: "everywhere-state" }).catch(() => ({}))).on || false;
  $("pillAll").onchange = async () => {
    // Needs access to all sites: Chrome asks. The background script saves the setting once it's granted.
    if ($("pillAll").checked) $("pillAll").checked = await chrome.permissions.request({ origins: ["https://*/*"] }).catch(() => false);
    else chrome.runtime.sendMessage({ type: "everywhere-off" }).catch(() => {});
  };

  $("go").onclick = async () => {
    if (!tab || tab.id == null) { $("out").hidden = false; $("out").textContent = "No form found in this tab."; return; }
    $("go").disabled = true; $("go").firstChild.textContent = "Filling…";
    const r = await chrome.runtime.sendMessage({ type: "popup-fill", tabId: tab.id, variant: $("v").value }).catch((e) => ({ error: String(e) }));
    $("go").disabled = false; $("go").firstChild.textContent = "Fill form again";
    if (!r) { $("out").hidden = false; $("out").textContent = "No form found in this tab."; return; }
    if (r.error) { $("out").hidden = false; $("out").textContent = "Error: " + r.error; return; }
    showReport(r);
    window.close(); // the on-page panel takes over
  };
})();
