# Formerly

<img src="extension/icons/icon128.png" width="64" alt="">

A Chrome extension that fills job and internship applications from a profile stored in your browser. It attaches the resume that fits each posting, logs what you applied to, warns you before you apply to the same job twice, and learns answers to new questions. It never clicks submit, and it uses no AI.

It works on Greenhouse, Lever, Ashby, Workday, iCIMS, SuccessFactors, Taleo, Oracle, SmartRecruiters, Workable, Jobvite, BambooHR, Breezy, JazzHR, Eightfold, Paylocity, Dayforce, Rippling and Handshake, and on most plain HTML application forms on company career sites.

<img src="docs/screenshots/fill.png" alt="Formerly's panel on an application form after one click: nine of eleven fields filled, a warning that this job was applied to before, and the two questions that still need an answer">

<table><tr>
<td><img src="docs/screenshots/applications.png" alt="The applications log, listing each job with its company, the resume attached and whether it was submitted"></td>
<td><img src="docs/screenshots/setup.png" alt="The welcome screen of the three-minute setup"></td>
</tr></table>

All screenshots use a made-up profile.

## Install

Formerly isn't in the Chrome Web Store yet, so for now you add it to Chrome yourself. It takes about two minutes. These steps are for Chrome; Edge, Brave and other Chromium browsers have the same options.

