// Shared helpers for the browser test and the screenshot script. They load a copy of extension/ that
// leaves out git-ignored files (profile.json, resumes/), so a local profile is never used or shown, and
// they seed storage with the made-up profile from profile.example.json.
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const FORM_URL = "https://jobs.northwind-analytics.example/careers/data-analyst-intern/apply";
const FIXTURE = readFileSync(join(ROOT, "test/fixtures/apply.html"), "utf8");

// Copy tracked and untracked-but-not-ignored files from extension/. With allSites, the copy's manifest
// grants access to all HTTPS sites up front, standing in for the user granting the optional permission
// (a headless browser can't click Chrome's permission prompt).
export function cleanCopy({ allSites = false } = {}) {
  const out = mkdtempSync(join(tmpdir(), "formerly-"));
  const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "extension"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
  for (const f of files) { const to = join(out, f.slice("extension/".length)); mkdirSync(dirname(to), { recursive: true }); cpSync(join(ROOT, f), to); }
  if (allSites) {
    const mp = join(out, "manifest.json"), m = JSON.parse(readFileSync(mp, "utf8"));
    m.host_permissions = [...m.host_permissions, ...(m.optional_host_permissions || [])];
    writeFileSync(mp, JSON.stringify(m));
  }
  return out;
}

export async function launch({ headless = true, viewport = { width: 1280, height: 800 }, colorScheme = "light", allSites = true } = {}) {
  const ext = cleanCopy({ allSites });
  const userData = mkdtempSync(join(tmpdir(), "formerly-profile-"));
  const context = await chromium.launchPersistentContext(userData, {
    channel: "chromium", headless, viewport, colorScheme, deviceScaleFactor: 2,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  const sw = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const id = new URL(sw.url()).host;
  // Serve the mock application at an HTTPS address so the extension's content script runs on it.
  await context.route(FORM_URL, (r) => r.fulfill({ contentType: "text/html", body: FIXTURE }));
  const close = async () => { await context.close(); rmSync(ext, { recursive: true, force: true }); rmSync(userData, { recursive: true, force: true }); };
  return { context, sw, id, close, extUrl: (p) => `chrome-extension://${id}/${p}` };
}

// A one-page PDF with a few lines of text, so resume matching and attaching have something real to use.
export function demoPdf(lines) {
  const esc = (s) => s.replace(/[\\()]/g, (c) => "\\" + c);
  const text = "BT /F1 12 Tf 72 720 Td 16 TL " + lines.map((l) => `(${esc(l)}) '`).join(" ") + " ET";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n"; const offs = [];
  objs.forEach((o, i) => { offs.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("");
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1").toString("base64");
}

// The example profile, with two resumes in the library. Everything here is made up.
export function demoState() {
  const profile = JSON.parse(readFileSync(join(ROOT, "extension/profile.example.json"), "utf8"));
  delete profile._note;
  const resumes = [
    { id: "lib-analytics", name: "Alex_Example_Analytics.pdf", label: "Data analytics", text: ["Alex Example", "Data Analyst Intern, Example Corp", "SQL, Python, Tableau, dashboards, A/B testing"] },
    { id: "lib-pm", name: "Alex_Example_Product.pdf", label: "Product management", text: ["Alex Example", "Product Intern, Example Labs", "Roadmaps, user research, PRDs, launches"] },
  ];
  return {
    setupDone: true,
    profileOverride: profile,
    resumeLib: resumes.map((r) => ({ id: r.id, name: r.name, label: r.label, keywords: "", terms: {}, fams: [], added: Date.now() })),
    resumeFiles: Object.fromEntries(resumes.map((r) => [r.id, { name: r.name, b64: demoPdf(r.text) }])),
    resumeDefault: "lib-analytics",
  };
}

export async function seed(sw, state) { await sw.evaluate((s) => chrome.storage.local.set(s), state); }
export async function storage(sw, keys) { return sw.evaluate((k) => chrome.storage.local.get(k), keys); }
