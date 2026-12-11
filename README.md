# Formerly

<img src="extension/icons/icon128.png" width="64" alt="">

A Chrome extension that fills job and internship applications from a profile stored in your browser. It attaches the resume that fits each posting, logs what you applied to, warns you before you apply to the same job twice, and learns answers to new questions. It never clicks submit. AI drafting is optional, free and off by default.

It works on Greenhouse, Lever, Ashby, Workday, iCIMS, SuccessFactors, Taleo, Oracle, SmartRecruiters, Workable, Jobvite, BambooHR, Breezy, JazzHR, Eightfold, Paylocity, Dayforce, Rippling and Handshake, and on most plain HTML application forms on company career sites.

## Install

1. Download or clone this repository.
2. In Chrome, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the `extension/` folder.
3. A setup screen opens. It takes about three minutes:
   - **Upload your resume.** The PDF or Word file is read on your computer (PDFs with a bundled copy of pdf.js) and fills in your contact details, education and work history. Check each field and fix anything it got wrong.
   - **What a resume doesn't say.** Address, work authorization, sponsorship, availability, and the voluntary self-identification questions (gender, race, veteran and disability status, and others). Each self-ID question defaults to "I don't wish to answer".
   - **Your data.** How storage works (see Privacy below).
   - **AI drafting, optional.** Pick a free option, or none, and follow the steps shown for it.
4. Pin the extension from Chrome's extensions menu.

To see the setup again, click **Setup guide** at the top of the extension's page, or in the toolbar launcher.

## Using it

- **Fill a form.** On an application, click **Fill form** at the bottom right or press **⌥⇧F**. On a page where the button doesn't show, click the toolbar icon. The panel lists what still needs you, required fields first; **⌥⇧N** jumps to the next one. **Check fields** reads every answer back from the page before you submit.
- **Multi-page applications.** On Workday, iCIMS, Taleo and similar sites, each new step is filled when it loads. Repeating sections such as "Add work experience" and "Add education" are filled from the work history in your profile.
- **Resumes.** Add one resume or several in the **Profile** tab. For each posting, the extension compares the job title and posting text with each resume's text and with the role families it belongs to, and attaches the closest match. "Use for" keywords that appear in a job title win outright, and a **Default resume** covers postings that match nothing. You can switch resumes in the panel at any time.
- **Saved answers.** When you type an answer to a question the extension didn't know, leave **Remember this answer** checked and it fills the same question next time. Answers that name a company are reused only for that company. Edit or delete them in **Saved answers**.
- **Applications log.** Each form you fill is logged with the company, job title, link, date and the resume attached. When you submit, the log keeps the answers you sent and marks the application submitted once the confirmation page appears. Before you fill a job you've already applied to, or another job at the same company, the panel says so. Export the log as CSV or JSON, or import past applications so duplicate checks include them.
- **Cover letters.** Write a template once in Settings with placeholders such as `{company}` and `{title}`. On a cover-letter field, **Use template** inserts it, or attaches it as a PDF named after you and the company when the field is a file upload.

## AI drafting (optional, free)

With drafting on, open questions and cover letters get a **Draft** button. A draft uses only the facts you give it in Settings (your resume text works) and waits for you to click **Insert**. Every supported option is free:

| Option | Where drafts are made | Notes |
|---|---|---|
| Chrome's built-in AI | Your computer | Nothing to install. Needs desktop Chrome 138 or later on a recent computer; setup shows whether yours can run it. The model is small, so drafts are short and plain. |
| Ollama, LM Studio | Your computer | Free apps that run open models. Bigger models write better drafts and need more memory. |
| Gemini (free tier) | Google | Free API key from Google AI Studio, within rate limits. On the free tier Google may use what you send to improve its products. |

Each draft goes through a plain-writing check. The prompt asks for direct, specific writing, and a local scan then looks for phrasing that reads as machine-written: em dashes, announced enthusiasm ("I'm thrilled to…"), stock words such as "leverage" and "robust", "not only … but also", rhetorical questions and stock closing lines. If it finds any, the extension makes one revision request naming those phrases. The check can be turned off in Settings.

When you click **Draft** or **Draft all**, the question, the posting text, your facts and your style notes go to the option you chose. No other data goes to it, and with drafting off nothing is sent.

## Privacy

- Your profile, resumes, applications log, saved answers and settings are stored in Chrome's extension storage on your computer. There is no account, server, analytics or telemetry.
- The only network requests the extension makes are drafting requests to Gemini, if you pick it. The other drafting options run on your computer.
- Until you set up a profile, the extension fills nothing: it opens setup instead.
- Web pages can't read the extension's files, and a page's scripts can't start a fill or read your answers. The exception is **Allow scripts on the page to start a fill** in Settings, for browser-automation tools. It's off by default.
- Chrome lists the extension as able to read and change data on all HTTPS sites. That access lets the button appear on company career pages. Turn off **Also on company career sites** in Settings to limit it to the job sites listed above.
- Export your applications before uninstalling: removing the extension deletes its storage.

## Advanced: profile file and folder resumes

The Profile tab saves a JSON profile in the browser. **Export JSON** shows the full format, including settings the form doesn't cover: the exact wording accepted for each answer, and approved essay answers in `answer_bank` that fill matching prompts. Edit the file and load it back with **Load JSON**.

You can also keep the profile and resumes in the extension folder, which suits people who manage several resume versions in files. Copy `extension/profile.example.json` to `extension/profile.json`, put PDFs in `extension/resumes/`, and list them under `resume.variants`. `routing.json` then picks between them by job title and posting wording. Both paths are git-ignored. A profile saved in the browser takes priority over the folder file.

## Files

```
extension/
  manifest.json         MV3 manifest
  stub.js               small script on job sites and job-like HTTPS pages: on-page button, loads the engine on demand
  content.js            the engine: field discovery, label matching, repeating sections, panel, launcher
  track.js              company and job detection, confirmation-page check, resume matching, cover-letter PDF writer
  background.js         serves profile, rules and files to the engine; applications log; AI drafting
  apps.html/.css/.js    Applications, Profile, Saved answers, Settings, and the setup screen
  profile.js            resume parsing (PDF and .docx) and the profile form
  roles.json            role families used to match resumes to postings
  fieldmap.json         question rules (label regex → profile answer) and per-site settings
  routing.json          title and wording rules for folder resumes
  profile.example.json  profile template
  popup.html/.js        fallback for pages extensions can't run on
  theme.js, fonts/      theme bootstrap and the Geist variable font (OFL)
  offscreen.html/.js    hidden page that runs Chrome's built-in AI for drafts
  vendor/pdfjs/         pdf.js 4.10.38 (Apache-2.0), used to read resume PDFs
claude/                 snippets a browser-automation agent can run on a page to fill or verify (needs the automation setting)
test/
  rules_test.mjs        offline checks for question rules and routing: node test/rules_test.mjs
  validate_roles.mjs    checks roles.json: node test/validate_roles.mjs
  build_harness.py      builds a stand-alone engine for testing on a page
```

## Contributing

Adding an industry, a job site, a question or a free AI option is mostly a data change. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Design

The interface is frosted glass in an ink-on-paper palette. On Auto, the theme follows the page's own background rather than the system setting, because application forms are almost always white. With **Reduce transparency** turned on in the system settings, the glass becomes solid. Text meets WCAG 2.1 AA contrast in both themes, the panel and launcher work from the keyboard, and animation turns off when the system asks for reduced motion.

## License

MIT. The Geist font is under the SIL Open Font License 1.1. pdf.js is under the Apache License 2.0.
