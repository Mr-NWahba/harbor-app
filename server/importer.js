// Applications sent somewhere else (for example by AIApply), brought into the tracker.
//
// The request does not come from the app's own pages, so it cannot carry the sign-in
// cookie. It is checked by a long random key kept in a file beside the database, which
// only someone who can already read the database can see. The key never leaves that
// machine: the sync script reads it there and calls this server on the same machine.
//
// This only ever adds a role in Applied or marks a queued role as applied. It never
// reopens a role that is Rejected or Withdrew, never deletes, and sends nothing out
// except reading a public job posting to fill in its location and pay.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { slug, DB_PATH } from "./store.js";

export const keyFile = (dbPath = DB_PATH) => resolve(dirname(dbPath), "import-key");

// Read the key, making one the first time.
export function importKey(file = keyFile()) {
  try {
    if (existsSync(file)) {
      const k = readFileSync(file, "utf8").trim();
      if (/^[a-f0-9]{64}$/.test(k)) return k;
    }
    const k = randomBytes(32).toString("hex");
    writeFileSync(file, k + "\n", { mode: 0o600 });
    chmodSync(file, 0o600);
    return k;
  } catch {
    return "";
  }
}

const one = (v, max) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
// The same company or title written slightly differently.
const coKey = (s) => String(s || "").toLowerCase().replace(/&/g, " and ").replace(/\b(inc|llc|ltd|corp|corporation|co|gmbh|plc|careers)\b\.?/g, " ").replace(/[^a-z0-9]+/g, "");
const titleKey = (s) => String(s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const urlKey = (s) => {
  try {
    const u = new URL(String(s || ""));
    return (u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/+$/, "")).toLowerCase();
  } catch {
    return "";
  }
};
const ENDED = ["Rejected", "Withdrew", "Closed"];
const QUEUED = ["Needs review", "Approved"];

export function createImporter({ store, links = null, onDoc = () => {}, key = importKey() }) {
  const allowed = (given) => {
    const a = Buffer.from(String(given || "")), b = Buffer.from(key || "");
    return !!key && a.length === b.length && timingSafeEqual(a, b);
  };

  function find(item, roles) {
    const ext = item.ext, uk = urlKey(item.url), ck = coKey(item.company), tk = titleKey(item.title);
    const all = Object.entries(roles);
    return (ext && all.find(([, r]) => r && r.importId === ext))
      || (uk && all.find(([, r]) => r && urlKey(r.postingUrl) === uk))
      || all.find(([id]) => id === slug(item.company + "-" + item.title))
      || all.find(([, r]) => r && coKey(r.company) === ck && titleKey(r.role) === tk)
      || null;
  }

  return {
    allowed,
    // items: [{ company, title, url, appliedOn, ext }]. Returns what happened to each.
    async run({ source, items }) {
      const from = one(source, 40) || "Import";
      const out = { added: [], updated: [], skipped: [] };
      for (const raw of (Array.isArray(items) ? items : []).slice(0, 200)) {
        const item = { company: one(raw && raw.company, 120), title: one(raw && raw.title, 160), url: one(raw && raw.url, 600), ext: one(raw && raw.ext, 120), appliedOn: isDate(raw && raw.appliedOn) ? raw.appliedOn : localDate(), letter: String((raw && raw.letter) || "").replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 8000) };
        const label = `${item.company} · ${item.title}`;
        if (!item.company || !item.title) { out.skipped.push({ role: label, why: "No company or title" }); continue; }
        if (item.url && !/^https:\/\//i.test(item.url)) item.url = "";
        const roles = store.all().roles || {};
        const hit = find(item, roles);
        const now = new Date().toISOString();
        if (hit) {
          const [id, r] = hit;
          if (ENDED.includes(r.status)) { out.skipped.push({ role: label, why: `Already in the tracker as ${r.status === "Closed" ? "Withdrew" : r.status}` }); continue; }
          const patch = {};
          if (item.ext && !r.importId) patch.importId = item.ext;
          if (item.url && !r.postingUrl) patch.postingUrl = item.url;
          if (item.letter && !r.coverLetter) { patch.coverLetter = item.letter; patch.coverLetterFrom = from; }
          if (QUEUED.includes(r.status)) {
            patch.status = "Applied";
            if (!r.appliedOn) patch.appliedOn = item.appliedOn;
            patch.activity = (r.activity || []).concat([{ at: now, text: `Applied through ${from}` }]);
          } else if (!r.appliedOn && r.status === "Applied") patch.appliedOn = item.appliedOn;
          if (!Object.keys(patch).length) { out.skipped.push({ role: label, why: "Already in the tracker" }); continue; }
          onDoc("roles", id, store.update("roles", id, patch));
          out.updated.push({ role: label, id, what: patch.status ? "Moved to Applied" : patch.coverLetter ? "Cover letter saved" : "Details filled in" });
          continue;
        }
        let id = slug(item.company + "-" + item.title);
        if (!id) { out.skipped.push({ role: label, why: "No usable name" }); continue; }
        const doc = {
          company: item.company, role: item.title, location: "", postingUrl: item.url, packetUrl: "", fit: "", status: "Applied",
          found: item.appliedOn, appliedOn: item.appliedOn, posted: "", comp: "", gap: "", notes: "", contacts: [],
          source: from, direction: "Outbound", importId: item.ext,
          ...(item.letter ? { coverLetter: item.letter, coverLetterFrom: from } : {}),
          activity: [{ at: now, text: `Applied through ${from}` }],
        };
        // Location and pay are not given, so read them from the posting when it can be read.
        if (links && item.url) {
          try {
            const d = await links.read(item.url);
            if (d) { doc.location = one(d.location, 160); doc.comp = one(d.comp, 80); if (isDate(d.posted)) doc.posted = d.posted; }
          } catch { /* the role is still added without them */ }
        }
        onDoc("roles", id, store.set("roles", id, doc));
        out.added.push({ role: label, id, location: doc.location, comp: doc.comp });
      }
      // When each outside source was last synced, for the reminder on Home.
      const key = slug(from) || "import", was = store.get("settings", "imports") || {};
      const entry = { name: from, at: new Date().toISOString(), added: out.added.length, updated: out.updated.length, skipped: out.skipped.length };
      onDoc("settings", "imports", was.sources ? store.update("settings", "imports", { sources: { [key]: entry } }) : store.set("settings", "imports", { sources: { [key]: entry } }));
      return out;
    },
  };
}
