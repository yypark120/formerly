# Publishing to the Chrome Web Store

Everything the store asks for is in this folder or in the repository. Only the first submission is manual; after it's approved, GitHub can upload each new version for you.

## First submission (about 30 minutes, plus review time)

1. **Register as a developer.** Go to the [Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole), sign in with the Google account you want to publish under, accept the agreement and pay the one-time $5 fee. When asked whether you're a trader, choose non-trader if this is a free personal project.
2. **Get the store package.** Download `Formerly-chrome-web-store.zip` from the [latest release](https://github.com/yypark120/formerly/releases/latest). Upload this file, not `Formerly.zip`: the store needs `manifest.json` at the top level of the zip.
3. **Create the item.** In the dashboard, click **New item** and upload the zip.
4. **Fill in the tabs.** Copy each field from [LISTING.md](LISTING.md): the Store listing tab (description, category, screenshots, promo tile), the Privacy tab (single purpose, permission justifications, data usage, privacy policy URL) and the Distribution tab.
5. **Submit for review.** Reviews usually take a few days. Expect them to take longer here, because the extension asks for access to all HTTPS sites; the justification in LISTING.md explains why. If the review rejects that permission, the fallback is to drop `https://*/*` from the manifest so the button appears only on the listed job sites, and rely on the toolbar button (which uses `activeTab`) everywhere else.
6. **After approval,** send me or paste in the store link and the extension's ID (a 32-letter string on the item's dashboard page). The README's install section then leads with the store link, and the zip stays as the second option.

People who installed from the zip get a different extension ID from the store version, so their data doesn't carry over automatically. To move it: export the profile (Profile tab, **Export JSON**) and the applications log (**Export JSON**), install from the store, then load both back.

## Automatic uploads (optional)

The release workflow uploads each new version to the store and submits it for review once these five repository secrets exist (Settings → Secrets and variables → Actions):

| Secret | What it is |
|---|---|
| `CWS_EXTENSION_ID` | The extension's ID from the dashboard |
| `CWS_PUBLISHER_ID` | Your publisher ID, shown in the dashboard's account settings |
| `CWS_CLIENT_ID` | OAuth client ID from a Google Cloud project with the Chrome Web Store API enabled |
| `CWS_CLIENT_SECRET` | That client's secret |
| `CWS_REFRESH_TOKEN` | A refresh token for the account that owns the item |

[How to get the client ID, secret and refresh token](https://github.com/fregante/chrome-webstore-upload-keys). Without the secrets, the upload step is skipped and releases still publish to GitHub.

## Updating the store images

Run `npm install`, `npx playwright install chromium`, then `npm run screenshots`. It loads the extension in a test browser with a made-up profile (Alex Example) and rewrites the images here and in `docs/screenshots/`.
