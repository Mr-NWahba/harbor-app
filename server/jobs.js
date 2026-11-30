// Stores the jobs found on company boards and answers searches over them.
// Jobs live in their own tables, apart from the tracker's documents, because
// there can be hundreds of thousands of them and the browser only ever asks
// for one page at a time.
import { slug } from "./store.js";
import { regionsOf, placesOf, workplaceOf, functionOf, matchType, levelOf, payOf, LEVELS, DEFAULT_SEARCH } from "./match.js";

const PAGE = 40;
// Several choices for one filter arrive joined by "|".
const many = (v) => String(v || "").split("|").map((x) => x.trim()).filter(Boolean).slice(0, 25);
const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const daysAgo = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return localDate(d);
};

export function createJobs(store) {
  const db = store.raw;
  db.exec(`
    CREATE TABLE IF NOT EXISTS boards (
      slug TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT, token TEXT,
      status TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 0,
      checked_at TEXT, last_ok TEXT, last_error TEXT, open_jobs INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY, slug TEXT NOT NULL, company TEXT NOT NULL, title TEXT NOT NULL,
      location TEXT, regions TEXT, workplace TEXT, func TEXT, department TEXT, url TEXT, comp TEXT,
      posted TEXT, first_seen TEXT, last_seen TEXT, closed_at TEXT,
      match TEXT NOT NULL DEFAULT '', tracked INTEGER NOT NULL DEFAULT 0, dismissed INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS jobs_open ON jobs (closed_at, posted);
    CREATE INDEX IF NOT EXISTS jobs_slug ON jobs (slug);
  `);
  // Columns added after the first release. Each fails harmlessly if it is already there.
  for (const sql of [
    "ALTER TABLE boards ADD COLUMN source TEXT NOT NULL DEFAULT 'directory'",
    "ALTER TABLE jobs ADD COLUMN descr TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE jobs ADD COLUMN rec INTEGER",
    "ALTER TABLE jobs ADD COLUMN rec_reason TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE jobs ADD COLUMN places TEXT",
    "ALTER TABLE jobs ADD COLUMN level TEXT",
    "ALTER TABLE boards ADD COLUMN industry TEXT",
    "ALTER TABLE jobs ADD COLUMN pay INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE jobs ADD COLUMN rec_detail TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE jobs ADD COLUMN rec_deep INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE jobs ADD COLUMN reviewed INTEGER NOT NULL DEFAULT 0",
  ]) {
    try {
      db.exec(sql);
    } catch {}
  }
  db.exec("CREATE INDEX IF NOT EXISTS boards_token ON boards (kind, token)");
  // Give older rows their place codes (one-time, after the map was added).
  {
    const todo = db.prepare("SELECT id, location, regions FROM jobs WHERE places IS NULL").all();
    if (todo.length) {
      const set = db.prepare("UPDATE jobs SET places = ? WHERE id = ?");
      db.exec("BEGIN");
      for (const r of todo) set.run("," + placesOf(r.location, String(r.regions || "").split(",").filter(Boolean)).join(",") + ",", r.id);
      db.exec("COMMIT");
    }
  }
  // Give older rows their seniority and pay figure (one-time, after those filters were added).
  {
    const todo = db.prepare("SELECT id, title, comp FROM jobs WHERE level IS NULL").all();
    if (todo.length) {
      const set = db.prepare("UPDATE jobs SET level = ?, pay = ? WHERE id = ?");
      db.exec("BEGIN");
      for (const r of todo) set.run(levelOf(r.title), payOf(r.comp), r.id);
      db.exec("COMMIT");
    }
  }
  const SIZES = { small: [1, 9], medium: [10, 49], large: [50, 249], xlarge: [250, 100000000] };
  // The old combined "Professional Services & Staffing" label was split in two (2026-11-18). Clear it
  // so those companies are labelled again as either consulting or staffing on the next labelling run.
  db.exec("UPDATE boards SET industry = NULL WHERE industry = 'Professional Services & Staffing'");

  const q = {
    boardByToken: db.prepare("SELECT 1 AS x FROM boards WHERE kind = ? AND token = ?"),
    boardSeed: db.prepare("INSERT OR IGNORE INTO boards (slug, name, kind, token, status, verified, checked_at, source) VALUES (?, ?, ?, ?, 'ok', 0, ?, 'discovered')"),
    boardName: db.prepare("UPDATE boards SET name = ? WHERE slug = ?"),
    boardGone: db.prepare("UPDATE boards SET status = 'gone', last_error = ?, checked_at = ? WHERE slug = ?"),
    jobsRename: db.prepare("UPDATE jobs SET company = ? WHERE slug = ?"),
    purge: db.prepare("DELETE FROM jobs WHERE closed_at IS NOT NULL AND closed_at < ? AND tracked = 0"),
    board: db.prepare("SELECT * FROM boards WHERE slug = ?"),
    boards: db.prepare("SELECT * FROM boards ORDER BY name"),
    boardPut: db.prepare(
      "INSERT INTO boards (slug, name, kind, token, status, verified, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT (slug) DO UPDATE SET name = excluded.name, kind = excluded.kind, token = excluded.token, status = excluded.status, verified = excluded.verified, checked_at = excluded.checked_at"
    ),
    boardOk: db.prepare("UPDATE boards SET last_ok = ?, last_error = NULL, open_jobs = ? WHERE slug = ?"),
    boardErr: db.prepare("UPDATE boards SET last_error = ? WHERE slug = ?"),
    job: db.prepare("SELECT * FROM jobs WHERE id = ?"),
    jobHas: db.prepare("SELECT 1 AS x FROM jobs WHERE id = ?"),
    jobPut: db.prepare(
      "INSERT INTO jobs (id, slug, company, title, location, regions, workplace, func, department, url, comp, posted, first_seen, last_seen, match, descr, places, level, pay) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT (id) DO UPDATE SET company = excluded.company, title = excluded.title, location = excluded.location, regions = excluded.regions, " +
        "workplace = excluded.workplace, func = excluded.func, department = excluded.department, url = excluded.url, comp = excluded.comp, " +
        "posted = CASE WHEN jobs.posted = '' THEN excluded.posted ELSE jobs.posted END, last_seen = excluded.last_seen, closed_at = NULL, match = excluded.match, descr = excluded.descr, places = excluded.places, level = excluded.level, pay = excluded.pay"
    ),
    closeMissing: db.prepare("UPDATE jobs SET closed_at = ? WHERE slug = ? AND closed_at IS NULL AND last_seen <> ?"),
    openForMatch: db.prepare("SELECT id, title, regions, match FROM jobs WHERE closed_at IS NULL"),
    setMatch: db.prepare("UPDATE jobs SET match = ? WHERE id = ?"),
    setTracked: db.prepare("UPDATE jobs SET tracked = ? WHERE id = ?"),
    setDismissed: db.prepare("UPDATE jobs SET dismissed = ? WHERE id = ?"),
    unscored: db.prepare("SELECT id, company, title, location, workplace, comp, descr, level, (SELECT industry FROM boards b WHERE b.slug = jobs.slug) AS industry FROM jobs WHERE closed_at IS NULL AND match <> '' AND dismissed = 0 AND tracked = 0 AND rec IS NULL ORDER BY posted DESC LIMIT ?"),
    setScore: db.prepare("UPDATE jobs SET rec = ?, rec_reason = ?, rec_detail = ?, rec_deep = ? WHERE id = ?"),
    deepTodo: db.prepare("SELECT id, company, title, location, workplace, comp, descr, level, rec, (SELECT industry FROM boards b WHERE b.slug = jobs.slug) AS industry FROM jobs WHERE closed_at IS NULL AND match <> '' AND dismissed = 0 AND tracked = 0 AND rec >= ? AND rec_deep = 0 ORDER BY rec DESC, posted DESC LIMIT ?"),
  };
  const config = () => store.get("settings", "search") || DEFAULT_SEARCH;
  const inTx = (fn) => {
    db.exec("BEGIN");
    try {
      const out = fn();
      db.exec("COMMIT");
      return out;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };

  return {
    config,
    board: (s) => q.board.get(s) || null,
    boards: () => q.boards.all(),
    saveBoard(company, found) {
      q.boardPut.run(slug(company), company, found ? found.kind : null, found ? found.token : null, found ? "ok" : "none", found && found.verified ? 1 : 0, new Date().toISOString());
    },
    boardFailed: (s, message) => void q.boardErr.run(String(message).slice(0, 200), s),
    // A board that no longer exists is not asked again.
    boardGone: (s, message) => void q.boardGone.run(String(message).slice(0, 200), new Date().toISOString(), s),
    renameBoard(s, name) {
      q.boardName.run(name, s);
      q.jobsRename.run(name, s);
    },
    // Add boards found by "npm run discover". Companies already known are left alone.
    seedBoards(seed, pretty) {
      const now = new Date().toISOString();
      return inTx(() => {
        let added = 0;
        for (const [kind, tokens] of Object.entries((seed && seed.boards) || {})) {
          for (const token of tokens) {
            if (q.boardByToken.get(kind, token)) continue;
            added += q.boardSeed.run(slug(token), pretty(token), kind, token, now).changes;
          }
        }
        return added;
      });
    },
    purgeClosed: (before) => q.purge.run(before).changes,
    // One posting address that is not on the hiring service's own site (used to find the company's website).
    outsideUrl(s) {
      const r = db.prepare("SELECT url FROM jobs WHERE slug = ? AND url LIKE 'https://%' AND url NOT LIKE '%greenhouse.io%' LIMIT 1").get(s);
      return r ? r.url : "";
    },
    // Industry labels (server/industry.js)
    unlabelled(limit) {
      const sample = db.prepare("SELECT DISTINCT title FROM jobs WHERE slug = ? AND closed_at IS NULL LIMIT 8");
      return db.prepare("SELECT slug, name FROM boards WHERE status = 'ok' AND open_jobs > 0 AND industry IS NULL ORDER BY open_jobs DESC LIMIT ?").all(limit)
        .map((b) => ({ slug: b.slug, name: b.name, titles: sample.all(b.slug).map((r) => String(r.title).slice(0, 70)) }));
    },
    saveIndustries(list) {
      const set = db.prepare("UPDATE boards SET industry = ? WHERE slug = ?");
      inTx(() => list.forEach((r) => set.run(r.industry, r.slug)));
    },
    industryCounts() {
      const r = db.prepare("SELECT SUM(CASE WHEN industry IS NOT NULL THEN 1 ELSE 0 END) AS labelled, SUM(CASE WHEN industry IS NULL THEN 1 ELSE 0 END) AS waiting FROM boards WHERE status = 'ok' AND open_jobs > 0").get();
      const by = Object.fromEntries(db.prepare("SELECT industry, COUNT(*) AS n FROM boards WHERE status = 'ok' AND open_jobs > 0 AND industry IS NOT NULL GROUP BY industry").all().map((x) => [x.industry, x.n]));
      return { labelled: r.labelled || 0, waiting: r.waiting || 0, by };
    },
    // AI recommendations (server/recommend.js)
    unscored: (limit) => q.unscored.all(limit),
    saveScores: (list, deep = 0) => inTx(() => list.forEach((r) => q.setScore.run(r.score, r.reason, r.detail ? JSON.stringify(r.detail) : "", deep, r.id))),
    // The daily review: recommended roles the user has not accepted, hidden or skipped yet, best fit first.
    review(min, limit = 12) {
      const where = "closed_at IS NULL AND match <> '' AND dismissed = 0 AND tracked = 0 AND reviewed = 0 AND rec >= ?";
      const jobsList = db.prepare(`SELECT id, slug, company, title, location, workplace, func, url, comp, posted, first_seen, match, rec, rec_reason, rec_detail, rec_deep, level, descr, (SELECT industry FROM boards b WHERE b.slug = jobs.slug) AS industry FROM jobs WHERE ${where} ORDER BY rec DESC, posted DESC, company, title LIMIT ?`).all(min, limit);
      const c = db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN first_seen >= ? THEN 1 ELSE 0 END) AS fresh FROM jobs WHERE ${where}`).get(daysAgo(1), min);
      return { total: c.total || 0, fresh: c.fresh || 0, jobs: jobsList };
    },
    // "Skip for now" takes a role out of the review without hiding it from Jobs.
    markReviewed: (id, on = true) => db.prepare("UPDATE jobs SET reviewed = ? WHERE id = ?").run(on ? 1 : 0, id).changes > 0,
    // The best first-pass scores that have not had the in-depth second read yet.
    deepTodo: (min, limit) => q.deepTodo.all(min, limit),
    markDeep: (id, n) => db.prepare("UPDATE jobs SET rec_deep = ? WHERE id = ?").run(n, id),
    // Forget every score, so everything is scored again against a new fit profile.
    resetScores: () => db.exec("UPDATE jobs SET rec = NULL, rec_reason = '', rec_detail = '', rec_deep = 0 WHERE rec IS NOT NULL"),
    // What the user did with roles lately, as examples for scoring.
    signals: () => ({
      queued: db.prepare("SELECT company, title FROM jobs WHERE tracked = 1 ORDER BY last_seen DESC, posted DESC LIMIT 15").all(),
      hidden: db.prepare("SELECT company, title FROM jobs WHERE dismissed = 1 AND tracked = 0 ORDER BY last_seen DESC, posted DESC LIMIT 15").all(),
    }),
    // About ten real roles spread from strong to weak, one per company, for the user to rate.
    samples() {
      const rows = db.prepare("SELECT id, company, title, location, workplace, comp, level, rec, rec_reason, descr, (SELECT industry FROM boards b WHERE b.slug = jobs.slug) AS industry FROM jobs WHERE closed_at IS NULL AND match <> '' AND dismissed = 0 AND tracked = 0 ORDER BY COALESCE(rec, 50) DESC, posted DESC LIMIT 600").all();
      const seen = new Set(), one = rows.filter((r) => !seen.has(r.company) && seen.add(r.company));
      const pick = [], take = (from, n) => one.slice(from, from + n).forEach((r) => pick.includes(r) || pick.push(r));
      take(0, 4); take(Math.floor(one.length * 0.35), 3); take(Math.floor(one.length * 0.7), 3);
      return pick.slice(0, 10);
    },
    // What the app holds on one company, as source text for "companies like these".
    companyFacts(slugOf) {
      const board = db.prepare("SELECT name, industry, open_jobs FROM boards WHERE slug = ?").get(slugOf);
      if (!board) return null;
      return { name: board.name, industry: board.industry || "", openRoles: board.open_jobs || 0, titles: db.prepare("SELECT title FROM jobs WHERE slug = ? AND closed_at IS NULL ORDER BY posted DESC LIMIT 14").all(slugOf).map((r) => r.title) };
    },
    // Companies in the given industries that have open roles matching the user's search, best fit first.
    similar(industries, skip = []) {
      if (!industries.length) return [];
      const marks = industries.map(() => "?").join(",");
      return db.prepare(`SELECT b.slug, b.name, b.industry, COUNT(*) AS roles, MAX(j.rec) AS best FROM jobs j JOIN boards b ON b.slug = j.slug WHERE j.closed_at IS NULL AND j.match <> '' AND j.dismissed = 0 AND b.industry IN (${marks}) GROUP BY b.slug ORDER BY COALESCE(MAX(j.rec), 0) DESC, roles DESC LIMIT 60`).all(...industries).filter((r) => !skip.includes(r.slug)).slice(0, 30);
    },
    recCounts() {
      const r = db.prepare("SELECT SUM(CASE WHEN rec IS NOT NULL THEN 1 ELSE 0 END) AS scored, SUM(CASE WHEN rec IS NULL THEN 1 ELSE 0 END) AS waiting, SUM(CASE WHEN rec >= 75 THEN 1 ELSE 0 END) AS recommended FROM jobs WHERE closed_at IS NULL AND match <> '' AND dismissed = 0 AND tracked = 0").get();
      return { scored: r.scored || 0, waiting: r.waiting || 0, recommended: r.recommended || 0 };
    },
    boardSummary() {
      const rows = db.prepare("SELECT status, source, COUNT(*) AS n FROM boards GROUP BY status, source").all();
      const sum = (f) => rows.filter(f).reduce((a, r) => a + r.n, 0);
      return {
        reading: sum((r) => r.status === "ok"),
        discovered: sum((r) => r.status === "ok" && r.source === "discovered"),
        gone: sum((r) => r.status === "gone"),
        missing: db.prepare("SELECT name FROM boards WHERE status = 'none' AND source = 'directory' ORDER BY name").all().map((r) => r.name),
      };
    },

    // Save everything a board lists right now. Returns how many jobs are new and how many of those match.
    saveBoardJobs(board, list, stamp = new Date().toISOString()) {
      const cfg = config(), today = localDate();
      return inTx(() => {
        let added = 0, matched = 0, kept = 0;
        const keepOther = !!(cfg.regions && cfg.regions.other);
        for (const j of list) {
          const id = `${board.kind}:${board.token}:${j.jobId}`;
          const regions = regionsOf(j.location);
          // Roles outside the user's regions are not stored at all, to keep the list focused.
          if (!keepOther && regions.length === 1 && regions[0] === "other") continue;
          kept++;
          const match = matchType({ title: j.title, regions }, cfg);
          const isNew = !q.jobHas.get(id);
          q.jobPut.run(
            id, board.slug, j.company || board.name, String(j.title).slice(0, 300), String(j.location || "").slice(0, 300), "," + regions.join(",") + ",",
            workplaceOf(j.workplace, j.location, j.isRemote), functionOf(j.title, j.department), String(j.department || "").slice(0, 200),
            j.url || "", String(j.comp || "").slice(0, 200), j.posted || today, today, stamp, match,
            match ? String(j.descr || "") : "", // the description snippet is only kept for matches
            "," + placesOf(j.location, regions).join(",") + ",",
            levelOf(j.title), payOf(j.comp)
          );
          if (isNew) {
            added++;
            if (match) matched++;
          }
        }
        // Anything this board no longer lists has closed.
        q.closeMissing.run(stamp, board.slug, stamp);
        q.boardOk.run(stamp, kept, board.slug);
        return { added, matched };
      });
    },

    // Re-check every open job against the role types (after the user edits them).
    // What a search setup would catch, without changing anything: how many open roles each kind of
    // role matches by itself, a few example titles, and the change against what is matched today.
    preview(cfg = config(), extra = null) {
      const c = extra ? { ...cfg, types: (cfg.types || []).concat([{ ...extra, on: true }]) } : cfg;
      const alone = (c.types || []).map((t) => ({ ...c, types: [{ ...t, on: true }] }));
      const types = (c.types || []).map((t) => ({ name: t.name || "", count: 0, examples: [] }));
      let total = 0, added = 0, removed = 0;
      for (const r of db.prepare("SELECT title, company, regions, match FROM jobs WHERE closed_at IS NULL").all()) {
        const job = { title: r.title, regions: String(r.regions || "").split(",").filter(Boolean) }, m = matchType(job, c);
        if (m) total++;
        if (m && !r.match) added++; else if (!m && r.match) removed++;
        for (let i = 0; i < alone.length; i++) {
          if (!types[i].name || !matchType(job, alone[i])) continue;
          types[i].count++;
          if (types[i].examples.length < 3 && !types[i].examples.some((e) => e.company === r.company)) types[i].examples.push({ title: r.title, company: r.company });
        }
      }
      return { total, added, removed, types };
    },
    rematch(cfg = config()) {
      return inTx(() => {
        let changed = 0;
        for (const r of q.openForMatch.all()) {
          const m = matchType({ title: r.title, regions: String(r.regions || "").split(",").filter(Boolean) }, cfg);
          if (m !== r.match) {
            q.setMatch.run(m, r.id);
            changed++;
          }
        }
        return changed;
      });
    },

    // The conditions shared by the Jobs list and the map.
    filters(p = {}, usePlace = true) {
      const where = ["closed_at IS NULL"], args = [];
      if (p.company) {
        where.push("slug = ?");
        args.push(String(p.company));
      }
      if (usePlace && /^[A-Z]{2}(-[A-Z]{2})?$/.test(p.place || "")) where.push("places LIKE '%," + p.place + ",%'");
      const funcs = many(p.func);
      if (funcs.length) {
        where.push("func IN (" + funcs.map(() => "?").join(",") + ")");
        args.push(...funcs);
      }
      return this.moreFilters(p, where, args);
    },
    moreFilters(p, where, args) {
      // Roles marked "Not for me" are hidden everywhere, unless the user asks to see them.
      where.push(p.hidden ? "dismissed = 1" : "dismissed = 0");
      if (p.tab === "matches") where.push("match <> '' AND tracked = 0");
      if (p.tab === "sales") where.push("func IN ('Sales', 'Partnerships')");
      if (p.q) {
        where.push("(title LIKE ? OR company LIKE ? OR location LIKE ?)");
        const like = "%" + String(p.q).slice(0, 80).replace(/[%_]/g, " ") + "%";
        args.push(like, like, like);
      }
      const regions = many(p.region).filter((r) => ["us", "europe", "remote", "other"].includes(r));
      if (regions.length) where.push("(" + regions.map((r) => "regions LIKE '%," + r + ",%'").join(" OR ") + ")");
      const places = many(p.workplace).filter((w) => ["Remote", "Hybrid", "Onsite"].includes(w));
      if (places.length) {
        where.push("workplace IN (" + places.map(() => "?").join(",") + ")");
        args.push(...places);
      }
      // Job titles: show roles matching any of these. A title matches when it
      // contains every word of the phrase, in any order.
      const titles = many(p.titles).slice(0, 15).map((t) => t.split(/[\s,]+/).filter(Boolean).slice(0, 6)).filter((w) => w.length);
      if (titles.length) {
        where.push("(" + titles.map((words) => "(" + words.map(() => "title LIKE ?").join(" AND ") + ")").join(" OR ") + ")");
        for (const words of titles) args.push(...words.map((w) => "%" + w.slice(0, 40).replace(/[%_]/g, " ") + "%"));
      }
      if (p.fresh) {
        where.push("posted >= ?");
        args.push(daysAgo(7));
      }
      const types = many(p.type);
      if (types.length) {
        where.push("match IN (" + types.map(() => "?").join(",") + ")");
        args.push(...types);
      }
      if (p.rec) where.push("rec >= 75");
      const minrec = Number(p.minrec);
      if ([60, 75, 85].includes(minrec)) where.push("rec >= " + minrec);
      if (p.tab === "sales" && (p.sub === "Sales" || p.sub === "Partnerships")) {
        where.push("func = ?");
        args.push(p.sub);
      }
      const levels = String(p.level || "").split(",").filter((l) => LEVELS.includes(l));
      if (levels.length) {
        where.push("level IN (" + levels.map(() => "?").join(",") + ")");
        args.push(...levels);
      }
      if (SIZES[p.size]) {
        where.push("slug IN (SELECT slug FROM boards WHERE open_jobs BETWEEN ? AND ?)");
        args.push(...SIZES[p.size]);
      }
      if (p.paid) where.push("pay > 0");
      const minpay = Number(p.minpay);
      if (minpay >= 50000 && minpay <= 1000000) {
        where.push("pay >= ?");
        args.push(Math.round(minpay));
      }
      // Industries: show only the chosen ones, and never the ones hidden in Settings.
      const only = String(p.industry || "").split("|").map((x) => x.trim()).filter(Boolean).slice(0, 20);
      if (only.length) {
        where.push("slug IN (SELECT slug FROM boards WHERE industry IN (" + only.map(() => "?").join(",") + "))");
        args.push(...only);
      }
      const hidden = (config().hideIndustries || []).filter((x) => typeof x === "string").slice(0, 30);
      if (hidden.length) {
        where.push("slug NOT IN (SELECT slug FROM boards WHERE industry IN (" + hidden.map(() => "?").join(",") + "))");
        args.push(...hidden);
      }
      // Words the user never wants to see in a title.
      for (const word of String(p.not || "").split(",").map((w) => w.trim()).filter(Boolean).slice(0, 12)) {
        where.push("title NOT LIKE ?");
        args.push("%" + word.slice(0, 40).replace(/[%_]/g, " ") + "%");
      }
      return { where, args };
    },
    // Companies and roles per state or country, for the map.
    mapCounts(p = {}) {
      const { where, args } = this.filters(p, false);
      const rows = db.prepare(`SELECT places, slug, match, rec FROM jobs WHERE ${where.join(" AND ")}`).all(...args);
      const out = {};
      for (const r of rows) {
        for (const code of String(r.places || "").split(",")) {
          if (!code) continue;
          const o = out[code] || (out[code] = { roles: 0, matches: 0, recommended: 0, companies: new Set() });
          o.roles++;
          o.companies.add(r.slug);
          if (r.match) o.matches++;
          if (r.rec >= 75) o.recommended++;
        }
      }
      return Object.fromEntries(Object.entries(out).map(([k, o]) => [k, { roles: o.roles, matches: o.matches, recommended: o.recommended, companies: o.companies.size }]));
    },
    // One page of open jobs for the Jobs screen.
    search(p = {}) {
      const { where, args } = this.filters({ ...p, func: "" });
      const base = where.join(" AND ");
      const facets = Object.fromEntries(db.prepare(`SELECT func, COUNT(*) AS n FROM jobs WHERE ${base} GROUP BY func ORDER BY n DESC`).all(...args).map((r) => [r.func, r.n]));
      let full = base;
      const fargs = args.slice();
      const pickFunc = many(p.func);
      if (pickFunc.length) {
        full += " AND func IN (" + pickFunc.map(() => "?").join(",") + ")";
        fargs.push(...pickFunc);
      }
      const total = db.prepare(`SELECT COUNT(*) AS n FROM jobs WHERE ${full}`).get(...fargs).n;
      const page = Math.max(0, Number(p.page) || 0);
      const rows = db
        .prepare(`SELECT id, slug, company, title, location, workplace, func, url, comp, posted, match, tracked, dismissed, rec, rec_reason, rec_detail, rec_deep, level, (SELECT open_jobs FROM boards b WHERE b.slug = jobs.slug) AS size, (SELECT industry FROM boards b WHERE b.slug = jobs.slug) AS industry FROM jobs WHERE ${full} ORDER BY ${p.sort === "fit" || (p.tab === "matches" && !p.sort) ? "COALESCE(rec, -1) DESC, posted DESC, company, title" : p.sort === "company" ? "company COLLATE NOCASE, posted DESC, title" : p.sort === "small" || p.sort === "big" ? `(SELECT open_jobs FROM boards b WHERE b.slug = jobs.slug) ${p.sort === "small" ? "ASC" : "DESC"}, company COLLATE NOCASE, posted DESC` : p.sort === "pay" ? "pay DESC, posted DESC" : "posted DESC, company, title"} LIMIT ${PAGE} OFFSET ${page * PAGE}`)
        .all(...fargs);
      return { total, page, pageSize: PAGE, jobs: rows, facets };
    },
    counts() {
      const r = db.prepare("SELECT COUNT(*) AS open, SUM(CASE WHEN match <> '' AND dismissed = 0 AND tracked = 0 THEN 1 ELSE 0 END) AS matches, SUM(CASE WHEN match <> '' AND dismissed = 0 AND tracked = 0 AND rec >= 75 THEN 1 ELSE 0 END) AS recommended, SUM(CASE WHEN func IN ('Sales', 'Partnerships') THEN 1 ELSE 0 END) AS sales FROM jobs WHERE closed_at IS NULL").get();
      return { open: r.open || 0, matches: r.matches || 0, recommended: r.recommended || 0, sales: r.sales || 0 };
    },

    // The scanned job behind a tracked role, if there is one: by its id, its posting address, or company and title.
    jobFor({ jobId, url, company, title }) {
      if (jobId) { const j = q.job.get(jobId); if (j) return j; }
      if (url) { const j = db.prepare("SELECT * FROM jobs WHERE url = ? LIMIT 1").get(String(url)); if (j) return j; }
      if (company && title) return db.prepare("SELECT * FROM jobs WHERE company = ? COLLATE NOCASE AND title = ? COLLATE NOCASE ORDER BY closed_at IS NOT NULL LIMIT 1").get(String(company), String(title)) || null;
      return null;
    },
    // Where to fetch one posting's full text from, plus the stored snippet as a fallback.
    detailRef(id) {
      const j = q.job.get(id);
      if (!j) return null;
      const [kind, token, ...rest] = String(id).split(":");
      return { kind, token, jobId: rest.join(":"), descr: j.descr || "" };
    },
    // "Add to queue": turn a job into a tracked role, ready for the user to apply.
    track(id, stage = "Approved") {
      const j = q.job.get(id);
      if (!j) return null;
      const roleId = slug(j.company + "-" + j.title);
      let role = store.get("roles", roleId);
      const created = !role;
      if (!role) {
        const today = localDate();
        role = store.set("roles", roleId, {
          company: j.company, role: j.title, location: j.location || "", postingUrl: j.url || "", packetUrl: "",
          fit: j.match || j.func || "", status: stage, found: today, posted: j.posted || "", fresh: !!j.posted && j.posted >= daysAgo(7),
          comp: j.comp || "", gap: "", notes: "", contacts: [], source: "scan", jobId: j.id,
          activity: [{ at: new Date().toISOString(), text: "Added to your queue from the Jobs screen" }],
        });
      }
      q.setTracked.run(1, id);
      return { roleId, role, created };
    },
    // A role removed from the tracker should not show as queued, or come back as a match.
    dropFromQueue(id) {
      db.prepare("UPDATE jobs SET tracked = 0, dismissed = 1 WHERE id = ?").run(id);
    },
    dismiss(id, on = true) {
      if (!q.job.get(id)) return false;
      q.setDismissed.run(on ? 1 : 0, id);
      return true;
    },
  };
}
