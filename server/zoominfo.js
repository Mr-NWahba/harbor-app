// ZoomInfo: finds the people worth reaching for a role the user has queued.
// Uses ZoomInfo's GTM Data API with the user's own account (their personal one).
//
// The keys (ZOOMINFO_CLIENT_ID, ZOOMINFO_CLIENT_SECRET) come from an app the user
// creates in ZoomInfo's developer portal. They are environment variables, set by
// the user and never by Claude, and never reach the browser.
//
// What is sent to ZoomInfo: the company's name or website, and job-title words.
// Nothing about the user. Searching is free. Getting a person's email costs one
// ZoomInfo credit per new person, so each role is capped at a few people.
import { slug } from "./store.js";

const BASE = "https://api.zoominfo.com/gtm";
const one = (s, max) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, max);
// Who to look for at a company, in the order they are most useful for a sales leadership search.
const GROUPS = [
  { label: "Recruiter", jobTitle: "recruiter OR talent acquisition OR talent partner OR recruiting" },
  { label: "Hiring leader", jobTitle: "chief revenue officer OR CRO OR sales OR revenue", managementLevel: "C Level Exec,VP Level Exec" },
  { label: "Founder or CEO", jobTitle: "founder OR CEO OR chief executive officer OR president", managementLevel: "C Level Exec,Board Member" },
];

