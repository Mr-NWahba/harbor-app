// Checks the database, the server's safety rules, and import and backup.
// Uses a throwaway in-memory database and made-up records. Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore, merge, slug } from "../server/store.js";
import { createApp } from "../server/index.js";
import { importFolder } from "../scripts/import.js";
import { backupTo, autoBackup } from "../scripts/backup.js";
import { readdirSync } from "node:fs";
import { regionsOf, functionOf, workplaceOf, matchType, hasTerm, DEFAULT_SEARCH } from "../server/match.js";
import { readBoard, findBoard, prettyName } from "../server/boards.js";
import { createJobs } from "../server/jobs.js";
import { createScanner } from "../server/scanner.js";
import { createRecommender, scoreBatch } from "../server/recommend.js";
import { hashPassword, verifyPassword, totpCode, totpStep, base32Decode, base32Encode, newTotpSecret, createAuth } from "../server/auth.js";

test("slug follows the ID rule", () => {
  assert.equal(slug("Acme, Inc.-Head of Partnerships (GSI)"), "acme-inc-head-of-partnerships-gsi");
  assert.equal(slug("x".repeat(200)).length, 80);
});

test("an update merges nested fields and replaces lists", () => {
  const out = merge(
    { outreach: { to: "a@example.com", body: "hi" }, contacts: [{ name: "A" }, { name: "B" }], notes: "n" },
    { outreach: { subject: "s" }, contacts: [{ name: "C" }] }
  );
  assert.deepEqual(out.outreach, { to: "a@example.com", body: "hi", subject: "s" });
  assert.deepEqual(out.contacts, [{ name: "C" }]);
  assert.equal(out.notes, "n");
});

test("store saves, updates, deletes and renames Closed to Withdrew", () => {
  const s = openStore(":memory:");
  s.set("roles", "acme-vp", { company: "Acme", role: "VP", status: "Closed" });
  assert.equal(s.get("roles", "acme-vp").status, "Withdrew");
  assert.equal(s.update("roles", "acme-vp", { status: "Applied" }).company, "Acme");
  assert.equal(s.update("roles", "missing", { status: "Applied" }), null);
  assert.equal(s.counts().roles, 1);
  assert.equal(s.delete("roles", "acme-vp"), true);
  assert.equal(s.get("roles", "acme-vp"), null);
  s.close();
});

