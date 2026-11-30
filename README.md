# Harbor

A private, single-user web app for running a job search: a daily shortlist of roles worth a look, a pipeline from first sight to offer, a resume tailored to each role, and outreach drafts. It runs on your own machine or on a small server that only you can sign in to.

Built with Claude Code. Plain Node.js, no build step, one outside package.

## What it does

- **Finds roles.** Reads public job boards (Ashby, Greenhouse, Lever) once a day and keeps the roles that match the kinds of job you describe in plain words.
- **Scores fit.** An optional AI pass scores each matching role against your resume and a short intake about what you want, and explains the score.
- **Daily review.** One recommended role at a time: accept, skip, or dismiss.
- **Pipeline.** Stages from review to offer, interviews with prep notes and debriefs, sort and filter, and simple analytics.
- **Resume tailoring.** Upload one or more resumes as PDF. For each role, a tailored copy is written, shown with the changes highlighted, editable in place, and exported to PDF or Word.
- **Outreach drafts.** A LinkedIn note, a LinkedIn message and an email per role. Drafts only. The app never sends anything.
- **Inbox updates (optional).** Connect a personal Gmail account and the app spots application confirmations, interview requests and rejections, and updates the pipeline.
- **Recently funded.** Companies that just raised a round, read from press release feeds and SEC Form D filings.

## Rules the app is built around

- Nothing is sent on your behalf: no email, no message, no application. It writes drafts and you send them.
- Generated text uses only facts from your own resume and notes. Employers, titles, dates and education are copied from your resume and never taken from the model. Figures that are not on your resume are flagged.
- No analytics, no error reporting, no third-party scripts or fonts.
- Keys and secrets live in environment variables and never reach the browser.
- Sites that refuse automated readers are not read, and nothing is done to get around that.

## Run it

Needs Node.js 24 or newer.

```bash
npm install
npm start
```

Then open http://localhost:4317. Run the checks with `npm test`.

Data is kept in one SQLite file at `var/tracker.db`, which is never committed.

### Optional settings

| Variable | What it turns on |
|---|---|
| `ANTHROPIC_API_KEY` | Fit scores, resume tailoring, outreach drafts |
| `TRACKER_MODEL` | Model for scoring (default `claude-opus-5-5`) |
| `TRACKER_RESUME_MODEL` | Model for anything the app writes |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Gmail connection |
| `ZOOMINFO_CLIENT_ID`, `ZOOMINFO_CLIENT_SECRET` | Contact lookup |

### Hosting

`Dockerfile` and `fly.toml` are set up for Fly.io with a small persistent volume. Put your own app name in `fly.toml`, set a password with `npm run set-password`, and deploy. A hosted app refuses to start without a password, and a signed-out visitor sees only a plain sign-in page.

## How it is put together

- `server/` holds the API, the job board readers, the daily scan and the AI features. `server/store.js` is the only file that touches the database.
- `public/` is the whole front end: plain HTML, CSS and JavaScript.
- `tests/` holds the checks. They use stand-ins for every outside service, so they run offline.

## Credits

- Typefaces: Fraunces and DM Sans, both under the SIL Open Font License, served from `public/fonts/`.
- Map outlines: Natural Earth, public domain.

## Status

A personal project, shared as it is. It was built for one person's use and makes no promise of support.
