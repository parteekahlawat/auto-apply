# Developer notes

Plain-JavaScript Manifest V3 extension. No build step, no backend, no runtime dependencies except a bundled copy of pdf.js.

## Layout

```
manifest.json          MV3 manifest (content scripts for naukri.com / instahyre.com)
background.js          service worker: run state, Naukri driver loop, history, LLM calls, file access
popup.*                toolbar popup (start / stop, daily gauge)
options.*              options page: profile, preferences, resumes, answers bank, settings, history
guide.*                built-in user guide
theme.css              shared cream / forest-green theme
lib/defaults.js        default profile + settings, storage helpers (classic script, shared everywhere)
lib/db.js              IndexedDB: uploaded files + application history
lib/resume.js          resume text extraction (PDF via pdf.js, DOCX via built-in unzip) + heuristic parser
lib/vendor/            pdf.js 3.11.174 (Apache-2.0), verified against the cdnjs SRI hashes
content/common.js      DOM helpers, job filters (title similarity, work mode, location, experience…)
content/answers.js     answer engine: bank -> profile rules -> AI -> ask the user
content/forms.js       generic form filler (Instahyre modals / fallback)
content/ui.js          on-page badge, "ask the user" panel, review-mode confirm (shadow DOM)
content/naukri.js      Naukri adapter: results list, job page, recruiter chat
content/instahyre.js   Instahyre adapter: Opportunities / Search Results tabs
```

All scripts are classic scripts that share a `JA` namespace (`self.JA`). The service worker pulls in `lib/*.js` with `importScripts`.

## How a run works

1. `START` (popup) → `startRun()` in `background.js` builds the search combinations and opens / reuses a tab.
2. **Naukri:** the results-page content script scrapes the cards, runs `JA.skipReason()` on each, and sends the survivors to the queue (`QUEUE_JOBS`); rejected jobs are logged with status `filtered`. `drive()` then opens one job at a time in a background tab; `content/naukri.js` clicks Apply and answers the recruiter chat, then reports `JOB_RESULT`.
3. **Instahyre:** everything happens inside one tab: the script types each title into the search box, switches to the *Search Results* tab and walks the cards.
4. Results are written to IndexedDB (`history`). Statuses: `applied`, `skipped`, `failed`, `filtered`, `dryrun`, `external`.

State lives in `chrome.storage.local` (`profile`, `settings`, `answers`, `run`) and IndexedDB (`files`, `history`). The service worker can be killed at any time, so run state is persisted and a 1-minute alarm restarts the driver loop.

## Filters (`content/common.js`, `JA.skipReason`)

| Filter | Source of truth |
|---|---|
| Title similarity (`JA.titleScore`) + unfamiliar title words (`JA.unknownTitleWords`) | preferred titles, skills, resume text |
| Work mode / location / outside-India | card location text (`JA.jobMode`, `JA.locationMatches`) |
| Experience range | card text, `expTolerance` |
| Include / exclude keywords, excluded companies | job preferences |
| Description keywords, description experience (`JA.jdExperienceReason`) | job page text |

Every rule is enforced on the card/page. The search URL only narrows the results.

## Answer engine (`content/answers.js`)

`JA.answers.get(question, {type, options, required}, ctx, log)` tries, in order: answers bank → profile rules → AI fallback (Claude and/or Gemini, via the service worker) → ask the user. `JA.chooseOption()` maps an answer onto dropdown / radio options (numeric ranges, notice-period buckets, degree levels, yes/no). Each step appends to `log`, which ends up in the History row.

## Site adapters – where to fix things when a site changes

- **Naukri:** selectors are in the `SEL` object at the top of `content/naukri.js`. The recruiter chat is a side drawer; the Save button is `div.sendMsgbtn_container > div.send > div.sendMsg` and **the innermost element must be clicked**.
- **Instahyre:** constants at the top of `content/instahyre.js` (`CARD_SEL`, `APPLY_RE`, tab regexes). The page has tabs *Recommended jobs / Applied jobs / Not interested / Search Results*.
- When something fails, History → **Copy debug** copies a compact DOM snapshot (tags, classes, text) plus input / Save-button state. That is usually enough to fix a selector.

## Unverified assumptions

These came from third-party documentation or observation, not from the sites' official docs; verify if something stops working:

- Naukri work-mode URL codes: `wfhType` 2 = remote, 3 = hybrid (office has no filter).
- Naukri combined searches: `k="Title A" OR "Title B"` and `l=City A, City B`. If a combined search finds nothing the extension falls back to separate searches.
- Instahyre search URL parameters: `company_size`, `job_type`, `job_functions`, `location`, `search=true`, `years`. The search term itself is typed into the search box.

## Testing

There is no test framework. Pure logic (answer engine, filters, resume parser, URL builders) was exercised in headless Chrome by loading the scripts into a page with a stubbed `chrome.*` API and printing results into the DOM. Site flows can only be tested against the live sites with a logged-in account, so use **Dry run** and **Review mode** while developing.

## Packaging

Bump `version` in `manifest.json`, then run `powershell -ExecutionPolicy Bypass -File scripts\package.ps1`. It writes `dist/job-auto-apply-v<version>.zip` with `manifest.json` at the zip root, leaving out `docs/`, `scripts/`, `.github/`, the README and git data. Attach that zip to a GitHub Release.

## Third-party code

- [pdf.js](https://github.com/mozilla/pdf.js) 3.11.174 – Apache License 2.0 – `lib/vendor/pdf.min.js`, `lib/vendor/pdf.worker.min.js`.