test("server: reads, writes and refuses requests from other sites", async (t) => {
  const store = openStore(":memory:");
  const allowedHosts = new Set();
  const server = createApp({ store, allowedHosts });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const host = `127.0.0.1:${server.address().port}`;
  const base = `http://${host}`;
  allowedHosts.add(host);
  t.after(() => { server.closeAllConnections(); server.close(); });
  const json = { "Content-Type": "application/json", Origin: base };

  let r = await fetch(`${base}/api/docs/roles/acme-vp`, { method: "PUT", headers: json, body: '{"company":"Acme","role":"VP","status":"Applied"}' });
  assert.equal(r.status, 200);

  r = await fetch(`${base}/api/docs/roles/acme-vp`, { method: "PATCH", headers: json, body: '{"outreach":{"subject":"Hello"}}' });
  assert.equal((await r.json()).outreach.subject, "Hello");

  r = await fetch(`${base}/api/all`);
  assert.equal((await r.json()).roles["acme-vp"].company, "Acme");

  // A different website trying to write is refused.
  r = await fetch(`${base}/api/docs/roles/acme-vp`, { method: "PUT", headers: { ...json, Origin: "https://evil.example" }, body: "{}" });
  assert.equal(r.status, 403);
  // So is a write with no origin at all, and a form-style post.
  r = await fetch(`${base}/api/docs/roles/acme-vp`, { method: "DELETE" });
  assert.equal(r.status, 403);
  // Unknown collections and odd IDs are refused.
  r = await fetch(`${base}/api/docs/secrets/x`, { method: "PUT", headers: json, body: "{}" });
  assert.equal(r.status, 400);
  r = await fetch(`${base}/api/docs/roles/..%2F..%2Fetc`, { method: "PUT", headers: json, body: "{}" });
  assert.equal(r.status, 404);
  // Updating something that does not exist fails cleanly.
  r = await fetch(`${base}/api/docs/roles/nope`, { method: "PATCH", headers: json, body: "{}" });
  assert.equal(r.status, 404);
  // Files outside the public folder cannot be fetched.
  r = await fetch(`${base}/..%2Fpackage.json`);
  assert.equal(r.status, 404);
  r = await fetch(`${base}/`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-security-policy"), /default-src 'none'/);

  r = await fetch(`${base}/api/docs/roles/acme-vp`, { method: "DELETE", headers: { Origin: base } });
  assert.equal(r.status, 200);
  assert.equal(store.get("roles", "acme-vp"), null);

});

test("server ignores requests addressed to another host name", async () => {
  const store = openStore(":memory:");
  const server = createApp({ store, allowedHosts: new Set(["localhost:1"]) });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const r = await fetch(`http://127.0.0.1:${server.address().port}/api/all`);
  assert.equal(r.status, 403);
  server.closeAllConnections();
  await new Promise((ok) => server.close(ok));
  store.close();
});

test("import skips what is already there, and backup round-trips", () => {
  const dir = mkdtempSync(join(tmpdir(), "jst-"));
  try {
    mkdirSync(join(dir, "in", "roles"), { recursive: true });
    mkdirSync(join(dir, "in", "settings"), { recursive: true });
    writeFileSync(join(dir, "in", "roles", "acme-vp.json"), '{"company":"Acme","role":"VP","status":"Closed"}');
    writeFileSync(join(dir, "in", "roles", "Bad Name.json"), "{}");
    writeFileSync(join(dir, "in", "settings", "profile.json"), '{"facts":"f"}');

    const s = openStore(":memory:");
    let out = importFolder(s, join(dir, "in"));
    assert.equal(out.report.roles.added, 1);
    assert.equal(out.problems.length, 1);
    assert.equal(s.get("roles", "acme-vp").status, "Withdrew");

    s.update("roles", "acme-vp", { notes: "edited in the app" });
    out = importFolder(s, join(dir, "in"));
    assert.equal(out.report.roles.skipped, 1);
    assert.equal(s.get("roles", "acme-vp").notes, "edited in the app");

    assert.equal(backupTo(s, join(dir, "out")), 2);
    assert.equal(JSON.parse(readFileSync(join(dir, "out", "roles", "acme-vp.json"), "utf8")).notes, "edited in the app");
    s.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("daily backup runs once a day and keeps only the newest ones", () => {
  const dir = mkdtempSync(join(tmpdir(), "jst-"));
  try {
    const s = openStore(":memory:");
    assert.equal(autoBackup(s, dir), null); // empty database: nothing to save
    s.set("roles", "acme-vp", { company: "Acme", role: "VP" });
    for (const day of ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04"]) assert.ok(autoBackup(s, dir, 3, day));
    assert.equal(autoBackup(s, dir, 3, "2026-01-04"), null); // already done today
    assert.deepEqual(readdirSync(join(dir, "auto")).sort(), ["2026-01-02", "2026-01-03", "2026-01-04"]);
    s.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("authenticator codes match the published standard", () => {
  // Test values from RFC 6238 (SHA-1, shortened to 6 digits).
  const secret = Buffer.from("12345678901234567890");
  assert.equal(totpCode(secret, totpStep(59 * 1000)), "287082");
  assert.equal(totpCode(secret, totpStep(1111111109 * 1000)), "081804");
  assert.equal(totpCode(secret, totpStep(2000000000 * 1000)), "279037");
  assert.deepEqual(base32Decode(base32Encode(secret)), secret);
});

test("sign-in: password, code, no code reuse, lockout", () => {
  const s = openStore(":memory:");
  const auth = createAuth(s);
  assert.equal(auth.configured(), false);
  const pw = "made-up test passphrase";
  const hash = hashPassword(pw);
  assert.equal(verifyPassword(pw, hash), true);
  assert.equal(verifyPassword("wrong", hash), false);
  assert.ok(!hash.includes(pw));
  s.authSet("password", hash);
  const secret = newTotpSecret();
  s.authSet("totp_secret", secret);
  const now = 1800000000000, code = (t) => totpCode(base32Decode(secret), totpStep(t));

  assert.equal(auth.login(pw, "000000", now).ok, code(now) === "000000");
  assert.equal(auth.login("wrong", code(now), now).ok, false);
  const ok = auth.login(pw, code(now), now);
  assert.equal(ok.ok, true);
  assert.equal(auth.check(ok.token, now), true);
  assert.equal(auth.check("not-a-token", now), false);
  assert.equal(auth.check(ok.token, now + 31 * 86400000), false); // expires after 30 days
  assert.equal(auth.login(pw, code(now), now).ok, false); // same code cannot be used twice
  auth.logout(ok.token);
  assert.equal(auth.check(ok.token, now), false);

  // After repeated wrong tries even the right answer has to wait.
  const later = now + 120000;
  for (let i = 0; i < 6; i++) auth.login("wrong", "123456", later);
  const locked = auth.login(pw, code(later), later);
  assert.equal(locked.reason, "locked");
  assert.ok(locked.retryAfter > 0);
  assert.equal(auth.login(pw, code(later + 16 * 60000), later + 16 * 60000).ok, true);
  s.close();
});

test("server: nothing is readable while signed out", async (t) => {
  const store = openStore(":memory:");
  store.authSet("password", hashPassword("made-up test passphrase"));
  store.set("roles", "acme-vp", { company: "Acme", role: "VP" });
  const allowedHosts = new Set();
  const server = createApp({ store, allowedHosts });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const host = `127.0.0.1:${server.address().port}`, base = `http://${host}`;
  allowedHosts.add(host);
  t.after(() => { server.closeAllConnections(); server.close(); store.close(); });
  const json = { "Content-Type": "application/json", Origin: base };

  for (const p of ["/api/all", "/api/docs/roles/acme-vp", "/api/events", "/api/counts"]) assert.equal((await fetch(base + p)).status, 401, p);
  for (const p of ["/", "/app.js", "/store.js", "/logos/anthropic.png"]) {
    const body = await (await fetch(base + p)).text();
    assert.match(body, /<title>Sign in<\/title>/, p);
    assert.doesNotMatch(body, /job|tracker|pipeline|interview/i, p);
  }
  let r = await fetch(base + "/api/docs/roles/acme-vp", { method: "PUT", headers: json, body: "{}" });
  assert.equal(r.status, 401);
  r = await fetch(base + "/api/login", { method: "POST", headers: json, body: '{"password":"nope"}' });
  assert.equal(r.status, 401);
  // Another website cannot sign in on your behalf.
  r = await fetch(base + "/api/login", { method: "POST", headers: { ...json, Origin: "https://evil.example" }, body: '{"password":"made-up test passphrase"}' });
  assert.equal(r.status, 403);

  r = await fetch(base + "/api/login", { method: "POST", headers: json, body: '{"password":"made-up test passphrase"}' });
  assert.equal(r.status, 200);
  const setCookie = r.headers.get("set-cookie");
  assert.match(setCookie, /HttpOnly; SameSite=Strict/);
  const cookie = setCookie.split(";")[0];
  r = await fetch(base + "/api/all", { headers: { cookie } });
  assert.equal((await r.json()).roles["acme-vp"].company, "Acme");
  assert.match(await (await fetch(base + "/", { headers: { cookie } })).text(), /<title>Harbor<\/title>/);

  r = await fetch(base + "/api/logout", { method: "POST", headers: { ...json, cookie }, body: "{}" });
  assert.equal(r.status, 200);
  assert.equal((await fetch(base + "/api/all", { headers: { cookie } })).status, 401);
});

test("server: a hosted app with no password serves nothing", async (t) => {
  const store = openStore(":memory:");
  store.set("roles", "acme-vp", { company: "Acme", role: "VP" });
  const allowedHosts = new Set();
  const server = createApp({ store, allowedHosts, secure: true, locked: true });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const host = `127.0.0.1:${server.address().port}`;
  allowedHosts.add(host);
  t.after(() => { server.closeAllConnections(); server.close(); store.close(); });
  for (const p of ["/", "/api/all", "/api/session", "/app.js", "/login.html"]) assert.equal((await fetch("http://" + host + p)).status, 503, p);
  const r = await fetch("http://" + host + "/api/login", { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://" + host }, body: "{}" });
  assert.equal(r.status, 503);
});

test("jobs: region, function and role-type matching", () => {
  assert.equal(hasTerm("Talent Partner", "partner"), true);
  assert.equal(hasTerm("Partnerships Lead", "partner"), false);
  assert.deepEqual(regionsOf("San Francisco, CA"), ["us"]);
  assert.deepEqual(regionsOf("London / New York"), ["us", "europe"]);
  assert.deepEqual(regionsOf("Remote"), ["remote"]);
  assert.deepEqual(regionsOf("Singapore"), ["other"]);
  assert.equal(functionOf("VP, Strategic Partnerships", ""), "Partnerships");
  assert.equal(functionOf("Enterprise Account Executive", ""), "Sales");
  assert.equal(functionOf("Staff Software Engineer", ""), "Engineering");
  assert.equal(workplaceOf("OnSite", "", false), "Onsite");
  assert.equal(workplaceOf("", "Remote - US", false), "Remote");
  const m = (title, location) => matchType({ title, regions: regionsOf(location) }, DEFAULT_SEARCH);
  assert.equal(m("VP, Strategic Partnerships", "New York"), "Partnerships leadership");
  assert.equal(m("Regional Sales Director - Enterprise West", "Remote - US"), "Regional sales leadership");
  assert.equal(m("Enterprise Account Executive", "London"), "Senior individual seller");
  assert.equal(m("General Manager, US", "United States"), "General manager");
  assert.equal(m("Talent Partner", "New York"), "");
  assert.equal(m("Partner Engineer", "San Francisco, CA"), "");
  assert.equal(m("Sales Development Representative", "Austin, TX"), "");
  assert.equal(m("VP, Strategic Partnerships", "Singapore"), "");
  assert.equal(m("Partnerships Intern", "New York"), "");
});

test("jobs: scan reads boards, finds new and closed roles, and queues one", async () => {
  const store = openStore(":memory:");
  store.set("settings", "directory", { companies: [{ name: "Acme AI", homepage: "https://acme.example" }, { name: "Nowhere Inc", homepage: "" }] });
  let board = { jobs: [
    { id: "1", title: "VP, Strategic Partnerships", location: "New York", workplaceType: "Hybrid", publishedAt: "2026-11-10T00:00:00Z", jobUrl: "https://jobs.ashbyhq.com/acme-ai/1" },
    { id: "2", title: "Software Engineer", location: "Berlin", isRemote: true, jobUrl: "https://jobs.ashbyhq.com/acme-ai/2" },
    { id: "3", title: "Hidden", location: "Paris", isListed: false },
  ] };
  const get = async (url) => {
    if (url.startsWith("https://api.ashbyhq.com/posting-api/job-board/acme-ai")) return board;
    throw Object.assign(new Error("HTTP 404"), { status: 404 });
  };
  const getText = async () => '<a href="https://jobs.ashbyhq.com/acme-ai">Careers</a>';
  assert.equal((await readBoard("ashby", "acme-ai", get)).jobs.length, 2);
  assert.deepEqual(await findBoard({ name: "Acme AI", homepage: "https://acme.example" }, get, getText), { kind: "ashby", token: "acme-ai", verified: true });

  const jobs = createJobs(store), seen = [];
  const scanner = createScanner({ store, jobs, get, getText, seedFile: null, onDoc: (c, id) => seen.push(c + "/" + id) });
  await scanner.run();
  let s = store.get("settings", "scan");
  assert.equal(s.ok, true);
  assert.equal(s.newJobs, 2);
  assert.equal(s.newMatches, 1);
  assert.deepEqual(s.boardsMissing, ["Nowhere Inc"]);
  assert.ok(seen.includes("settings/scan"));
  assert.equal(jobs.search({ tab: "all" }).total, 2);
  assert.equal(jobs.search({ tab: "matches" }).jobs[0].title, "VP, Strategic Partnerships");
  assert.equal(jobs.search({ tab: "sales" }).total, 1);
  assert.equal(jobs.search({ tab: "all", region: "europe" }).jobs[0].title, "Software Engineer");
  assert.equal(jobs.search({ tab: "all", workplace: "Remote" }).total, 1);
  assert.equal(jobs.search({ tab: "all", q: "engineer" }).total, 1);
  assert.equal(jobs.search({ tab: "all", q: "x'; DROP TABLE jobs; --" }).total, 0);

  // Add to queue creates one role, ready to apply, and never a duplicate.
  const id = jobs.search({ tab: "matches" }).jobs[0].id;
  const out = jobs.track(id);
  assert.equal(out.created, true);
  assert.equal(store.get("roles", "acme-ai-vp-strategic-partnerships").status, "Approved");
  assert.equal(jobs.track(id).created, false);
  assert.equal(jobs.search({ tab: "matches" }).total, 0);

  // Next day: one role closed, one new. Tracked roles are left alone.
  board = { jobs: [board.jobs[1], { id: "4", title: "Head of Sales, EMEA", location: "London", jobUrl: "https://jobs.ashbyhq.com/acme-ai/4" }] };
  await scanner.run();
  s = store.get("settings", "scan");
  assert.equal(s.newJobs, 1);
  assert.equal(s.openJobs, 2);
  assert.equal(store.get("roles", "acme-ai-vp-strategic-partnerships").status, "Approved");
  assert.equal(jobs.search({ tab: "matches" }).jobs[0].match, "Regional sales leadership");

  // Turning a role type off updates matches at once.
  const cfg = JSON.parse(JSON.stringify(DEFAULT_SEARCH));
  cfg.types.forEach((t) => (t.on = false));
  jobs.rematch(cfg);
  assert.equal(jobs.search({ tab: "matches" }).total, 0);
  store.close();
});

test("server: jobs need sign-in too", async (t) => {
  const store = openStore(":memory:");
  store.authSet("password", hashPassword("made-up test passphrase"));
  const allowedHosts = new Set();
  const server = createApp({ store, allowedHosts });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const host = `127.0.0.1:${server.address().port}`, base = `http://${host}`;
  allowedHosts.add(host);
  t.after(() => { server.closeAllConnections(); server.close(); store.close(); });
  const json = { "Content-Type": "application/json", Origin: base };
  assert.equal((await fetch(base + "/api/jobs")).status, 401);
  assert.equal((await fetch(base + "/api/boards")).status, 401);
  assert.equal((await fetch(base + "/api/scan", { method: "POST", headers: json, body: "{}" })).status, 401);
  assert.equal((await fetch(base + "/api/jobs/track", { method: "POST", headers: json, body: '{"id":"x"}' })).status, 401);
});

test("jobs: discovered boards are added once, named, and dropped when gone", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jst-"));
  try {
    const seedFile = join(dir, "seed.json");
    writeFileSync(seedFile, JSON.stringify({ boards: { greenhouse: ["globex", "deadco"], ashby: ["acme-ai"], lever: ["initech"] } }));
    const store = openStore(":memory:");
    store.set("settings", "directory", { companies: [{ name: "Acme AI", homepage: "" }] });
    const get = async (url) => {
      if (url.includes("job-board/acme-ai")) return { jobs: [{ id: "1", title: "Account Executive", location: "Chicago, IL" }] };
      if (url.includes("/boards/globex/jobs")) return { jobs: [{ id: 7, title: "Head of Sales", company_name: "Globex Corporation", location: { name: "London" }, absolute_url: "https://boards.greenhouse.io/globex/jobs/7" }, { id: 8, title: "Sales Lead", company_name: "Globex Corporation", location: { name: "Tokyo" } }] };
      if (url.includes("lever.co/v0/postings/initech")) throw Object.assign(new Error("HTTP 500"), { status: 500 });
      throw Object.assign(new Error("HTTP 404"), { status: 404 });
    };
    const jobs = createJobs(store);
    const scanner = createScanner({ store, jobs, get, getText: async () => "", seedFile });
    assert.equal(prettyName("black-forest-labs"), "Black Forest Labs");
    await scanner.run();
    const s = store.get("settings", "scan");
    assert.equal(s.ok, true);
    assert.equal(s.openJobs, 2); // the Tokyo role is outside the user's regions and is not stored
    assert.equal(s.failedCount, 2); // the Lever error, and Amazon, which this test does not serve
    assert.equal(jobs.board("amazon").status, "ok"); // never dropped, only retried
    assert.equal(jobs.board("globex").name, "Globex Corporation");
    assert.equal(jobs.board("deadco").status, "gone");
    assert.equal(jobs.board("initech").status, "ok"); // a temporary error is retried tomorrow
    assert.equal(jobs.boards().filter((b) => b.token === "acme-ai").length, 1); // not added twice
    assert.equal(jobs.search({ tab: "all", company: "globex" }).jobs[0].company, "Globex Corporation");
    assert.deepEqual(jobs.boardSummary(), { reading: 4, discovered: 3, gone: 1, missing: [] });
    await scanner.run();
    assert.equal(store.get("settings", "scan").newJobs, 0);
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("recommendations: off without a key, scores matches with one, never invents", async () => {
  const store = openStore(":memory:");
  const jobs = createJobs(store);
  jobs.saveBoard("Acme AI", { kind: "ashby", token: "acme-ai", verified: true });
  jobs.saveBoardJobs(jobs.board("acme-ai"), [
    { jobId: "1", title: "VP, Strategic Partnerships", location: "New York", descriptionPlain: "x", descr: "Lead the partner org." },
    { jobId: "2", title: "Head of Sales, EMEA", location: "London", descr: "" },
    { jobId: "3", title: "Software Engineer", location: "Berlin", descr: "Not a match, so not stored." },
  ]);
  // No key: nothing runs and nothing is sent.
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  const off = createRecommender({ store, jobs });
  assert.equal(off.enabled(), false);
  assert.equal(await off.run(), false);
  assert.equal(store.get("settings", "recs").enabled, false);
  if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;

  // A stand-in for the Anthropic client that records what it was sent.
  const sent = [];
  const client = { beta: { messages: { create: async (req) => {
    sent.push(req);
    const n = req.messages[0].content.split("\n").filter((l) => /^\d+\. /.test(l)).length;
    return { stop_reason: "end_turn", usage: { input_tokens: 100, output_tokens: 20 }, content: [{ type: "thinking", thinking: "" }, { type: "text", text: JSON.stringify({ results: Array.from({ length: n }, (_, i) => ({ n: i + 1, score: i === 0 ? 91 : 140, reason: "Leads partnerships today — a direct fit; strong." })).concat([{ n: 99, score: 50, reason: "no such role" }]) }) }] };
  } } } };
  const on = createRecommender({ store, jobs, client, model: "claude-opus-5-5" });
  assert.equal(await on.run(), false); // no facts yet, so nothing is sent
  assert.equal(sent.length, 0);
  store.set("settings", "profile", { facts: "VP of Sales and Partnerships. Based in Chicago." });
  assert.equal(await on.run(), true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].model, "claude-opus-5-5");
  assert.match(sent[0].system[0].text, /MY FACTS:\nVP of Sales and Partnerships/);
  assert.match(sent[0].messages[0].content, /Lead the partner org/);
  assert.doesNotMatch(sent[0].messages[0].content, /Software Engineer/); // only matches are sent
  const rows = jobs.search({ tab: "matches" }).jobs;
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.rec === 91 || r.rec === 100)); // scores are clamped to 0-100
  assert.ok(rows.every((r) => !/[—;]/.test(r.rec_reason)));
  assert.equal(jobs.search({ tab: "matches", rec: true }).total, 2);
  const s = store.get("settings", "recs");
  assert.equal(s.scored, 2);
  assert.equal(s.waiting, 0);
  assert.equal(s.tokensIn, 100);
  assert.equal(await on.run(), false); // nothing left to score, so nothing more is sent
  assert.equal(sent.length, 1);
  // A refusal or cut-off reply is skipped without crashing.
  const none = await scoreBatch({ beta: { messages: { create: async () => ({ stop_reason: "refusal", content: [], usage: {} }) } } }, "f", [{ id: "x", title: "t", company: "c" }]);
  assert.deepEqual(none.results, []);
  store.close();
});

test("recommendations: Haiku uses the plain request, larger models add the fallback", async () => {
  const calls = [];
  const reply = { stop_reason: "end_turn", usage: {}, content: [{ type: "text", text: '{"results":[{"n":1,"score":80,"reason":"Fits."}]}' }] };
  const client = { messages: { create: async (r) => (calls.push(["plain", r]), reply) }, beta: { messages: { create: async (r) => (calls.push(["beta", r]), reply) } } };
  const job = [{ id: "a", title: "VP Sales", company: "Acme" }];
  assert.equal((await scoreBatch(client, "facts", job, "claude-haiku-5-5")).results[0].score, 80);
  await scoreBatch(client, "facts", job, "claude-opus-5-5");
  assert.equal(calls[0][0], "plain");
  assert.equal(calls[0][1].fallbacks, undefined);
  assert.equal(calls[0][1].model, "claude-haiku-5-5");
  assert.equal(calls[1][0], "beta");
  assert.equal(calls[1][1].fallbacks, "default");
});

test("map: places are worked out and counted per state and country", async () => {
  const { placesOf } = await import("../server/match.js");
  assert.deepEqual(placesOf("San Francisco, CA"), ["US-CA"]);
  assert.deepEqual(placesOf("Remote - United States"), ["US"]);
  assert.deepEqual(placesOf("New York / London").sort(), ["GB", "US-NY"]);
  assert.deepEqual(placesOf("Chicago, IL or Austin, TX").sort(), ["US-IL", "US-TX"]);
  assert.deepEqual(placesOf("Washington, DC"), ["US-DC"]);
  assert.deepEqual(placesOf("Remote, EMEA"), ["EU"]);
  assert.deepEqual(placesOf("Munich, Germany"), ["DE"]);
  assert.deepEqual(placesOf("Singapore"), []);
  const store = openStore(":memory:");
  const jobs = createJobs(store);
  jobs.saveBoard("Acme AI", { kind: "ashby", token: "acme-ai", verified: true });
  jobs.saveBoard("Globex", { kind: "ashby", token: "globex", verified: true });
  jobs.saveBoardJobs(jobs.board("acme-ai"), [{ jobId: "1", title: "VP, Strategic Partnerships", location: "San Francisco, CA" }, { jobId: "2", title: "Software Engineer", location: "San Francisco / London" }]);
  jobs.saveBoardJobs(jobs.board("globex"), [{ jobId: "1", title: "Head of Sales", location: "London" }]);
  const m = jobs.mapCounts({ tab: "all" });
  assert.deepEqual(m["US-CA"], { roles: 2, matches: 1, recommended: 0, companies: 1 });
  assert.deepEqual(m.GB, { roles: 2, matches: 1, recommended: 0, companies: 2 });
  assert.equal(jobs.mapCounts({ tab: "sales" }).GB.roles, 1);
  assert.equal(jobs.search({ tab: "all", place: "GB" }).total, 2);
  assert.equal(jobs.search({ tab: "all", place: "US-CA", func: "Engineering" }).total, 1);
  assert.equal(jobs.search({ tab: "all", place: "x'; DROP" }).total, 3); // an odd place code is ignored
  assert.equal(jobs.search({ tab: "all", sort: "company" }).jobs[0].company, "Acme AI");
  store.close();
});

test("jobs: Amazon and AWS roles are read through Amazon's own search", async () => {
  const store = openStore(":memory:");
  const urls = [];
  const get = async (url) => {
    if (!url.startsWith("https://www.amazon.jobs/en/search.json")) throw Object.assign(new Error("HTTP 404"), { status: 404 });
    urls.push(url);
    if (!url.includes("base_query=sales&")) return { jobs: [] };
    return { jobs: [
      { id_icims: "1", title: "Head of Partner Sales, AWS", business_category: "aws", normalized_location: "Seattle, Washington, USA", posted_date: "November 13, 2026", job_path: "/en/jobs/1/x", description_short: "Lead  partner sales." },
      { id_icims: "2", title: "Sales Intern", is_intern: true, normalized_location: "Austin, Texas, USA" },
      { id_icims: "3", title: "Regional Sales Director", business_category: "no-business-category", normalized_location: "London, England, GBR", posted_date: "November 10, 2026", job_path: "/en/jobs/3/y" },
    ] };
  };
  const jobs = createJobs(store);
  const scanner = createScanner({ store, jobs, get, getText: async () => "", seedFile: null });
  await scanner.run();
  assert.equal(store.get("settings", "scan").ok, true);
  const rows = jobs.search({ tab: "all", company: "amazon", sort: "company" }).jobs;
  assert.deepEqual(rows.map((r) => r.company), ["Amazon", "Amazon Web Services"]);
  assert.equal(rows[1].url, "https://www.amazon.jobs/en/jobs/1/x");
  assert.equal(rows[1].posted, "2026-11-13");
  assert.equal(jobs.search({ tab: "all", place: "US-WA" }).total, 1);
  assert.equal(jobs.search({ tab: "matches" }).total, 2);
  assert.ok(urls.length >= 8); // one search per term
  store.close();
});

test("watch list: a starting list is created once and never overwritten", async () => {
  const { DEFAULT_WATCH } = await import("../server/scanner.js");
  const store = openStore(":memory:");
  createScanner({ store, jobs: createJobs(store), seedFile: null });
  const w = store.get("settings", "watch");
  assert.ok(w.companies.length >= 10);
  assert.ok(w.companies.every((c) => c.name && /^https:\/\//.test(c.url)));
  assert.ok(w.companies.some((c) => c.name === "Google"));
  store.set("settings", "watch", { companies: [{ name: "Only Me", url: "https://example.com", checked: "2026-11-16" }] });
  createScanner({ store, jobs: createJobs(store), seedFile: null });
  assert.equal(store.get("settings", "watch").companies.length, 1);
  assert.equal(DEFAULT_WATCH.companies[0].checked, "");
  store.close();
});

test("filters: seniority, pay, company size, fit score, excluded words, sales vs partnerships", async () => {
  const { levelOf, payOf } = await import("../server/match.js");
  assert.equal(levelOf("Chief Revenue Officer"), "C-level");
  assert.equal(levelOf("Vice President, Sales"), "VP");
  assert.equal(levelOf("RVP, Enterprise West"), "VP");
  assert.equal(levelOf("Head of Partnerships"), "Head");
  assert.equal(levelOf("Senior Director, Alliances"), "Director");
  assert.equal(levelOf("Sales Manager, Mid-Market"), "Manager");
  assert.equal(levelOf("Strategic Account Manager"), "Individual");
  assert.equal(levelOf("Enterprise Account Executive"), "Individual");
  assert.equal(payOf("$182K - $334K"), 182000);
  assert.equal(payOf("$160,000 – $220,000 USD"), 160000);
  assert.equal(payOf("£82–111k"), 82000);
  assert.equal(payOf("$45/hour"), 0);
  assert.equal(payOf(""), 0);
  const store = openStore(":memory:");
  const jobs = createJobs(store);
  jobs.saveBoard("Tiny Co", { kind: "ashby", token: "tiny", verified: true });
  jobs.saveBoard("Big Co", { kind: "ashby", token: "big", verified: true });
  jobs.saveBoardJobs(jobs.board("tiny-co"), [
    { jobId: "1", title: "VP, Strategic Partnerships", location: "New York", comp: "$250K - $300K" },
    { jobId: "2", title: "Enterprise Account Executive, Federal", location: "Austin, TX" },
  ]);
  jobs.saveBoardJobs(jobs.board("big-co"), Array.from({ length: 12 }, (_, i) => ({ jobId: String(i), title: i ? "Sales Manager " + i : "Director of Sales", location: "Chicago, IL", comp: i ? "" : "$150K" })));
  const n = (p) => jobs.search({ tab: "all", ...p }).total;
  assert.equal(n({}), 14);
  assert.equal(n({ level: "VP" }), 1);
  assert.equal(n({ level: "VP,Director" }), 2);
  assert.equal(n({ level: "x'; DROP" }), 14);
  assert.equal(n({ size: "small" }), 2);
  assert.equal(n({ size: "medium" }), 12);
  assert.equal(n({ paid: true }), 2);
  assert.equal(n({ minpay: 200000 }), 1);
  assert.equal(n({ not: "federal, manager" }), 2);
  assert.equal(jobs.search({ tab: "sales", sub: "Partnerships" }).total, 1);
  assert.equal(jobs.search({ tab: "sales", sub: "Sales" }).total, 13);
  jobs.saveScores([{ id: "ashby:tiny:1", score: 88, reason: "r" }, { id: "ashby:big:0", score: 62, reason: "r" }]);
  assert.equal(n({ minrec: 85 }), 1);
  assert.equal(n({ minrec: 60 }), 2);
  assert.equal(jobs.search({ tab: "all", sort: "small" }).jobs[0].company, "Tiny Co");
  assert.equal(jobs.search({ tab: "all", sort: "big" }).jobs[0].company, "Big Co");
  assert.equal(jobs.search({ tab: "all", sort: "pay" }).jobs[0].title, "VP, Strategic Partnerships");
  assert.equal(jobs.search({ tab: "all", sort: "big" }).jobs[0].size, 12);
  store.close();
});

test("industries: companies are labelled, filtered, and hidden industries stay hidden", async () => {
  const { createIndustries, labelBatch, INDUSTRIES } = await import("../server/industry.js");
  const store = openStore(":memory:");
  const jobs = createJobs(store);
  jobs.saveBoard("Junk Haulers", { kind: "ashby", token: "junk", verified: true });
  jobs.saveBoard("Acme AI", { kind: "ashby", token: "acme-ai", verified: true });
  jobs.saveBoardJobs(jobs.board("junk-haulers"), [{ jobId: "1", title: "Franchise Sales Director", location: "Chicago, IL" }, { jobId: "2", title: "Truck Team Member", location: "Austin, TX" }]);
  jobs.saveBoardJobs(jobs.board("acme-ai"), [{ jobId: "1", title: "VP, Sales", location: "New York" }]);
  const sent = [];
  const client = { messages: { create: async (req) => {
    sent.push(req);
    const lines = req.messages[0].content.split("\n").filter((l) => /^\d+\. /.test(l));
    return { stop_reason: "end_turn", usage: {}, content: [{ type: "text", text: JSON.stringify({ results: lines.map((l, i) => ({ n: i + 1, industry: /Junk/.test(l) ? "Home & Local Services" : /Acme/.test(l) ? "Software & AI" : "Made Up" })) }) }] };
  } } };
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  assert.equal(await createIndustries({ store, jobs }).run(), false); // no key: nothing is sent
  if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;
  const ind = createIndustries({ store, jobs, client });
  assert.equal(await ind.run(), true);
  assert.equal(sent.length, 1);
  assert.match(sent[0].messages[0].content, /Junk Haulers \| open roles include: .*Truck Team Member/);
  assert.doesNotMatch(JSON.stringify(sent[0]), /MY FACTS/); // nothing about the user is sent
  assert.equal(jobs.board("junk-haulers").industry, "Home & Local Services");
  assert.deepEqual(store.get("settings", "industries").by, { "Home & Local Services": 1, "Software & AI": 1 });
  assert.equal(await ind.run(), false); // already labelled: nothing more is sent
  const n = (p) => jobs.search({ tab: "all", ...p }).total;
  assert.equal(n({}), 3);
  assert.equal(n({ industry: "Software & AI" }), 1);
  assert.equal(jobs.search({ tab: "all", industry: "Home & Local Services" }).jobs[0].industry, "Home & Local Services");
  store.set("settings", "search", { ...DEFAULT_SEARCH, hideIndustries: ["Home & Local Services"] });
  assert.equal(n({}), 1);
  assert.equal(Object.keys(jobs.mapCounts({ tab: "all" })).join(), "US-NY");
  // A label outside the list becomes Other.
  const odd = await labelBatch({ messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: '{"results":[{"n":1,"industry":"Space Mining"}]}' }] }) } }, [{ slug: "x", name: "X", titles: [] }]);
  assert.deepEqual(odd.results, [{ slug: "x", industry: "Other" }]);
  assert.ok(INDUSTRIES.includes("Home & Local Services"));
  store.close();
});

test("job details: posting HTML becomes safe text blocks", async () => {
  const { htmlToBlocks, readJobDetail } = await import("../server/boards.js");
  const blocks = htmlToBlocks('<h2>About the role</h2><p>Lead our <b>partner</b> team &amp; grow revenue.</p><ul><li>Own the number</li><li>Hire 5 people</li></ul><script>alert(1)</script><p>Requirements:</p><p>- 10 years</p>');
  assert.deepEqual(blocks.map((b) => b.t), ["h", "p", "li", "li", "h", "li"]);
  assert.equal(blocks[1].x, "Lead our partner team & grow revenue.");
  assert.ok(!JSON.stringify(blocks).includes("<"));
  assert.ok(!JSON.stringify(blocks).includes("alert"));
  // Greenhouse sends its HTML escaped.
  const gh = await readJobDetail("greenhouse", "acme", "7", async (url) => { assert.match(url, /boards\/acme\/jobs\/7$/); return { content: "&lt;p&gt;Sell things.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Close deals&lt;/li&gt;&lt;/ul&gt;" }; });
  assert.deepEqual(gh, [{ t: "p", x: "Sell things." }, { t: "li", x: "Close deals" }]);
  const ash = await readJobDetail("ashby", "detail-test", "b", async () => ({ jobs: [{ id: "a", descriptionHtml: "<p>No</p>" }, { id: "b", descriptionHtml: "<p>Yes</p>" }] }));
  assert.deepEqual(ash, [{ t: "p", x: "Yes" }]);
  assert.deepEqual(await readJobDetail("amazon", "amazon", "1", async () => ({})), []);
  const amz = await readJobDetail("amazon", "amazon", "9", async () => ({ jobs: [{ id_icims: "9", description: "Sell cloud.", basic_qualifications: "- 5 years<br/>- A degree" }] }));
  assert.deepEqual(amz.map((b) => b.t + ":" + b.x), ["p:Sell cloud.", "h:Basic qualifications", "li:5 years", "li:A degree"]);
  assert.deepEqual(htmlToBlocks("<p><strong>Why you will love it</strong></p><p>Because.</p>").map((b) => b.t), ["h", "p"]);
});

test("filters: several choices at once, and job titles", () => {
  const store = openStore(":memory:");
  const jobs = createJobs(store);
  jobs.saveBoard("Acme AI", { kind: "ashby", token: "acme-ai", verified: true });
  jobs.saveBoardJobs(jobs.board("acme-ai"), [
    { jobId: "1", title: "VP, Strategic Partnerships", location: "New York", workplace: "Remote" },
    { jobId: "2", title: "Head of Alliances", location: "London", workplace: "Hybrid" },
    { jobId: "3", title: "Software Engineer", location: "Berlin", workplace: "Onsite" },
    { jobId: "4", title: "Regional Sales Director", location: "Chicago, IL", workplace: "Remote" },
  ]);
  const n = (p) => jobs.search({ tab: "all", ...p }).total;
  assert.equal(n({ workplace: "Remote|Hybrid" }), 3);
  assert.equal(n({ workplace: "Remote" }), 2);
  assert.equal(n({ region: "us|europe" }), 4);
  assert.equal(n({ region: "europe" }), 2);
  assert.equal(n({ func: "Partnerships|Engineering" }), 3);
  assert.equal(n({ type: "Partnerships leadership|Regional sales leadership" }), 3);
  assert.equal(n({ titles: "VP Partnerships|alliances|sales director" }), 3); // every word of a phrase must appear, in any order
  assert.equal(n({ titles: "partnerships|alliances" }), 2);
  assert.equal(n({ titles: "x' OR 1=1 --" }), 0);
  assert.equal(n({ workplace: "Remote", titles: "sales" }), 1);
  store.close();
});

test("logos: finds a site's icon and the company website, and refuses private addresses", async () => {
  const { iconLinks, websiteFrom, boardLogoFrom, publicUrl, imageType } = await import("../server/logos.js");
  assert.equal(imageType(Buffer.from("89504e470d0a1a0a", "hex")), "image/png");
  assert.equal(imageType(Buffer.from("<svg onload=alert(1)>")), ""); // not an image we accept
  assert.equal(imageType(Buffer.from("<html>")), "");
  assert.equal(boardLogoFrom("greenhouse", '<img src="https://recruiting.cdn.greenhouse.io/external_greenhouse_job_boards/logos/1/a.png?1" alt="Acme Logo" class=""/>'), "https://recruiting.cdn.greenhouse.io/external_greenhouse_job_boards/logos/1/a.png?1");
  const html = '<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="icon" sizes="32x32" href="/i32.png"><link rel="apple-touch-icon" sizes="180x180" href="https://cdn.example.com/touch.png"><link rel="stylesheet" href="/a.css">';
  assert.deepEqual(iconLinks(html, "https://acme.example/"), ["https://cdn.example.com/touch.png", "https://acme.example/i32.png"]);
  assert.equal(websiteFrom("ashby", '{"publicWebsite":"https://ramp.example"}'), "https://ramp.example");
  assert.equal(websiteFrom("ashby", '{"publicWebsite":"https://jobs.ashbyhq.com/x"}'), "");
  assert.equal(websiteFrom("lever", '<a class="main-header-logo" href="https://www.acme.example">'), "https://www.acme.example");
  assert.equal(boardLogoFrom("lever", '<img alt="Acme logo" src="https://logos.example/a.png">'), "https://logos.example/a.png");
  assert.equal(boardLogoFrom("ashby", '<meta property="og:image" content="https://app.ashbyhq.com/api/images/org-theme-social/x.png" />'), "");
  const dns = (ip) => async () => [{ address: ip }];
  assert.ok(await publicUrl("https://acme.example/x", dns("93.184.216.34")));
  assert.equal(await publicUrl("https://acme.example/x", dns("10.0.0.5")), null);
  assert.equal(await publicUrl("https://acme.example/x", dns("127.0.0.1")), null);
  assert.equal(await publicUrl("https://acme.example/x", dns("fdaa::3")), null);
  assert.equal(await publicUrl("http://acme.example/x", dns("93.184.216.34")), null);
  assert.equal(await publicUrl("https://localhost/x", dns("93.184.216.34")), null);
  assert.equal(await publicUrl("https://app.internal/x", dns("93.184.216.34")), null);
  assert.equal(await publicUrl("https://169.254.169.254/latest", dns("169.254.169.254")), null);
  assert.equal(await publicUrl("https://acme.example:8443/x", dns("93.184.216.34")), null);
});

test("role snapshot: written only from supplied text, and stored on the role", async () => {
  const { createSnapshots, writeSnapshot } = await import("../server/snapshot.js");
  const store = openStore(":memory:");
  const jobs = createJobs(store);
  jobs.saveBoard("Acme AI", { kind: "greenhouse", token: "acme", verified: true });
  jobs.saveBoardJobs(jobs.board("acme-ai"), [{ jobId: "7", title: "VP, Sales", location: "New York", workplace: "Hybrid", url: "https://boards.greenhouse.io/acme/jobs/7", posted: "2026-11-10" }]);
  const out = jobs.track("greenhouse:acme:7");
  assert.equal(store.get("roles", out.roleId).jobId, "greenhouse:acme:7");
  store.set("roles", "byhand-gm", { company: "By Hand Co", role: "GM", status: "Interviewing" });
  const sent = [];
  const client = { messages: { create: async (req) => { sent.push(req); return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ company: "Acme makes sales software — for banks; it is growing.", role: ["Lead the sales team", "Own the number", "x", "y", "z"] }) }] }; } } };
  const logos = { siteFor: async (s) => (s === "acme-ai" ? "https://acme.example" : ""), pageText: async () => "Acme. Sales software for banks." };
  const get = async () => ({ content: "&lt;p&gt;Lead our sales team.&lt;/p&gt;" });
  const snaps = createSnapshots({ store, jobs, logos, client, get });
  const doc = await snaps.build(out.roleId);
  const s = doc.snapshot;
  assert.equal(s.site, "https://acme.example");
  assert.equal(s.workplace, "Hybrid");
  assert.equal(s.level, "VP");
  assert.equal(s.listing, "https://boards.greenhouse.io/acme/jobs/7");
  assert.equal(s.ai, true);
  assert.ok(!/[—;]/.test(s.company));
  assert.equal(s.role.length, 4);
  assert.match(sent[0].messages[0].content, /Lead our sales team\./);
  assert.match(sent[0].messages[0].content, /Sales software for banks/);
  assert.match(sent[0].system, /ONLY the source text/);
  assert.doesNotMatch(JSON.stringify(sent[0]), /MY FACTS/);
  // No posting and no website: nothing is sent, so nothing can be made up.
  const none = await snaps.build("byhand-gm");
  assert.equal(sent.length, 1);
  assert.equal(none.snapshot.company, "");
  assert.equal(none.snapshot.ai, false);
  assert.equal(await snaps.build("no-such-role"), null);
  const bad = await writeSnapshot({ messages: { create: async () => ({ stop_reason: "refusal", content: [] }) } }, { company: "c", title: "t" });
  assert.deepEqual(bad, { company: "", role: [] });
  store.close();
});

test("not for me: hidden everywhere, restorable, and removing a tracked role keeps it gone", async (t) => {
  const store = openStore(":memory:");
  const allowedHosts = new Set();
  const server = createApp({ store, allowedHosts, noFetch: true });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const host = `127.0.0.1:${server.address().port}`, base = `http://${host}`;
  allowedHosts.add(host);
  t.after(() => { server.closeAllConnections(); server.close(); store.close(); });
  const json = { "Content-Type": "application/json", Origin: base };
  const jobs = createJobs(store);
  jobs.saveBoard("Acme AI", { kind: "ashby", token: "acme-ai", verified: true });
  jobs.saveBoardJobs(jobs.board("acme-ai"), [{ jobId: "1", title: "VP, Strategic Partnerships", location: "New York" }, { jobId: "2", title: "Head of Sales", location: "London" }, { jobId: "3", title: "Software Engineer", location: "Berlin" }]);
  const total = async (q) => (await (await fetch(base + "/api/jobs?" + q)).json()).total;
  const post = (path, body) => fetch(base + path, { method: "POST", headers: json, body: JSON.stringify(body) });
  assert.equal(await total("tab=all"), 3);
  // Not for me hides a role in every view, not only in Matches.
  await post("/api/jobs/dismiss", { id: "ashby:acme-ai:3" });
  assert.equal(await total("tab=all"), 2);
  assert.equal(await total("tab=all&hidden=1"), 1);
  await post("/api/jobs/dismiss", { id: "ashby:acme-ai:3", undo: true });
  assert.equal(await total("tab=all"), 3);
  // Queue a role, then remove it from the tracker: it must not come back as a match or show as queued.
  const { roleId } = await (await post("/api/jobs/track", { id: "ashby:acme-ai:1" })).json();
  assert.equal(await total("tab=matches"), 1);
  const del = await fetch(base + "/api/docs/roles/" + roleId, { method: "DELETE", headers: { Origin: base } });
  assert.equal(del.status, 200);
  assert.equal(store.get("roles", roleId), null);
  assert.equal(await total("tab=matches"), 1);
  assert.equal(await total("tab=all"), 2);
  const hidden = await (await fetch(base + "/api/jobs?tab=all&hidden=1")).json();
  assert.deepEqual(hidden.jobs.map((x) => [x.title, x.tracked]), [["VP, Strategic Partnerships", 0]]);
});

test("resume: upload, keywords and tailoring keep the facts fixed and flag new numbers", async (t) => {
  const { createResumes, tailorResume, newNumbers, resumeText } = await import("../server/resume.js");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const dir = await mkdtemp(join(tmpdir(), "resume-test-"));
  const store = openStore(":memory:");
  t.after(async () => { store.close(); await rm(dir, { recursive: true, force: true }); });
  const master = {
    name: "Pat Example", contact: ["pat@example.com", "Chicago, IL"], summary: "Sales leader.",
    experience: [{ company: "Acme", title: "VP Sales", dates: "2022 - Present", location: "Chicago, IL", bullets: ["Grew revenue 200% to $50M ARR", "Hired 6 AEs"] }, { company: "Beta", title: "AE", dates: "2019 - 2022", location: "Miami, FL", bullets: ["Closed $5M"] }],
    education: [{ school: "State U", degree: "BA", dates: "2015" }], skills: ["Salesforce", "MEDDICC"], extra: [],
  };
  const seen = [];
  const reply = (o) => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(o) }], usage: { input_tokens: 10, output_tokens: 5 } });
  const client = { messages: { create: async (req) => {
    seen.push(req);
    const first = req.messages[0].content;
    if (Array.isArray(first)) return reply(master);
    if (req.system.startsWith("You compare")) return reply({ keywords: [{ term: "Salesforce", have: true }, { term: "Spanish speaking", have: false }, { term: "salesforce", have: true }] });
    // A model that misbehaves: changes a title, invents a number and a skill, and adds a bullet too many.
    return reply({ summary: "Sales leader; grew revenue 300%.", experience: [{ n: 1, company: "Globex", title: "CEO", bullets: ["Grew revenue 200% to $50M ARR", "Hired 6 AEs", "Managed 40 people"] }], skills: ["MEDDICC", "Python"], left_out: ["Spanish speaking"] });
  } } };
  const jobs = createJobs(store);
  jobs.saveBoard("Acme AI", { kind: "ashby", token: "acme-ai", verified: true });
  jobs.saveBoardJobs(jobs.board("acme-ai"), [{ jobId: "1", title: "Head of Sales", location: "New York", descr: "Lead the sales team. Salesforce required." }]);
  const docs = [];
  const resumes = createResumes({ store, jobs, dir, client, get: async () => { throw new Error("offline"); }, onDoc: (c, id, d) => docs.push([id, d.status]) });
  const settle = async (id) => { for (let i = 0; i < 50 && (store.get("resumes", id) || {}).status === "working"; i++) await new Promise((ok) => setTimeout(ok, 5)); return store.get("resumes", id); };

  assert.equal(resumes.master(), null);
  await resumes.upload("pat.pdf", Buffer.from("%PDF-1.4 test"));
  const m = await settle("master");
  assert.equal(m.status, "ready");
  assert.equal(m.experience.length, 2);
  assert.equal(m.fileName, "pat.pdf");
  assert.equal((await resumes.file()).toString(), "%PDF-1.4 test");
  assert.equal(seen[0].messages[0].content[0].type, "document");

  const kw = await resumes.keywords({ jobId: "ashby:acme-ai:1" });
  assert.deepEqual(kw.keywords, [{ term: "Salesforce", have: true }, { term: "Spanish speaking", have: false }]);
  assert.equal(await resumes.keywords({ jobId: "nope" }), null);

  store.set("settings", "profile", { facts: "I live in Chicago." });
  const started = await resumes.tailor({ jobId: "ashby:acme-ai:1", keywords: ["Salesforce"], instructions: "Lead with hiring." });
  const out = await settle(started.id);
  assert.equal(out.status, "ready");
  // Employer, title, dates and contact come from the master resume, whatever the model returned.
  assert.deepEqual([out.experience[0].company, out.experience[0].title, out.experience[0].dates], ["Acme", "VP Sales", "2022 - Present"]);
  assert.equal(out.name, "Pat Example");
  assert.equal(out.experience[0].bullets.length, 2); // never more bullets than the job had
  assert.deepEqual(out.experience[1].bullets, ["Closed $5M"]); // a job the model skipped keeps its bullets
  assert.deepEqual(out.skills, ["MEDDICC"]); // "Python" is nowhere in the resume or facts
  assert.deepEqual(out.check, ["300"]); // an invented figure is flagged
  assert.ok(!out.summary.includes(";"));
  assert.deepEqual(out.leftOut, ["Spanish speaking"]);
  assert.equal(out.jobId, "ashby:acme-ai:1");
  // Writing options reach the model as plain instructions, and a second run reuses the saved posting.
  assert.ok(seen[seen.length - 1].messages[0].content.includes("WRITING OPTIONS:"));
  assert.equal(out.posting.includes("Salesforce required"), true);
  const again = await resumes.tailor({ jobId: "ashby:acme-ai:1", keywords: [], allKeywords: ["Salesforce", "Spanish speaking"], options: { metrics: "heavy", bulletSummary: true, headline: true } });
  const out2 = await settle(again.id);
  assert.equal(out2.headline, "Head of Sales");
  assert.deepEqual(out2.allKeywords, ["Salesforce", "Spanish speaking"]);
  assert.ok(seen[seen.length - 1].messages[0].content.includes("Lead with numbers."));
  // The name and contact line are not sent when tailoring.
  const sent = JSON.stringify(seen[seen.length - 1]);
  assert.ok(!sent.includes("Pat Example") && !sent.includes("pat@example.com"));
  assert.ok(sent.includes("I live in Chicago."));
  assert.deepEqual(newNumbers({ summary: "Grew 200% to $50M", experience: [], skills: [] }, resumeText(master)), []);
  // The resume is the source of truth. A figure that is only in the extra facts is called out, not waved through.
  const older = await tailorResume({ messages: { create: async (req) => { seen.push(req); return reply({ summary: "Sales leader.", experience: [{ n: 1, bullets: ["Delivered 130% against a $9M quota", "Hired 6 AEs"] }], skills: [], left_out: [] }); } } }, { resume: master, facts: "Old note: $9M annual quota, 130% attainment.", posting: "x", company: "c", title: "t", keywords: [] });
  assert.deepEqual(older.check, []);
  assert.deepEqual(older.offResume.sort(), ["130", "9"]);
  assert.match(seen[seen.length - 1].system, /THE RESUME is the source of truth/);

  // Improve one section: the suggestion is capped at the bullets there are now, and new figures are flagged.
  client.messages.create = async (req) => { seen.push(req); return reply({ lines: ["Grew revenue 200% to $50M ARR; led 9 AEs", "Hired 6 AEs", "A third bullet"] }); };
  const imp = await resumes.improve({ id: started.id, kind: "exp", index: 0, text: "Grew revenue 200% to $50M ARR\nHired 6 AEs", instruction: "tighter" });
  assert.equal(imp.lines.length, 2);
  assert.ok(!imp.lines[0].includes(";"));
  assert.deepEqual(imp.check, ["9"]);
  assert.ok(seen[seen.length - 1].messages[0].content.includes("WHAT TO CHANGE:\ntighter"));
  assert.equal(await resumes.improve({ id: "nope", kind: "summary", text: "x" }), null);
  assert.equal((await resumes.improve({ id: started.id, kind: "summary", text: " " })).empty, true);
  assert.equal(store.get("resumes", started.id).experience[0].bullets.length, 2); // nothing is saved by a suggestion

  // A role with no posting anywhere needs the text pasted in.
  store.set("roles", "solo-gm", { company: "Solo", role: "GM", status: "Approved" });
  assert.equal((await resumes.tailor({ roleId: "solo-gm" })).empty, true);
  const pasted = await resumes.tailor({ roleId: "solo-gm", posting: "Run the business." });
  assert.equal((await settle(pasted.id)).roleId, "solo-gm");
  await assert.rejects(tailorResume({ messages: { create: async () => ({ stop_reason: "refusal", content: [] }) } }, { resume: master, facts: "", posting: "x", company: "c", title: "t", keywords: [] }));
});

