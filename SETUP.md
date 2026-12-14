# Setting up Harbor

This is a script for Claude to follow with the person who is setting up their own copy. Do the steps in order. Ask one question at a time, in plain language, and wait for the answer. Explain what you are about to do before you do it. The whole thing takes about fifteen minutes, plus the time to get any keys.

Before you start, tell the person:

- This makes their own private copy, on their own computer. Nothing is shared with anyone else who uses Harbor.
- The app works with no accounts at all. An Anthropic API key turns on the AI features. A contact platform (Apollo or ZoomInfo) is optional.
- They will type any keys into a file themselves. You will never ask them to paste a key into this chat.

## 1. Check the tools

1. Run `node -v`. Harbor needs Node.js 24 or newer. If it is missing or older, stop and ask the person to install the current version from https://nodejs.org, then run the check again. Do not install system software without their go-ahead.
2. Run `npm install`.
3. Run `npm test`. Every check should pass. If one fails, show the failure and stop.

## 2. Ask what they are looking for

Ask these one at a time. Use their own words. Do not assume a field or a level.

1. What kinds of roles do you want? Ask for example titles and the level (for example director, VP, head of). Two to five kinds is typical.
2. Are there look-alike titles you do not want? (For example "marketing" roles that are really engineering, or junior versions.)
3. Where? The United States, Europe, remote, or elsewhere.
4. What time zone are you in?
5. Who would a role like yours report to? Ask for the title words (for example "marketing, chief marketing officer"). These are used to find the hiring leader when a contact platform is connected.
6. Are there large companies you want to keep an eye on? Many big companies' career sites cannot be read automatically, so the app keeps a link for each one to check by hand. Find each company's careers page address yourself and confirm it with the person.

Then write `config/starter.json`. Use `config/starter.example.json` as the shape:

- `search.types`: one entry per kind of role, with a short `name`, an `about` sentence, and word lists.
- How matching works: a job title matches a type when it contains at least one `include` word or phrase, and, if `also` is not empty, at least one `also` word too, and none of the `exclude` words. Matching is on whole words and ignores capitals. Put the function or the title itself in `include` (with common variants and abbreviations), seniority words in `also`, and look-alike departments in `exclude`.
- `search.exclude`: words that rule a title out for every type, such as "intern".
- `search.regions`: `us`, `europe`, `remote`, `other`, each true or false.
- `watch`: the companies from question 6, each with `name` and an `https://` careers `url`.
- `leaderTitles`: the title words from question 5.

Read the file back to the person in plain words ("I will look for these three kinds of role...") and fix anything they correct. This file is only read the first time the app starts. Later changes are made in the app under Settings, Job search.

## 3. Make the settings file

1. Copy `.env.example` to `.env`.
2. Set `TRACKER_TZ` to their time zone, in the form `America/New_York`. You may write this one yourself.
3. For everything below, explain what it is and what it costs, ask whether they want it, and if they do, tell them which line of `.env` to fill in. They open `.env` in a text editor and type the key themselves. Never ask them to paste a key here, and never print the file after they have added keys. `npm run doctor` shows what is set without showing any key.

**AI (recommended).** An API key from their own Anthropic account at https://console.anthropic.com goes in `ANTHROPIC_API_KEY`. Say plainly that this is separate from a Claude subscription, and that API use is billed by usage. Then ask how they want to balance cost and quality:

- Lowest cost: `TRACKER_MODEL=claude-haiku-5-5` for scoring, and leave the writing model as it is. Scoring runs on every matching role, so this is where the bill comes from.
- Best judgment: `TRACKER_MODEL=claude-opus-5-5`.
- The writing model (`TRACKER_RESUME_MODEL`) is used far less often. Keep a strong model there, since it writes their resume.

**Contact platform (optional).** Ask whether they have Apollo, ZoomInfo, another platform, or none.

- Apollo: an API key from their Apollo settings goes in `APOLLO_API_KEY`. Searching is free. Each email fetched uses one Apollo credit, capped at `CONTACTS_PER_ROLE` people for each role. Tell them this connection is new, so its first lookup is a test.
- ZoomInfo: the client id and secret of an API app from ZoomInfo's developer portal go in `ZOOMINFO_CLIENT_ID` and `ZOOMINFO_CLIENT_SECRET`. The app needs the contact search and contact enrich scopes, and the company scope for the Funded screen.
- Another platform: explain that it can be added (see "The parts a person can swap" in `CLAUDE.md`), and offer to build it from that platform's API documentation. Build it only if they say yes.
- None: nothing to do. Contacts are added by hand, and each role has ready-made LinkedIn search links.

**Gmail (optional, advanced).** Skip this unless they ask for it. It lets the app spot rejections, interview requests and application confirmations in a personal Gmail inbox. It needs their own Google Cloud project with an OAuth client, whose id and secret go in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and the redirect address `http://localhost:4317/api/gmail/callback` (or their hosted address). Only a personal @gmail.com account is accepted. The app never sends, deletes or changes email.

**SEC filings (optional).** The Funded screen can read new SEC filings. The SEC only answers readers that give a contact email. If they want this, they type an email into `SEC_CONTACT`. Explain that this email is sent to the SEC and nowhere else.

## 4. Start it

1. Run `npm run doctor` and read the result to them. Fix anything marked "not set" that they wanted.
2. Start the app with `npm start` and keep it running. Tell them the address: http://localhost:4317
3. Walk them through the first steps in the app, in this order:
   - **Settings, My resumes**: upload their resume as a PDF. This is the source for everything the app writes about them.
   - **Settings, Fit profile**: the short intake that teaches the AI what a good role looks like for them. It needs the AI key.
   - **Settings, Job search**: check the kinds of role you set up, with live counts and example titles.
   - **Jobs**: the first scan reads thousands of public job boards and takes a while. Roles appear as it goes.
   - **Home**: once roles are scored, "Today's picks" shows one recommended role at a time.
4. Tell them how to start it next time: open this folder and run `npm start`, or ask Claude to start Harbor.

## 5. Things to tell them before you finish

- Their data lives in one file, `var/tracker.db`, on this computer. `npm run backup` writes a copy to `backups/`.
- The app never sends anything for them. It writes drafts, and they send them.
- Nothing personal is committed to git. Their keys, starter settings, database and resumes are all ignored.
- To get improvements later, run `git pull`, then `npm install` and `npm test`.
- If they are not in sales, some labels still assume sales roles. Read them the list under "What is tuned for sales roles" in `CLAUDE.md` and offer to adapt it.

## Optional: hosting it

Only do this if the person asks to reach the app from other devices. On their own computer the app needs no password, because it only answers this computer. Hosted, it must have one.

1. `Dockerfile` and `fly.toml` are set up for Fly.io. They need a Fly account and its `flyctl` tool. Have them sign in themselves.
2. Put a neutral app name in `fly.toml`, one that does not say what the app is. The name becomes the web address.
3. Create the app and a small volume named `data` in one region, then deploy with `flyctl deploy --ha=false`. A hosted app with no password starts locked and answers every request with a 503. That is expected.
4. The person sets the password themselves: they run `npm run set-password` on their computer, which writes it (hashed) into `var/tracker.db`. Never run this for them and never ask what the password is.
5. Copy the database up with `flyctl ssh sftp put var/tracker.db /data/tracker.db`, then restart the machine. From then on the hosted copy is the real one.
6. Keys go to the host as secrets, not in `.env`. The person runs the command that sets them, so the values never appear in this chat.
