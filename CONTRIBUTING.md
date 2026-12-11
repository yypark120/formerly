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
| A free AI option for drafting | `extension/apps.js` (`TOOLS`) | Settings, then Test drafting |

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

## Adding a free AI option

Drafting must stay free for users. It supports Chrome's built-in model and any service with an OpenAI-style
`/chat/completions` endpoint, which covers local servers and some free hosted tiers. A new option needs only
an entry in `TOOLS` in `extension/apps.js`:

```js
jan: { name: "Jan", provider: "openai", base: "http://localhost:1337/v1", key: false, model: "",
  modelHint: "Required. The model id Jan shows.",
  steps: ["Install Jan (free) and download a model.", "Turn on its local API server.", "Enter the model id below and press Test."],
  note: "Free and private: drafts never leave your computer." },
```

Write the steps for someone who has never run a model, and say where drafts are sent. Only add a hosted
service if it has a free tier that needs no payment method, and state in `note` how that tier treats the data
people send. A service with its own request format also needs a `call…` function in `extension/background.js`,
next to `callOpenAICompatible`, plus its host in `host_permissions`.

## Privacy rules

These apply to every change:

- No personal data in the repository. Profiles, resumes, answer banks and notes are listed in `.gitignore`.
  Examples use made-up people at `example.com`.
- No analytics, telemetry or remote logging. The only network requests are drafting requests to a hosted
  option the user picks and turns on.
- Drafting stays free: no option may require payment.
- Nothing a page's own scripts can reach may expose profile data. Page-message automation stays behind the
  "Allow scripts on the page to start a fill" setting, which is off by default.
- The extension never clicks submit.

Before committing, search the diff for your own name, email, phone number and school.

## Running the checks

```
node test/validate_roles.mjs
node test/rules_test.mjs
```

To try changes, open `chrome://extensions`, turn on Developer mode, choose Load unpacked, and select the
`extension` folder. After editing, press the reload button on the extension's card and reload any open job
pages.
