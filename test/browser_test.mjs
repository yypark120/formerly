// End-to-end checks in headless Chromium with the extension loaded: setup on install, the Fill form button,
// the panel, resume attach, the applications log and the extension pages. Run: npm run test:browser
import { launch, seed, demoState, storage, FORM_URL } from "./lib.mjs";

let failed = 0;
const check = (ok, name, detail = "") => { console.log(`${ok ? "pass" : "FAIL"}  ${name}${ok || !detail ? "" : "  (" + detail + ")"}`); if (!ok) failed++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// profile.json in the extension folder is optional, so a failed fetch of it is expected.
const OPTIONAL = /\/profile\.json$/;
const errorsOf = (page) => {
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e)));
  page.on("console", (m) => m.type() === "error" && !/^Failed to load resource/.test(m.text()) && errs.push(m.text()));
  page.on("requestfailed", (r) => !OPTIONAL.test(r.url()) && errs.push("failed to load " + r.url()));
  return errs;
};
const attached = (page, sel) => page.waitForSelector(sel, { state: "attached", timeout: 10000 }).then(() => true, () => false);
const values = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll("input, select")].map((e) => [e.name, e.type === "file" ? (e.files[0] || {}).name || "" : e.value])));

const b = await launch();
try {
  // 1. First install opens the setup screen.
  let setupTab = false;
  for (let i = 0; i < 20 && !setupTab; i++) { setupTab = b.context.pages().some((p) => p.url().endsWith("apps.html#setup")); if (!setupTab) await wait(250); }
  check(setupTab, "setup opens on install");

  // 2. With no profile, the button refuses to fill and says why.
  let page = await b.context.newPage();
  let errs = errorsOf(page);
  await page.goto(FORM_URL);
  check(await attached(page, "#job-autofill-pill"), "Fill form button appears on an application page");
  await page.locator("#job-autofill-pill .go").click();
  await wait(1500);
  const v0 = await values(page);
  check(!v0.first_name && !v0.email, "nothing is filled before setup", JSON.stringify(v0));
  check(await page.locator("#job-autofill-pill").count() === 1, "button stays when the fill can't run");
  await page.close();

  // 3. With a profile, one click fills the form, attaches a resume and opens the panel.
  await seed(b.sw, demoState());
  page = await b.context.newPage();
  errs = errorsOf(page);
  await page.goto(FORM_URL);
  await attached(page, "#job-autofill-pill");
  await page.locator("#job-autofill-pill .go").click();
  check(await attached(page, "#job-autofill-panel"), "panel opens after Fill form");
  await wait(800);
  const v = await values(page);
  const expect = { first_name: "Alex", last_name: "Example", email: "alex@example.com", phone: "(555) 010-0000", school: "Example University", auth: "Yes", sponsor: "No" };
  for (const [k, want] of Object.entries(expect)) check(v[k] === want, `fills ${k}`, `got ${JSON.stringify(v[k])}`);
  check(/\.pdf$/i.test(v.resume), "attaches a resume PDF", `got ${JSON.stringify(v.resume)}`);
  check(v.q1 === "", "leaves an unknown question blank");
  check(await page.locator("#job-autofill-pill").count() === 0, "button hides once the panel is up");
  const panel = await page.evaluate(() => document.getElementById("job-autofill-panel")?.shadowRoot?.textContent || "");
  check(/favorite programming language/i.test(panel), "panel lists the unanswered question");

  // 4. Submitting logs the application with the answers sent.
  await page.fill("#q1", "Python");
  await page.click("#sub");
  let app = null;
  for (let i = 0; i < 20 && !(app && app.status === "submitted"); i++) { await wait(250); app = ((await storage(b.sw, "apps")).apps || [])[0]; }
  check(app && app.company === "Northwind Analytics" && app.title === "Data Analyst Intern", "logs company and job title", JSON.stringify(app && [app.company, app.title]));
  check(app && app.status === "submitted", "marks the application submitted", app && app.status);
  check(app && (app.answers || []).some((a) => a.a === "Python"), "keeps the answers sent");
  check(errs.length === 0, "no errors on the application page", errs.join(" | "));
  await page.close();

  // 5. A second visit warns about the earlier application.
  page = await b.context.newPage();
  await page.goto(FORM_URL);
  await attached(page, "#job-autofill-pill");
  await page.locator("#job-autofill-pill .go").click();
  await attached(page, "#job-autofill-panel"); await wait(800);
  const panel2 = await page.evaluate(() => document.getElementById("job-autofill-panel")?.shadowRoot?.textContent || "");
  check(/already|applied|before/i.test(panel2), "warns before applying to the same job twice");
  await page.close();

  // 6. The extension pages load without errors and show the log.
  page = await b.context.newPage();
  errs = errorsOf(page);
  await page.goto(b.extUrl("apps.html"));
  await wait(800);
  const list = await page.textContent("#appList");
  check(/Data Analyst Intern/.test(list), "Applications tab lists the application");
  check(!/lib-analytics/.test(list) && /Data analytics/.test(list), "log shows the resume's name, not its id");
  for (const tab of ["profile", "answers", "settings"]) {
    const btn = page.locator(`nav button[data-tab="${tab}"], nav [data-tab="${tab}"]`).first();
    if (await btn.count()) { await btn.click(); await wait(200); }
  }
  check(errs.length === 0, "no errors on the extension page", errs.join(" | "));
  await page.goto(b.extUrl("popup.html")); await wait(500);
  check(errs.length === 0, "no errors in the toolbar menu", errs.join(" | "));
} finally {
  await b.close();
}
console.log(failed ? `\n${failed} failed` : "\nall browser checks pass");
process.exit(failed ? 1 : 0);