test("resume: the routes need a key, a PDF and a saved resume", async (t) => {
  const store = openStore(":memory:");
  const allowedHosts = new Set();
  const server = createApp({ store, allowedHosts, noFetch: true });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const host = `127.0.0.1:${server.address().port}`, base = `http://${host}`;
  allowedHosts.add(host);
  t.after(() => { server.closeAllConnections(); server.close(); store.close(); });
  const post = (path, body) => fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify(body) });
  // No API key in the test environment: nothing is sent and the app says so.
  assert.equal((await post("/api/resume/upload", { name: "a.pdf", data: "JVBERi0=" })).status, 409);
  assert.equal((await post("/api/resume/tailor", { jobId: "x" })).status, 409);
  assert.equal((await fetch(base + "/api/resume/file")).status, 404);
  assert.ok("resumes" in (await (await fetch(base + "/api/all")).json()));
});

test("outreach: drafts use the facts, follow the writing rules and are never sent", async (t) => {
  const { createOutreach } = await import("../server/outreach.js");
  const store = openStore(":memory:");
  t.after(() => store.close());
  let sent = null;
  const client = { messages: { create: async (req) => { sent = req; return { stop_reason: "end_turn", usage: {}, content: [{ type: "text", text: JSON.stringify({ subject: "Head of Sales — intro", body: "Sam,\n\nI lead sales at Acme; we grew 200%.\n\nPat Example", linkedin: "Sam — I lead sales at Acme. Worth a short call?", message: "Sam, I lead sales at Acme. Open to a call?" }) }] }; } } };
  const out = createOutreach({ store, jobs: createJobs(store), client, get: async () => { throw new Error("offline"); } });
  store.set("roles", "globex-head-of-sales", { company: "Globex", role: "Head of Sales", status: "Approved", contacts: [{ name: "Sam Lee", title: "Recruiter" }, { name: "Ana Diaz", email: "ana@example.com" }] });
  assert.equal((await out.write({ id: "globex-head-of-sales" })).code, "no_facts");
  store.set("settings", "profile", { facts: "I lead sales at Acme.\nRevenue grew 200%." });
  store.set("resumes", "master", { name: "PAT EXAMPLE", experience: [{}] });
  assert.equal((await out.write({ id: "nope" })).code, "not_found");
  assert.equal((await out.write({ id: "globex-head-of-sales", kind: "Custom, use my instructions" })).code, "no_instructions");
  const { draft, kind } = await out.write({ id: "globex-head-of-sales", kind: "Cold outreach", to: "ana@example.com" });
  assert.equal(kind, "Cold outreach");
  const text = sent.messages[0].content;
  assert.ok(text.includes("RECIPIENT: Ana Diaz") && text.includes("Revenue grew 200%.") && text.includes("SENDER'S NAME: Pat Example"));
  // No em dashes or semicolons in anything written in the user's voice.
  assert.ok(!/[—;]/.test(draft.subject + draft.body + draft.linkedin + draft.message));
  assert.ok(draft.body.includes("\n") && draft.linkedin.length <= 300);
  // Writing one section returns only that section, so the others are left alone.
  assert.deepEqual(Object.keys((await out.write({ id: "globex-head-of-sales", only: "linkedin" })).draft), ["linkedin"]);
  assert.deepEqual(Object.keys((await out.write({ id: "globex-head-of-sales", only: "email" })).draft), ["subject", "body"]);
  assert.equal(sent.model, "claude-opus-4-6");
  await out.write({ id: "globex-head-of-sales", to: "name:Sam Lee" });
  assert.ok(sent.messages[0].content.includes("RECIPIENT: Sam Lee, Recruiter"));
});

