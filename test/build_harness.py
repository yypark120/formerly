"""Build test/harness.js: runs extension/content.js in a page WITHOUT installing the extension,
by shimming chrome.runtime. PDFs come from window.__JA_FILES (loaded via a temporary file input; see README "Testing").
Used for development/testing only."""
import json, pathlib, base64
root = pathlib.Path(__file__).resolve().parent.parent / "extension"
cfg = {k: json.loads((root / f"{f}.json").read_text()) for k, f in [("profile", "profile"), ("fieldmap", "fieldmap"), ("routing", "routing")]}
content = (root / "content.js").read_text().replace("__jobAutofill", "__jobAutofillTest")  # never collides with the installed extension
font_b64 = base64.b64encode((root / "fonts" / "Geist-Variable.woff2").read_bytes()).decode()
js = f"""(() => {{
delete window.__jobAutofillTestLoaded;
const CFG = {json.dumps(cfg)};
const shim = {{ storage: {{ local: {{ get: async (d) => (window.__JA_STORE = window.__JA_STORE || {{}}, {{ ...d, ...window.__JA_STORE }}), set: async (o) => {{ window.__JA_STORE = {{ ...(window.__JA_STORE || {{}}), ...o }}; }} }}, onChanged: {{ addListener() {{}} }} }}, runtime: {{
  getManifest: () => ({{ version: 'harness' }}),
  onMessage: {{ addListener() {{}} }},
  sendMessage: async (m) => {{
    if (m.type === 'config') return CFG;
    if (m.type === 'font') return {{ b64: '{font_b64}' }};
    if (m.type === 'file') {{
      const r = CFG.profile.resume; const spec = m.which === 'transcript' ? r.transcript : (r.variants[m.variant] || r.variants[r.default]);
      const f = (window.__JA_FILES || {{}})[spec.file.split('/').pop()];
      if (!f) return {{ error: spec.file + ' not loaded into harness' }};
      const buf = new Uint8Array(await f.arrayBuffer()); let s = '';
      for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      return {{ name: m.which === 'transcript' ? spec.attach_as : r.attach_as, b64: btoa(s) }};
    }}
  }} }} }};
(function (chrome) {{ {content} }})(shim);
}})();"""
(pathlib.Path(__file__).parent / "harness.js").write_text(js)
print("harness.js", len(js))
