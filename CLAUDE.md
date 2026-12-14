# Harbor

A private, single-user app for running a job search: a daily shortlist of roles, a pipeline, tailored resumes and outreach drafts. Each person runs their own copy with their own data and their own keys. This file is for Claude. People should start with `README.md`.

## If the app is not set up yet

When there is no `.env` file or no `var/tracker.db`, or the person asks to set up, install or get started, follow `SETUP.md` from the top. It is a script for you: do the steps in order, one question at a time, in plain language. Assume the person is not a developer.

`npm run doctor` shows what is set up and what is not. It never prints a key.

## Rules that must not be broken

- Never ask for, read out or repeat an API key, password or secret. The person types keys into `.env` themselves, or sets them as secrets on their host. If someone pastes a key into the chat, tell them to revoke it and make a new one.
- Never run `npm run set-password` for the person. They run it, so the password is never in the chat.
- Never commit `.env`, `config/starter.json`, `var/`, `backups/`, `data/` or any resume or other personal file. `.gitignore` already covers them. Do not weaken it.
- The app never sends an email, a message or a job application. It writes drafts, and the person sends them. Do not add code that sends, deletes or changes email.
- Gmail is for a personal account only. Only an address ending in @gmail.com is accepted. Never connect a work account.
- Anything the app writes about the person (resumes, drafts, fit scores) may use only facts from their own resume, LinkedIn text and extra facts. Never invent a number, title or claim. Employers, titles, dates and education are copied from the resume and never taken from the model.
- No analytics, error reporting or third-party scripts. A job search is confidential.
- Sites that refuse automated readers are not read. Do not disguise the client, sign in to LinkedIn, or work around a bot check.
- If the person hosts the app, the signed-out page must stay a plain sign-in page that does not say what the app is, and the app's hosted name should be neutral.

## How it is built

- Node.js 24 or newer, no build step. One outside package: `@anthropic-ai/sdk`. `npm start` runs it at http://localhost:4317. `npm test` runs the checks. Run the checks before and after any change, and stop if they fail.
- `server/store.js` is the only file that touches the database: SQLite through `node:sqlite`, one table of JSON documents, file at `var/tracker.db`.
- `server/index.js` serves `public/`, the JSON API under `/api/`, and a change stream. It binds to this computer only, unless hosting variables are set.
- `public/` is the whole front end: plain HTML, CSS and JavaScript.
- Settings come from `.env` (see `.env.example`), read when the app starts. Restart the app after changing it.

## The parts a person can swap

- **Their own Claude account.** `ANTHROPIC_API_KEY` in `.env`. With no key the app still tracks roles and scans job boards. Fit scores, resume tailoring and drafts stay off.
- **Their own models.** `TRACKER_MODEL` scores roles (runs often, so a low-cost model suits it), `TRACKER_RESUME_MODEL` writes resumes and drafts, `TRACKER_DEEP_MODEL` gives the best-scoring roles a closer read. Any current Claude model id works.
- **Their own contact platform.** `server/contacts.js` picks between the platforms in `server/zoominfo.js` and `server/apollo.js`, or none. To add another, write a module that returns `{ id, name, configured(), find(roleId) }`, where `find` adds people to the role's contacts and returns `{ added, found }` or `{ code, message }`, and list it where `createContacts` is called in `server/index.js`. Copy `server/apollo.js` as the pattern, and add a check with a stand-in for the platform, as `tests/app.test.js` does for Apollo.
- **Their own search.** `config/starter.json` sets the kinds of role, regions, watch list and hiring-leader titles a new copy begins with (`server/starter.js`). It is read once, when the database is empty. After that, everything is changed in the app's Settings.

## What is tuned for sales roles, and where to change it

The app was first built for a sales leadership search. These parts still assume that. Tell the person about them if they are in another field, and offer to adapt them:

- `server/fit.js` (`KINDS`) and the matching question in `public/fit.js`: the "kinds of role" choices in the fit intake.
- `server/match.js` (`functionOf`, `DEFAULT_SEARCH`): job functions and the built-in role types used when there is no starter file.
- `server/boards.js` (`AMAZON_SEARCHES`): Amazon and AWS are read through a few commercial searches only.
- `public/flow.js` (`contactFinder`): the "Sales leaders" LinkedIn search link on a role.
- The Jobs screen's first tab is "Sales roles".

## Honest limits

- The Apollo connection was written from Apollo's documentation and checked against a stand-in. Treat its first real use as a test, and read any error it reports.
- Workday-hosted career sites and LinkedIn are not read. Companies on those go on the watch list, with a link the person checks by hand.
- Gmail needs the person's own Google Cloud project and OAuth client. It is optional and the hardest part to set up.
