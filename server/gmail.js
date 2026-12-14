// Gmail: reads job-related email and keeps the tracker in step, and saves an
// outreach email as a Gmail draft when the user clicks. It never sends, deletes
// or changes any email.
//
// The user connects their personal Gmail once, on Google's own sign-in screen.
// Only an address ending in @gmail.com is accepted, so a work account cannot be
// connected. Google's keys (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET) are
// environment variables. The access token Google gives back is kept in its own
// table, which the data API and backups never touch.
//
// What leaves the app: the sender, subject and first part of the text of emails
// that already look job-related go to the Anthropic API, with the list of
// tracked roles, so each one can be matched to a role. Nothing else is sent.
import Anthropic from "@anthropic-ai/sdk";
import { randomBytes } from "node:crypto";
import { MODEL } from "./recommend.js";
import { slug } from "./store.js";

const SCOPES = "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose";
const API = "https://gmail.googleapis.com/gmail/v1/users/me";
// Emails worth a look: the wording of applications, rejections and interviews, and the services that send them.
const QUERY = `("your application" OR "thank you for applying" OR "thanks for applying" OR "application received" OR "received your application" OR "unfortunately" OR "not moving forward" OR "move forward with other" OR "other candidates" OR "decided to pursue" OR "not be moving forward" OR "interview" OR "next steps" OR "your candidacy" OR "talent acquisition" OR from:greenhouse.io OR from:greenhouse-mail.io OR from:lever.co OR from:hire.lever.co OR from:ashbyhq.com OR from:myworkday.com OR from:smartrecruiters.com OR from:icims.com OR from:jobvite.com OR from:workablemail.com)`;
const FILTERS = "-category:promotions -category:social -in:chats -in:sent";
const TYPES = ["rejection", "application_received", "interview_request", "offer", "recruiter_reply", "other"];
const ORDER = ["Needs review", "Approved", "Applied", "Interviewing", "Offer"];
const LABEL = { rejection: "Rejection", application_received: "Application received", interview_request: "Interview request", offer: "Offer", recruiter_reply: "Reply from the company" };

const SYSTEM = `You sort one person's job-search emails. For each numbered email decide what it is, and which of their TRACKED ROLES it is about.

"type" is one of:
- "rejection": the company says they are not moving forward with this person for a role.
- "application_received": an automatic or personal confirmation that an application was received.
- "interview_request": the company asks to schedule, or confirms, an interview or screening call.
- "offer": a job offer.
- "recruiter_reply": a personal reply from the company about a role that is none of the above.
- "other": anything else. Newsletters, job alerts, marketing, receipts, emails about other people, and anything not about this person's own applications.

"role_id": the id of the tracked role this email is about, copied exactly from TRACKED ROLES, or an empty string if none clearly matches. The company must match. If the company has several tracked roles and the email does not make clear which one, use an empty string.
"company" and "role_title": as written in the email. Use an empty string when the email does not say.
"confidence": "high" only when the type is unmistakable and, if you gave a role_id, the match is unmistakable. Otherwise "low".
"summary": one plain sentence of at most 18 words saying what the email says. No em dashes, no semicolons.

Also pull out these details, using an empty string for anything the email does not state. Never guess.
- "contact_name": the full name of the real person at the company or recruiting firm who wrote the email. Empty for automatic emails and no-reply senders.
- "contact_title": that person's job title, if their signature gives one.
- "interview_date": for an interview that is scheduled or confirmed for one specific day, that day as YYYY-MM-DD. Work it out from the email's own date if it says something like "this Thursday". Empty if a time is only being proposed or asked for.
- "interview_time": the start time as HH:MM in 24-hour form, if stated.
- "interview_with": who the interview is with, if stated.
- "interview_round": the kind of interview as the email names it, such as "Recruiter screen" or "Hiring manager".

Return a result for every email, using its number.`;

const SCHEMA = {
  type: "object",
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        properties: { n: { type: "integer" }, type: { type: "string", enum: TYPES }, role_id: { type: "string" }, company: { type: "string" }, role_title: { type: "string" }, confidence: { type: "string", enum: ["high", "low"] }, summary: { type: "string" }, contact_name: { type: "string" }, contact_title: { type: "string" }, interview_date: { type: "string" }, interview_time: { type: "string" }, interview_with: { type: "string" }, interview_round: { type: "string" } },
        required: ["n", "type", "role_id", "company", "role_title", "confidence", "summary", "contact_name", "contact_title", "interview_date", "interview_time", "interview_with", "interview_round"],
        additionalProperties: false,
      },
    },
  },
  required: ["results"],
  additionalProperties: false,
};