test("gmail: personal accounts only, sure emails update the tracker, unsure ones wait, and undo works", async (t) => {
  const { createGmail, readMessage } = await import("../server/gmail.js");
  const store = openStore(":memory:");
  t.after(() => store.close());
  const enc = (s) => Buffer.from(s).toString("base64url");
  const mail = (id, from, subject, body) => ({ id, threadId: "t" + id, internalDate: String(Date.parse("2026-11-10T15:00:00Z")), payload: { headers: [{ name: "From", value: from }, { name: "Subject", value: subject }], parts: [{ mimeType: "text/plain", body: { data: enc(body) } }] } });
  const inbox = {
    a1: mail("a1", "Acme <no-reply@greenhouse.io>", "Your application to Acme", "Unfortunately we are not moving forward."),
    a2: mail("a2", "Beta <jobs@lever.co>", "Thank you for applying", "We received your application for VP Sales."),
    a3: mail("a3", "Gamma <hr@gamma.com>", "Interview", "Can you talk Tuesday?"),
    a4: mail("a4", "News <news@x.com>", "Top jobs this week", "Interview tips inside."),
    a5: mail("a5", "Delta <hr@delta.com>", "Update", "Unfortunately the role is on hold, maybe."),
  };
  let account = "boss@bigco.com", calls = [], drafts = [];
  const fetchFn = async (url, init = {}) => {
    calls.push(String(url));
    const ok = (j) => ({ ok: true, status: 200, json: async () => j });
    if (String(url).includes("oauth2.googleapis.com/token")) return ok({ access_token: "at", refresh_token: "rt", expires_in: 3600 });
    if (String(url).includes("/revoke")) return ok({});
    if (String(url).endsWith("/profile")) return ok({ emailAddress: account });
    if (String(url).includes("/messages?")) return ok({ messages: Object.keys(inbox).map((id) => ({ id })) });
    if (String(url).includes("/messages/")) return ok(inbox[String(url).split("/messages/")[1].split("?")[0]]);
    if (String(url).endsWith("/drafts")) { drafts.push(JSON.parse(init.body)); return ok({ id: "d1" }); }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  let asked = "";
  const client = { messages: { create: async (req) => {
    asked = req.messages[0].content;
    const n = (s) => asked.split(/\n\n(?=\d+\. From:)/).find((b) => b.includes(s))?.match(/^(\d+)\. From:/)?.[1];
    const all = [
      [n("Your application to Acme"), "rejection", "acme-vp-sales", "Acme", "VP Sales", "high"],
      [n("Thank you for applying"), "application_received", "", "Beta", "VP Sales", "high"],
      [n("Subject: Interview"), "interview_request", "gamma-head-of-sales", "Gamma", "", "high"],
      [n("Top jobs this week"), "other", "", "", "", "high"],
      [n("Subject: Update"), "rejection", "delta-gm", "Delta", "", "low"],
    ].filter((r) => r[0]);
    return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ results: all.map(([k, type, role_id, company, role_title, confidence]) => ({ n: Number(k), type, role_id, company, role_title, confidence, summary: "A summary; of the email" })) }) }] };
  } } };
  store.set("roles", "acme-vp-sales", { company: "Acme", role: "VP Sales", status: "Applied", appliedOn: "2026-11-01" });
  store.set("roles", "gamma-head-of-sales", { company: "Gamma", role: "Head of Sales", status: "Approved" });
  store.set("roles", "delta-gm", { company: "Delta", role: "GM", status: "Applied" });
  const gm = createGmail({ store, client, fetchFn, clientId: "id", clientSecret: "secret" });
  const stateOf = (u) => new URL(u).searchParams.get("state");

  // A stale or made-up code is refused, and a work account is never connected.
  assert.equal(await gm.finish("nope", "code", "http://x/cb"), "expired");
  const url = gm.connectUrl("http://x/cb");
  assert.ok(url.includes("gmail.readonly") && url.includes("access_type=offline"));
  assert.equal(await gm.finish(stateOf(url), "code", "http://x/cb"), "not_personal");
  assert.equal(gm.connected(), false);
  assert.ok(calls.some((c) => c.includes("/revoke")));
  account = "someone@gmail.com";
  const url2 = gm.connectUrl("http://x/cb");
  assert.equal(await gm.finish(stateOf(url2), "code", "http://x/cb"), "");
  assert.equal(await gm.finish(stateOf(url2), "code", "http://x/cb"), "expired"); // one use only
  assert.equal(gm.connected(), true);
  assert.equal(store.get("settings", "gmail").email, "someone@gmail.com");
  // The token is not in any document the data API or a backup can reach.
  assert.ok(!JSON.stringify(store.all()).includes('"rt"'));

  await gm.scan();
  assert.equal(store.get("roles", "acme-vp-sales").status, "Rejected");
  assert.equal(store.get("roles", "gamma-head-of-sales").status, "Interviewing");
  assert.equal(store.get("roles", "beta-vp-sales").status, "Applied"); // a new application is added
  assert.equal(store.get("roles", "beta-vp-sales").appliedOn, "2026-11-10");
  assert.equal(store.get("roles", "delta-gm").status, "Applied"); // not sure: nothing changes
  const items = store.all().inbox;
  assert.equal(Object.keys(items).length, 4); // the newsletter is ignored
  assert.equal(items["m-a5"].state, "pending");
  assert.ok(!items["m-a1"].summary.includes(";"));
  assert.ok(asked.includes("acme-vp-sales | Acme | VP Sales | Applied"));
  // Nothing is read twice.
  const before = calls.length;
  await gm.scan();
  assert.equal(calls.slice(before).filter((c) => c.includes("/messages/")).length, 0);

  // Undo puts things back, and removes a role Gmail created.
  assert.equal(gm.act("m-a1", "undo").state, "undone");
  assert.equal(store.get("roles", "acme-vp-sales").status, "Applied");
  gm.act("m-a2", "undo");
  assert.equal(store.get("roles", "beta-vp-sales"), null);
  // Approving a waiting item applies it.
  assert.equal(gm.act("m-a5", "apply").state, "applied");
  assert.equal(store.get("roles", "delta-gm").status, "Rejected");
  // "Looks right" keeps the change and clears the item. The user can also say which role an email is about.
  assert.equal(gm.act("m-a5", "done").state, "seen");
  assert.equal(store.get("roles", "delta-gm").status, "Rejected");
  store.set("inbox", "m-x1", { type: "interview_request", roleId: "", company: "Acme", title: "", summary: "s", subject: "s", emailDate: "2026-11-12", state: "pending" });
  assert.equal(gm.act("m-x1", "apply").state, "pending"); // no role chosen: nothing changes
  const picked = gm.act("m-x1", "apply", "acme-vp-sales");
  assert.equal(picked.state, "applied");
  assert.equal(store.get("roles", "acme-vp-sales").status, "Interviewing");
  // "Track as a new role" starts tracking an email's role at the stage the email implies, and Undo removes it.
  store.set("inbox", "m-x2", { type: "interview_request", roleId: "", company: "Retell AI", title: "Founding Strategic Partnerships", summary: "s", subject: "Intro call", from: "Sam Poe <sam@retell.ai>", contactName: "Sam Poe", emailDate: "2026-10-20", ivDate: "2026-10-21", ivTime: "11:30", state: "pending" });
  const made = gm.act("m-x2", "new");
  const fresh = store.get("roles", "retell-ai-founding-strategic-partnerships");
  assert.deepEqual([made.state, made.created, fresh.status, fresh.contacts[0].email], ["applied", true, "Interviewing", "sam@retell.ai"]);
  assert.ok(store.get("interviews", made.interviewId).date === "2026-10-21");
  gm.act("m-x2", "undo");
  assert.equal(store.get("roles", "retell-ai-founding-strategic-partnerships"), null);
  store.set("inbox", "m-x3", { type: "recruiter_reply", roleId: "", company: "Zobi", title: "", summary: "s", subject: "Quick chat", emailDate: "2026-10-24", state: "pending" });
  gm.act("m-x3", "new");
  assert.deepEqual([store.get("roles", "zobi-role-to-confirm").status, store.get("roles", "zobi-role-to-confirm").source], ["Needs review", "Recruiter outreach"]);
  assert.equal(gm.act("m-a3", "dismiss").state, "dismissed");

  // Details: a placeholder title, a missing applied date, a contact and a dated interview are filled in from the email.
  store.set("roles", "omega-role-to-confirm", { company: "Omega", role: "Role to confirm", status: "Applied", contacts: [{ name: "Kept Person", email: "kept@omega.com" }] });
  inbox.b1 = mail("b1", "Jo Lee <jo.lee@omega.com>", "Interview confirmed", "See you Thursday at 2pm for the hiring manager interview. Jo Lee, Head of Talent");
  inbox.b2 = mail("b2", "Omega Careers <no-reply@greenhouse.io>", "Application received", "Thanks for applying to VP Partnerships.");
  client.messages.create = async (req) => {
    const text = req.messages[0].content, n = (s) => text.split(/\n\n(?=\d+\. From:)/).find((b) => b.includes(s))?.match(/(\d+)\. From:/)?.[1];
    const base = { role_id: "omega-role-to-confirm", company: "Omega", confidence: "high", summary: "s", contact_name: "", contact_title: "", interview_date: "", interview_time: "", interview_with: "", interview_round: "" };
    const res = [];
    if (n("Interview confirmed")) res.push({ ...base, n: Number(n("Interview confirmed")), type: "interview_request", role_title: "", contact_name: "Jo Lee", contact_title: "Head of Talent", interview_date: "2026-11-12", interview_time: "14:00", interview_round: "Hiring manager" });
    if (n("Subject: Application received")) res.push({ ...base, n: Number(n("Subject: Application received")), type: "application_received", role_title: "VP Partnerships", contact_name: "Omega Careers" });
    return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ results: res }) }] };
  };
  await gm.scan();
  const omega = store.get("roles", "omega-role-to-confirm");
  assert.equal(omega.role, "VP Partnerships");
  assert.equal(omega.appliedOn, "2026-11-10");
  assert.equal(omega.status, "Interviewing");
  assert.deepEqual(omega.contacts.map((c) => c.email), ["kept@omega.com", "jo.lee@omega.com"]); // the no-reply sender is not a contact
  assert.equal(omega.contacts[1].title, "Head of Talent");
  const ivs = Object.values(store.all().interviews);
  assert.deepEqual(ivs.map((i) => [i.roleId, i.date, i.time, i.round, i.status]), [["omega-role-to-confirm", "2026-11-12", "14:00", "Hiring manager", "Completed"]]);
  assert.ok(store.all().inbox["m-b1"].filled.some((x) => x.startsWith("Contact added")));
  // Undo takes back the contact and the interview.
  gm.act("m-b1", "undo");
  assert.deepEqual(store.get("roles", "omega-role-to-confirm").contacts.map((c) => c.email), ["kept@omega.com"]);
  assert.equal(Object.keys(store.all().interviews).length, 0);
  assert.equal(store.get("settings", "gmail").details, 1);

  // A clear rejection or application for a role that is not tracked yet starts tracking it, oldest email first,
  // and a title worded slightly differently lands on the same role, not a duplicate.
  const at = (id, iso, from, subject, body) => ({ ...mail(id, from, subject, body), internalDate: String(Date.parse(iso)) });
  inbox.c2 = at("c2", "2026-11-12T15:00:00Z", "Zeta <no-reply@greenhouse.io>", "Zeta update", "We are moving forward with other candidates.");
  inbox.c1 = at("c1", "2026-11-03T15:00:00Z", "Zeta <no-reply@greenhouse.io>", "Zeta received", "Thanks for applying.");
  inbox.c3 = at("c3", "2026-11-13T15:00:00Z", "Eta <no-reply@lever.co>", "Eta decision", "Not moving forward.");
  client.messages.create = async (req) => {
    const text = req.messages[0].content, n = (s) => text.split(/\n\n(?=\d+\. From:)/).find((b) => b.includes(s))?.match(/(\d+)\. From:/)?.[1];
    const base = { role_id: "", confidence: "high", summary: "s", contact_name: "", contact_title: "", interview_date: "", interview_time: "", interview_with: "", interview_round: "" };
    const res = [];
    if (n("Zeta received")) res.push({ ...base, n: Number(n("Zeta received")), type: "application_received", company: "Zeta", role_title: "VP of Sales, Americas" });
    if (n("Zeta update")) res.push({ ...base, n: Number(n("Zeta update")), type: "rejection", company: "Zeta", role_title: "VP Sales - Americas" });
    if (n("Eta decision")) res.push({ ...base, n: Number(n("Eta decision")), type: "rejection", company: "Eta", role_title: "Head of Sales" });
    return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ results: res }) }] };
  };
  await gm.scan();
  const zeta = Object.entries(store.all().roles).filter(([, r]) => r.company === "Zeta");
  assert.equal(zeta.length, 1); // one role, not two
  assert.deepEqual([zeta[0][1].status, zeta[0][1].appliedOn], ["Rejected", "2026-11-03"]); // applied first, then rejected
  assert.equal(store.get("roles", "eta-head-of-sales").status, "Rejected"); // a rejection alone still adds the role
  assert.equal(store.all().inbox["m-c3"].createdIn, "Rejected");

  // Drafts: saved to Gmail, never sent.
  assert.equal((await gm.draft("delta-gm")).code, "no_address");
  store.update("roles", "delta-gm", { outreach: { to: "ana@example.com", subject: "Héllo", body: "Ana,\n\nShort note.\n\nPat" } });
  assert.equal((await gm.draft("delta-gm")).ok, true);
  const raw = Buffer.from(drafts[0].message.raw, "base64url").toString();
  assert.ok(raw.startsWith("To: ana@example.com\r\n") && raw.includes("Subject: =?UTF-8?B?"));
  assert.ok(!calls.some((c) => c.includes("/send")));

  await gm.disconnect();
  assert.equal(gm.connected(), false);
  assert.equal(readMessage({ id: "x", snippet: "hi", payload: { headers: [] } }).text, "hi");
});

