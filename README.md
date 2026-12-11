# Job Autofill

A local Chrome extension that fills internship and job applications from a profile you keep on your own machine. It attaches the resume variant that fits the role and tracks what is still left for you. It never submits, and it makes no network calls except to an optional bridge on `127.0.0.1`.

It works on Greenhouse, Lever, Ashby, Workday, iCIMS, SuccessFactors, Taleo, SmartRecruiters, Jobvite, Workable and most plain HTML forms.

## Features

- Fills the answers you give the same way on every form: name, contact details, address, education, work authorization, start date, EEO questions and similar fields. Values come from `profile.json`. Label-matching rules handle text inputs, selects, radio groups, checkboxes and the React dropdowns most ATS sites use.
- Attaches the resume variant that fits the role. Rules in `routing.json` match the job title first, then verbs in the posting. You can override the choice before filling or switch it afterwards.
- Opens a panel on the page that lists the fields still needing you, required ones first. Items turn green as you fill them, and clicking one scrolls to its field. The panel also has **Next field** (⌥⇧N); **Fill again**, which refills empty fields and re-attaches a removed resume; **Check fields**, which reads every filled field back from the page and lists required fields that are still empty; and **Undo**.
- Fills matching essay prompts from essays you've approved in the profile's `answer_bank`, when the answer fits the length limit. Prompts about conflict, failure, mistakes or criticism never get a stock answer.
- Optionally, drafts the remaining open questions with Claude. The bridge in `bridge/` is a small MCP server. When you click **Draft with Claude** on an open question, the question and posting text go to the bridge. Claude Code reads them, drafts from your own evidence file, and the draft appears in the panel. Nothing is inserted until you click **Insert**.

It never clicks Submit, presses Enter in a form (except on Workday's search box), or touches passwords, CAPTCHAs or account creation.

## Install

1. Clone the repo, then copy `extension/profile.example.json` to `extension/profile.json` and fill in your own values. `profile.json` is git-ignored.
2. Put your resume PDFs in `extension/resumes/` with the names `profile.json` points to. That folder is git-ignored too.
3. In Chrome, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the `extension/` folder.
4. Pin **Job Autofill** from the extensions menu.

After you edit the profile, the rules or the PDFs, click the reload icon on the extension's card.

## Use

- **On a job application**, click the **Fill form** button at the bottom right, or press **⌥⇧F**. The button appears by itself on the ATS hosts in the manifest (Greenhouse, Lever, Ashby, Workday, iCIMS and others) once the form has at least three fields. On other HTTPS sites it appears only when the URL or title mentions jobs, careers or applying and the form has an email field plus a resume upload or application wording. Login pages never get it. Turn off the second case with **Also on company career sites** in the launcher.
- **Where the button doesn't appear**, click the toolbar icon. It opens a launcher on the page that shows the detected job, the resume it picked, a **Fill form** button and the theme switch (Auto · Light · Dark). While the launcher is open, the on-page **Fill form** button hides and an open panel minimizes; both come back when you close it.
- **After a fill**, work through **Needs you** in the panel, run **Check fields**, then submit the form yourself. To use a different resume, pick it from **Resume** in the panel. On Greenhouse, Lever, Ashby and similar forms the extension removes the current file and attaches the new one; the panel shows which variant is attached. If it can't find the site's remove button, it asks you to remove the file and attaches your pick once you do. It never attaches a file you didn't ask for. Closing the panel brings the **Fill form** button back.
- **To change the shortcuts**, go to `chrome://extensions/shortcuts`.

## Drafting with Claude (optional)

The bridge is a dependency-free Node script. It runs as an MCP server over stdio for Claude Code. It also serves HTTP on `127.0.0.1:8770`, which only the extension may call.

```sh
claude mcp add job-autofill -e JOB_AUTOFILL_EVIDENCE=$HOME/path/to/evidence.md -- node /path/to/job-autofill/bridge/server.mjs
```

`evidence.md` is any Markdown file of facts Claude may draft from: your experience, numbers and short stories. Then:

1. In the panel, click **Draft with Claude** on a question, or **Draft all**.
2. In Claude Code, say "draft my autofill answers." Claude calls `list_pending_drafts`, writes each answer, and calls `submit_draft`. If a question needs facts that aren't on file, it calls `decline_draft` with a note.
3. Each draft appears in the panel with **Insert**, **Redo** and **Dismiss**.

The bridge runs only while a Claude Code session has it loaded. To run it on its own, use `node bridge/server.mjs --http-only`. Queued questions live in `bridge/queue.json` (git-ignored) and are pruned after three days.

## Files

```
extension/
  manifest.json        MV3 manifest
  stub.js              small script on ATS hosts and job-like HTTPS pages: on-page button, page messages, loads the engine on demand
  content.js           the engine: field discovery, label matching, React-safe setters, panel, launcher
  background.js        serves the profile, rules, PDFs and font to the engine; talks to the bridge
  fieldmap.json        label rules (regex → profile path) and per-ATS selectors
  routing.json         title and posting-verb rules for picking a resume variant
  profile.example.json template for profile.json
  popup.html/.js       fallback UI for pages extensions can't run on
  theme.js, fonts/     theme bootstrap and the Geist variable font (OFL)
bridge/server.mjs      MCP + localhost bridge for drafting
claude/                snippets an agent can paste into a page to run a fill or a verify and read a short report
test/rules_test.mjs    offline tests for the label and routing rules: node test/rules_test.mjs
test/build_harness.py  builds test/harness.js, the engine with a stand-in for the Chrome APIs, for testing on a page
```

## Design

The UI is frosted glass in an ink-on-paper palette, with heavy, tightly tracked headings, small uppercase labels and split buttons. On Auto, the theme follows the page's own background rather than the system setting, because ATS forms are almost always white. With **Reduce transparency** on, the glass becomes solid.

All text meets WCAG 2.1 AA (4.5:1) against the glass in both themes. The check assumes the worst case behind the glass: white, gray, saturated color or black. Field outlines meet the 3:1 non-text contrast minimum. The panel and launcher work from the keyboard, announce progress through `aria-live` regions, and turn animation off when the system asks for reduced motion.

## Privacy

- Your profile, resumes and answer bank stay on your machine. No `web_accessible_resources` are exposed, so web pages can't read extension files.
- The engine loads only when a fill starts. On non-ATS pages the stub exits right away unless the URL or title looks like a job page, so most sites never see it.
- Chrome lists the extension as able to read and change data on all HTTPS sites. That access is what lets the button appear on company career pages; uncheck **Also on company career sites** if you only want ATS hosts.
- The bridge listens only on `127.0.0.1` and refuses requests from web-page origins.

## License

MIT. The Geist font is under the SIL Open Font License 1.1.