const one = (s, max) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, max);
const localDate = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: process.env.TRACKER_TZ || "America/Chicago" }).format(d);
const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (s) => Buffer.from(String(s || "").replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");

// Pull the sender, subject, date and readable text out of a Gmail message.
export function readMessage(m) {
  const headers = Object.fromEntries(((m.payload && m.payload.headers) || []).map((h) => [String(h.name).toLowerCase(), h.value]));
  let plain = "", html = "";
  (function walk(p) {
    if (!p) return;
    if (p.body && p.body.data) {
      if (p.mimeType === "text/plain" && !plain) plain = unb64(p.body.data);
      else if (p.mimeType === "text/html" && !html) html = unb64(p.body.data);
    }
    (p.parts || []).forEach(walk);
  })(m.payload);
  const text = plain || html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"') || m.snippet || "";
  const when = Number(m.internalDate) ? new Date(Number(m.internalDate)) : new Date();
  return { id: m.id, threadId: m.threadId || m.id, ts: when.getTime(), from: one(headers.from, 160), subject: one(headers.subject, 200), date: localDate(when), text: one(text, 1800) };
}

export async function classify(client, emails, roles, model = MODEL) {
  const response = await client.messages.create({
    model,
    max_tokens: 8000,
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: "user", content: `TRACKED ROLES (id | company | role | stage):\n${roles.map((r) => `${r.id} | ${r.company} | ${r.role} | ${r.status}`).join("\n") || "(none)"}\n\nEMAILS:\n\n${emails.map((e, i) => `${i + 1}. From: ${e.from}\nSubject: ${e.subject}\nDate: ${e.date}\n${e.text}`).join("\n\n")}` }],
  });
  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") return [];
  let parsed;
  try {
    parsed = JSON.parse(response.content.filter((b) => b.type === "text").map((b) => b.text).join(""));
  } catch {
    return [];
  }
  const ids = new Set(roles.map((r) => r.id));
  return (Array.isArray(parsed.results) ? parsed.results : []).map((r) => ({
    email: emails[Number(r.n) - 1], type: TYPES.includes(r.type) ? r.type : "other", roleId: ids.has(r.role_id) ? r.role_id : "",
    company: one(r.company, 80), title: one(r.role_title, 120), sure: r.confidence === "high", summary: one(r.summary, 160).replace(/[—;]/g, ","),
    contactName: one(r.contact_name, 80), contactTitle: one(r.contact_title, 100),
    ivDate: /^\d{4}-\d{2}-\d{2}$/.test(r.interview_date || "") ? r.interview_date : "", ivTime: /^\d{2}:\d{2}$/.test(r.interview_time || "") ? r.interview_time : "", ivWith: one(r.interview_with, 120), ivRound: one(r.interview_round, 80),
  })).filter((r) => r.email);
}