test("gmail: the return page from Google is neutral and a bad code changes nothing", async (t) => {
  const store = openStore(":memory:");
  const allowedHosts = new Set();
  const server = createApp({ store, allowedHosts, noFetch: true });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const host = `127.0.0.1:${server.address().port}`, base = `http://${host}`;
  allowedHosts.add(host);
  t.after(() => { server.closeAllConnections(); server.close(); store.close(); });
  const bad = await fetch(base + "/api/gmail/callback?state=made-up&code=x");
  assert.equal(bad.status, 400);
  assert.ok(!/job|tracker|gmail/i.test(await bad.text()));
  // The public privacy note is reachable signed out and says nothing about what the site is for.
  const priv = await fetch(base + "/privacy");
  assert.equal(priv.status, 200);
  assert.ok(!/job|tracker|resume|recruit|career/i.test(await priv.text()));
  // Not set up: Connect just returns to Settings, and nothing can be scanned.
  const go = await fetch(base + "/api/gmail/connect", { redirect: "manual" });
  assert.equal(go.headers.get("location"), "/#settings");
  const scan = await fetch(base + "/api/gmail/scan", { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: "{}" });
  assert.equal(scan.status, 409);
});

test("fit profile: the intake builds the profile, deal-breakers cap scores, and finishing rescores", async (t) => {
  const { createFit, compileProfile } = await import("../server/fit.js");
  const store = openStore(":memory:");
  t.after(() => store.close());
  const jobs = createJobs(store);
  jobs.saveBoard("Acme AI", { kind: "ashby", token: "acme-ai", verified: true });
  jobs.saveBoardJobs(jobs.board("acme-ai"), [{ jobId: "1", title: "VP, Strategic Partnerships", location: "New York", descr: "Lead partners." }, { jobId: "2", title: "Head of Sales", location: "Chicago", descr: "Lead sales." }, { jobId: "3", title: "VP of Sales", location: "Chicago", descr: "Run sales." }]);
  const sent = [];
  const reply = (o) => ({ stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: "text", text: JSON.stringify(o) }] });
  const client = { messages: { create: async (req) => {
    sent.push(req);
    const sys = Array.isArray(req.system) ? req.system[0].text : req.system;
    if (sys.startsWith("You summarise")) return reply({ summary: "You lead sales; and partnerships.", highlights: ["Grew revenue 200%"] });
    if (sys.startsWith("You help a job-matching tool")) return reply({ questions: ["Are consumer roles in or out?", "Two", "Three", "Four"] });
    if (sys.startsWith("A person has listed")) return reply({ traits: "The companies you like sell AI software to enterprises.", industries: ["Software & AI", "Made Up Label"] });
    // Scoring: the first role hits a deal-breaker but the model still gives it 90.
    const n = req.messages[0].content.split("\n").filter((l) => /^\d+\. /.test(l)).length;
    return reply({ results: Array.from({ length: n }, (_, i) => ({ n: i + 1, score: 90, level: 80, domain: 85, location: 40, pay: 60, company: 999, dealbreaker: i === 0 ? "Requires relocating" : "", why: "Fits your level.", gap: i === 0 ? "You would have to move; you said no." : "" })) });
  } } };
  const recs = createRecommender({ store, jobs, client, model: "claude-haiku-5-5" });
  const fit = createFit({ store, jobs, logos: null, recs, client });
  const settle = async () => { for (let i = 0; i < 80 && (store.get("settings", "fit") || {}).busy; i++) await new Promise((ok) => setTimeout(ok, 5)); return store.get("settings", "fit"); };

  assert.equal(fit.background(), "no_source"); // nothing to read yet
  store.set("settings", "profile", { facts: "VP of Sales and Partnerships in Chicago." });
  assert.equal(fit.linkedin({ text: "Headline: VP Sales" }), true); // pasted text needs no AI
  assert.equal(fit.linkedin({ data: Buffer.from("nope").toString("base64") }), "not_pdf");
  assert.equal(fit.background(), true);
  assert.equal(fit.followups(), "busy"); // one AI step at a time
  let f = await settle();
  assert.equal(f.background.summary, "You lead sales, and partnerships.");
  assert.ok(sent[0].messages[0].content.includes("Headline: VP Sales"));
  fit.followups(); f = await settle();
  assert.equal(f.followups.length, 3);
  fit.lookalike(["Acme AI", "Nobody Inc", "Acme AI"]); f = await settle();
  assert.deepEqual(f.lookalike.companies, ["Acme AI", "Nobody Inc"]);
  assert.deepEqual(f.lookalike.industries, ["Software & AI"]); // only labels from the fixed list
  const asked = sent[sent.length - 1].messages[0].content;
  assert.ok(asked.includes("VP, Strategic Partnerships") && asked.includes("COMPANY: Nobody Inc\nNothing on file"));

  store.update("settings", "fit", { answers: { titles: ["VP Sales"], titlesOther: "GM", industries: { "Software & AI": "want", Education: "avoid", Fintech: "" }, minBase: "250000", dealBreakers: "No relocating", priorities: ["Level and scope", "Pay"] }, followups: [{ q: "Are consumer roles in or out?", a: "Out" }, { q: "Two", a: "" }], examples: [{ jobId: "x", title: "CRO", company: "Beta", rating: "Great fit", why: "Right level" }, { jobId: "y", title: "AE", company: "Gamma" }] });
  const text = compileProfile(store.get("settings", "fit"));
  assert.ok(text.includes("TITLES I WANT: VP Sales, GM") && text.includes("INDUSTRIES TO AVOID: Education") && text.includes("MINIMUM BASE PAY: $250,000"));
  assert.ok(text.includes("Q: Are consumer roles in or out? A: Out") && !text.includes("Q: Two"));
  assert.ok(text.includes("- CRO at Beta: Great fit. Right level") && !text.includes("AE at Gamma"));
  assert.ok(text.trim().split("\n").pop().startsWith("DEAL-BREAKERS")); // last, so it is hard to miss

  // Nothing is assumed about the kind of role. Kinds left unpicked become deal-breakers, and finishing
  // switches the matching search role types off.
  store.update("settings", "fit", { answers: { kinds: ["Sales leadership", "General management"], locations: ["Chicago", "Remote"], relocate: "New York, Austin" } });
  const text2 = compileProfile(store.get("settings", "fit"));
  assert.ok(text2.includes("KINDS OF ROLE I DO NOT WANT: Senior individual seller, Partnerships and alliances, Customer success leadership"));
  assert.ok(text2.includes("WHERE I CAN WORK: Chicago, Remote") && text2.includes("WOULD RELOCATE TO: New York, Austin"));
  assert.match(text2.trim().split("\n").pop(), /^DEAL-BREAKERS.*No relocating.*mainly one of these kinds: .*Partnerships and alliances/);
  assert.equal(fit.samples().length, 1); // one role per company
  fit.finish();
  for (let i = 0; i < 80 && recs.isRunning(); i++) await new Promise((ok) => setTimeout(ok, 5));
  assert.equal(store.get("settings", "fit").done, true);
  const types = Object.fromEntries(store.get("settings", "search").types.map((x) => [x.name, x.on]));
  assert.deepEqual(types, { "Partnerships leadership": false, "Regional sales leadership": true, "Senior individual seller": false, "General manager": true });
  const scoring = sent[sent.length - 1];
  // The scorer is given the LinkedIn profile and the extra facts together, each under its own heading.
  assert.match(scoring.system[0].text, /WHAT I WANT:\n[\s\S]*DEAL-BREAKERS[\s\S]*MY FACTS:\nFROM MY LINKEDIN PROFILE:\nHeadline: VP Sales\n\nEXTRA FACTS I ADDED[^\n]*:\nVP of Sales/);
  const rows = jobs.search({ tab: "matches" }).jobs.sort((a, b) => a.rec - b.rec);
  // The partnerships role is no longer a match at all, and the deal-breaker caps the other score at 30.
  assert.ok(!rows.some((r) => /Partnerships/.test(r.title)));
  assert.deepEqual(rows.map((r) => r.rec), [30, 90]);
  const detail = JSON.parse(rows[0].rec_detail);
  assert.equal(detail.dealbreaker, "Requires relocating");
  assert.equal(detail.parts.company, 100); // part scores are clamped too
  assert.ok(!detail.gap.includes(";"));
  assert.deepEqual(fit.similar().map((c) => c.name), []); // the liked company itself is left out
  // What the user queues and hides is fed back into scoring.
  jobs.dismiss(rows[0].id);
  jobs.resetScores();
  await recs.run();
  assert.match(sent[sent.length - 1].system[0].text, /ROLES I HID LATELY \(not for me\): /);
});

test("facts: scoring and outreach work from the resume alone, with the extra facts box empty", async () => {
  const { userFacts } = await import("../server/facts.js");
  const store = openStore(":memory:");
  assert.equal(userFacts(store), "");
  store.set("resumes", "master", { name: "Pat Example", contact: ["pat@example.com"], summary: "Sales leader.", experience: [{ company: "Acme", title: "VP Sales", dates: "2022 - Present", location: "Chicago", bullets: ["Grew revenue 200%"] }] });
  const only = userFacts(store);
  assert.ok(only.startsWith("SUMMARY\nSales leader.") && only.includes("Grew revenue 200%"));
  assert.ok(!only.includes("pat@example.com")); // the contact line is never part of the facts
  store.set("settings", "profile", { facts: "Open to New York." });
  assert.match(userFacts(store), /^FROM MY RESUME:\n[\s\S]*EXTRA FACTS I ADDED \(these may be older[^)]*my resume is right\):\nOpen to New York\.$/);
  store.close();
});

test("daily loop: the review lists recommended roles, and accepting one writes its resume by itself", async (t) => {
  const { createResumes } = await import("../server/resume.js");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const dir = await mkdtemp(join(tmpdir(), "loop-test-"));
  const store = openStore(":memory:");
  t.after(async () => { store.close(); await rm(dir, { recursive: true, force: true }); });
  const jobs = createJobs(store);
  jobs.saveBoard("Acme AI", { kind: "ashby", token: "acme-ai", verified: true });
  jobs.saveBoardJobs(jobs.board("acme-ai"), [{ jobId: "1", title: "VP of Sales", location: "Chicago", descr: "Lead sales. Salesforce required." }, { jobId: "2", title: "Head of Sales", location: "Chicago", descr: "Run the team." }, { jobId: "3", title: "Director of Sales", location: "Chicago", descr: "Manage." }]);
  jobs.saveScores([{ id: "ashby:acme-ai:1", score: 91, reason: "Strong." }, { id: "ashby:acme-ai:2", score: 80, reason: "Good." }, { id: "ashby:acme-ai:3", score: 60, reason: "Stretch." }]);
  // Only recommended roles are in the review, best fit first.
  let rv = jobs.review(75);
  assert.deepEqual([rv.total, rv.jobs.map((j) => j.title)], [2, ["VP of Sales", "Head of Sales"]]);
  // Skipping takes a role out of the review but leaves it in Jobs. It can be put back.
  jobs.markReviewed("ashby:acme-ai:2");
  assert.equal(jobs.review(75).total, 1);
  assert.equal(jobs.search({ tab: "matches" }).total, 3);
  jobs.markReviewed("ashby:acme-ai:2", false);
  assert.equal(jobs.review(75).total, 2);

  const reply = (o) => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(o) }], usage: {} });
  const sent = [];
  const client = { messages: { create: async (req) => {
    sent.push(req);
    if (String(req.system).startsWith("You compare")) return reply({ keywords: [{ term: "Salesforce", have: true }, { term: "Spanish", have: false }] });
    return reply({ summary: "Sales leader.", experience: [{ n: 1, bullets: ["Grew revenue 200%"] }], skills: ["Salesforce"], left_out: [] });
  } } };
  const resumes = createResumes({ store, jobs, dir, client, get: async () => { throw new Error("offline"); } });
  const out = jobs.track("ashby:acme-ai:1");
  assert.equal(resumes.autoTailor(out.roleId), false); // no resume saved yet: nothing is written
  store.set("resumes", "master", { name: "Pat", contact: [], summary: "Leader.", experience: [{ company: "Acme", title: "VP", dates: "2022", location: "", bullets: ["Grew revenue 200%"] }], education: [], skills: ["Salesforce"], extra: [] });
  assert.equal(resumes.autoTailor(out.roleId), true);
  const id = "for-acme-ai-vp-of-sales";
  for (let i = 0; i < 80 && (store.get("resumes", id) || {}).status !== "ready"; i++) await new Promise((ok) => setTimeout(ok, 5));
  const doc = store.get("resumes", id);
  assert.equal(doc.status, "ready");
  assert.deepEqual([doc.keywords, doc.allKeywords, doc.roleId], [["Salesforce"], ["Salesforce", "Spanish"], out.roleId]); // only keywords the resume supports are worked in
  assert.equal(jobs.review(75).total, 1); // the accepted role has left the review
  // The switch in AI settings turns it off, and an existing copy is never overwritten.
  const calls = sent.length;
  resumes.autoTailor(out.roleId);
  await new Promise((ok) => setTimeout(ok, 30));
  assert.equal(sent.length, calls);
  store.set("settings", "resume-ai", { auto: false });
  assert.equal(resumes.autoTailor(jobs.track("ashby:acme-ai:2").roleId), false);
});

