# Contributing

The extension knows about jobs through four data files and one list in code. Most additions edit only data:
no build step, no new permissions. This guide covers each kind of addition, the checks to run, and the privacy
rules every change must follow.

| To add | Edit | Check with |
|---|---|---|
| An industry, role or field of study | `extension/roles.json` | `node test/validate_roles.mjs` |
| A job site or applicant tracking system (ATS) | `extension/fieldmap.json` (`ats`), `extension/stub.js` (`ATS`), `extension/manifest.json` | Load the extension and fill a live form |
| A question the extension should answer | `extension/fieldmap.json` (`rules`), `extension/profile.example.json` | `node test/rules_test.mjs` |
| A field in the profile form | `extension/profile.js` (`SECTIONS`, `toModel`, `apply`) | Profile tab, then a form that asks for it |

## Adding an industry or role family

`roles.json` lists role families. The extension uses them in two places:

- When someone adds a resume, its text is scored against every family and the top three are saved with it.
  The Profile tab shows them as "Looks like: …".
- When a form is filled, the job title and posting are scored the same way. A resume tagged with the
  posting's family gets a bonus on top of its plain text match.

A family looks like this:

```json
{
  "id": "nursing",
  "label": "Nursing and patient care",
  "group": "Healthcare",
  "title": "nurse|\\brn\\b|\\blpn\\b|\\bcna\\b|patient care|nursing",
  "kw": ["patient care", "vital signs", "bls", "acls", "charting", "ehr", "epic", "nclex"],
  "examples": ["Registered Nurse", "Nursing Assistant (CNA)"]
}
```

| Field | What it is |
|---|---|
| `id` | Lowercase letters, digits and `_`. Stored with users' resumes, so don't rename an existing one. |
| `label` | Shown to users. Plain words, sentence case. |
| `group` | A broad area such as Technology, Healthcare or Trades. Used to keep the file organized. |
| `title` | A regular expression tested against the lowercased job title. A match adds 10 points. |
| `kw` | 8 to 20 lowercase words or phrases that appear in postings and resumes in this field. Each one found adds 1 point. Keywords of three letters or fewer only match as whole words. |
| `examples` | Real job titles that should land in this family. The validator fails when an example ranks elsewhere. |

A family counts once it scores 3 or more, so it needs a title match or three keywords.

Guidelines:

- Pick keywords that tell this field apart from its neighbors. "Excel" and "communication" show up everywhere
  and don't help. "NCLEX", "GAAP" and "Revit" do.
- Write the `title` pattern for titles people actually post: include common abbreviations (`\bsdr\b`,
  `\brn\b`) and wrap short ones in `\b` so they don't match inside other words.
- Families can overlap; the extension ranks them and doesn't need a single answer. If a new pattern steals
  another family's examples, the validator shows which ones. Narrow the pattern, or use a lookbehind such as
  `(?<!ux )research` to exclude a neighbor.
- For a field of study rather than a job (say, a major), add the job families its graduates apply to. Matching
  compares postings and resumes, and majors aren't part of it.

Run the check before opening a pull request:

```
node test/validate_roles.mjs
```

It checks required fields, regex syntax, lowercase and duplicate keywords, and that each example title ranks
its family in the top two.

## Adding a job site (ATS)

1. Add the host to the `ATS` regex in `extension/stub.js`. The on-page button then appears on that site
   without the stricter checks used on unknown sites.
2. Add it to `extension/manifest.json` in three places: `host_permissions`, the `matches` of the first
   `content_scripts` entry, and the `exclude_matches` of the second.
3. Add an entry under `ats` in `extension/fieldmap.json`:

```json
"examplehire": {
  "hosts": "examplehire\\.com",
  "title": "h1.job-title, h1",
  "resume": "input[type=file][name*=resume i], input[type=file]",
  "selectors": { "#first-name": "identity.first_name", "#email": "identity.email" },
  "multi_step": true
}
```

- `title`: where the job title is on the page. Used for resume choice and the applications log.
- `resume`: the file input for the resume. List the specific selector first and a fallback after it.
- `selectors`: optional. Fields the label rules can't identify, mapped straight to profile paths. Most sites
  need none, because fields are matched by their labels.