**[Download Formerly.zip](https://github.com/yypark120/formerly/releases/latest/download/Formerly.zip)**

1. **Unzip the download.** On a Mac, double-click `Formerly.zip`. On Windows, right-click it and choose **Extract All**. You get a folder named `Formerly`.
2. **Move the `Formerly` folder somewhere permanent,** such as your Documents folder. Chrome runs the extension from this folder, so if you delete it or empty your Downloads, the extension stops working.
3. **Open the extensions page.** Type `chrome://extensions` in the address bar and press Enter. (In Edge, `edge://extensions`.)
4. **Turn on Developer mode** with the switch at the top right of that page.
5. **Click Load unpacked** at the top left, select the `Formerly` folder, and click **Select**.
6. **Pin it.** Click the puzzle-piece icon to the right of the address bar, then the pin next to Formerly.

When you load it, a setup screen opens in a new tab. It takes about three minutes:

- **Upload your resume.** The PDF or Word file is read on your computer (PDFs with a bundled copy of pdf.js) and fills in your contact details, education and work history. Check each field and fix anything it got wrong.
- **What a resume doesn't say.** Address, work authorization, sponsorship, availability, and the voluntary self-identification questions (gender, race, veteran and disability status, and others). Each self-ID question defaults to "I don't wish to answer".
- **Your data.** How storage works (see Privacy below).

To see the setup again, click **Setup guide** at the top of the extension's page, or in the toolbar menu.

### Updating

Download the new `Formerly.zip`, unzip it, and replace the old `Formerly` folder with the new one in the same place. Then open `chrome://extensions` and click the circular reload arrow on the Formerly card. Your profile and applications log are kept, as long as the folder stays where it was.

If you know Git, you can clone the repository instead and load its `extension/` folder.

## Using it

- **Fill a form.** On an application, click **Fill form** at the bottom right or press **⌥⇧F**. On a page where the button doesn't show, click the toolbar icon. The panel lists what still needs you, required fields first; **⌥⇧N** jumps to the next one. **Check fields** reads every answer back from the page before you submit.
- **Multi-page applications.** On Workday, iCIMS, Taleo and similar sites, each new step is filled when it loads. Repeating sections such as "Add work experience" and "Add education" are filled from the work history in your profile.
- **Next step on Workday.** When a Workday step has nothing required left empty, Formerly clicks **Save and Continue** and fills the next step, so one click on Fill form takes you to the review page. It stops on any step that still needs you or shows an error. It never clicks **Submit**: you read the review page and send the application yourself. Turn it off with **Go to the next step when nothing required is left** in Settings.
- **Resumes.** Add one resume or several in the **Profile** tab. For each posting, the extension compares the job title and posting text with each resume's text and with the role families it belongs to, and attaches the closest match. "Use for" keywords that appear in a job title win outright, and a **Default resume** covers postings that match nothing. You can switch resumes in the panel at any time.
- **Saved answers.** When you type an answer to a question the extension didn't know, leave **Remember this answer** checked and it fills the same question next time. Answers that name a company are reused only for that company. Edit or delete them in **Saved answers**.
- **Applications log.** Each form you fill is logged with the company, job title, link, date and the resume attached. When you submit, the log keeps the answers you sent and marks the application submitted once the confirmation page appears. Before you fill a job you've already applied to, or another job at the same company, the panel says so. Export the log as CSV or JSON, or import past applications so duplicate checks include them.
- **Stages and results.** When you hear back, set an application to Assessment, Interview, Offer, Rejected or Withdrawn. **Results by resume** then shows, for each resume, how many applications you sent, how many moved forward and how many reached an interview or offer, so you can see which version works best.
- **Backup.** **Back up everything** in Settings saves your profile, resumes, applications, saved answers and settings to one file. **Restore a backup** loads it on another computer or browser, or after reinstalling. The setup screen offers the same restore.
- **Cover letters.** Write a template once in Settings with placeholders such as `{company}` and `{title}`. On a cover-letter field, **Use template** inserts it, or attaches it as a PDF named after you and the company when the field is a file upload.

## Privacy

- Your profile, resumes, applications log, saved answers and settings are stored in Chrome's extension storage on your computer. There is no account, server, analytics or telemetry.
- The extension makes no network requests. Nothing you enter leaves your computer.
- Until you set up a profile, the extension fills nothing: it opens setup instead.
- Web pages can't read the extension's files, and a page's scripts can't start a fill or read your answers. The exception is **Allow scripts on the page to start a fill** in Settings, for browser-automation tools. It's off by default.
- When you install it, the extension can only run on the job sites listed above. The toolbar button and **⌥⇧F** work on any other page you use them on, through Chrome's per-click access.
- To have the button appear by itself on company career pages too, turn on **Also on company career sites** in Settings. Chrome then asks you to allow access to all sites. Turning the setting off gives that access back.
- Back up before uninstalling: removing the extension deletes its storage.

The full policy is in [PRIVACY.md](PRIVACY.md).

## Advanced: profile file and folder resumes

The Profile tab saves a JSON profile in the browser. **Export JSON** shows the full format, including settings the form doesn't cover: the exact wording accepted for each answer, and approved essay answers in `answer_bank` that fill matching prompts. Edit the file and load it back with **Load JSON**.

You can also keep the profile and resumes in the extension folder (the unzipped `Formerly` folder, or `extension/` in a clone), which suits people who manage several resume versions in files. Copy `profile.example.json` to `profile.json` in that folder, put PDFs in a `resumes` folder inside it, and list them under `resume.variants`. `routing.json` then picks between them by job title and posting wording. Both paths are git-ignored. A profile saved in the browser takes priority over the folder file. When you update, copy `profile.json` and `resumes` into the new folder.

## Files

```
.github/workflows/      ci.yml runs every test on each push; release.yml publishes a release when the version changes
extension/
  manifest.json         MV3 manifest
  stub.js               small script on job sites and job-like HTTPS pages: on-page button, loads the engine on demand
  content.js            the engine: field discovery, label matching, repeating sections, panel, launcher
  track.js              company and job detection, confirmation-page check, resume matching, cover-letter PDF writer
  background.js         serves profile, rules and files to the engine; applications log
  apps.html/.css/.js    Applications, Profile, Saved answers, Settings, and the setup screen
  profile.js            resume parsing (PDF and .docx) and the profile form
  roles.json            role families used to match resumes to postings
  fieldmap.json         question rules (label regex → profile answer) and per-site settings
  routing.json          title and wording rules for folder resumes
  profile.example.json  profile template
  popup.html/.js        fallback for pages extensions can't run on
  theme.js, fonts/      theme bootstrap and the Geist variable font (OFL)
  vendor/pdfjs/         pdf.js 4.10.38 (Apache-2.0), used to read resume PDFs
claude/                 snippets a browser-automation agent can run on a page to fill or verify (needs the automation setting)
docs/screenshots/       README images
store/                  Chrome Web Store listing text, images and publishing steps
PRIVACY.md              privacy policy (also used by the store listing)
test/
  rules_test.mjs        offline checks for question rules and routing
  validate_roles.mjs    checks roles.json
  browser_test.mjs      loads the extension in headless Chromium and fills a mock application and saved job-site forms
  fixtures/             the mock application, forms captured from Greenhouse, Lever and Ashby, and four Workday steps
  screenshots.mjs       regenerates docs/screenshots/ and store/ with a made-up profile
  build_harness.py      builds a stand-alone engine for testing on a page
```

## Contributing

Adding an industry, a job site or a question is mostly a data change. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Design

The interface is frosted glass on a flat neutral background, with an amber accent taken from the icon. On Auto, the theme follows the page's own background rather than the system setting, because application forms are almost always white. With **Reduce transparency** turned on in the system settings, the glass becomes solid. Text meets WCAG 2.1 AA contrast in both themes, the panel and launcher work from the keyboard, and animation turns off when the system asks for reduced motion.

## License

MIT. The Geist font is under the SIL Open Font License 1.1. pdf.js is under the Apache License 2.0.
