// Apollo: finds the people worth reaching for a role the user has queued.
// One of the contact platforms the app can use (see contacts.js). It uses the user's own Apollo account.
//
// The key (APOLLO_API_KEY) is an environment variable, set by the user and never by Claude,
// and it never reaches the browser.
//
// What is sent to Apollo: the company's website or name, and job-title words. Nothing about the user.
// Searching is free and returns no contact details. Fetching a person's email uses Apollo credits
// (one per person found), so each role is capped at a few people.
// Written from Apollo's API documentation (docs.apollo.io, read 2026-12-14).
import { slug } from "./store.js";

const BASE = "https://api.apollo.io/api/v1";
const one = (s, max) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, max);
// Who to look for at a company. The hiring-leader titles come from the user's settings (contacts.js).
export const apolloGroups = (leader) => [
  { label: "Recruiter", titles: ["recruiter", "talent acquisition", "talent partner", "recruiting"] },
  { label: "Hiring leader", titles: leader, seniorities: ["c_suite", "vp", "head"] },
  { label: "Founder or CEO", titles: ["founder", "ceo", "chief executive officer", "president"], seniorities: ["owner", "founder", "c_suite"] },
];

export function createApollo({ store, logos, fetchFn = fetch, onDoc = () => {}, apiKey = process.env.APOLLO_API_KEY || "", perRole = Number(process.env.CONTACTS_PER_ROLE || process.env.ZOOMINFO_PER_ROLE) || 3, leaderTitles = () => ["sales", "revenue", "chief revenue officer"] }) {
  const busy = new Set();
  const configured = () => !!apiKey;
  const status = (patch = {}) => {
    const doc = store.set("settings", "apollo", { ...(store.get("settings", "apollo") || {}), ...patch, configured: configured(), perRole });
    onDoc("settings", "apollo", doc);
    return doc;
  };
  status({});
  const explain = (e) =>
    e.status === 401 ? "Apollo did not accept the key. Set APOLLO_API_KEY again."
    : e.status === 403 ? "Apollo says this account or key is not allowed to use this. Check that your plan includes API access and that the key covers people search and people enrichment."
    : e.status === 429 ? "Apollo is limiting requests just now. Try again in a minute."
    : "Apollo could not be reached just now." + (e.detail ? " It said: " + one(e.detail, 160) : "");

  // Apollo takes its parameters in the address, also on POST requests.
  async function call(path, params) {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) for (const x of Array.isArray(v) ? v : [v]) if (x !== "" && x != null) q.append(k, String(x));
    const r = await fetchFn(`${BASE}${path}?${q}`, { method: "POST", headers: { "x-api-key": apiKey, Accept: "application/json", "Content-Type": "application/json", "Cache-Control": "no-cache" } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error("apollo " + r.status), { status: r.status, detail: (j.error_details && (j.error_details.message || j.error_details.code)) || j.error || j.message || "" });
    return j;
  }
  // Look for people at one company. Search results carry names (last name hidden) and titles, no contact details.
  async function search(company, domain, group) {
    const j = await call("/mixed_people/api_search", { ...(domain ? { "q_organization_domains_list[]": [domain] } : { q_keywords: company }), "person_titles[]": group.titles, ...(group.seniorities ? { "person_seniorities[]": group.seniorities } : {}), per_page: 10, page: 1 });
    const want = slug(company);
    return (Array.isArray(j.people) ? j.people : []).filter((p) => p && p.id)
      // When searching by name, keep only people whose company really is this one.
      .filter((p) => domain || (() => { const got = slug((p.organization || {}).name || ""); return got && (got === want || got.startsWith(want) || want.startsWith(got)); })())
      .sort((a, b) => Number(!!b.has_email) - Number(!!a.has_email));
  }
  // Apollo shows a hidden last name as its first two letters, stars, then its last letter ("Sm***h").
  const sameHidden = (full, first, hidden) => {
    const parts = String(full || "").toLowerCase().split(/\s+/).filter(Boolean), h = String(hidden || "").toLowerCase(), last = parts[parts.length - 1] || "";
    return parts.length > 1 && parts[0] === String(first || "").toLowerCase() && !!h && last.startsWith(h.slice(0, 2).replace(/\*/g, "")) && last.endsWith(h.slice(-1).replace(/\*/g, ""));
  };

  // Find and save contacts for one role. Returns { added, found } or { code }.
  async function find(roleId) {
    const role = store.get("roles", String(roleId || ""));
    if (!role) return { code: "not_found" };
    if (!configured()) return { code: "not_set_up" };
    if (busy.has(roleId)) return { code: "busy" };
    busy.add(roleId);
    try {
      let domain = "";
      if (logos) { try { const site = (await logos.siteFor(slug(role.company))) || ""; domain = site ? new URL(site).hostname.replace(/^www\./, "") : ""; } catch {} }
      const have = Array.isArray(role.contacts) ? role.contacts : [];
      const known = (name, email) => have.some((c) => c && ((email && String(c.email || "").toLowerCase() === email.toLowerCase()) || String(c.name || "").toLowerCase() === name.toLowerCase()));
      // One person from each group first, then fill any room left from the same groups.
      const picks = [], seen = new Set(), pools = [];
      for (const g of apolloGroups(leaderTitles())) {
        let people = [];
        try { people = await search(role.company, domain, g); } catch (e) { if (e.status === 401 || e.status === 403 || e.status === 429) throw e; }
        pools.push(people.filter((p) => !have.some((c) => c && sameHidden(c.name, p.first_name, p.last_name_obfuscated))).map((p) => ({ ...p, group: g.label })));
      }
      for (let round = 0; picks.length < perRole && round < 3; round++) for (const pool of pools) { const p = pool[round]; if (p && !seen.has(p.id) && picks.length < perRole) { seen.add(p.id); picks.push(p); } }
      if (!picks.length) { status({ lastRun: new Date().toISOString(), error: "" }); return { added: 0, found: 0 }; }
      const added = [];
      let used = 0;
      for (const p of picks) {
        let a = null;
        try { a = (await call("/people/match", { id: p.id, reveal_personal_emails: false, reveal_phone_number: false })).person || null; used++; } catch (e) { if (e.status === 401 || e.status === 403 || e.status === 429) throw e; }
        if (!a) continue;
        const name = [a.first_name, a.last_name].filter(Boolean).join(" ").trim(), email = one(a.email, 160);
        if (!name || known(name, email) || added.some((x) => x.name.toLowerCase() === name.toLowerCase())) continue;
        added.push({ name: one(name, 120), title: one(a.title || p.title, 160), email: /^[^@\s]+@[^@\s]+$/.test(email) && !/email_not_unlocked/i.test(email) ? email : "", phone: "", linkedin: /^https?:\/\//i.test(a.linkedin_url || "") ? a.linkedin_url : "", kind: "From Apollo, " + p.group.toLowerCase() });
      }
      if (added.length) {
        const fresh = store.get("roles", roleId) || role;
        const doc = store.update("roles", roleId, { contacts: (Array.isArray(fresh.contacts) ? fresh.contacts : []).concat(added), activity: [{ at: new Date().toISOString(), text: `Apollo: added ${added.map((c) => c.name).join(", ")}` }].concat(Array.isArray(fresh.activity) ? fresh.activity : []).slice(0, 40) });
        onDoc("roles", roleId, doc);
      }
      const before = store.get("settings", "apollo") || {};
      status({ lastRun: new Date().toISOString(), error: "", used: (before.used || 0) + used });
      return { added: added.length, found: picks.length };
    } catch (e) {
      status({ lastRun: new Date().toISOString(), error: explain(e) });
      return { code: "failed", message: explain(e) };
    } finally {
      busy.delete(roleId);
    }
  }
  return { id: "apollo", name: "Apollo", configured, find };
}
