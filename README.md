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

## Set it up with Claude

The easiest way to get your own copy running is to let Claude do it.

1. Get this repository onto your computer: `git clone https://github.com/Mr-NWahba/harbor-app.git`
2. Open the folder in Claude Code (the desktop app, or `claude` in a terminal).
3. Say: **"Set up Harbor for me."**

Claude reads the setup guide in this repository and walks you through it: it checks your computer, asks what kind of roles you want and where, writes your starting settings, and starts the app. It takes about fifteen minutes. You type any keys into a file yourself. Claude never asks you to paste one into the chat.

Your copy is yours alone. It has its own data and its own keys, and shares nothing with anyone else who uses Harbor.

## Bring your own accounts

Every outside connection is optional and uses your own account.

| What | What it turns on | What you need |
|---|---|---|
| **Claude** | Fit scores, resume tailoring, outreach drafts | An API key from your own Anthropic account. You choose which model does what. |
| **A contact platform** | Finds a recruiter, a hiring leader and a founder for each role | Your own Apollo or ZoomInfo account. Or none: add contacts by hand. |
| **Gmail** | Spots rejections, interview requests and confirmations | A personal Gmail account and your own Google Cloud OAuth client. |

With no accounts at all, Harbor still scans job boards, matches roles to your search and tracks your pipeline.

Another contact platform can be added by writing one small module. `CLAUDE.md` explains the shape, and Claude can build it from the platform's API documentation.

## Run it by hand

Needs Node.js 24 or newer.

```bash
npm install
cp .env.example .env
npm start
```

Then open http://localhost:4317. Run the checks with `npm test`, and `npm run doctor` to see what is set up.

Settings live in `.env`, which is described line by line in `.env.example`. Your starting search (kinds of role, regions, companies to watch) lives in `config/starter.json`, with an example beside it. Both stay on your computer and are never committed.

Data is kept in one SQLite file at `var/tracker.db`, which is never committed.

### Hosting

`Dockerfile` and `fly.toml` are set up for Fly.io with a small persistent volume. Put your own app name in `fly.toml`, set a password with `npm run set-password`, and deploy. A hosted app refuses to start without a password, and a signed-out visitor sees only a plain sign-in page. `SETUP.md` has the steps.

## How it is put together

- `server/` holds the API, the job board readers, the daily scan and the AI features. `server/store.js` is the only file that touches the database.
- `public/` is the whole front end: plain HTML, CSS and JavaScript.
- `server/contacts.js` chooses the contact platform. `server/zoominfo.js` and `server/apollo.js` are the two built in.
- `tests/` holds the checks. They use stand-ins for every outside service, so they run offline.

## Credits

- Typefaces: Fraunces and DM Sans, both under the SIL Open Font License, served from `public/fonts/`.
- Map outlines: Natural Earth, public domain.

## Status

A personal project, shared as it is, with no promise of support. It was first built for a sales leadership search, and some labels still assume that. `CLAUDE.md` lists where, so Claude can adapt them to your field.
