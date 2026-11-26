# Job Auto Apply

A Chrome extension that helps you apply to jobs on **Naukri** and **Instahyre**. You describe yourself once (profile, resume, preferred titles and cities), and it searches, filters out the wrong jobs, answers the screening questions from your profile, and applies — while you stay in control with a daily cap, review mode and a full history.

Everything runs in your browser. There is no server and no account.

> **Please read before using**
> Naukri and Instahyre restrict automated use in their terms. Using this tool can get your account flagged or restricted. Use it on your own account, keep the daily cap low, and treat it as a convenience at your own risk. It is not affiliated with or endorsed by either site.

<p align="center">
  <img src="docs/screenshots/popup.png" alt="Popup" height="340">
  &nbsp;&nbsp;
  <img src="docs/screenshots/options.png" alt="Options page" height="340">
</p>
<p align="center"><sub>Screenshots use sample data.</sub></p>

## What it does

- **Smart search** – searches every preferred title × city, with any mix of office / hybrid / remote. Optional combined searches. Instahyre is searched through its own *Search Results* tab, with your filters.
- **Layered filters** – title similarity, work mode, location, outside-India, experience range, keywords and companies, plus it reads the job description for requirements like "5+ years".
- **Auto-answers for Naukri's recruiter questions** – from your answers bank, then your profile (skill years, CTC, notice period, education, …), then an optional AI fallback (Claude and/or Gemini, using *your own* API key), and only then it asks you. Anything you answer is remembered.
- **Resume intelligence** – reads your resume locally and fills skills with years, total experience, current role and education.
- **Safety** – daily cap, random delays, active hours, one job at a time, a Stop button, **Review mode** (confirm each job) and **Dry run** (run every filter without applying).
- **History** – every job with the reason it was applied to, skipped, filtered out or failed. Jobs that apply on a company's own website are listed under *External links* so you can apply yourself and tick **I applied**. CSV export included.

## Install

1. **Get the files** – pick one:
   - **Recommended:** open the [**Releases** page](https://github.com/parteekahlawat/auto-apply/releases) and download `job-auto-apply-v….zip`. Unzip it into a **new folder** (for example `Documents\auto-apply`).
   - Or [download the repository as a ZIP](https://github.com/parteekahlawat/auto-apply/archive/refs/heads/main.zip) (**Code → Download ZIP**) and unzip it. The folder you get is named after the repository and branch: `auto-apply-main`.
   - Or, with Git: `git clone https://github.com/parteekahlawat/auto-apply.git`
2. Open `chrome://extensions` in Chrome and switch on **Developer mode** (top right).
3. Click **Load unpacked** and select the folder that **directly contains `manifest.json`** – for example `auto-apply-main`, or the folder you unzipped the release into. If Chrome says "Manifest file is missing or unreadable", you selected the wrong level (often a parent folder, or a folder nested inside another with the same name): open the folder you picked and go one level in until you can see `manifest.json`.
4. Pin the extension from the puzzle-piece menu. A **Guide** page opens the first time.

**Keep the folder where it is.** Chrome runs the extension straight from that folder, so don't delete or move it afterwards – move it and the extension disappears, and the profile and history you saved in it are lost (they're tied to the folder's location).

**Updating:** download the new version, copy its files **over the same folder** (replace everything), then click the reload icon on the extension's card at `chrome://extensions`. Your profile, answers and history are kept because the folder is the same. If you'd rather unpack into a new folder, first use **Options → Settings → Export backup** and import it afterwards (backups don't include uploaded resume files, so re-upload those). Extensions installed this way don't update by themselves, and Chrome shows a "developer mode" reminder when it starts.

**Uninstalling:** remove it at `chrome://extensions`. Your data is stored only in that browser profile.

## Getting started

Log in to Naukri / Instahyre in Chrome first, then:

1. **Options → Profile** – name, email, phone, total experience, current and expected CTC (in LPA), notice period, skills.
2. **Options → Resumes & cover letters** – upload your resume, click **Analyze resume**, then **Apply to profile**.
3. **Options → Job preferences** – preferred titles, cities, work modes, words to avoid.
4. *(Optional)* **Options → Settings** – add a Claude and/or Gemini API key for the AI fallback.
5. **Do a dry run first** – Settings → tick **Dry run**, click the extension icon → **Start**. Nothing is submitted; History shows what *would* be applied to and what was filtered out (and why).
6. **Go live carefully** – untick Dry run, keep **Review mode** on and the **daily cap at 3–5** for the first few jobs.

The extension has a full built-in **Guide** (click *Guide* in the popup or the options header) covering every feature and setting.

## Privacy

- Your profile, answers, resume files and history are stored locally in your browser (`chrome.storage.local` and IndexedDB). Nothing is sent anywhere unless you turn on the AI fallback.
- With the AI fallback on, the question, its options, a profile summary and a **redacted** resume excerpt (no email, phone, links or name) are sent to the provider you chose, using your own API key.
- API keys are stored unencrypted in the browser's local storage and are left out of exported backups.
- **Options → Settings → Delete ALL data** wipes everything.

## Troubleshooting

| Problem | What to do |
|---|---|
| Nothing happens on Start | Make sure you are logged in to the site and have at least one preferred title. After updating, reload the extension at `chrome://extensions`. |
| A job failed | Options → **History**, read the reason, click **Copy debug** and include it if you open an issue. |
| Jobs you want are filtered out | History → filter **Filtered out**; each row names the exact rule. Loosen that one setting. |
| The AI fallback does not answer | Check the box is ticked, a key is saved and the model name is valid. The History row says whether the AI was off, errored or was not confident. |
| Site layout changed and the extension stops working | Open an issue with the **Copy debug** text. |

## Known limits

- Naukri and Instahyre change their pages from time to time; selectors may need updating. Always start with Dry run / Review mode.
- Jobs that apply on the company's own website cannot be automated (see *External links* in History).
- Scanned (image-only) PDFs and old `.doc` files cannot be read for resume analysis – paste the text instead.
- A browser restart stops a running job. Closing the search tab stops the run.

## For developers

Architecture, file layout, how filters and the answer engine work, where to fix selectors, and unverified assumptions are in [`docs/DEVELOPER_NOTES.md`](docs/DEVELOPER_NOTES.md).

## Reporting problems

[Open an issue](https://github.com/parteekahlawat/auto-apply/issues/new/choose) and use the bug-report template. Include the **Copy debug** text from the History row, and remove anything personal first. Never paste API keys or an exported backup file.

## License

[MIT](LICENSE). This software automates actions on third-party websites; you are responsible for how you use it.

## Credits

Resume PDFs are read with [pdf.js](https://github.com/mozilla/pdf.js) (Apache License 2.0), bundled in `lib/vendor/`. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