test("zoominfo: finds a few people for a role, skips the wrong company and people already listed", async (t) => {
  const { createZoomInfo } = await import("../server/zoominfo.js");
  const store = openStore(":memory:");
  t.after(() => store.close());
  const calls = [];
  let enrichReply = null, tokenStatus = 200;
  const person = (id, first, last, title, company, hasEmail = true, score = 90) => ({ id, type: "Contact", attributes: { firstName: first, lastName: last, jobTitle: title, company: { id: 1, name: company }, hasEmail, contactAccuracyScore: score } });
  const fetchFn = async (url, init = {}) => {
    const u = String(url), body = init.body && !u.includes("/token") ? JSON.parse(init.body) : null;
    calls.push({ u, init, body });
    const ok = (j, status = 200) => ({ ok: status < 400, status, json: async () => j });
    if (u.endsWith("/gtm/oauth/v1/token")) return tokenStatus === 200 ? ok({ access_token: "tok", expires_in: 1000, token_type: "Bearer" }) : ok({ error: "invalid_client" }, tokenStatus);
    if (u.includes("/contacts/search")) {
      const t = body.data.attributes.jobTitle;
      if (t.startsWith("recruiter")) return ok({ data: [person("1", "Ana", "Diaz", "Senior Recruiter", "Acme"), person("9", "Wrong", "Co", "Recruiter", "Acme Bank of Ohio Holdings")] });
      if (t.startsWith("chief revenue")) return ok({ data: [person("2", "Kept", "Person", "CRO", "Acme"), person("3", "Lee", "Park", "VP Sales", "Acme, Inc.", true, 95)] });
      return ok({ data: [person("4", "Sam", "Poe", "CEO", "Acme")] });
    }
    if (u.includes("/contacts/enrich")) return ok(enrichReply || { data: body.data.attributes.matchPersonInput.map(({ personId }) => ({ type: "Contact", meta: { matchStatus: "FULL_MATCH" }, attributes: { 1: { firstName: "Ana", lastName: "Diaz", jobTitle: "Senior Recruiter", email: "ana@acme.com", externalUrls: [{ type: "LinkedIn", url: "https://www.linkedin.com/in/ana" }] }, 3: { firstName: "Lee", lastName: "Park", jobTitle: "VP Sales", email: "lee@acme.com", mobilePhone: "555 0100" }, 4: { firstName: "Sam", lastName: "Poe", jobTitle: "CEO", email: "" } }[personId] })) });
    return ok({}, 404);
  };
  store.set("roles", "acme-vp-sales", { company: "Acme", role: "VP Sales", status: "Approved", contacts: [{ name: "Kept Person", email: "kept@acme.com" }] });
  // Not set up: nothing is sent.
  const off = createZoomInfo({ store, logos: null, fetchFn, clientId: "", clientSecret: "" });
  assert.equal((await off.find("acme-vp-sales")).code, "not_set_up");
  assert.equal(off.auto("acme-vp-sales"), false);
  assert.equal(calls.length, 0);

  const zi = createZoomInfo({ store, logos: null, fetchFn, clientId: "id", clientSecret: "secret", perRole: 3 });
  const out = await zi.find("acme-vp-sales");
  assert.deepEqual(out, { added: 3, found: 3 });
  const tok = calls.find((c) => c.u.endsWith("/token"));
  assert.equal(tok.init.body, "grant_type=client_credentials");
  assert.equal(tok.init.headers.Authorization, "Basic " + Buffer.from("id:secret").toString("base64"));
  const firstSearch = calls.find((c) => c.u.includes("/search"));
  assert.deepEqual([firstSearch.body.data.type, firstSearch.body.data.attributes.companyName, firstSearch.init.headers.Authorization], ["ContactSearch", "Acme", "Bearer tok"]);
  const en = calls.find((c) => c.u.includes("/enrich"));
  assert.deepEqual(en.body.data.attributes.matchPersonInput.map((x) => x.personId).sort(), ["1", "3", "4"]); // the wrong company and the person already listed are left out
  const role = store.get("roles", "acme-vp-sales");
  assert.deepEqual(role.contacts.map((c) => [c.name, c.email]), [["Kept Person", "kept@acme.com"], ["Ana Diaz", "ana@acme.com"], ["Lee Park", "lee@acme.com"], ["Sam Poe", ""]]);
  assert.equal(role.contacts[1].linkedin, "https://www.linkedin.com/in/ana");
  assert.match(role.contacts[1].kind, /From ZoomInfo, recruiter/);
  assert.equal(store.get("settings", "zoominfo").used, 3);
  // Nothing about the user is sent to ZoomInfo.
  store.set("settings", "profile", { facts: "SECRET FACT" });
  assert.ok(!JSON.stringify(calls.map((c) => c.body)).includes("SECRET FACT"));
  // Running it again adds nobody twice.
  assert.equal((await zi.find("acme-vp-sales")).added, 0);
  // Recently funded: ZoomInfo's own round types are looked up, and the filter falls back from id to name.
  const zcalls = [];
  const zfetch = async (url, init = {}) => {
    const u = String(url), body = init.body && !u.includes("/token") ? JSON.parse(init.body) : null;
    zcalls.push({ u, body });
    const ok = (j, status = 200) => ({ ok: status < 400, status, json: async () => j });
    if (u.endsWith("/token")) return ok({ access_token: "tok", expires_in: 1000 });
    if (u.endsWith("/lookup/funding-round-types")) return ok({ data: [{ id: "7", type: "FundingRoundType", attributes: { name: "Series A" } }, { id: "8", type: "FundingRoundType", attributes: { name: "Series B" } }, { id: "3", type: "FundingRoundType", attributes: { name: "Seed" } }] });
    if (u.includes("/companies/search")) {
      const v = body.data.attributes.recentFundingRoundTypes;
      if (v[0] === "7" || v[0] === "8") return ok({ errors: [{ detail: "bad value" }] }, 400);
      if (body.data.attributes.fundingAmountMin) return ok({ data: body.data.attributes.fundingAmountMin === 20000 ? [{ id: "100", type: "Company", attributes: { name: "Alpha" } }, { id: "555", type: "Company", attributes: { name: "Someone else" } }] : [] });
      return body.data.attributes.country === "United States" ? ok({ data: [{ id: v[0] === "Series A" ? "100" : "200", type: "Company", attributes: { name: v[0] === "Series A" ? "Alpha" : "Bravo", website: "www.x.example", country: "United States" } }] }) : ok({ data: [] });
    }
    return ok({}, 404);
  };
  const zi2 = createZoomInfo({ store, logos: null, fetchFn: zfetch, clientId: "id", clientSecret: "secret" });
  assert.deepEqual((await zi2.funded()).map((c) => [c.name, c.round, c.band || ""]), [["Alpha", "Series A", "$20M to $30M"], ["Bravo", "Series B", ""]]); // the round's size comes from the free search, as a range
  assert.ok(zcalls.some((c) => c.body && c.body.data.attributes.recentFundingRoundTypes[0] === "Series B"));
  assert.ok(!zcalls.some((c) => c.body && (c.body.data.attributes.recentFundingRoundTypes || []).includes("Seed")));
  // Out of credits and bad keys are reported in plain words.
  store.set("roles", "beta-gm", { company: "Acme", role: "GM", status: "Approved", contacts: [] });
  enrichReply = { data: [{ type: "NoMatch", meta: { matchStatus: "LIMIT_EXCEEDED" } }] };
  assert.match((await zi.find("beta-gm")).message, /out of credits/);
  const bad = createZoomInfo({ store, logos: null, fetchFn, clientId: "x", clientSecret: "y" });
  tokenStatus = 401;
  assert.match((await bad.find("beta-gm")).message, /did not accept the keys/);
  assert.match(store.get("settings", "zoominfo").error, /did not accept the keys/);
});

test("job search settings: previews, plain-words role types, and the Fit profile stays in step", async (t) => {
  const { suggestType } = await import("../server/search.js");
  const { createFit, compileProfile } = await import("../server/fit.js");
  const store = openStore(":memory:");
  t.after(() => store.close());
  const jobs = createJobs(store);
  jobs.saveBoard("Acme AI", { kind: "ashby", token: "acme-ai", verified: true });
  jobs.saveBoard("Beta Co", { kind: "ashby", token: "beta-co", verified: true });
  jobs.saveBoardJobs(jobs.board("acme-ai"), [{ jobId: "1", title: "VP of Sales", location: "Chicago" }, { jobId: "2", title: "Chief of Staff", location: "Chicago" }, { jobId: "3", title: "VP, Strategic Partnerships", location: "New York" }]);
  jobs.saveBoardJobs(jobs.board("beta-co"), [{ jobId: "1", title: "Chief of Staff, Engineering", location: "Chicago" }, { jobId: "2", title: "Head of Sales", location: "Chicago" }]);
  // A preview counts what each kind of role catches by itself, with examples, and changes nothing.
  const before = jobs.search({ tab: "matches" }).total;
  const p = jobs.preview();
  assert.equal(p.total, before);
  const sales = p.types.find((x) => x.name === "Regional sales leadership");
  assert.equal(sales.count, 2);
  assert.deepEqual(sales.examples.map((e) => e.company).sort(), ["Acme AI", "Beta Co"]);
  // A proposed kind of role shows what it would add before it is saved.
  const type = { name: "Chief of staff", on: true, include: ["chief of staff"], also: [], exclude: ["engineering"] };
  const withIt = jobs.preview(undefined, type);
  assert.deepEqual([withIt.added, withIt.removed, withIt.types.slice(-1)[0].count], [1, 0, 1]);
  assert.equal(jobs.search({ tab: "matches" }).total, before);
  // Plain words become title rules. The lists are tidied, and only the typed description is sent.
  let sent = null;
  const client = { messages: { create: async (req) => { sent = req; return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ name: "Chief of staff", about: "Chiefs of staff; in any team.", include: ["Chief of Staff", "chief of staff", "CoS"], also: [], exclude: ["Engineering"] }) }] }; } } };
  store.set("settings", "profile", { facts: "PRIVATE FACT" });
  const made = await suggestType(client, "Chief of Staff roles");
  assert.deepEqual([made.include, made.exclude, made.on], [["chief of staff", "cos"], ["engineering"], true]);
  assert.ok(!made.about.includes(";") && !JSON.stringify(sent).includes("PRIVATE FACT"));
  await assert.rejects(suggestType({ messages: { create: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: '{"name":"","about":"","include":[],"also":[],"exclude":[]}' }] }) } }, "x"));

  // Switching a kind of role off in Job search takes it out of the Fit profile's kinds, and the other way round.
  const fit = createFit({ store, jobs, logos: null, recs: null, client });
  store.update("settings", "fit", { done: true, answers: { kinds: ["Sales leadership", "General management"] } });
  const cfg = JSON.parse(JSON.stringify(DEFAULT_SEARCH));
  cfg.types.find((x) => x.name === "General manager").on = false;
  cfg.hideIndustries = ["Staffing & Recruiting"];
  assert.equal(fit.syncKinds(cfg), true);
  const f = store.get("settings", "fit");
  assert.deepEqual(f.answers.kinds, ["Sales leadership", "Senior individual seller", "Partnerships and alliances"]);
  assert.match(f.profile, /INDUSTRIES TO AVOID: Staffing & Recruiting/); // hidden industries count as avoided
  assert.equal(fit.syncKinds(cfg), false); // nothing to do the second time
  assert.match(compileProfile({ answers: { industries: { Education: "avoid" } } }, ["Staffing & Recruiting", "Education"]), /INDUSTRIES TO AVOID: Education, Staffing & Recruiting/);
});

