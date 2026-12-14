// Starter settings: what a new copy of the app begins with, in place of the built-in defaults.
// A person setting the app up describes the roles they want, and the answers are saved as
// config/starter.json (or the file named in TRACKER_STARTER). It is read once, the first time the
// app starts with an empty database. After that, everything is changed in Settings.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const one = (s, max) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, max);
const words = (a, max) => [...new Set((Array.isArray(a) ? a : []).map((x) => one(x, 60).toLowerCase()).filter(Boolean))].slice(0, max);

// Tidy what a starter file holds. Anything missing or malformed is left out, and the built-in default is used for it.
export function tidyStarter(raw) {
  const r = raw && typeof raw === "object" ? raw : {}, out = {};
  const s = r.search && typeof r.search === "object" ? r.search : null;
  const types = (s && Array.isArray(s.types) ? s.types : []).map((t) => ({ name: one(t && t.name, 60), on: !(t && t.on === false), ...(t && t.about ? { about: one(t.about, 200) } : {}), include: words(t && t.include, 20), also: words(t && t.also, 16), exclude: words(t && t.exclude, 30) })).filter((t) => t.name && t.include.length).slice(0, 12);
  if (types.length) {
    const g = (s.regions && typeof s.regions === "object" ? s.regions : {});
    out.search = { types, exclude: words(s.exclude, 30), regions: { us: g.us !== false, europe: !!g.europe, remote: g.remote !== false, other: !!g.other } };
  }
  if (Array.isArray(r.watch)) out.watch = { companies: r.watch.map((c) => ({ name: one(c && c.name, 80), url: /^https:\/\//.test(String((c && c.url) || "")) ? String(c.url).slice(0, 300) : "", checked: "" })).filter((c) => c.name && c.url).slice(0, 40) };
  const lead = words(r.leaderTitles, 8);
  if (lead.length) out.leader = lead;
  return out;
}
export function readStarter(file = process.env.TRACKER_STARTER || resolve(process.cwd(), "config", "starter.json")) {
  try { return tidyStarter(JSON.parse(readFileSync(file, "utf8"))); } catch { return {}; }
}