- `multi_step`: set to `true` if the application spans several pages. It's a label for readers; the code
  doesn't read it. New steps that load in place are detected on every site. If the site loads a whole new
  page for each step, also add its host to the `MULTI` regex in `extension/stub.js` so the fill continues
  after the page load.
- `resume_wait_ms` (optional): how long to wait after attaching a resume, for sites that parse it and rewrite
  the form.

Test on a live posting: load the extension unpacked, open an application, press Fill form, and check the panel.
Don't submit test applications.

## Teaching it a new question

Questions are matched by their label text against `rules` in `extension/fieldmap.json`, in order. The first
match wins.

```json
{ "id": "relocate", "re": "relocat", "answer": "answers.relocate", "kinds": ["choice", "text"] }
```

- `re`: a regex tested against the lowercased label.
- `answer`: a path into the profile. Add the answer with a neutral default to
  `extension/profile.example.json`, and add a field to the Profile tab if users need to set it.
- `kinds` (optional): limit the rule to `choice`, `text` or `check` fields.
- `not` and `maxlen` (optional): skip labels that also match `not`, or that are longer than `maxlen`.

Add real question wording from postings to the `cases` list in `test/rules_test.mjs`, then run
`node test/rules_test.mjs`. Rules for sensitive answers (demographics, criminal history, salary) should default
to "I don't wish to answer" or leave the field for the user.

## Privacy rules

These apply to every change:

- No personal data in the repository. Profiles, resumes, answer banks and notes are listed in `.gitignore`.
  Examples use made-up people at `example.com`.
- No network requests: no analytics, telemetry, remote logging or AI services. Everything runs on the
  user's computer.
- Nothing a page's own scripts can reach may expose profile data. Page-message automation stays behind the
  "Allow scripts on the page to start a fill" setting, which is off by default.
- The extension never clicks submit. On Workday it may press Save and Continue between steps (the `next` selector in `fieldmap.json`), and only when no required field on the step is empty; a button labelled Submit, Apply or Review is never pressed.

Before committing, search the diff for your own name, email, phone number and school.

## Running the checks

```
npm install
npx playwright install chromium   # once, for the browser tests
npm test                          # question rules, routing and roles.json
npm run test:browser              # loads the extension in headless Chromium and fills a mock application
```

The browser test copies `extension/` without git-ignored files, so a local `profile.json` is never loaded, and uses the made-up profile from `profile.example.json`. A headless browser can't click Chrome's permission prompt, so most checks run on a copy whose manifest grants the optional all-sites access up front; one pass uses the manifest as shipped. It checks:

- setup opens on install, nothing fills before setup, and one click fills the mock form, attaches a resume and lists the unanswered question
- submitting logs the application, a second visit warns about it, and the extension pages load without errors
- stages, the results-by-resume table, and backup and restore
- with the shipped manifest, nothing runs on other sites until access is granted
- real application forms from Greenhouse, Lever and Ashby (`test/fixtures/ats/`, rendered markup captured with scripts removed) are recognized and filled
- four Workday steps (`test/fixtures/workday/`: My Information, My Experience, application questions, self-identification) fill correctly, and the Next button is pressed on a finished step but never when it says Submit

When you capture a new fixture, strip scripts and styles, remove every input value, reset dropdown buttons to "Select One", and search the file for your own details before committing.

GitHub runs all of these on every push and pull request.

If you change how the panel or the extension pages look, run `npm run screenshots` to regenerate the README and store images.

To try changes by hand, open `chrome://extensions`, turn on Developer mode, choose Load unpacked, and select the
`extension` folder. After editing, press the reload button on the extension's card and reload any open job
pages.

## Releasing

Bump `version` in `extension/manifest.json` and push to main. The release workflow (`.github/workflows/release.yml`) runs every test, then publishes a GitHub release tagged with the version, with two zips of the committed `extension/` folder: `Formerly.zip` (a `Formerly/` folder, for installing by hand) and `Formerly-chrome-web-store.zip` (for the store). The README's download link always points to the latest release, so it needs no edit. Only committed files go in the zips, so git-ignored personal files are never included. If the Chrome Web Store secrets are set, the workflow also uploads the version to the store; see [store/README.md](store/README.md). To rerun a release by hand, open the Actions tab, choose **Release**, and click **Run workflow**. It skips versions that already have a release.
