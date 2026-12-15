// The local server. It serves the screens and saves changes to the database.
// It listens only on this computer (127.0.0.1), so nothing else on the network
// can reach it. It makes no outside connections of any kind.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { openStore, validCollection, validId, isPlainObject } from "./store.js";
import { autoBackup } from "../scripts/backup.js";
import { createAuth } from "./auth.js";
import { createJobs } from "./jobs.js";
import { createScanner } from "./scanner.js";
import { createRecommender, RECOMMEND_AT } from "./recommend.js";
import { createIndustries } from "./industry.js";
import { readJobDetail } from "./boards.js";
import { createLogos } from "./logos.js";
import { createSnapshots } from "./snapshot.js";
import { createResumes, MAX_PDF } from "./resume.js";
import { createOutreach } from "./outreach.js";
import { createGmail } from "./gmail.js";
import { createFit } from "./fit.js";
import { createZoomInfo } from "./zoominfo.js";
import { createApollo } from "./apollo.js";
import { createContacts, leaderWords } from "./contacts.js";
import { createSearchHelp } from "./search.js";
import { createFunding } from "./funding.js";
import { createLinkReader } from "./link.js";
import { createImporter, importKey } from "./importer.js";
import { existsSync, readdirSync, statSync } from "node:fs";
import { DB_PATH, slug } from "./store.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = resolve(ROOT, "public");
// A stamp of the app's own files as they are on disk. An open browser tab compares it with the one it started
// with, so a tab left open across an update reloads itself and never keeps running the older code.
export const BUILD = (() => { try { return readdirSync(PUBLIC).filter((f) => /\.(js|css|html)$/.test(f)).sort().map((f) => { const st = statSync(resolve(PUBLIC, f)); return f + ":" + st.size + ":" + Math.round(st.mtimeMs); }).join("|").split("").reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7).toString(36); } catch { return "0"; } })();
const LOGOS = resolve(ROOT, "reference", "logos");
const MAX_BODY = 2 * 1024 * 1024;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const SECURITY_HEADERS = {
  // Only load code, styles and images from this app itself. No outside requests.
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
    "font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  // Do not tell other sites where a clicked link came from.
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  // Ask search engines never to list this site.
  "X-Robots-Tag": "noindex, nofollow",
};
// Files the sign-in page needs. Everything else requires signing in.
const PRIVACY = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Privacy</title>
<body style="font:16px/1.6 system-ui,sans-serif;max-width:640px;margin:48px auto;padding:0 20px;color:#1f1b16;background:#f5f1e9">
<h1 style="font-size:24px">Privacy</h1>
<p>This is a private site used only by its owner. It is not open to the public and has no other users.</p>
<p>The site collects nothing from visitors. It uses no advertising, analytics or tracking.</p>
<p>When the owner connects their own Google account, the site reads that account's mail and saves drafts in it, only for the owner's personal use. That information is not sold or shared, and is not used for advertising. The owner can remove the site's access at any time in their Google account settings.</p>
<p>The site's use of information received from Google APIs follows the Google API Services User Data Policy, including its Limited Use requirements.</p>
</body></html>`;
const OPEN_FILES = new Set(["/login.css", "/login.js"]);

export function createApp({ store, allowedHosts, secure = false, locked = false, scan = {}, ai = {}, mail = {}, zoom = {}, people = {}, money = {}, noFetch = false, importKey: inKey = "" }) {
  const clients = new Set();
  const jobs = createJobs(store);
  const recs = createRecommender({ store, jobs, get: scan.get, onDoc: (c, id, d) => broadcast(c, id, d), ...ai });
  const logos = createLogos({ store, jobs, dir: process.env.TRACKER_LOGOS || resolve(dirname(store.path === ":memory:" ? DB_PATH : store.path), "logos") });
  const snapshots = createSnapshots({ store, jobs, logos: noFetch ? null : logos, get: scan.get, ...ai });
  const resumes = createResumes({ store, jobs, get: scan.get, page: noFetch ? null : logos.page, onDoc: (c, id, d) => broadcast(c, id, d), dir: process.env.TRACKER_RESUME_DIR || resolve(dirname(store.path === ":memory:" ? DB_PATH : store.path), "resume"), ...ai });
  const gmail = createGmail({ store, onDoc: (c, id, d) => broadcast(c, id, d), ...ai, ...mail });
  const fit = createFit({ store, jobs, logos: noFetch ? null : logos, recs, onDoc: (c, id, d) => broadcast(c, id, d), ...ai });
  // The contact platform is a choice: ZoomInfo, Apollo, or none. Both use the title words the user set for "hiring leader".
  const lead = () => leaderWords(store), custom = () => ((store.get("settings", "contacts") || {}).leader || []).length ? lead() : null;
  const zoominfo = createZoomInfo({ store, logos: noFetch ? null : logos, onDoc: (c, id, d) => broadcast(c, id, d), leaderTitles: custom, ...zoom });
  const apollo = createApollo({ store, logos: noFetch ? null : logos, onDoc: (c, id, d) => broadcast(c, id, d), leaderTitles: lead, ...people });
  const contacts = createContacts({ store, providers: [zoominfo, apollo], onDoc: (c, id, d) => broadcast(c, id, d) });
  const searchHelp = createSearchHelp({ ...ai });
  const links = createLinkReader({ jobs, logos: noFetch ? null : logos, get: scan.get, ...ai });
  // Applications sent elsewhere, brought in by the sync script. Off when there is no key.
  const importer = createImporter({ store, links: noFetch ? null : links, onDoc: (c, id, d) => broadcast(c, id, d), key: inKey });
  const funding = createFunding({ store, jobs, zoominfo, logos: noFetch ? null : logos, get: scan.get, getText: scan.getText, onDoc: (c, id, d) => broadcast(c, id, d), ...ai, ...money });
  const outreach = createOutreach({ store, jobs, get: scan.get, page: noFetch ? null : logos.page, ...ai });
  const industries = createIndustries({ store, jobs, onDoc: (c, id, d) => broadcast(c, id, d), ...ai });
  const afterScan = () => recs.run().catch(() => {}).then(() => industries.run()).catch(() => {});
  const scanner = createScanner({ store, jobs, onDoc: (c, id, d) => broadcast(c, id, d), afterScan, ...scan });
  const auth = createAuth(store);
  // "secure" means the app is reached over an encrypted (https) address.
  const COOKIE = secure ? "__Host-sid" : "sid";
  const cookieFlags = "Path=/; HttpOnly; SameSite=Strict" + (secure ? "; Secure" : "");
  const BASE_HEADERS = secure
    ? { ...SECURITY_HEADERS, "Strict-Transport-Security": "max-age=31536000; includeSubDomains" }
    : SECURITY_HEADERS;
  const tokenOf = (req) => {
    for (const part of (req.headers.cookie || "").split(";")) {
      const i = part.indexOf("=");
      if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
    }
    return "";
  };
  const signedIn = (req) => !auth.configured() || auth.check(tokenOf(req));

  function send(res, status, body, headers = {}) {
    const isJson = typeof body !== "string" && !Buffer.isBuffer(body);
    const payload = isJson ? JSON.stringify(body) : body;
    res.writeHead(status, {
      ...BASE_HEADERS,
      "Content-Type": isJson ? "application/json; charset=utf-8" : "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    });
    res.end(payload);
  }

  function broadcast(collection, id, data) {
    const msg = `data: ${JSON.stringify({ collection, id, data })}\n\n`;
    for (const c of clients) c.write(msg);
  }

  function readJson(req, max = MAX_BODY) {
    return new Promise((ok, fail) => {
      let size = 0;
      const chunks = [];
      req.on("data", (c) => {
        size += c.length;
        if (size > max) {
          fail(Object.assign(new Error("too large"), { status: 413 }));
          req.destroy();
        } else chunks.push(c);
      });
      req.on("end", () => {
        try {
          ok(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch {
          fail(Object.assign(new Error("bad json"), { status: 400 }));
        }
      });
      req.on("error", fail);
    });
  }

  async function serveFile(res, base, rel) {
    const file = resolve(base, "." + sep + rel);
    if (file !== base && !file.startsWith(base + sep)) return send(res, 404, "Not found");
    try {
      const buf = await readFile(file);
      send(res, 200, buf, {
        "Content-Type": TYPES[extname(file)] || "application/octet-stream",
        "Cache-Control": base === LOGOS ? "max-age=86400" : "no-cache",
      });
    } catch {
      send(res, 404, "Not found");
    }
  }

  async function api(req, res, parts) {
    const origin = () => `${secure ? "https" : "http"}://${req.headers.host}`;
    // Applications sent elsewhere. This request comes from the sync script, not from a page,
    // so it is checked by the import key in place of the sign-in cookie. A request from a
    // browser page (one that names an origin) is refused.
    if (parts[0] === "import" && parts[1] === "roles" && parts.length === 2 && req.method === "POST") {
      if (req.headers.origin || !importer.allowed(req.headers["x-import-key"])) return send(res, 403, { code: "forbidden" });
      const body = await readJson(req);
      if (!body || !Array.isArray(body.items)) return send(res, 400, { code: "bad_request" });
      return send(res, 200, await importer.run({ source: body.source, items: body.items }));
    }
    // Changes must come from the app's own pages. This stops another website
    // open in the same browser from writing to the tracker.
    if (req.method !== "GET") {
      const origin = req.headers.origin;
      const site = req.headers["sec-fetch-site"];
      const sameOrigin = origin ? allowedHosts.has(safeHost(origin)) : false;
      if (!sameOrigin || (site && site !== "same-origin")) return send(res, 403, { code: "forbidden" });
      if (!/^application\/json\b/i.test(req.headers["content-type"] || "") && req.method !== "DELETE")
        return send(res, 415, { code: "json_required" });
    }

    // Sign-in requests. These are the only data requests that work while signed out.
    if (parts.length === 1 && parts[0] === "session" && req.method === "GET")
      return send(res, 200, { auth: auth.configured(), code: auth.codeRequired(), signedIn: signedIn(req) });
    if (parts.length === 1 && parts[0] === "login" && req.method === "POST") {
      const body = await readJson(req);
      const out = auth.login(body && body.password, body && body.code);
      if (!out.ok) return send(res, out.reason === "locked" ? 429 : 401, { code: out.reason, retryAfter: out.retryAfter });
      return send(res, 200, { ok: true }, { "Set-Cookie": `${COOKIE}=${out.token}; Max-Age=${out.maxAge}; ${cookieFlags}` });
    }
    if (parts.length === 1 && parts[0] === "logout" && req.method === "POST") {
      auth.logout(tokenOf(req));
      for (const c of clients) if (c.token && c.token === tokenOf(req)) c.end();
      return send(res, 200, { ok: true }, { "Set-Cookie": `${COOKIE}=; Max-Age=0; ${cookieFlags}` });
    }
    // Google sends the user back here after they approve Gmail access. The browser does not
    // send the sign-in cookie on this hop, so the one-time code made when they clicked Connect
    // is what proves the request is theirs. The page shown says nothing about the app.
    if (parts[0] === "gmail" && parts[1] === "callback" && parts.length === 2 && req.method === "GET") {
      const u = new URL(req.url, "http://localhost").searchParams;
      const why = await gmail.finish(u.get("state") || "", u.get("code") || "", origin() + "/api/gmail/callback");
      if (why === "expired") return send(res, 400, "This link has expired.");
      return send(res, 200, `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0;url=/#settings"><title>Done</title><p>Done. <a href="/#settings">Continue</a></p>`, { "Content-Type": "text/html; charset=utf-8" });
    }
    if (!signedIn(req)) return send(res, 401, { code: "signed_out" });

    if (parts[0] === "gmail" && parts.length === 2) {
      if (parts[1] === "connect" && req.method === "GET")
        return send(res, 302, "", { Location: gmail.configured() ? gmail.connectUrl(origin() + "/api/gmail/callback") : "/#settings" });
      if (req.method === "POST") {
        const body = await readJson(req);
        if (parts[1] === "disconnect") { await gmail.disconnect(); return send(res, 200, { ok: true }); }
        if (parts[1] === "scan") {
          if (!gmail.connected()) return send(res, 409, { code: "not_connected" });
          if (!gmail.isRunning()) gmail.scan().catch(() => {});
          return send(res, 202, { started: true });
        }
        if (parts[1] === "act") {
          const id = String((body && body.id) || "");
          if (!validId(id) || !["apply", "dismiss", "undo", "done", "new"].includes(body.action) || (body.roleId && !validId(String(body.roleId)))) return send(res, 400, { code: "bad_path" });
          const doc = gmail.act(id, body.action, body.roleId);
          return doc ? send(res, 200, doc) : send(res, 404, { code: "not_found" });
        }
        if (parts[1] === "draft") {
          let out;
          try {
            out = await gmail.draft(body && body.id);
          } catch {
            return send(res, 502, { code: "gmail_failed" });
          }
          return out.ok ? send(res, 200, out) : send(res, out.code === "not_found" ? 404 : 409, out);
        }
      }
    }

    // Jobs found by the daily scan.
    if (parts[0] === "jobs" && parts.length === 1 && req.method === "GET") {
      const u = new URL(req.url, "http://localhost").searchParams;
      const p = Object.fromEntries(["tab", "q", "region", "workplace", "func", "type", "company", "page", "place", "sort", "level", "size", "minrec", "minpay", "not", "sub", "industry", "titles"].map((k) => [k, u.get(k) || ""]));
      return send(res, 200, { ...jobs.search({ ...p, fresh: u.get("fresh") === "1", rec: u.get("rec") === "1", paid: u.get("paid") === "1", hidden: u.get("hidden") === "1" }), counts: jobs.counts() });
    }
    if (parts[0] === "map" && parts.length === 1 && req.method === "GET") {
      const u = new URL(req.url, "http://localhost").searchParams;
      const p = Object.fromEntries(["tab", "q", "workplace", "func", "type"].map((k) => [k, u.get(k) || ""]));
      return send(res, 200, { places: jobs.mapCounts({ ...p, fresh: u.get("fresh") === "1", rec: u.get("rec") === "1" }) });
    }
    // The full text of one posting, fetched from the company's board when a role is opened.
    if (parts[0] === "jobs" && parts[1] === "detail" && parts.length === 2 && req.method === "GET") {
      const ref = jobs.detailRef(new URL(req.url, "http://localhost").searchParams.get("id") || "");
      if (!ref) return send(res, 404, { code: "not_found" });
      let blocks = [];
      try {
        blocks = await readJobDetail(ref.kind, ref.token, ref.jobId, scan.get);
      } catch {}
      if (!blocks.length && ref.descr) blocks = [{ t: "p", x: ref.descr + (ref.descr.length >= 590 ? "…" : "") }];
      return send(res, 200, { blocks });
    }
    if (parts[0] === "jobs" && parts.length === 2 && req.method === "POST" && (parts[1] === "track" || parts[1] === "dismiss")) {
      const body = await readJson(req);
      const id = String((body && body.id) || "");
      if (parts[1] === "dismiss") return jobs.dismiss(id, !(body && body.undo)) ? send(res, 200, { ok: true }) : send(res, 404, { code: "not_found" });
      const out = jobs.track(id);
      if (!out) return send(res, 404, { code: "not_found" });
      if (out.created) broadcast("roles", out.roleId, out.role);
      // Queuing a role starts its tailored resume, unless the user has switched that off.
      const tailoring = out.created ? resumes.autoTailor(out.roleId) : false;
      // It also starts a lookup for the people to reach, when a contact platform is set up.
      const looking = out.created ? contacts.auto(out.roleId) : false;
      return send(res, 200, { roleId: out.roleId, created: out.created, tailoring, contacts: looking });
    }
    // A role the user added themselves (by hand or from a pasted link) straight into the queue gets the same start
    // as one queued from the Jobs screen: its tailored resume, and the people to reach.
    if (parts[0] === "roles" && parts[1] === "queued" && parts.length === 2 && req.method === "POST") {
      const body = await readJson(req), id = String((body && body.id) || ""), role = store.get("roles", id);
      if (!role) return send(res, 404, { code: "not_found" });
      if (role.status !== "Approved") return send(res, 200, { tailoring: false, contacts: false });
      return send(res, 200, { tailoring: resumes.autoTailor(id), contacts: contacts.auto(id) });
    }
    // Choose the contact platform, or change its switches.
    if (parts[0] === "contacts" && parts[1] === "settings" && parts.length === 2 && req.method === "POST") {
      const body = await readJson(req);
      if (!isPlainObject(body)) return send(res, 400, { code: "object_required" });
      return send(res, 200, contacts.set(body));
    }
    // Look up the people to reach for one role on the contact platform, when the user clicks.
    if (parts[0] === "roles" && parts[1] === "contacts" && parts.length === 2 && req.method === "POST") {
      const body = await readJson(req);
      const id = String((body && body.id) || "");
      if (!validId(id)) return send(res, 400, { code: "bad_path" });
      const out = await contacts.find(id);
      return out.code ? send(res, out.code === "not_found" ? 404 : out.code === "failed" ? 502 : 409, out) : send(res, 200, out);
    }
    // Recently funded companies.
    if (parts[0] === "funding" && parts.length === 2) {
      if (parts[1] === "roles" && req.method === "GET") return send(res, 200, funding.roles());
      if (req.method === "POST") {
        const body = await readJson(req);
        if (parts[1] === "refresh") { if (!funding.isRunning()) funding.run().catch(() => {}); return send(res, 202, { started: true }); }
        if (parts[1] === "act") {
          const id = String((body && body.id) || "");
          if (!validId(id) || !["save", "hide", "new", "details"].includes(body.action)) return send(res, 400, { code: "bad_path" });
          const doc = await funding.act(id, body.action);
          return doc ? send(res, 200, doc) : send(res, 404, { code: "not_found" });
        }
      }
    }
    // Job search settings: what a setup would catch, and a kind of role written from plain words.
    // "Paste a job link": read the company, title, location and pay from a posting's address. Nothing is saved here.
    if (parts[0] === "roles" && parts[1] === "from-link" && parts.length === 2 && req.method === "POST") {
      const body = await readJson(req);
      if (!isPlainObject(body)) return send(res, 400, { code: "object_required" });
      return send(res, 200, await links.read(body.url));
    }
    if (parts[0] === "search" && parts.length === 2 && req.method === "POST") {
      const body = await readJson(req);
      if (!isPlainObject(body)) return send(res, 400, { code: "object_required" });
      if (parts[1] === "preview") return send(res, 200, jobs.preview(isPlainObject(body.cfg) ? body.cfg : undefined, isPlainObject(body.extra) ? body.extra : null));
      if (parts[1] === "suggest") {
        if (!searchHelp.enabled()) return send(res, 409, { code: "no_key" });
        if (!String(body.text || "").trim()) return send(res, 400, { code: "empty" });
        try {
          const type = await searchHelp.suggest(body.text);
          return send(res, 200, { type, preview: jobs.preview(undefined, type) });
        } catch {
          return send(res, 502, { code: "ai_failed" });
        }
      }
    }
    // The daily review: recommended roles waiting for a yes, a no, or a skip.
    if (parts[0] === "review" && parts.length === 1 && req.method === "GET") return send(res, 200, jobs.review(RECOMMEND_AT));
    if (parts[0] === "review" && parts[1] === "skip" && parts.length === 2 && req.method === "POST") {
      const body = await readJson(req);
      return jobs.markReviewed(String((body && body.id) || ""), !(body && body.undo)) ? send(res, 200, { ok: true }) : send(res, 404, { code: "not_found" });
    }
    // Build or refresh the snapshot at the top of a role page.
    if (parts[0] === "roles" && parts[1] === "snapshot" && parts.length === 2 && req.method === "POST") {
      const body = await readJson(req);
      const id = String((body && body.id) || "");
      if (!validId(id)) return send(res, 400, { code: "bad_path" });
      const doc = await snapshots.build(id);
      if (!doc) return send(res, 404, { code: "not_found" });
      broadcast("roles", id, doc);
      return send(res, 200, doc.snapshot);
    }
    // The fit profile intake. The AI steps run in the background and land through the change stream.
    if (parts[0] === "fit" && parts.length === 2) {
      if (req.method === "GET" && parts[1] === "samples") return send(res, 200, { jobs: fit.samples() });
      if (req.method === "GET" && parts[1] === "similar") return send(res, 200, { companies: fit.similar() });
      if (req.method === "POST" && ["linkedin", "background", "followups", "lookalike", "finish"].includes(parts[1])) {
        const body = await readJson(req, parts[1] === "linkedin" ? MAX_PDF * 1.4 + 4096 : MAX_BODY);
        if (!isPlainObject(body)) return send(res, 400, { code: "object_required" });
        if (parts[1] === "finish") { fit.finish(); return send(res, 200, { ok: true, scoring: recs.enabled() }); }
        const pasted = parts[1] === "linkedin" && body.text != null && !body.data;
        if (!fit.enabled() && !pasted) return send(res, 409, { code: "no_key" });
        const out = parts[1] === "linkedin" ? fit.linkedin(body) : parts[1] === "background" ? fit.background() : parts[1] === "followups" ? fit.followups() : fit.lookalike(body.companies);
        return out === true ? send(res, 202, { started: true }) : send(res, out === "too_large" ? 413 : 409, { code: out });
      }
    }
    // Write outreach drafts for a role. Nothing is sent. The drafts are saved on the role for the user to copy.
    if (parts[0] === "roles" && parts[1] === "outreach" && parts.length === 2 && req.method === "POST") {
      if (!outreach.enabled()) return send(res, 409, { code: "no_key" });
      const body = await readJson(req);
      if (!isPlainObject(body) || !validId(String(body.id || ""))) return send(res, 400, { code: "bad_path" });
      let out;
      try {
        out = await outreach.write(body);
      } catch (e) {
        return send(res, 502, { code: "ai_failed", message: resumes.friendly(e) });
      }
      if (out.code) return send(res, out.code === "not_found" ? 404 : 409, { code: out.code });
      const role = store.get("roles", body.id);
      const activity = [{ at: new Date().toISOString(), text: "Drafts written: " + out.kind }].concat(Array.isArray(role.activity) ? role.activity : []).slice(0, 40);
      const doc = store.update("roles", body.id, { outreach: out.draft, activity });
      broadcast("roles", body.id, doc);
      return send(res, 200, out.draft);
    }
    // The user's resume: upload the PDF, read it back, and tailor a copy for one role.
    if (parts[0] === "resume" && parts.length === 2) {
      if (parts[1] === "file" && req.method === "GET") {
        try {
          return send(res, 200, await resumes.file(new URL(req.url, "http://localhost").searchParams.get("id") || ""), { "Content-Type": "application/pdf", "Content-Disposition": 'inline; filename="resume.pdf"' });
        } catch {
          return send(res, 404, { code: "not_found" });
        }
      }
      if (req.method === "POST" && ["upload", "keywords", "tailor", "improve"].includes(parts[1])) {
        if (!resumes.enabled()) return send(res, 409, { code: "no_key" });
        const body = await readJson(req, parts[1] === "upload" ? MAX_PDF * 1.4 + 4096 : MAX_BODY);
        if (!isPlainObject(body)) return send(res, 400, { code: "object_required" });
        if (parts[1] === "upload") {
          const pdf = Buffer.from(String(body.data || ""), "base64");
          if (pdf.length > MAX_PDF) return send(res, 413, { code: "too_large" });
          if (pdf.subarray(0, 5).toString("latin1") !== "%PDF-") return send(res, 400, { code: "not_pdf" });
          const savedAs = await resumes.upload(body.name, pdf, { id: String(body.id || ""), label: String(body.label || "") });
          return send(res, 202, { started: true, id: savedAs });
        }
        if (!resumes.master()) return send(res, 409, { code: "no_resume" });
        let out;
        try {
          out = parts[1] === "keywords" ? await resumes.keywords(body) : parts[1] === "improve" ? await resumes.improve(body) : await resumes.tailor(body);
        } catch (e) {
          return send(res, 502, { code: "ai_failed", message: resumes.friendly(e) });
        }
        if (!out) return send(res, 404, { code: "not_found" });
        if (parts[1] === "improve") return out.empty ? send(res, 409, { code: "empty_section" }) : send(res, 200, { lines: out.lines, check: out.check });
        return send(res, 200, { id: out.id, company: out.company, title: out.title, hasPosting: !!out.posting, keywords: out.keywords || [] });
      }
    }
    if (parts[0] === "recommend" && parts.length === 1 && req.method === "POST") {
      if (!recs.enabled()) return send(res, 409, { code: "no_key" });
      if (!recs.isRunning()) recs.run().catch(() => {});
      industries.run().catch(() => {});
      return send(res, 202, { started: true });
    }
    if (parts[0] === "scan" && parts.length === 1 && req.method === "POST") {
      if (!scanner.isRunning()) scanner.run().catch(() => {});
      return send(res, 202, { started: true });
    }
    if (parts[0] === "boards" && parts.length === 1 && req.method === "GET")
      return send(res, 200, jobs.boardSummary());

    if (parts[0] === "all" && parts.length === 1 && req.method === "GET") return send(res, 200, store.all());
    if (parts[0] === "counts" && parts.length === 1 && req.method === "GET") return send(res, 200, store.counts());

    if (parts[0] === "events" && parts.length === 1 && req.method === "GET") {
      res.writeHead(200, {
        ...BASE_HEADERS,
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
      });
      res.write("retry: 2000\n\n");
      res.write("event: build\ndata: " + BUILD + "\n\n");
      res.token = tokenOf(req);
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }

    if (parts[0] === "docs" && parts.length === 3) {
      const [, collection, id] = parts;
      if (!validCollection(collection) || !validId(id)) return send(res, 400, { code: "bad_path" });

      if (req.method === "GET") {
        const doc = store.get(collection, id);
        return doc ? send(res, 200, doc) : send(res, 404, { code: "not_found" });
      }
      if (req.method === "DELETE") {
        if (collection === "resumes" && id === "master") return send(res, 409, { code: "main_resume" });
        if (collection === "resumes") await resumes.dropFile(id).catch(() => {});
        // Removing a tracked role also marks its job "Not for me", so it stays gone.
        if (collection === "roles") {
          const gone = store.get("roles", id);
          const job = gone && jobs.jobFor({ jobId: gone.jobId, url: gone.postingUrl, company: gone.company, title: gone.role });
          if (job) jobs.dropFromQueue(job.id);
        }
        store.delete(collection, id);
        broadcast(collection, id, null);
        return send(res, 200, { ok: true });
      }
      if (req.method === "PUT" || req.method === "PATCH") {
        const body = await readJson(req);
        if (!isPlainObject(body)) return send(res, 400, { code: "object_required" });
        const doc = req.method === "PUT" ? store.set(collection, id, body) : store.update(collection, id, body);
        if (!doc) return send(res, 404, { code: "not_found" });
        broadcast(collection, id, doc);
        // A new website or contact for a company may lead to its logo, so look it up again.
        if (collection === "companies") logos.forget(id);
        if (collection === "roles" && doc.company) { const s = slug(doc.company); if (!existsSync(resolve(LOGOS, s + ".png"))) logos.forgetMiss(s); }
        // Changing the role types re-checks every open job straight away.
        if (collection === "settings" && id === "search") { jobs.rematch(doc); fit.syncKinds(doc); }
        return send(res, 200, doc);
      }
    }
    send(res, 404, { code: "not_found" });
  }

  const server = createServer(async (req, res) => {
    try {
      // Online but not set up yet (no password): answer nothing at all.
      if (locked) return send(res, 503, "Not set up yet.");
      // Only answer requests addressed to this computer by its local name.
      if (!allowedHosts.has(req.headers.host || "")) return send(res, 403, "Forbidden");
      const url = new URL(req.url, "http://localhost");
      let path;
      try {
        path = decodeURIComponent(url.pathname);
      } catch {
        return send(res, 400, "Bad request");
      }
      if (path.startsWith("/api/")) return await api(req, res, path.slice(5).split("/"));
      if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed");
      // Signed out: show the sign-in page and nothing else.
      // A public privacy note, which Google asks for before Gmail can be connected.
      // Like the sign-in page, it says nothing about what this site is for.
      if (path === "/privacy") return send(res, 200, PRIVACY, { "Content-Type": "text/html; charset=utf-8" });
      if (!signedIn(req)) return await serveFile(res, PUBLIC, OPEN_FILES.has(path) || /^\/fonts\/[a-z0-9.-]+$/.test(path) ? path.slice(1) : "login.html");
      if (path === "/login.html") return send(res, 302, "", { Location: "/" });
      if (path.startsWith("/logos/")) {
        // The logos that shipped with the app, then ones fetched from company websites and kept on disk.
        const name = path.slice(7);
        if (!/^[a-z0-9][a-z0-9-]{0,99}\.png$/.test(name)) return send(res, 404, "Not found");
        if (existsSync(resolve(LOGOS, name))) return await serveFile(res, LOGOS, name);
        const img = noFetch ? null : await logos.get(name.slice(0, -4));
        if (!img) return send(res, 404, "Not found", { "Cache-Control": "max-age=3600" });
        return send(res, 200, img.buf, { "Content-Type": img.type, "Cache-Control": "max-age=604800" });
      }
      return await serveFile(res, PUBLIC, path === "/" ? "index.html" : path.slice(1));
    } catch (e) {
      if (!res.headersSent) send(res, e.status || 500, { code: e.status ? "bad_request" : "server_error" });
      else res.end();
    }
  });

  const beat = setInterval(() => {
    for (const c of clients) c.write(": keep-alive\n\n");
  }, 25000);
  beat.unref();
  server.scanner = scanner;
  server.recs = recs;
  server.industries = industries;
  server.gmail = gmail;
  server.funding = funding;
  server.on("close", () => {
    clearInterval(beat);
    for (const c of clients) c.end();
  });
  return server;
}

