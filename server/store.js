// The database. Every record is a JSON document kept in one SQLite file.
// Nothing else in the app touches SQLite, so this file is the only one that
// changes if the app later moves to a hosted database such as Postgres.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DB_PATH = process.env.TRACKER_DB || resolve(ROOT, "var", "tracker.db");

export const COLLECTIONS = ["roles", "interviews", "leads", "companies", "settings", "resumes", "inbox", "funding"];
const ID_RE = /^[a-z0-9][a-z0-9-]{0,99}$/;

export const validCollection = (c) => COLLECTIONS.includes(c);
export const validId = (id) => typeof id === "string" && ID_RE.test(id);
export const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// Same slug rule as the screens use. A role ID is slug(company + "-" + role).
export const slug = (s) =>
  String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "x";

// An update only changes the fields it names. Nested objects (such as a role's
// outreach) are merged field by field. Lists (contacts, activity) are replaced whole.
export function merge(base, patch) {
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? merge(out[k], v) : v;
  }
  return out;
}

// Older data may say "Closed". That stage is now called Withdrew.
export function normalize(collection, data) {
  if (collection === "roles" && data.status === "Closed") return { ...data, status: "Withdrew" };
  return data;
}

export function openStore(path = DB_PATH) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS docs (
      collection TEXT NOT NULL,
      id         TEXT NOT NULL,
      data       TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (collection, id)
    );
    -- Login settings and signed-in sessions. Kept apart from the records above
    -- so they can never be read through the app's data requests or end up in a backup.
    CREATE TABLE IF NOT EXISTS auth (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
  `);
  const a = {
    get: db.prepare("SELECT value FROM auth WHERE key = ?"),
    set: db.prepare("INSERT INTO auth (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value"),
    del: db.prepare("DELETE FROM auth WHERE key = ?"),
    sAdd: db.prepare("INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)"),
    sGet: db.prepare("SELECT expires_at FROM sessions WHERE token_hash = ?"),
    sDel: db.prepare("DELETE FROM sessions WHERE token_hash = ?"),
    sClear: db.prepare("DELETE FROM sessions"),
    sPrune: db.prepare("DELETE FROM sessions WHERE expires_at <= ?"),
  };
  const q = {
    all: db.prepare("SELECT collection, id, data FROM docs"),
    list: db.prepare("SELECT id, data FROM docs WHERE collection = ? ORDER BY id"),
    get: db.prepare("SELECT data FROM docs WHERE collection = ? AND id = ?"),
    put: db.prepare(
      "INSERT INTO docs (collection, id, data, updated_at) VALUES (?, ?, ?, ?) " +
        "ON CONFLICT (collection, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at"
    ),
    del: db.prepare("DELETE FROM docs WHERE collection = ? AND id = ?"),
    count: db.prepare("SELECT collection, COUNT(*) AS n FROM docs GROUP BY collection"),
  };
  const now = () => new Date().toISOString();

  return {
    path,
    raw: db, // for the jobs tables (server/jobs.js)
    // Everything, grouped by collection: { roles: { id: data }, ... }
    all() {
      const out = Object.fromEntries(COLLECTIONS.map((c) => [c, {}]));
      for (const r of q.all.all()) if (out[r.collection]) out[r.collection][r.id] = JSON.parse(r.data);
      return out;
    },
    list(collection) {
      return q.list.all(collection).map((r) => ({ id: r.id, data: JSON.parse(r.data) }));
    },
    get(collection, id) {
      const r = q.get.get(collection, id);
      return r ? JSON.parse(r.data) : null;
    },
    // Replace the whole record.
    set(collection, id, data) {
      const doc = normalize(collection, data);
      q.put.run(collection, id, JSON.stringify(doc), now());
      return doc;
    },
    // Change only the named fields. Returns null if the record does not exist.
    update(collection, id, patch) {
      const cur = this.get(collection, id);
      if (!cur) return null;
      return this.set(collection, id, merge(cur, patch));
    },
    delete(collection, id) {
      return q.del.run(collection, id).changes > 0;
    },
    counts() {
      const out = Object.fromEntries(COLLECTIONS.map((c) => [c, 0]));
      for (const r of q.count.all()) out[r.collection] = r.n;
      return out;
    },
    authGet: (key) => a.get.get(key)?.value ?? null,
    authSet: (key, value) => void a.set.run(key, String(value)),
    authDelete: (key) => void a.del.run(key),
    sessionAdd: (hash, expiresAt) => void a.sAdd.run(hash, expiresAt),
    sessionValid(hash, now = Date.now()) {
      const r = a.sGet.get(hash);
      return !!r && r.expires_at > now;
    },
    sessionDelete: (hash) => void a.sDel.run(hash),
    sessionsClear: () => void a.sClear.run(),
    sessionsPrune: (now = Date.now()) => void a.sPrune.run(now),
    close() {
      db.close();
    },
  };
}
