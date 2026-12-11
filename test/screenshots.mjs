// Takes the README and Chrome Web Store screenshots with the made-up demo profile.
// Run: npm run screenshots   Output: docs/screenshots/ (three README shots, 2x) and store/ (Web Store, 1280x800 and 440x280).
import { launch, seed, demoState, FORM_URL } from "./lib.mjs";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib.mjs";

const DOCS = join(ROOT, "docs/screenshots"), STORE = join(ROOT, "store");
mkdirSync(DOCS, { recursive: true }); mkdirSync(STORE, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const day = (n) => new Date(Date.now() - n * 864e5).toISOString();

// A made-up applications log. Every company here is fictional.
const APPS = [
  ["Northwind Analytics", "Data Analyst Intern", "submitted", 1, "Data analytics"],
  ["Larkspur Labs", "Product Management Intern", "interview", 2, "Product management"],
  ["Meadowlark Health", "Business Analyst Intern", "started", 3, "Data analytics"],
  ["Quillfeather Bank", "Risk Analytics Intern", "oa", 5, "Data analytics"],
  ["Cinderpeak Games", "Associate Product Manager Intern", "submitted", 6, "Product management"],
  ["Bramblewood Consulting", "Strategy Consulting Intern", "rejected", 8, "Data analytics"],
].map(([company, title, status, ago, variant], i) => ({
  id: "demo-" + i, key: "demo-" + i, company, companyKey: company.toLowerCase(), title, status, variant,
  url: "https://jobs.example.com/" + i, started: day(ago), submitted: ["started", "attempted"].includes(status) ? undefined : day(ago),
  answers: [{ q: "Are you legally authorized to work in the United States?", a: "Yes" }, { q: "Will you require sponsorship?", a: "No" }],
}));
const LEARNED = [
  { q: "What is your favorite programming language?", text: "Python" },
  { q: "How did you hear about this position?", text: "Company careers page" },
  { q: "Why are you interested in Northwind Analytics?", text: "I want to build the dashboards your clients use every day.", company: "northwind analytics" },
];

async function shoot(scheme) {
  const b = await launch({ colorScheme: scheme });
  try {
    await seed(b.sw, { ...demoState(), apps: APPS, learned: LEARNED, theme: "auto" });
    const out = (name) => [join(DOCS, `${name}${scheme === "dark" ? "-dark" : ""}.png`), join(STORE, `${name}${scheme === "dark" ? "-dark" : ""}.png`)];
    const save = async (page, name) => {
      const [docs, store] = out(name);
      await page.screenshot({ path: docs });
      const keepDocs = scheme === "light" && ["fill", "applications", "setup"].includes(name);
      // Web Store screenshots must be exactly 1280x800 at 1x.
      const p2 = await b.context.newPage(); await p2.setViewportSize({ width: 1280, height: 800 });
      await p2.setContent(`<style>body{margin:0}img{width:1280px;height:800px;display:block}</style><img src="data:image/png;base64,${readFileSync(docs).toString("base64")}">`);
      await p2.screenshot({ path: store, scale: "css" }); await p2.close();
      if (!keepDocs) rmSync(docs); // the README uses three light-mode shots; the rest are for the store
    };

    // Applications log, Profile and setup.
    let page = await b.context.newPage();
    await page.goto(b.extUrl("apps.html")); await wait(700);
    await save(page, "applications");
    await page.click('nav [data-tab="answers"]'); await wait(300);
    await save(page, "answers");
    await page.click('nav [data-tab="profile"]'); await wait(500);
    await save(page, "profile");
    await page.close();
    page = await b.context.newPage();
    await page.goto(b.extUrl("apps.html#setup")); await wait(700);
    await save(page, "setup");
    await page.close();
    // The panel on an application, after one click.
    page = await b.context.newPage();
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto(FORM_URL);
    await page.waitForSelector("#job-autofill-pill", { state: "attached" });
    if (scheme === "dark") await page.addStyleTag({ content: "body{background:#0d1117;color:#e6edf3}header{border-color:#30363d;color:#58a6ff}input:not([type=file]),select{background:#161b22;color:#e6edf3;border-color:#30363d}.meta{color:#8b949e}" });
    await page.locator("#job-autofill-pill .go").click();
    await page.waitForSelector("#job-autofill-panel", { state: "attached" }); await wait(900);
    await save(page, "fill"); await page.close();

  } finally { await b.close(); }
}

await shoot("light");
await shoot("dark");

// Small promo tile for the Web Store (440x280).
{
  const b = await launch();
  const page = await b.context.newPage(); await page.setViewportSize({ width: 440, height: 280 });
  const icon = readFileSync(join(ROOT, "extension/icons/icon128.png")).toString("base64");
  await page.setContent(`<style>
    body{margin:0;width:440px;height:280px;display:flex;align-items:center;justify-content:center;gap:22px;background:#ebebef;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;color:#1d1d1f}
    img{width:96px;height:96px} h1{font-size:40px;margin:0;letter-spacing:-.02em} p{margin:6px 0 0;font-size:16px;color:#55555c;max-width:220px;line-height:1.35}</style>
    <img src="data:image/png;base64,${icon}"><div><h1>Formerly</h1><p>Fill job applications from a profile in your browser.</p></div>`);
  await page.screenshot({ path: join(STORE, "promo-small.png"), scale: "css" });
  await b.close();
}
console.log("screenshots written to docs/screenshots/ and store/");