test("funding: announcements are read from feeds, only stated facts are kept, and repeats are merged", async (t) => {
  const { createFunding, parseFeed, regionOf } = await import("../server/funding.js");
  const store = openStore(":memory:");
  t.after(() => store.close());
  const jobs = createJobs(store);
  jobs.saveBoard("Acme AI", { kind: "ashby", token: "acme-ai", verified: true });
  jobs.saveBoardJobs(jobs.board("acme-ai"), [{ jobId: "1", title: "VP of Sales", location: "Chicago" }, { jobId: "2", title: "Software Engineer", location: "Chicago" }]);
  const rss = (items) => `<?xml version="1.0"?><rss><channel>${items.map(([title, link, text]) => `<item><title><![CDATA[${title}]]></title><link>${link}</link><pubDate>Tue, 17 Nov 2026 14:00:00 GMT</pubDate><description>&lt;p&gt;${text}&lt;/p&gt;</description></item>`).join("")}</channel></rss>`;
  const wire = rss([["Acme AI Raises $25M Series A", "https://wire.example/acme", "Acme AI, a San Francisco maker of sales software, raised $25M led by Big Fund."], ["Quarterly dividend declared", "https://wire.example/div", "Nothing about startups."], ["Bad link item raises $5M", "http://insecure.example/x", "Skipped."]]);
  const news = rss([["Acme AI lands $25M to grow", "https://news.example/acme", "Sales software startup Acme AI has closed new funding."], ["Old Fund closes $300M fund", "https://news.example/fund", "Old Fund raised a new $300M fund."]]);
  assert.deepEqual(parseFeed(wire).map((i) => [i.title, i.date]), [["Acme AI Raises $25M Series A", "2026-11-17"], ["Quarterly dividend declared", "2026-11-17"]]); // http links are dropped
  assert.deepEqual([regionOf("United States"), regionOf("Germany"), regionOf("Japan"), regionOf("")], ["us", "europe", "other", ""]);

  const asked = [];
  const client = { messages: { create: async (req) => {
    const text = req.messages[0].content; asked.push(text);
    const n = (s) => Number((text.split(/\n\n(?=\d+\. )/).find((b) => b.includes(s)) || "").match(/^(\d+)\./)?.[1] || 0);
    const base = { amount: "", amount_usd_millions: 0, investors: [], what: "", country: "" }, res = [];
    if (n("Raises $25M Series A")) res.push({ ...base, n: n("Raises $25M Series A"), is_funding: true, company: "Acme AI", round: "Series A", amount: "$25M", amount_usd_millions: 25, investors: ["Big Fund"], what: "Makes sales software; for teams.", country: "United States" });
    if (n("lands $25M")) res.push({ ...base, n: n("lands $25M"), is_funding: true, company: "Acme AI", round: "Not stated", amount: "$25M" });
    if (n("closes $300M fund")) res.push({ ...base, n: n("closes $300M fund"), is_funding: false, company: "Old Fund", round: "Not stated" });
    return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ results: res }) }] };
  } } };
  const fetchFn = async (url) => ({ ok: !String(url).includes("down"), status: 200, text: async () => (String(url).includes("wire") ? wire : news) });
  const feeds = [{ name: "Wire", kind: "Press release", url: "https://wire.example/feed" }, { name: "News", kind: "News", url: "https://news.example/feed" }, { name: "Broken", kind: "News", url: "https://down.example/feed" }];
  const fund = createFunding({ store, jobs, zoominfo: null, client, fetchFn, feeds, secOn: false, get: async () => { throw new Error("offline"); }, getText: async () => { throw new Error("offline"); } });
  await fund.run();
  const docs = Object.values(store.all().funding);
  assert.equal(docs.length, 1); // two reports of one round become one entry, and the fund's own raise is left out
  const d = docs[0];
  assert.deepEqual([d.company, d.round, d.amount, d.region, d.date, d.investors], ["Acme AI", "Series A", "$25M", "us", "2026-11-17", ["Big Fund"]]);
  assert.deepEqual(d.sources.map((s) => [s.name, s.url]), [["Wire", "https://wire.example/acme"], ["News", "https://news.example/acme"]]);
  assert.ok(!d.what.includes(";"));
  assert.ok(!asked.join("\n").includes("dividend")); // items that do not sound like funding are never sent
  const st = store.get("settings", "funding");
  assert.deepEqual([st.lastAdded, st.failed], [1, ["Broken"]]);
  // The entry is linked to the company's open roles.
  const roles = fund.roles()["acme-ai"];
  assert.deepEqual([roles.board, roles.matches.map((m) => m.title)], [true, ["VP of Sales"]]);
  // Legal endings do not make a second entry, and ZoomInfo's Series A and B list fills in or adds companies.
  const { coKey } = await import("../server/funding.js");
  assert.deepEqual([coKey("Genesis AI SAS"), coKey("Genesis AI"), coKey("LanceDB Inc."), coKey("Isomorphic Labs Ltd.")], ["genesis-ai", "genesis-ai", "lancedb", "isomorphic-labs"]);
  store.set("funding", "f-old-zoominfo", { company: "Stale Co", slug: "stale-co", round: "Not stated", zoomId: "999", sources: [{ name: "ZoomInfo" }], state: "new", at: new Date().toISOString() });
  const zoominfo = { configured: () => true, funded: async () => [{ id: "11", name: "Acme AI Inc.", country: "United States", round: "Series A" }, { id: "12", name: "Borealis", country: "Sweden", round: "Series B", website: "www.borealis.example", revenueK: 4200, employees: 38 }] };
  const withZoom = createFunding({ store, jobs, zoominfo, client, fetchFn, feeds: [], secOn: false, get: async () => { throw new Error("offline"); }, getText: async () => { throw new Error("offline"); } });
  await withZoom.run();
  const after = store.all().funding;
  assert.deepEqual(Object.values(after).map((x) => [x.company, x.round, x.region]).sort(), [["Acme AI", "Series A", "us"], ["Borealis", "Series B", "europe"]]); // the stale unlabelled entry is gone
  const acme = Object.values(after).find((x) => x.company === "Acme AI");
  assert.deepEqual([acme.zoomId, acme.sources.map((x) => x.name)], ["11", ["Wire", "News", "ZoomInfo"]]);
  // ZoomInfo's revenue and headcount estimates are kept. Revenue arrives in thousands of dollars.
  const { revenueText } = await import("../server/funding.js");
  assert.deepEqual([revenueText(4200), revenueText(48600000), revenueText(300), revenueText(0)], ["$4.2M", "$48.6B", "Under $1M", ""]);
  const bor = Object.values(after).find((x) => x.company === "Borealis");
  assert.deepEqual([bor.revenue, bor.employees], ["$4.2M", 38]);
  // A company with no description gets a brief written only from its own website text. Nothing else is sent.
  const briefAsked = [];
  const briefClient = { messages: { create: async (req) => { briefAsked.push(req.messages[0].content); return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ results: [{ n: 1, what: "Borealis makes route planning software for freight carriers; it serves fleets in the Nordics." }] }) }] }; } } };
  const sites = { siteFor: async () => "", pageText: async (u) => (u === "https://www.borealis.example" ? "Borealis. Route planning software for freight carriers across the Nordics. Book a demo and see how fleets save fuel and hours every week." : "") };
  const withBrief = createFunding({ store, jobs, zoominfo: null, logos: sites, client: briefClient, fetchFn, feeds: [], secOn: false, get: async () => { throw new Error("offline"); }, getText: async () => { throw new Error("offline"); } });
  await withBrief.run();
  const bor2 = Object.values(store.all().funding).find((x) => x.company === "Borealis");
  assert.deepEqual([bor2.whatFrom, bor2.website, bor2.what.includes(";"), /route planning/.test(bor2.what)], ["website", "www.borealis.example", false, true]);
  assert.ok(briefAsked.length === 1 && briefAsked[0].includes("Route planning software") && !briefAsked[0].includes("someone@"));
  await withBrief.run();
  assert.equal(briefAsked.length, 1); // companies already tried are left alone

  // SEC Form D: funds and amendments are skipped, an operating company's raise is recorded with its amount,
  // and it tops up an entry already known from elsewhere. The request names the user's own email.
  const { parseFormD } = await import("../server/funding.js");
  const formD = ({ name, type = "D", industry = "Other Technology", sold = 12000000, equity = true, state = "CA", place = "CALIFORNIA", amend = false }) => `<edgarSubmission><submissionType>${type}</submissionType><primaryIssuer><entityName>${name}</entityName><issuerAddress><stateOrCountry>${state}</stateOrCountry><stateOrCountryDescription>${place}</stateOrCountryDescription></issuerAddress></primaryIssuer><offeringData><industryGroup><industryGroupType>${industry}</industryGroupType></industryGroup><typeOfFiling><newOrAmendment><isAmendment>${amend}</isAmendment></newOrAmendment><dateOfFirstSale><value>2026-11-10</value></dateOfFirstSale></typeOfFiling><typesOfSecuritiesOffered>${equity ? "<isEquityType>true</isEquityType>" : "<isDebtType>true</isDebtType>"}</typesOfSecuritiesOffered><offeringSalesAmounts><totalOfferingAmount>15000000</totalOfferingAmount><totalAmountSold>${sold}</totalAmountSold></offeringSalesAmounts></offeringData></edgarSubmission>`;
  assert.deepEqual(parseFormD(formD({ name: "HoneyHive Inc." })), { company: "HoneyHive Inc.", industry: "Other Technology", amountM: 12, country: "United States", state: "CALIFORNIA", date: "2026-11-10" });
  assert.equal(parseFormD(formD({ name: "X", industry: "Pooled Investment Fund" })), null);
  assert.equal(parseFormD(formD({ name: "X", type: "D/A", amend: true })), null);
  assert.equal(parseFormD(formD({ name: "X", sold: 500000 })), null);
  assert.equal(parseFormD(formD({ name: "X", equity: false })), null);
  const secCalls = [];
  const secFetch = async (url, init = {}) => {
    const u = String(url); secCalls.push({ u, ua: (init.headers || {})["User-Agent"] });
    if (u.includes("efts.sec.gov")) return { ok: true, status: 200, json: async () => ({ hits: { hits: [{ _source: { adsh: "0001-26-000001", form: "D", ciks: ["0000000011"], display_names: ["Acme AI, Inc.  (CIK 0000000011)"], file_date: "2026-11-17" } }, { _source: { adsh: "0001-26-000002", form: "D", ciks: ["0000000012"], display_names: ["Big Growth Fund II, LP  (CIK 0000000012)"], file_date: "2026-11-17" } }, { _source: { adsh: "0001-26-000003", form: "D", ciks: ["0000000013"], display_names: ["Tractian Inc.  (CIK 0000000013)"], file_date: "2026-11-17" } }, { _source: { adsh: "0001-26-000004", form: "D", ciks: ["0000000014"], display_names: ["Listed Co Inc.  (LSTD)  (CIK 0000000014)"], file_date: "2026-11-17" } }, { _source: { adsh: "0001-26-000005", form: "D", ciks: ["0000000015"], display_names: ["Faraway Corp  (CIK 0000000015)"], file_date: "2026-11-17" } }, { _source: { adsh: "0001-26-000006", form: "D", ciks: ["0000000013"], display_names: ["Tractian Inc.  (CIK 0000000013)"], file_date: "2026-11-17" } }, { _source: { adsh: "0001-26-000007", form: "D", ciks: ["0000000011"], display_names: ["Acme Intelligence, Inc.  (CIK 0000000011)"], file_date: "2026-11-17" } }] } }) };
    if (u.includes("/data/11/")) return { ok: true, status: 200, text: async () => formD({ name: "Acme AI, Inc.", sold: 25000000 }) };
    if (u.includes("/data/15/")) return { ok: true, status: 200, text: async () => formD({ name: "Faraway Corp", state: "R1", place: "PARAGUAY" }) };
    if (u.includes("000126000007")) return { ok: true, status: 200, text: async () => formD({ name: "Acme Intelligence, Inc.", sold: 25000000 }) };
    if (u.includes("/data/13/")) return { ok: true, status: 200, text: async () => formD({ name: "Tractian Inc.", sold: 40000000, state: "GA", place: "GEORGIA" }) };
    return { ok: false, status: 404, text: async () => "" };
  };
  store.set("settings", "gmail", { email: "someone@gmail.com" });
  const sec = createFunding({ store, jobs, zoominfo: null, client, fetchFn: secFetch, feeds: [], secPause: 0, get: async () => { throw new Error("offline"); }, getText: async () => { throw new Error("offline"); } });
  await sec.run();
  assert.ok(secCalls.every((c) => c.ua === "Harbor personal research someone@gmail.com"));
  assert.ok(!secCalls.some((c) => c.u.includes("/data/12/"))); // the fund's filing is never opened
  assert.ok(!secCalls.some((c) => c.u.includes("/data/14/"))); // nor is a listed company's
  const all2 = Object.values(store.all().funding);
  assert.ok(!all2.some((x) => /Faraway|Listed|Acme Intelligence/.test(x.company))); // outside the US and Europe, public, or the same company under its legal name
  assert.equal(all2.find((x) => x.company === "Tractian Inc.").sources.filter((x) => x.name === "SEC").length, 1); // two filings, one source line

  const acme2 = all2.find((x) => x.company === "Acme AI"), trac = all2.find((x) => x.company === "Tractian Inc.");
  assert.deepEqual([acme2.round, acme2.sources.map((x) => x.name)], ["Series A", ["Wire", "News", "ZoomInfo", "SEC"]]); // joined to the known round, which keeps its series
  assert.deepEqual([trac.round, trac.amount, trac.region, trac.sources[0].kind], ["Not stated", "$40M", "us", "Filing"]);
  // With no email on file the SEC is not asked at all.
  store.set("settings", "gmail", {});
  const n0 = secCalls.length;
  await createFunding({ store, jobs, zoominfo: null, client, fetchFn: secFetch, feeds: [], secPause: 0 }).run();
  assert.equal(secCalls.length, n0);

  // Nothing is read twice, and entries can be saved or hidden.
  const before = asked.length;
  await fund.run();
  assert.equal(asked.length, before);
  const id = Object.keys(store.all().funding)[0];
  assert.equal((await fund.act(id, "save")).state, "saved");
  assert.equal((await fund.act(id, "hide")).state, "hidden");
});

test("paste a job link: scanned roles, job board postings, ordinary pages and LinkedIn", async (t) => {
  const { createLinkReader, parseBoardLink, fromJsonLd } = await import("../server/link.js");
  const store = openStore(":memory:");
  t.after(() => store.close());
  const jobs = createJobs(store);
  jobs.saveBoard("Acme AI", { kind: "ashby", token: "acme-ai", verified: true });
  jobs.saveBoardJobs(jobs.board("acme-ai"), [{ jobId: "1", title: " VP of Sales", location: "Chicago", url: "https://jobs.ashbyhq.com/acme-ai/1" }]);
  assert.deepEqual(parseBoardLink("https://jobs.ashbyhq.com/ramp/abc-123/application"), { kind: "ashby", token: "ramp", jobId: "abc-123" });
  assert.deepEqual(parseBoardLink("https://job-boards.greenhouse.io/stripe/jobs/8172487?gh_src=x"), { kind: "greenhouse", token: "stripe", jobId: "8172487" });
  assert.deepEqual(parseBoardLink("https://jobs.eu.lever.co/acme/6ed7"), { kind: "levereu", token: "acme", jobId: "6ed7" });
  assert.equal(parseBoardLink("https://example.com/careers/1"), null);
  const ld = `<html><head><title>Careers</title><script type="application/ld+json">{"@context":"https://schema.org","@type":"JobPosting","title":"Head of Sales &amp; Partnerships","hiringOrganization":{"@type":"Organization","name":"Borealis"},"jobLocation":{"address":{"addressLocality":"Chicago","addressRegion":"IL","addressCountry":"US"}},"baseSalary":{"currency":"USD","value":{"minValue":200000,"maxValue":250000,"unitText":"YEAR"}},"datePosted":"2026-11-10T08:00:00Z"}</script></head></html>`;
  assert.deepEqual(fromJsonLd(ld), { company: "Borealis", role: "Head of Sales & Partnerships", location: "Chicago, IL, US", comp: "$200,000 to $250,000 a year", posted: "2026-11-10" });
  const asked = [], fetched = [];
  const client = { messages: { create: async (req) => { asked.push(req.messages[0].content); return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ is_job: true, company: "Cobalt", role: "VP Sales", location: "Remote", comp: "" }) }] }; } } };
  const logos = { page: async (u) => { fetched.push(u); return u.includes("borealis") ? ld : u.includes("cobalt") ? "<html><title>VP Sales at Cobalt</title><body><h1>VP Sales</h1><p>Cobalt is hiring a VP Sales. Remote.</p></body></html>" : ""; } };
  const get = async (u) => { if (u.includes("job-board/newco")) return { jobs: [{ id: "77", title: "Regional Director", location: "Austin", jobUrl: "https://jobs.ashbyhq.com/newco/77", publishedAt: "2026-11-01T00:00:00Z" }] }; throw new Error("offline"); };
  const links = createLinkReader({ jobs, logos, client, get });
  // A role the daily scan already holds comes back with its id, so it can be queued the usual way.
  const a = await links.read("https://jobs.ashbyhq.com/acme-ai/1");
  assert.deepEqual([a.ok, a.how, a.company, a.role, a.jobId], [true, "scan", "Acme AI", "VP of Sales", "ashby:acme-ai:1"]);
  // A posting on a board the app has never scanned is read from that board.
  const b = await links.read("https://jobs.ashbyhq.com/newco/77");
  assert.deepEqual([b.ok, b.how, b.company, b.role, b.location, b.jobId], [true, "board", "Newco", "Regional Director", "Austin", ""]);
  // An ordinary page: the details it publishes are used, and the AI is asked only when there are none.
  const c = await links.read("https://borealis.example/careers/head-of-sales");
  assert.deepEqual([c.ok, c.how, c.company, c.comp], [true, "page", "Borealis", "$200,000 to $250,000 a year"]);
  assert.equal(asked.length, 0);
  const d = await links.read("https://cobalt.example/jobs/vp-sales");
  assert.deepEqual([d.ok, d.how, d.company, d.role], [true, "ai", "Cobalt", "VP Sales"]);
  assert.ok(asked.length === 1 && asked[0].includes("Cobalt is hiring"));
  // The posting's full text can be read from a role's link alone, so a role added by hand can still be tailored.
  const { postingText } = await import("../server/posting.js");
  const get2 = async (u) => { if (u.includes("job-board/Hippo%20AI") || u.includes("job-board/Hippo AI")) return { jobs: [{ id: "9", title: "VP Sales", descriptionHtml: "<p>About the role</p><ul><li>Own the enterprise number</li></ul>" }] }; throw new Error("offline"); };
  assert.equal(await postingText({ url: "https://jobs.ashbyhq.com/Hippo%20AI/9", get: get2 }), "About the role\n- Own the enterprise number");
  const pageLd = `<script type="application/ld+json">{"@type":"JobPosting","title":"X","description":"&lt;p&gt;Lead the sales team&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Hire reps&lt;/li&gt;&lt;/ul&gt;"}</script>`;
  assert.equal(await postingText({ url: "https://borealis.example/careers/1", get: get2, page: async () => pageLd }), "Lead the sales team\n- Hire reps");
  assert.equal(await postingText({ url: "https://www.linkedin.com/jobs/view/1", get: get2, page: async () => { throw new Error("must not be fetched"); } }), "");
  // LinkedIn is never fetched, a dead page keeps the link, and nonsense is turned away.
  const e = await links.read("https://www.linkedin.com/jobs/view/123");
  assert.ok(!e.ok && e.postingUrl && !fetched.some((u) => u.includes("linkedin")));
  assert.deepEqual([(await links.read("https://gone.example/job")).ok, (await links.read("javascript:alert(1)")).ok, (await links.read("hello")).ok], [false, false, false]);
});

test("resume: several resumes can be kept, and a tailored copy starts from the one picked", async (t) => {
  const { createResumes } = await import("../server/resume.js");
  const { mkdtemp, rm, readdir } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const dir = await mkdtemp(join(tmpdir(), "resume-multi-"));
  const store = openStore(":memory:");
  t.after(async () => { store.close(); await rm(dir, { recursive: true, force: true }); });
  const sales = { name: "Pat Example", contact: ["pat@example.com"], summary: "Sales leader.", experience: [{ company: "Acme", title: "VP Sales", dates: "2022 - Present", location: "", bullets: ["Grew revenue to $50M ARR"] }], education: [], skills: ["Salesforce"], extra: [] };
  const partner = { ...sales, summary: "Partnerships leader.", experience: [{ company: "Acme", title: "VP Sales", dates: "2022 - Present", location: "", bullets: ["Built a partner channel of 40 resellers"] }], skills: ["Channel sales"] };
  const reply = (o) => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(o) }], usage: { input_tokens: 1, output_tokens: 1 } });
  const sent = [];
  const client = { messages: { create: async (req) => {
    const first = req.messages[0].content;
    if (Array.isArray(first)) return reply(Buffer.from(first[0].source.data, "base64").toString().includes("partner") ? partner : sales);
    if (req.system.startsWith("You compare")) { sent.push(first); return reply({ keywords: [{ term: "Channel sales", have: true }] }); }
    sent.push(first);
    return reply({ summary: first.includes("partner channel") ? "Partnerships leader." : "Sales leader.", experience: [], skills: [], left_out: [] });
  } } };
  const jobs = createJobs(store);
  jobs.saveBoard("Acme AI", { kind: "ashby", token: "acme-ai", verified: true });
  jobs.saveBoardJobs(jobs.board("acme-ai"), [{ jobId: "1", title: "Head of Sales", location: "New York", descr: "Lead the sales team." }, { jobId: "2", title: "Head of Partnerships", location: "New York", descr: "Lead the partner team." }]);
  const resumes = createResumes({ store, jobs, dir, client, get: async () => { throw new Error("offline"); } });
  const settle = async (id) => { for (let i = 0; i < 50 && (store.get("resumes", id) || {}).status === "working"; i++) await new Promise((ok) => setTimeout(ok, 5)); return store.get("resumes", id); };

  assert.equal(await resumes.upload("sales.pdf", Buffer.from("%PDF-1.4 sales")), "master");
  await settle("master");
  // A named upload adds a second resume and leaves the main one alone. A repeat of the name gets its own entry.
  const id = await resumes.upload("p.pdf", Buffer.from("%PDF-1.4 partner"), { label: "Partnerships" });
  assert.equal(id, "base-partnerships");
  const b = await settle(id);
  assert.deepEqual([b.kind, b.label, b.fileName, b.experience[0].bullets[0]], ["base", "Partnerships", "p.pdf", "Built a partner channel of 40 resellers"]);
  assert.equal(store.get("resumes", "master").experience[0].bullets[0], "Grew revenue to $50M ARR");
  assert.equal((await resumes.file(id)).toString(), "%PDF-1.4 partner");
  assert.equal((await resumes.file()).toString(), "%PDF-1.4 sales");
  // Other sections keep their place in the resume, their sub-points and their full length.
  const { tidyResume } = await import("../server/resume.js");
  const long = "Revenue results by role: " + "x".repeat(500);
  assert.deepEqual(tidyResume({ extra: [{ heading: "Key wins", after: "summary", lines: [long, "> VP of Sales: 160% attainment"] }, { heading: "Awards", after: "nowhere", lines: ["Club"] }] }).extra, [{ heading: "Key wins", after: "summary", lines: [long, "> VP of Sales: 160% attainment"] }, { heading: "Awards", lines: ["Club"] }]);
  assert.equal(await resumes.upload("p2.pdf", Buffer.from("%PDF-1.4 partner"), { label: "Partnerships" }), "base-partnerships-2");
  await settle("base-partnerships-2");
  // An id that is not one of the user's resumes cannot be written to.
  assert.equal(await resumes.upload("x.pdf", Buffer.from("%PDF-1.4 sales"), { id: "../../etc/passwd" }), "master");
  await settle("master");

  // Tailoring starts from the main resume unless another is picked, and the copy records which.
  const one = await settle((await resumes.tailor({ jobId: "ashby:acme-ai:1" })).id);
  assert.deepEqual([one.from, one.fromName, one.summary, one.experience[0].bullets[0]], ["master", "Main resume", "Sales leader.", "Grew revenue to $50M ARR"]);
  const two = await settle((await resumes.tailor({ jobId: "ashby:acme-ai:2", from: id })).id);
  assert.deepEqual([two.from, two.fromName, two.summary, two.experience[0].bullets[0]], [id, "Partnerships", "Partnerships leader.", "Built a partner channel of 40 resellers"]);
  // Tailoring the same role again keeps the resume it started from, and the keyword step reads the picked one.
  const again = await settle((await resumes.tailor({ jobId: "ashby:acme-ai:2" })).id);
  assert.equal(again.from, id);
  sent.length = 0;
  await resumes.keywords({ jobId: "ashby:acme-ai:2", from: id });
  assert.ok(sent[0].includes("partner channel"));
  // The user's default is used when nothing is picked. A deleted resume falls back to the main one.
  store.set("settings", "resume-ai", { defaultBase: id });
  store.set("roles", "acme-ai-head-of-sales", { company: "Acme AI", role: "Head of Sales", status: "Approved", jobId: "ashby:acme-ai:1" });
  store.delete("resumes", "for-acme-ai-head-of-sales");
  assert.equal(resumes.autoTailor("acme-ai-head-of-sales"), true);
  await new Promise((ok) => setTimeout(ok, 40));
  assert.equal((await settle("for-acme-ai-head-of-sales")).from, id);
  store.delete("resumes", id);
  await resumes.dropFile(id);
  assert.ok(!(await readdir(dir)).includes(id + ".pdf"));
  await resumes.dropFile("master");
  assert.ok((await readdir(dir)).includes("master.pdf")); // the main resume's file is never removed this way
  const back = await settle((await resumes.tailor({ jobId: "ashby:acme-ai:2", from: id })).id);
  assert.equal(back.from, "master");
});