export function createGmail({ store, client, model = MODEL, fetchFn = fetch, onDoc = () => {}, clientId = process.env.GOOGLE_CLIENT_ID || "", clientSecret = process.env.GOOGLE_CLIENT_SECRET || "" }) {
  const api = client || (process.env.ANTHROPIC_API_KEY ? new Anthropic() : null);
  const db = store.raw;
  db.exec("CREATE TABLE IF NOT EXISTS gmail_secret (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS gmail_seen (id TEXT PRIMARY KEY, at INTEGER NOT NULL);");
  const secret = {
    get: (k) => { const r = db.prepare("SELECT value FROM gmail_secret WHERE key = ?").get(k); return r ? r.value : ""; },
    set: (k, v) => db.prepare("INSERT INTO gmail_secret (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(k, v),
    clear: () => db.exec("DELETE FROM gmail_secret"),
  };
  const states = new Map(); // one-time codes for the round trip to Google
  let access = { token: "", until: 0 }, running = false;

  const configured = () => !!(clientId && clientSecret);
  const connected = () => !!secret.get("refresh");
  const status = (patch = {}) => {
    const doc = store.set("settings", "gmail", { ...(store.get("settings", "gmail") || {}), ...patch, configured: configured(), connected: connected(), email: secret.get("email"), ai: !!api });
    onDoc("settings", "gmail", doc);
    return doc;
  };
  status({ running: false });

  async function tokenCall(params) {
    const r = await fetchFn("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...params }).toString() });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) throw Object.assign(new Error("token"), { google: j.error || String(r.status) });
    access = { token: j.access_token, until: Date.now() + (Number(j.expires_in) || 3000) * 1000 - 60000 };
    return j;
  }
  async function token() {
    if (access.token && Date.now() < access.until) return access.token;
    try {
      await tokenCall({ grant_type: "refresh_token", refresh_token: secret.get("refresh") });
    } catch (e) {
      // Google says the permission is gone (revoked, or expired): forget it and ask the user to connect again.
      if (e.google === "invalid_grant") { secret.clear(); access = { token: "", until: 0 }; status({ error: "Gmail needs to be connected again." }); }
      throw e;
    }
    return access.token;
  }
  async function call(path, init = {}) {
    const r = await fetchFn(API + path, { ...init, headers: { Authorization: "Bearer " + (await token()), ...(init.headers || {}) } });
    if (!r.ok) throw Object.assign(new Error("gmail " + r.status), { status: r.status });
    return r.json();
  }

  // ---- Changes to the tracker ----
  const log = (role, text) => [{ at: new Date().toISOString(), text }].concat(Array.isArray(role.activity) ? role.activity : []).slice(0, 40);
  const saveRole = (id, patch) => { const d = store.update("roles", id, patch); onDoc("roles", id, d); return d; };
  const saveItem = (id, doc) => { const d = store.set("inbox", id, doc); onDoc("inbox", id, d); return d; };
  // What an email of this type should change on a role, or null if there is nothing to change.
  function plan(type, role, date) {
    const at = ORDER.indexOf(role.status);
    if (type === "rejection") return ["Rejected", "Withdrew"].includes(role.status) ? null : { status: "Rejected" };
    if (type === "application_received") return at >= 0 && at < 2 ? { status: "Applied", appliedOn: role.appliedOn || date } : !role.appliedOn && at === 2 ? { appliedOn: date } : null;
    if (type === "interview_request") return at >= 0 && at < 3 ? { status: "Interviewing" } : null;
    if (type === "offer") return at >= 0 && at < 4 ? { status: "Offer" } : null;
    return null;
  }
  // Details an email can fill in on a role, beyond its stage. Only gaps are filled. Nothing the user typed is overwritten.
  const AUTOMATED = /no-?reply|do-?not-?reply|notification|mailer|bounce|@(.*\.)?(greenhouse(-mail)?\.io|lever\.co|ashbyhq\.com|myworkday\.com|smartrecruiters\.com|icims\.com|jobvite\.com|workablemail\.com)$/i;
  function enrich(item, role) {
    const patch = {}, notes = [];
    if (/\bto confirm\b/i.test(role.role || "") && item.title && !/\bto confirm\b/i.test(item.title) && item.title !== role.role) { patch.role = item.title; notes.push("Title set to " + item.title); }
    if (!role.appliedOn && item.type === "application_received") { patch.appliedOn = item.emailDate; notes.push("Applied date set"); }
    const addr = (String(item.from || "").match(/<([^<>\s]+@[^<>\s]+)>/) || [])[1] || (/^[^\s<>]+@[^\s<>]+$/.test(item.from || "") ? item.from : "");
    const contacts = Array.isArray(role.contacts) ? role.contacts : [];
    if (item.contactName && addr && !AUTOMATED.test(addr) && !contacts.some((c) => c && (String(c.email || "").toLowerCase() === addr.toLowerCase() || String(c.name || "").toLowerCase() === item.contactName.toLowerCase()))) {
      patch.contacts = contacts.concat([{ name: item.contactName, title: item.contactTitle || "", email: addr.toLowerCase(), linkedin: "", kind: "From Gmail" }]);
      notes.push("Contact added: " + item.contactName);
    }
    return { patch, notes };
  }
  // An interview with a firm date becomes an entry on the Interviews screen, unless that day is already there.
  function addInterview(item) {
    if (item.type !== "interview_request" || !item.ivDate || !item.roleId) return "";
    const mine = Object.values(store.all().interviews || {}).filter((i) => i && i.roleId === item.roleId);
    if (mine.some((i) => i.date === item.ivDate)) return "";
    const id = "iv-gm-" + slug(item.roleId).slice(0, 50) + "-" + item.ivDate;
    const doc = store.set("interviews", id, { roleId: item.roleId, round: item.ivRound || "", format: "Video", date: item.ivDate, time: item.ivTime || "", with: item.ivWith || item.contactName || "", status: item.ivDate < localDate() ? "Completed" : "Scheduled", outcome: "Pending", prep: "", notes: "Added from Gmail: " + item.subject, thanks: false });
    onDoc("interviews", id, doc);
    return id;
  }
  function applyItem(item, detailsOnly = false) {
    let role = item.roleId ? store.get("roles", item.roleId) : null, created = false;
    // A clear application or rejection for a role that is not tracked yet starts tracking it:
    // an application lands in Applied, a rejection in Rejected. A role at the same company with
    // nearly the same title is treated as the same role, so small wording differences do not make a duplicate.
    if (!role && (item.type === "application_received" || item.type === "rejection") && item.company && item.title) {
      const co = slug(item.company), words = (t) => new Set(String(t).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !["of", "the", "and", "for", "in"].includes(w)));
      const want = words(item.title);
      const close = Object.entries(store.all().roles || {}).filter(([, r]) => r && slug(r.company || "") === co).map(([rid, r]) => { const have = words(r.role), both = [...want].filter((w) => have.has(w)).length; return [rid, both / Math.max(1, new Set([...want, ...have]).size)]; }).sort((x, y) => y[1] - x[1])[0];
      const id = close && close[1] >= 0.6 ? close[0] : slug(item.company + "-" + item.title);
      role = store.get("roles", id);
      if (!role) {
        const rejected = item.type === "rejection";
        role = store.set("roles", id, { company: item.company, role: item.title, location: "", postingUrl: "", fit: "", status: rejected ? "Rejected" : "Applied", found: localDate(), appliedOn: rejected ? "" : item.emailDate, comp: "", gap: "", notes: "", contacts: [], source: "Applied directly", activity: [{ at: new Date().toISOString(), text: "Added from Gmail: " + item.subject }] });
        onDoc("roles", id, role);
        created = true;
        item.createdIn = role.status;
      }
      item.roleId = id;
    }
    if (!role) return { ...item, state: "pending" };
    const more = enrich(item, role), stage = created || detailsOnly ? null : plan(item.type, role, item.emailDate);
    const change = { ...(stage || {}), ...more.patch }, any = Object.keys(change).length > 0;
    const before = any ? Object.fromEntries(Object.keys(change).map((k) => [k, role[k] == null ? "" : role[k]])) : null;
    if (!created || any) role = saveRole(item.roleId, { ...change, ...(detailsOnly && !any ? {} : { activity: log(role, `Gmail, ${LABEL[item.type] || "email"}: ${[item.summary || item.subject].concat(more.notes).join(". ")}`) }) });
    const interviewId = addInterview(item);
    if (interviewId) more.notes.push("Interview added for " + item.ivDate);
    return { ...item, state: item.state === "seen" && !any && !interviewId ? "seen" : "applied", created, change: any ? change : null, before, filled: more.notes, interviewId, company: role.company, title: role.role };
  }

  async function scan() {
    if (!connected() || !api || running) return false;
    running = true;
    status({ running: true, error: "" });
    let found = 0, error = "";
    try {
      const cfg = store.get("settings", "gmail") || {}, first = !cfg.lastScan;
      // Once, go back two months and re-read everything to fill in details on roles already tracked.
      const backfill = (cfg.details || 0) < 1;
      const contacts = [...new Set(Object.values(store.all().roles || {}).flatMap((r) => (r.contacts || []).map((c) => String((c && c.email) || "").toLowerCase())).filter((e) => /^[^@\s"]+@[^@\s"]+$/.test(e)))].slice(0, 40);
      const q = `newer_than:${backfill ? 60 : first ? 14 : 5}d ${FILTERS} (${QUERY}${contacts.length ? ` OR {${contacts.map((e) => "from:" + e).join(" ")}}` : ""})`;
      const found1 = [];
      for (let page = "", n = 0; n < (backfill ? 4 : 1); n++) {
        const list = await call(`/messages?maxResults=60&q=${encodeURIComponent(q)}${page ? "&pageToken=" + encodeURIComponent(page) : ""}`);
        found1.push(...(list.messages || []));
        page = list.nextPageToken || "";
        if (!page) break;
      }
      const seen = db.prepare("SELECT 1 FROM gmail_seen WHERE id = ?"), mark = db.prepare("INSERT OR IGNORE INTO gmail_seen (id, at) VALUES (?, ?)");
      const fresh = found1.filter((m) => backfill || !seen.get(m.id)).slice(0, backfill ? 240 : 40);
      const emails = [];
      for (const m of fresh) emails.push(readMessage(await call(`/messages/${m.id}?format=full`)));
      // Oldest first, so an application is recorded before the rejection that followed it.
      emails.sort((a, b) => a.ts - b.ts);
      for (let i = 0; i < emails.length; i += 8) {
        const batch = emails.slice(i, i + 8);
        const roles = Object.entries(store.all().roles || {}).map(([id, r]) => ({ id, company: r.company, role: r.role, status: r.status === "Closed" ? "Withdrew" : r.status }));
        const results = await classify(api, batch, roles, model);
        for (const r of results) {
          if (r.type === "other") continue;
          const key = "m-" + slug(r.email.id), old = store.get("inbox", key);
          const item = { type: r.type, roleId: r.roleId, company: r.company, title: r.title, summary: r.summary, from: r.email.from, subject: r.email.subject, emailDate: r.email.date, link: "https://mail.google.com/mail/u/0/#all/" + r.email.threadId, at: new Date().toISOString(), contactName: r.contactName, contactTitle: r.contactTitle, ivDate: r.ivDate, ivTime: r.ivTime, ivWith: r.ivWith, ivRound: r.ivRound };
          // An email handled before: only fill in details. Never redo a stage change, or anything the user undid or dismissed.
          if (old) {
            if (["applied", "seen"].includes(old.state) && old.roleId && r.sure) {
              const out = applyItem({ ...old, contactName: r.contactName, contactTitle: r.contactTitle, ivDate: r.ivDate, ivTime: r.ivTime, ivWith: r.ivWith, ivRound: r.ivRound, title: r.title || old.title }, true);
              if (out.change || out.interviewId) { saveItem(key, { ...out, title: store.get("roles", old.roleId).role, change: { ...(old.change || {}), ...(out.change || {}) }, before: { ...(out.before || {}), ...(old.before || {}) }, at: new Date().toISOString() }); found++; }
            }
            continue;
          }
          // Sure of the type and the role: apply it. Offers and anything unsure wait for the user.
          const auto = r.sure && r.type !== "offer" && (r.roleId || ((r.type === "application_received" || r.type === "rejection") && r.company && r.title));
          saveItem(key, auto ? applyItem(item) : { ...item, state: "pending" });
          found++;
        }
        for (const e of batch) mark.run(e.id, Date.now());
      }
    } catch (e) {
      error = e instanceof Anthropic.APIError ? "The AI could not read the emails just now. It will try again later." : e.google ? "Gmail needs to be connected again." : "Gmail could not be read just now. It will try again later.";
    }
    running = false;
    if (!error) status({ details: 1 });
    status({ running: false, lastScan: new Date().toISOString(), lastFound: found, error: connected() ? error : "Gmail needs to be connected again." });
    return true;
  }

  return {
    configured, connected,
    isRunning: () => running,
    scan,
    // Step 1: the address on Google's site to send the user to.
    connectUrl(redirect) {
      const state = randomBytes(24).toString("hex");
      for (const [k, v] of states) if (v < Date.now()) states.delete(k);
      states.set(state, Date.now() + 10 * 60 * 1000);
      return "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: "code", scope: SCOPES, access_type: "offline", prompt: "consent", state }).toString();
    },
    // Step 2: Google sends the user back with a code. Returns "" on success or a short reason.
    async finish(state, code, redirect) {
      if (!states.has(state) || states.get(state) < Date.now()) return "expired";
      states.delete(state);
      if (!code) return "declined";
      try {
        const j = await tokenCall({ grant_type: "authorization_code", code, redirect_uri: redirect });
        if (!j.refresh_token) return "no_access";
        const r = await fetchFn(API + "/profile", { headers: { Authorization: "Bearer " + j.access_token } });
        const email = String(((await r.json().catch(() => ({}))) || {}).emailAddress || "").toLowerCase();
        // Personal Gmail only. A work or school account is refused and its permission is handed back.
        if (!/@(gmail|googlemail)\.com$/.test(email)) {
          access = { token: "", until: 0 };
          fetchFn("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "token=" + encodeURIComponent(j.refresh_token) }).catch(() => {});
          status({ error: "That is not a personal Gmail address, so it was not connected." });
          return "not_personal";
        }
        secret.set("refresh", j.refresh_token);
        secret.set("email", email);
        status({ error: "", lastScan: "" });
        setTimeout(() => scan().catch(() => {}), 500).unref();
        return "";
      } catch {
        return "failed";
      }
    },
    async disconnect() {
      const t = secret.get("refresh");
      secret.clear();
      access = { token: "", until: 0 };
      if (t) await fetchFn("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "token=" + encodeURIComponent(t) }).catch(() => {});
      status({ error: "", lastScan: "" });
    },
    // Apply, dismiss or undo one item in the Inbox updates list.
    act(id, action, roleId) {
      const item = store.get("inbox", String(id || ""));
      if (!item) return null;
      // "Looks right": keep the change and clear the item from the list.
      if (action === "done") return item.state === "applied" ? saveItem(id, { ...item, state: "seen" }) : item;
      // "Track as a new role": start tracking the role this email is about, at the stage the email implies.
      if (action === "new" && item.state === "pending" && item.company) {
        const title = item.title || "Role to confirm", rid = slug(item.company + "-" + title);
        let made = false;
        if (!store.get("roles", rid)) {
          const stage = { application_received: "Applied", interview_request: "Interviewing", offer: "Offer", rejection: "Rejected" }[item.type] || "Needs review";
          const role = store.set("roles", rid, { company: item.company, role: title, location: "", postingUrl: "", fit: "", status: stage, found: localDate(), appliedOn: item.type === "application_received" ? item.emailDate : "", comp: "", gap: "", notes: "", contacts: [], source: item.type === "recruiter_reply" ? "Recruiter outreach" : item.type === "application_received" ? "Applied directly" : "Other", activity: [{ at: new Date().toISOString(), text: "Added from Gmail: " + item.subject }] });
          onDoc("roles", rid, role);
          made = true;
        }
        // Fill in the contact and any dated interview from the same email.
        const out = applyItem({ ...item, roleId: rid }, true);
        return saveItem(id, { ...out, state: "applied", created: made, filled: (made ? ["New role added in " + store.get("roles", rid).status] : []).concat(out.filled || []) });
      }
      // The user can say which role a waiting email is about.
      if (action === "apply" && roleId && store.get("roles", String(roleId))) item.roleId = String(roleId);
      if (action === "dismiss") return saveItem(id, { ...item, state: "dismissed" });
      if (action === "apply" && item.state === "pending") {
        const out = applyItem({ ...item });
        return saveItem(id, out.state === "pending" ? { ...out, note: "No tracked role matches this email. Open the role and update it by hand." } : out);
      }
      if (action === "undo" && item.state === "applied") {
        const role = item.roleId ? store.get("roles", item.roleId) : null;
        if (role && item.created) { store.delete("roles", item.roleId); onDoc("roles", item.roleId, null); }
        else if (role && item.before) saveRole(item.roleId, { ...item.before, activity: log(role, "Undid a Gmail update: " + (LABEL[item.type] || "email")) });
        if (item.interviewId && store.get("interviews", item.interviewId)) { store.delete("interviews", item.interviewId); onDoc("interviews", item.interviewId, null); }
        return saveItem(id, { ...item, state: "undone" });
      }
      return item;
    },
    // Save a role's outreach email as a draft in Gmail. Nothing is sent.
    async draft(roleId) {
      const role = store.get("roles", String(roleId || "")), o = (role && role.outreach) || {};
      if (!role) return { code: "not_found" };
      if (!connected()) return { code: "not_connected" };
      const to = String(o.to || "");
      if (!/^[^@\s<>,;"]+@[^@\s<>,;"]+\.[^@\s<>,;"]+$/.test(to)) return { code: "no_address" };
      if (!one(o.body, 10)) return { code: "no_body" };
      const subject = one(o.subject, 200) || `${role.role} at ${role.company}`;
      const raw = [`To: ${to}`, `Subject: =?UTF-8?B?${Buffer.from(subject).toString("base64")}?=`, "MIME-Version: 1.0", 'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", Buffer.from(String(o.body)).toString("base64").replace(/(.{76})/g, "$1\r\n")].join("\r\n");
      await call("/drafts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: { raw: b64url(raw) } }) });
      saveRole(roleId, { activity: log(role, "Email draft saved to Gmail") });
      return { ok: true };
    },
    // Check a minute after starting, then every three hours.
    schedule() {
      const tick = () => scan().catch(() => {});
      setTimeout(tick, 60 * 1000).unref();
      setInterval(tick, 3 * 60 * 60 * 1000).unref();
    },
  };
}
