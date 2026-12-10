// Paste as javascript_tool text AFTER answering the `left` items, right before Submit.
// Re-reads every value the autofill set and every required field; returns only problems. No clicks, no typing.
const r = await new Promise((res) => {
  const id = "jv" + Date.now();
  const t = setTimeout(() => res({ error: "no response (extension not loaded?)" }), 5000);
  addEventListener("message", function h(e) { if (e.data && e.data.__jobAutofill === "result" && e.data.id === id) { clearTimeout(t); removeEventListener("message", h); res(e.data); } });
  postMessage({ __jobAutofill: "verify", id }, "*");
});
const clean = (s) => String(s || "").replace(/https?:\/\/\S+|www\.\S+|\b[\w-]+\.(com|io|org|net|co|edu|ai)\b\S*/g, "<url>").replace(/[?&=;:{}"]/g, " ");
r.error ? "ERROR " + r.error : JSON.stringify({
  ok: r.verify.ok,
  checked: r.verify.checked,
  mismatches: r.verify.mismatches.map((m) => clean(m.q) + " | expected " + clean(m.expected || m.why) + " | now " + clean(m.now)),
  required_empty: r.verify.required_empty.map(clean),
  page_errors: r.verify.page_errors.map(clean),
});