test("logos: a site that redirects to its plain http address is followed over https, never over http", async (t) => {
  const { createLogos } = await import("../server/logos.js");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const dir = await mkdtemp(join(tmpdir(), "logo-redirect-"));
  const store = openStore(":memory:");
  const real = globalThis.fetch, asked = [];
  t.after(async () => { globalThis.fetch = real; store.close(); await rm(dir, { recursive: true, force: true }); });
  store.set("companies", "acme", { name: "Acme", website: "https://acme.example" });
  store.set("roles", "acme-vp", { company: "Acme", role: "VP", status: "Interviewing", contacts: [] });
  const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(200, 1)]);
  const reply = (status, body, headers = {}) => new Response(body, { status, headers });
  globalThis.fetch = async (u) => {
    const url = String(u); asked.push(url);
    if (url === "https://acme.example/") return reply(302, null, { location: "http://www.acme.example/" });
    if (url === "https://www.acme.example/") return reply(200, `<html><head><title>Acme</title><link rel="icon" href="/i.png"></head></html>`, { "content-type": "text/html" });
    if (url === "https://www.acme.example/i.png") return reply(200, png, { "content-type": "image/png" });
    return reply(404, "no");
  };
  const logos = createLogos({ store, jobs: createJobs(store), dir, resolveHost: async () => [{ address: "93.184.216.34" }] });
  const got = await logos.get("acme");
  assert.deepEqual([got && got.type, got && got.buf.length], ["image/png", png.length]);
  assert.ok(asked.length > 0 && asked.every((u) => u.startsWith("https://")));
});

test("contact platform: Apollo finds people for a role, and the app picks between platforms or none", async (t) => {
  const { createApollo } = await import("../server/apollo.js");
  const { createContacts } = await import("../server/contacts.js");
  const store = openStore(":memory:");
  t.after(() => store.close());
  store.set("roles", "acme-vp-sales", { company: "Acme", role: "VP Sales", status: "Approved", contacts: [{ name: "Dana Smith", title: "Recruiter" }], activity: [] });
  store.set("companies", "acme", { name: "Acme", website: "https://www.acme.example" });
  const calls = [];
  const people = { recruiter: [{ id: "p1", first_name: "Dana", last_name_obfuscated: "Sm***h", title: "Recruiter", has_email: true, organization: { name: "Acme" } }, { id: "p2", first_name: "Lee", last_name_obfuscated: "Wo***g", title: "Talent Partner", has_email: true, organization: { name: "Acme" } }], sales: [{ id: "p3", first_name: "Ravi", last_name_obfuscated: "Pa***l", title: "Chief Revenue Officer", has_email: true, organization: { name: "Acme" } }], founder: [{ id: "p4", first_name: "Mia", last_name_obfuscated: "Ch***n", title: "CEO", has_email: false, organization: { name: "Acme" } }] };
  const full = { p2: { first_name: "Lee", last_name: "Wong", title: "Talent Partner", email: "lee@acme.example", linkedin_url: "https://www.linkedin.com/in/lee" }, p3: { first_name: "Ravi", last_name: "Patel", title: "Chief Revenue Officer", email: "email_not_unlocked@domain.com", linkedin_url: "" }, p4: { first_name: "Mia", last_name: "Chen", title: "CEO", email: "", linkedin_url: "javascript:alert(1)" } };
  const fetchFn = async (url, init) => {
    const u = new URL(url); calls.push({ path: u.pathname, q: u.searchParams, key: init.headers["x-api-key"], method: init.method });
    const ok = (o, status = 200) => ({ ok: status < 300, status, json: async () => o });
    if (init.headers["x-api-key"] !== "good") return ok({ error_details: { code: "AUTH.AUTHENTICATION.INVALID" } }, 401);
    if (u.pathname.endsWith("/mixed_people/api_search")) { const t0 = u.searchParams.getAll("person_titles[]")[0]; return ok({ people: t0 === "recruiter" ? people.recruiter : t0 === "founder" ? people.founder : people.sales }); }
    if (u.pathname.endsWith("/people/match")) return ok({ person: full[u.searchParams.get("id")] || null });
    return ok({}, 404);
  };
  const logos = { siteFor: async () => "https://www.acme.example" };
  const apollo = createApollo({ store, logos, fetchFn, apiKey: "good", leaderTitles: () => ["marketing", "cmo"] });
  const out = await apollo.find("acme-vp-sales");
  assert.deepEqual(out, { added: 3, found: 3 });
  const role = store.get("roles", "acme-vp-sales");
  // The recruiter already on the role is not fetched again, a locked email is left empty, and an unsafe link is dropped.
  assert.deepEqual(role.contacts.map((c) => [c.name, c.email, c.linkedin, c.kind]), [["Dana Smith", undefined, undefined, undefined], ["Lee Wong", "lee@acme.example", "https://www.linkedin.com/in/lee", "From Apollo, recruiter"], ["Ravi Patel", "", "", "From Apollo, hiring leader"], ["Mia Chen", "", "", "From Apollo, founder or ceo"]]);
  const searches = calls.filter((c) => c.path.endsWith("api_search"));
  assert.ok(searches.every((c) => c.method === "POST" && c.key === "good" && c.q.get("q_organization_domains_list[]") === "acme.example"));
  assert.deepEqual(searches[1].q.getAll("person_titles[]"), ["marketing", "cmo"]); // the hiring-leader titles are the user's own
  assert.deepEqual(calls.filter((c) => c.path.endsWith("people/match")).map((c) => [c.q.get("id"), c.q.get("reveal_personal_emails"), c.q.get("reveal_phone_number")]), [["p2", "false", "false"], ["p3", "false", "false"], ["p4", "false", "false"]]);
  assert.equal(store.get("settings", "apollo").used, 3);
  // A bad key is reported in plain words and nothing is added.
  const bad = createApollo({ store, logos, fetchFn, apiKey: "wrong" });
  assert.match((await bad.find("acme-vp-sales")).message, /did not accept the key/);
  assert.equal((await createApollo({ store, logos, fetchFn, apiKey: "" }).find("acme-vp-sales")).code, "not_set_up");

  // Choosing between platforms: the one named in Settings when its keys are set, else the first that is ready, else none.
  const fake = (id, on) => ({ id, name: id.toUpperCase(), configured: () => on, find: async () => ({ added: 1, found: 1 }) });
  const none = createContacts({ store, providers: [fake("zoominfo", false), fake("apollo", false)] });
  assert.deepEqual([none.configured(), (await none.find("acme-vp-sales")).code, none.auto("acme-vp-sales")], [false, "not_set_up", false]);
  const both = createContacts({ store, providers: [fake("zoominfo", true), fake("apollo", true)] });
  assert.equal(both.status().active, "zoominfo");
  assert.equal(both.set({ provider: "apollo" }).active, "apollo");
  assert.equal((await both.find("acme-vp-sales")).name, "APOLLO");
  assert.equal(both.set({ provider: "nonsense" }).active, "apollo"); // an unknown name changes nothing
  assert.deepEqual([both.set({ provider: "none" }).configured, both.auto("acme-vp-sales")], [false, false]);
  assert.equal(both.set({ provider: "zoominfo", auto: false }).active, "zoominfo");
  assert.equal(both.auto("acme-vp-sales"), false); // switched off by the user
  assert.deepEqual([both.status().leader, both.status().leaderShown], [undefined, ["sales", "revenue", "chief revenue officer"]]); // the built-in words are shown, not saved as if the user chose them
  assert.deepEqual(both.set({ leader: ["Marketing", "CMO"] }).leaderShown, ["marketing", "cmo"]);
  const one = createContacts({ store, providers: [fake("zoominfo", false), fake("apollo", true)] });
  assert.equal(one.status().active, "apollo"); // the saved choice has no keys here, so the one that does is used
});

test("starter settings: a new copy begins with the person's own roles, and bad input falls back to the defaults", async (t) => {
  const { tidyStarter, readStarter } = await import("../server/starter.js");
  const { createScanner, DEFAULT_WATCH } = await import("../server/scanner.js");
  const { DEFAULT_SEARCH } = await import("../server/match.js");
  const mine = tidyStarter({ search: { types: [{ name: "Marketing leadership", include: ["Marketing", "marketing", "Growth"], also: ["VP"], exclude: [] }, { name: "No words", include: [] }, { name: "", include: ["x"] }], exclude: ["Intern"], regions: { europe: true, remote: false } }, watch: [{ name: "Acme", url: "https://acme.example/careers" }, { name: "Bad", url: "javascript:alert(1)" }], leaderTitles: ["Marketing", "CMO"] });
  assert.deepEqual(mine.search, { types: [{ name: "Marketing leadership", on: true, include: ["marketing", "growth"], also: ["vp"], exclude: [] }], exclude: ["intern"], regions: { us: true, europe: true, remote: false, other: false } });
  assert.deepEqual([mine.watch.companies, mine.leader], [[{ name: "Acme", url: "https://acme.example/careers", checked: "" }], ["marketing", "cmo"]]);
  assert.deepEqual([tidyStarter(null), tidyStarter({ search: { types: "nope" } }), readStarter("/no/such/file.json")], [{}, {}, {}]);
  // The example file that ships with the app is a valid starter.
  assert.equal(readStarter(decodeURIComponent(new URL("../config/starter.example.json", import.meta.url).pathname)).search.types[0].name, "Marketing leadership");
  const offline = { get: async () => { throw new Error("offline"); }, getText: async () => { throw new Error("offline"); }, seedFile: null };
  const a = openStore(":memory:"), b = openStore(":memory:");
  t.after(() => { a.close(); b.close(); });
  createScanner({ store: a, jobs: createJobs(a), ...offline, starter: mine });
  assert.deepEqual([a.get("settings", "search").types.map((x) => x.name), a.get("settings", "watch").companies.length, a.get("settings", "contacts").leader], [["Marketing leadership"], 1, ["marketing", "cmo"]]);
  // Settings that already exist are never replaced by the starter.
  a.set("settings", "search", { ...a.get("settings", "search"), exclude: ["mine"] });
  createScanner({ store: a, jobs: createJobs(a), ...offline, starter: tidyStarter({ search: { types: [{ name: "Other", include: ["other"] }] } }) });
  assert.deepEqual(a.get("settings", "search").exclude, ["mine"]);
  createScanner({ store: b, jobs: createJobs(b), ...offline, starter: {} });
  assert.deepEqual([b.get("settings", "search"), b.get("settings", "watch")], [DEFAULT_SEARCH, DEFAULT_WATCH]);
});

test("import: applications sent elsewhere are added with the import key, and nothing ended is reopened", async (t) => {
  const { createImporter, importKey } = await import("../server/importer.js");
  const dir = mkdtempSync(join(tmpdir(), "imp-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const key = importKey(join(dir, "import-key"));
  assert.match(key, /^[a-f0-9]{64}$/);
  assert.equal(importKey(join(dir, "import-key")), key, "the key is made once and kept");

  const store = openStore(":memory:");
  store.set("roles", "globex-vp-sales", { company: "Globex", role: "VP Sales", status: "Rejected", contacts: [], activity: [] });
  store.set("roles", "initech-sales-director", { company: "Initech Inc.", role: "Sales Director", status: "Approved", contacts: [], activity: [] });
  store.set("roles", "hooli-rvp", { company: "Hooli", role: "RVP", status: "Interviewing", appliedOn: "2026-01-02", postingUrl: "https://jobs.example.com/hooli/1", contacts: [], activity: [] });
  const allowedHosts = new Set();
  const server = createApp({ store, allowedHosts, importKey: key, noFetch: true });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const host = `127.0.0.1:${server.address().port}`;
  allowedHosts.add(host);
  t.after(() => { server.closeAllConnections(); server.close(); });
  const post = (headers, body) => fetch(`http://${host}/api/import/roles`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  const items = [
    { company: "Umbrella", title: "Regional Sales Director", url: "https://jobs.example.com/umbrella/9", appliedOn: "2026-02-03", ext: "x:1", letter: "Dear team,\n\n\n\nI would like to apply.  \nSam Lee" },
    { company: "Globex", title: "VP Sales", url: "https://jobs.example.com/globex/2", ext: "x:2" },
    { company: "Initech", title: "Sales  Director", ext: "x:3", appliedOn: "2026-02-03" },
    { company: "Hooli", title: "Regional VP", url: "https://jobs.example.com/hooli/1/", ext: "x:4" },
    { company: "", title: "Nothing" },
  ];

  assert.equal((await post({}, { items })).status, 403, "no key is refused");
  assert.equal((await post({ "x-import-key": "0".repeat(64) }, { items })).status, 403, "a wrong key is refused");
  assert.equal((await post({ "x-import-key": key, Origin: `http://${host}` }, { items })).status, 403, "a browser page is refused");
  assert.equal(Object.keys(store.all().roles).length, 3);

  const r = await post({ "x-import-key": key }, { source: "AIApply", items });
  assert.equal(r.status, 200);
  const out = await r.json();
  assert.deepEqual(out.added.map((a) => a.id), ["umbrella-regional-sales-director"]);
  const added = store.get("roles", "umbrella-regional-sales-director");
  assert.equal(added.status, "Applied");
  assert.equal(added.appliedOn, "2026-02-03");
  assert.equal(added.source, "AIApply");
  assert.equal(added.coverLetter, "Dear team,\n\nI would like to apply.\nSam Lee", "the cover letter is kept, tidied");
  assert.equal(store.get("settings", "imports").sources.aiapply.added, 1, "the sync is recorded for the reminder");
  assert.equal(store.get("roles", "globex-vp-sales").status, "Rejected", "a rejected role is not reopened");
  const moved = store.get("roles", "initech-sales-director");
  assert.equal(moved.status, "Applied", "a queued role moves to Applied");
  assert.equal(moved.appliedOn, "2026-02-03");
  const hooli = store.get("roles", "hooli-rvp");
  assert.equal(hooli.status, "Interviewing", "a role further along is left where it is");
  assert.equal(hooli.appliedOn, "2026-01-02");
  assert.equal(hooli.importId, "x:4", "matched by its posting link");
  assert.equal(out.skipped.length, 2);

  const again = await (await post({ "x-import-key": key }, { source: "AIApply", items })).json();
  assert.equal(again.added.length, 0, "running it twice adds nothing");
  assert.equal(again.updated.length, 0);
  assert.equal(Object.keys(store.all().roles).length, 4);

  const off = createImporter({ store, key: "" });
  assert.equal(off.allowed(""), false, "with no key the door is shut");
});