// Round-size bands for the free search, in thousands of dollars (the unit its amount filters use).
const FUND_BANDS = [[1, 4999, "under $5M"], [5000, 9999, "$5M to $10M"], [10000, 14999, "$10M to $15M"], [15000, 19999, "$15M to $20M"], [20000, 29999, "$20M to $30M"], [30000, 49999, "$30M to $50M"], [50000, 74999, "$50M to $75M"], [75000, 99999, "$75M to $100M"], [100000, 149999, "$100M to $150M"], [150000, 0, "over $150M"]];
export function createZoomInfo({ store, logos, fetchFn = fetch, onDoc = () => {}, leaderTitles = null, clientId = process.env.ZOOMINFO_CLIENT_ID || "", clientSecret = process.env.ZOOMINFO_CLIENT_SECRET || "", perRole = Number(process.env.ZOOMINFO_PER_ROLE) || 3 }) {
  let access = { token: "", until: 0 };
  const busy = new Set();
  const configured = () => !!(clientId && clientSecret);
  const status = (patch = {}) => {
    const doc = store.set("settings", "zoominfo", { ...(store.get("settings", "zoominfo") || {}), ...patch, configured: configured(), perRole });
    onDoc("settings", "zoominfo", doc);
    return doc;
  };
  status({});

  // A plain-words version of what went wrong, for the Settings card.
  const explain = (e) =>
    e.status === 401 ? "ZoomInfo did not accept the keys. Run Set ZoomInfo Keys again."
    : e.status === 403 ? "ZoomInfo says this account or app is not allowed to use the contact data. Check the app has the contact scope, and that your plan includes API access."
    : e.status === 429 ? "ZoomInfo is limiting requests just now. Try again in a minute."
    : e.code === "credits" ? "ZoomInfo says you are out of credits, so no email addresses could be fetched."
    : "ZoomInfo could not be reached just now." + (e.detail ? " It said: " + one(e.detail, 160) : "");

  async function token() {
    if (access.token && Date.now() < access.until) return access.token;
    const r = await fetchFn(BASE + "/oauth/v1/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", Authorization: "Basic " + Buffer.from(clientId + ":" + clientSecret).toString("base64") },
      body: "grant_type=client_credentials",
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) throw Object.assign(new Error("zoominfo token"), { status: r.status === 400 ? 401 : r.status, detail: j.error_description || j.error || "" });
    access = { token: j.access_token, until: Date.now() + Math.max(60, (Number(j.expires_in) || 600) - 60) * 1000 };
    return access.token;
  }
  async function call(path, attributes, type) {
    const r = await fetchFn(BASE + path, { method: "POST", headers: { "Content-Type": "application/vnd.api+json", Accept: "application/vnd.api+json", Authorization: "Bearer " + (await token()) }, body: JSON.stringify({ data: { type, attributes } }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (r.status === 401) access = { token: "", until: 0 };
      const first = (Array.isArray(j.errors) && j.errors[0]) || {};
      throw Object.assign(new Error("zoominfo " + r.status), { status: r.status, detail: first.detail || first.title || j.detail || j.title || "" });
    }
    return j;
  }

  // Look for people at one company. Returns search results only: names and titles, no contact details.
  async function search(company, site, group) {
    const where = site ? { companyWebsite: site } : { companyName: company };
    const j = await call("/data/v1/contacts/search?page[size]=10", { ...where, jobTitle: group.jobTitle, ...(group.managementLevel ? { managementLevel: group.managementLevel } : {}) }, "ContactSearch");
    const want = slug(company);
    return (Array.isArray(j.data) ? j.data : []).map((d) => ({ id: String(d.id || ""), ...(d.attributes || {}) }))
      // When searching by name, keep only people whose company really is this one.
      .filter((p) => p.id && (site || (() => { const got = slug((p.company || {}).name || ""); return got && (got === want || got.startsWith(want) || want.startsWith(got)); })()))
      .sort((a, b) => Number(!!b.hasEmail) - Number(!!a.hasEmail) || (Number(b.contactAccuracyScore) || 0) - (Number(a.contactAccuracyScore) || 0));
  }
  async function enrich(ids) {
    const j = await call("/data/v1/contacts/enrich", { matchPersonInput: ids.map((personId) => ({ personId })), outputFields: ["firstName", "lastName", "email", "phone", "mobilePhone", "jobTitle", "externalUrls", "contactAccuracyScore", "managementLevel", "companyName"] }, "ContactEnrich");
    const rows = Array.isArray(j.data) ? j.data : [];
    if (rows.length && rows.every((d) => ((d.meta || {}).matchStatus || "") === "LIMIT_EXCEEDED")) throw Object.assign(new Error("credits"), { code: "credits" });
    return rows.filter((d) => d.type === "Contact" && d.attributes).map((d) => d.attributes);
  }

  // Find and save contacts for one role. Returns { added, found } or { code }.
  async function find(roleId) {
    const role = store.get("roles", String(roleId || ""));
    if (!role) return { code: "not_found" };
    if (!configured()) return { code: "not_set_up" };
    if (busy.has(roleId)) return { code: "busy" };
    busy.add(roleId);
    try {
      let site = "";
      if (logos) { try { site = (await logos.siteFor(slug(role.company))) || ""; } catch {} }
      const have = Array.isArray(role.contacts) ? role.contacts : [];
      const known = (name, email) => have.some((c) => c && ((email && String(c.email || "").toLowerCase() === email.toLowerCase()) || String(c.name || "").toLowerCase() === name.toLowerCase()));
      // One person from each group first, then fill any room left from the same groups.
      const picks = [], seen = new Set(), pools = [];
      // The hiring-leader title words come from the user's settings when they have set them (contacts.js).
      const lead = leaderTitles ? leaderTitles() : null, groups = lead && lead.length ? GROUPS.map((g) => (g.label === "Hiring leader" ? { ...g, jobTitle: lead.join(" OR ") } : g)) : GROUPS;
      for (const g of groups) {
        let people = [];
        try { people = await search(role.company, site, g); } catch (e) { if (e.status === 401 || e.status === 403 || e.status === 429) throw e; }
        pools.push(people.filter((p) => !known([p.firstName, p.lastName].filter(Boolean).join(" "), "")).map((p) => ({ ...p, group: g.label })));
      }
      for (let round = 0; picks.length < perRole && round < 3; round++) for (const pool of pools) { const p = pool[round]; if (p && !seen.has(p.id) && picks.length < perRole) { seen.add(p.id); picks.push(p); } }
      if (!picks.length) { status({ lastRun: new Date().toISOString(), error: "" }); return { added: 0, found: 0 }; }
      const full = await enrich(picks.map((p) => p.id));
      const added = [];
      for (const a of full) {
        const name = [a.firstName, a.lastName].filter(Boolean).join(" ").trim(), email = one(a.email, 160);
        if (!name || known(name, email)) continue;
        const li = (Array.isArray(a.externalUrls) ? a.externalUrls : []).find((u) => u && /linkedin/i.test(String(u.type || "") + String(u.url || "")));
        const pick = picks.find((p) => [p.firstName, p.lastName].filter(Boolean).join(" ").toLowerCase() === name.toLowerCase());
        added.push({ name: one(name, 120), title: one(a.jobTitle, 160), email, phone: one(a.mobilePhone || a.phone, 40), linkedin: li && /^https?:\/\//i.test(li.url || "") ? li.url : "", kind: "From ZoomInfo" + (pick ? ", " + pick.group.toLowerCase() : "") });
      }
      if (added.length) {
        const fresh = store.get("roles", roleId) || role;
        const doc = store.update("roles", roleId, { contacts: (Array.isArray(fresh.contacts) ? fresh.contacts : []).concat(added), activity: [{ at: new Date().toISOString(), text: `ZoomInfo: added ${added.map((c) => c.name).join(", ")}` }].concat(Array.isArray(fresh.activity) ? fresh.activity : []).slice(0, 40) });
        onDoc("roles", roleId, doc);
      }
      const before = store.get("settings", "zoominfo") || {};
      status({ lastRun: new Date().toISOString(), error: "", used: (before.used || 0) + full.length });
      return { added: added.length, found: picks.length };
    } catch (e) {
      status({ lastRun: new Date().toISOString(), error: explain(e) });
      return { code: "failed", message: explain(e) };
    } finally {
      busy.delete(roleId);
    }
  }

  // ZoomInfo's own list of funding round types, fetched once. Used to ask for Series A and Series B by name.
  let roundTypes = null;
  async function lookupRounds() {
    if (roundTypes) return roundTypes;
    const r = await fetchFn(BASE + "/data/v1/lookup/funding-round-types", { headers: { Accept: "application/vnd.api+json", Authorization: "Bearer " + (await token()) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error("zoominfo lookup " + r.status), { status: r.status });
    roundTypes = (Array.isArray(j.data) ? j.data : []).map((d) => ({ id: String(d.id || ""), name: one((d.attributes || {}).name, 60) })).filter((x) => x.id && x.name);
    return roundTypes;
  }
  // Companies whose most recent round, in the last 30 days, ZoomInfo records as Series A or Series B,
  // in the US and the main European markets. Searching is free. The round label comes from ZoomInfo's
  // own filter, so it is stated and not inferred. Amounts and investors are not in search results.
  // Each company also carries ZoomInfo's own estimate of annual revenue and headcount, which the free search returns.
  // Revenue is in thousands of dollars (checked against two real results on 2026-11-18).
  async function funded(days = 30) {
    const day = (d) => new Date(d).toISOString().slice(0, 10), out = [], seen = new Set();
    const types = await lookupRounds();
    const wanted = [["Series A", /^series\s*a\b/i], ["Series B", /^series\s*b\b/i]].map(([label, re]) => ({ label, values: types.filter((t) => re.test(t.name)) })).filter((w) => w.values.length);
    if (!wanted.length) throw Object.assign(new Error("no round types"), { detail: "ZoomInfo's list of funding round types has no Series A or Series B entry." });
    // The documentation does not say whether the filter takes the type's id or its name, so try the id and fall back to the name.
    let by = "id";
    for (const w of wanted) {
      for (const country of ["United States", "United Kingdom", "Germany", "France", "Netherlands", "Ireland", "Sweden", "Spain", "Switzerland"]) {
        const ask = (key) => call("/data/v1/companies/search?page[size]=100", { country, companyType: "private", fundingStartDate: day(Date.now() - days * 86400000), fundingEndDate: day(Date.now()), recentFundingRoundTypes: w.values.map((v) => v[key]), excludeDefunctCompanies: true }, "CompanySearch");
        let j;
        try { j = await ask(by); }
        catch (e) {
          if (e.status === 401 || e.status === 403 || e.status === 429) throw e;
          if (e.status === 400 && by === "id") { by = "name"; try { j = await ask(by); } catch (e2) { if (e2.status === 400) throw Object.assign(new Error("round filter"), { detail: "ZoomInfo did not accept the funding round filter." }); continue; } } else continue;
        }
        for (const d of Array.isArray(j.data) ? j.data : []) { const a = d.attributes || {}; if (d.id && a.name && !seen.has(d.id)) { seen.add(d.id); out.push({ id: String(d.id), name: one(a.name, 80), website: one(a.website, 120), country: one(a.country, 40) || country, round: w.label, revenueK: Math.round(Number(a.revenue)) || 0, employees: Math.round(Number(a.employeeCount)) || 0 }); } }
      }
    }
    // The size of the round, as a range. The free search does not return the amount, but it can filter by it,
    // so each company is placed in the band whose search lists it. The exact figure still costs a credit.
    try {
      const want = new Map(out.map((c) => [c.id, c])), values = wanted.flatMap((w) => w.values.map((v) => v[by]));
      for (const [min, max, label] of FUND_BANDS) {
        for (let page = 1; page <= 4; page++) {
          const j = await call(`/data/v1/companies/search?page[size]=100&page[number]=${page}`, { companyType: "private", fundingStartDate: day(Date.now() - days * 86400000), fundingEndDate: day(Date.now()), recentFundingRoundTypes: values, fundingAmountMin: min, ...(max ? { fundingAmountMax: max } : {}), excludeDefunctCompanies: true }, "CompanySearch");
          const rows = Array.isArray(j.data) ? j.data : [];
          for (const d of rows) { const c = want.get(String(d.id)); if (c && !c.band) c.band = label; }
          if (rows.length < 100) break;
        }
      }
    } catch (e) { if (e.status === 401 || e.status === 403 || e.status === 429) throw e; }
    return out;
  }
  // The latest funding round of one company. This costs one ZoomInfo credit.
  async function fundingDetails(companyId) {
    try {
      const j = await call("/data/v1/companies/enrich", { matchCompanyInput: [{ companyId: Number(companyId) }], outputFields: ["name", "description", "recentFundingAmount", "recentFundingDate", "totalFundingAmount", "companyFunding"] }, "CompanyEnrich");
      const row = (Array.isArray(j.data) ? j.data : [])[0] || {};
      if (((row.meta || {}).matchStatus || "") === "LIMIT_EXCEEDED") throw Object.assign(new Error("credits"), { code: "credits" });
      const a = row.attributes || {}, rounds = (Array.isArray(a.companyFunding) ? a.companyFunding : []).slice().sort((x, y) => String(y.date || "").localeCompare(String(x.date || ""))), last = rounds[0] || {};
      // ZoomInfo's documentation does not say what unit these amounts are in. The search filters use thousands,
      // so a figure under one million is read as thousands of dollars and anything larger as dollars.
      const raw = Number(last.amount || a.recentFundingAmount) || 0, usd = raw && raw < 1000000 ? raw * 1000 : raw, m = usd ? Math.round(usd / 100000) / 10 : 0;
      const before = store.get("settings", "zoominfo") || {};
      status({ lastRun: new Date().toISOString(), error: "", used: (before.used || 0) + 1 });
      return { round: one(last.type, 40), amount: m ? "$" + m + "M" : "", amountM: m, date: one(last.date || a.recentFundingDate, 10), investors: (Array.isArray(last.investors) ? last.investors : []).map((x) => one(x, 60)).filter(Boolean).slice(0, 6), what: one(a.description, 200) };
    } catch (e) {
      status({ lastRun: new Date().toISOString(), error: explain(e) });
      return { code: "failed", message: explain(e) };
    }
  }

  return {
    id: "zoominfo",
    name: "ZoomInfo",
    configured,
    find,
    funded,
    fundingDetails,
    // A role was just queued: look up its contacts in the background, unless the user switched that off.
    auto(roleId) {
      if (!configured() || (store.get("settings", "zoominfo") || {}).auto === false) return false;
      find(roleId).catch(() => {});
      return true;
    },
  };
}