function safeHost(origin) {
  try {
    return new URL(origin).host;
  } catch {
    return "";
  }
}

// Start the app when this file is run directly (npm start).
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 4317;
  // On this computer the app answers only to this computer. A hosting service
  // sets HOST and PUBLIC_HOST (or FLY_APP_NAME) to make it reachable by its web address.
  const host = process.env.HOST || "127.0.0.1";
  const hosted = !["127.0.0.1", "localhost", "::1"].includes(host);
  const publicHost = process.env.PUBLIC_HOST || (process.env.FLY_APP_NAME ? process.env.FLY_APP_NAME + ".fly.dev" : "");
  const store = openStore();
  const auth = createAuth(store);
  // Online with no password: stay up so the database can be copied in, but serve nothing.
  const locked = hosted && !auth.configured();
  if (locked) console.log("LOCKED: no password is set, so every request is refused. Copy the database in, then restart.");
  if (hosted && !publicHost) {
    console.error("Refusing to start: set PUBLIC_HOST to the app's web address (for example name.fly.dev).");
    process.exit(1);
  }
  const allowedHosts = hosted ? new Set([publicHost]) : new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
  const server = createApp({ store, allowedHosts, secure: hosted, locked, importKey: importKey() });
  server.listen(port, host, () => {
    const c = store.counts();
    console.log(hosted ? `Job Search Tracker is running at https://${publicHost}` : `Job Search Tracker is running at http://localhost:${port}`);
    console.log(`Database: ${store.path}`);
    console.log(`${c.roles} roles, ${c.interviews} interviews, ${c.leads} funding leads.`);
    console.log(auth.configured() ? `Sign-in is on${auth.codeRequired() ? ", with an authenticator code" : ""}.` : "Sign-in is off (fine on this computer only).");
    if (!c.roles) console.log('No roles yet. Run "npm run import" to load the export in data/.');
    if (!hosted) console.log("Press Control+C to stop.");
  });
  // One automatic backup per day, checked at start and then every hour.
  const backup = () => {
    try {
      const dir = autoBackup(store, process.env.TRACKER_BACKUPS || undefined);
      if (dir) console.log(`Daily backup saved to ${dir}`);
    } catch (e) {
      console.log("The daily backup could not be saved: " + e.message);
    }
  };
  backup();
  setInterval(backup, 60 * 60 * 1000).unref();
  // The daily job scan (skipped while the app is locked and has no data).
  if (!locked) server.scanner.schedule();
  if (!locked) server.recs.schedule();
  if (!locked) server.industries.schedule();
  if (!locked) server.gmail.schedule();
  if (!locked) server.funding.schedule();
  const stop = () => {
    server.close();
    server.closeAllConnections();
    store.close();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
