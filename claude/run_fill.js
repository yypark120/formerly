// Paste as the `text` of mcp__claude-in-chrome__javascript_tool on an application form.
// Triggers the Job Autofill extension (installed in your browser) and returns a compact, URL-free report.
// Optional: set VARIANT to "consulting_ba" | "data_analytics" | "product" | "sourcing" | "bizops" | "fraud_ts" | "people_analytics" | "ai" to override auto routing.
// Optional: paste the job title and the posting body (first ~3000 chars is plenty) so routing uses the
// real posting instead of the form page, which on Greenhouse embeds carries almost no posting text.
// (Remove any backtick or ${ from the pasted posting text.)
const VARIANT = "auto";
const TITLE = "";
const POSTING = ``;
// Fast check: is the extension's content script on this page? (answers a ping in well under 1 s)
const ask = (msg, ms) => new Promise((res) => {
  const id = "ja" + Date.now() + Math.random();
  const t = setTimeout(() => { removeEventListener("message", h); res(null); }, ms);
  function h(e) { if (e.data && (e.data.__jobAutofill === "result" || e.data.__jobAutofill === "pong") && e.data.id === id) { clearTimeout(t); removeEventListener("message", h); res(e.data); } }
  addEventListener("message", h);
  postMessage({ ...msg, id }, "*");
});
let pong = await ask({ __jobAutofill: "ping" }, 1500);
if (!pong) { await new Promise((s) => setTimeout(s, 1500)); pong = await ask({ __jobAutofill: "ping" }, 1500); }
const r = !pong
  ? { error: "Job Autofill extension is not loaded on this page (no ping reply in 3 s). Load it once at chrome://extensions (Load unpacked: ~/Desktop/resume/autofill/extension) or use the Fast manual-fill method." }
  : !pong.hasForm ? { error: "extension loaded but no form found yet; wait 2 s and rerun" }
  : (await ask({ __jobAutofill: "run", variant: VARIANT, title: TITLE || undefined, text: POSTING || undefined }, 30000)) || { error: "fill timed out after 30 s" };
const clean = (s) => String(s || "").replace(/https?:\/\/\S+|www\.\S+|\b[\w-]+\.(com|io|org|net|co|edu|ai)\b\S*/g, "<url>").replace(/[?&=;:{}"]/g, " ");
r.error ? "ERROR " + clean(r.error) : JSON.stringify({
  summary: clean(r.report.summary),
  resume: r.report.variant + " — " + clean(r.report.reason).slice(0, 140),
  left: r.report.unfilled.map((u) => (u.required ? "* " : "") + clean(u.q).slice(0, 110) + " [" + u.why + "]"),
  cover_letters: r.report.cover_letters.map((c) => ({ type: c.type, label: clean(c.label), selector: c.selector.replace(/"/g, "'"), required: c.required })),
  review: r.report.review.map((v) => clean(v.q).slice(0, 60) + " = " + clean(v.value)),
  filled: r.report.filled.map((f) => clean(f.q).slice(0, 45) + " = " + clean(f.value).slice(0, 35)),
});
