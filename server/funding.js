// Recently funded companies. Reads public funding announcements, pulls the facts out of each one,
// and links each company to its job board so the daily scan picks up its roles.
//
// Sources, most direct first: company press releases on a press wire, then specialist funding news.
// These are public feeds, read the way any feed reader reads them. Nothing about the user is sent.
// The headline and summary of each item go to the Anthropic API (the cheap model) to be read.
// Only what the text states is recorded, and every entry keeps a link to where it came from.
// ZoomInfo, when connected, adds companies it lists as funded in the last 30 days.
import Anthropic from "@anthropic-ai/sdk";
import { MODEL } from "./recommend.js";
import { findBoard } from "./boards.js";
import { slug } from "./store.js";

export const FEEDS = [
  { name: "PR Newswire", kind: "Press release", url: "https://www.prnewswire.com/rss/financial-services-latest-news/venture-capital-list.rss" },
  { name: "TechCrunch", kind: "News", url: "https://techcrunch.com/category/venture/feed/" },
  { name: "Tech.eu", kind: "News", url: "https://tech.eu/feed/" },
  { name: "Crunchbase News", kind: "News", url: "https://news.crunchbase.com/feed/" },
  { name: "SiliconANGLE", kind: "News", url: "https://siliconangle.com/feed/" },
];
export const ROUNDS = ["Pre-seed", "Seed", "Series A", "Series B", "Series C", "Series D or later", "Other", "Not stated"];
const EUROPE = ["United Kingdom", "Germany", "France", "Netherlands", "Ireland", "Sweden", "Spain", "Switzerland", "Denmark", "Finland", "Norway", "Belgium", "Italy", "Portugal", "Austria", "Poland", "Estonia"];
// Items worth reading: ones that sound like a company raising money.
const HINT = /\b(series [a-f]\b|seed round|pre-seed|raises?|raised|secures?|secured|closes?|closed|lands?|bags?|funding|financing|investment round|\$\s?\d+(\.\d+)?\s?(m|million|bn|billion)|€\s?\d|£\s?\d)/i;

const SYSTEM = `You read funding announcements. For each numbered item decide whether it reports one operating company raising venture or growth equity, and pull out the facts.

Use ONLY what the item's text says. Never add anything you know from elsewhere. Use an empty string or empty list for anything the text does not state.

- "is_funding": true only when one named operating company has raised or closed an equity funding round. False for: an investment firm raising or closing its own fund, acquisitions and mergers, IPOs and share sales by public companies, debt facilities and loans, grants, round-ups listing many companies, opinion and analysis.
- "company": the company that raised the money, as named.
- "round": one of the allowed values. Use "Not stated" when the text gives no round name. Do not infer a round from the amount.
- "amount": the amount as written, such as "$25M" or "€12 million". Empty if not stated.
- "amount_usd_millions": the amount as a number of millions of US dollars, only when the text gives it in US dollars. Otherwise 0.
- "investors": investor names as written, lead first, at most 6.
- "what": one plain sentence of at most 22 words on what the company does, from the text only. Empty if the text does not say.
- "country": the country the company is based in, only if the text states it or names a city in it. Empty otherwise.

No em dashes, no semicolons. Return a result for every item, using its number.`;

const SCHEMA = {
  type: "object",
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        properties: { n: { type: "integer" }, is_funding: { type: "boolean" }, company: { type: "string" }, round: { type: "string", enum: ROUNDS }, amount: { type: "string" }, amount_usd_millions: { type: "number" }, investors: { type: "array", items: { type: "string" } }, what: { type: "string" }, country: { type: "string" } },
        required: ["n", "is_funding", "company", "round", "amount", "amount_usd_millions", "investors", "what", "country"],
        additionalProperties: false,
      },
    },
  },
  required: ["results"],
  additionalProperties: false,
};

const one = (s, max) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, max);
const plain = (s, max) => one(s, max).replace(/\s*[—;]\s*/g, ", ");
const localDate = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: process.env.TRACKER_TZ || "America/Chicago" }).format(d);
const untag = (s) => String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#8217;|&#39;|&rsquo;|&apos;/g, "'").replace(/&quot;|&#8220;|&#8221;/g, '"').replace(/&#8211;|&#8212;|&ndash;|&mdash;/g, "-").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#\d+;/g, " ");

// Read the items out of an RSS or Atom feed.
export function parseFeed(xml) {
  const out = [];
  for (const m of String(xml || "").matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/gi)) {
    const block = m[0], tag = (t) => { const r = block.match(new RegExp("<" + t + "\\b[^>]*>([\\s\\S]*?)</" + t + ">", "i")); return r ? r[1] : ""; };
    const href = (block.match(/<link\b[^>]*href="([^"]+)"/i) || [])[1] || "";
    const link = one(untag(tag("link")) || href, 500), when = new Date(untag(tag("pubDate") || tag("published") || tag("updated") || tag("dc:date")));
    const title = one(untag(tag("title")), 240);
    if (!title || !/^https:\/\//i.test(link)) continue;
    out.push({ title, link, date: isNaN(when) ? "" : localDate(when), text: one(untag(tag("description") || tag("summary") || tag("content:encoded") || tag("content")), 700) });
  }
  return out;
}

export async function extract(client, items, model = MODEL) {
  const response = await client.messages.create({
    model, max_tokens: 12000,
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
    system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: items.map((it, i) => `${i + 1}. ${it.title}\n${it.text}`).join("\n\n") }],
  });
  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") return [];
  let parsed;
  try { parsed = JSON.parse(response.content.filter((b) => b.type === "text").map((b) => b.text).join("")); } catch { return []; }
  return (Array.isArray(parsed.results) ? parsed.results : []).map((r) => ({ item: items[Number(r.n) - 1], ok: !!r.is_funding, company: one(r.company, 80), round: ROUNDS.includes(r.round) ? r.round : "Not stated", amount: one(r.amount, 40), amountM: Number(r.amount_usd_millions) > 0 ? Math.round(Number(r.amount_usd_millions) * 10) / 10 : 0, investors: (Array.isArray(r.investors) ? r.investors : []).map((x) => one(x, 60)).filter(Boolean).slice(0, 6), what: plain(r.what, 200), country: one(r.country, 40) })).filter((r) => r.item && r.ok && r.company);
}

// A company's key for spotting repeats: its name without legal endings such as Inc., Ltd. or SAS.
export const coKey = (name) => { let n = String(name || ""); for (let i = 0; i < 3; i++) n = n.replace(/[,.]?\s+(inc|incorporated|llc|ltd|limited|corp|corporation|co|company|sas|sa|gmbh|ag|plc|bv|nv|ab|oy|as|aps|srl|spa|pte|pty|pbc|holdings|group)\.?$/i, ""); return slug(n); };
// A looser key for joining a legal name to a brand name ("Broccoli Intelligence, Inc." and "Broccoli AI"):
// the name without trailing everyday tech words. Empty when what is left is too short to be safe.
const GENERIC = new Set(["ai", "intelligence", "labs", "lab", "technologies", "technology", "tech", "software", "systems", "hq", "io", "app", "inc"]);
export const looseKey = (name) => { const w = coKey(name).split("-").filter(Boolean); while (w.length > 1 && GENERIC.has(w[w.length - 1])) w.pop(); const k = w.join("-"); return k.length >= 5 && !GENERIC.has(k) ? k : ""; };
// Is this saved entry the same company as this name? Exact key, or the looser key when the places do not disagree.
export const sameCo = (doc, name, country) => { const s = coKey(name); if (!s) return false; if (doc.slug === s) return true; const a = looseKey(doc.company), b = looseKey(name); if (!a || a !== b) return false; const ra = doc.region || regionOf(doc.country), rb = regionOf(country); return !ra || !rb || ra === rb; };
// A listed company shows its ticker in the SEC's search results: "Name  (TICK)  (CIK 0001234567)".
export const secListed = (display) => /\(\s*[A-Z][A-Z0-9.\-]{0,6}(\s*,\s*[A-Z0-9.\-]{1,8})*\s*\)\s*\(CIK/.test(String(display || ""));
// ---- SEC Form D: the notice a US company files when it sells shares privately ----
// Names that mark an investment vehicle and not an operating company. These are skipped before any filing is opened.
const SEC_FUND = /\b(l\.?p\.?|fund|a series of|partners|capital|ventures|trust|reit|opportunit\w*|spv|co-?invest\w*|feeder|master|investors?|holdings|realty|properties|real estate|apartments|llc)\b/i;
// Industry groups, as the filer ticks them, that are not venture-backed operating companies.
const SEC_SKIP = /pooled|fund|real estate|reit|oil|gas|mining|coal|banking|investing|insurance|lodging|restaurant|agricultur|construction|residential|commercial|tourism|travel/i;
// Read the facts out of one Form D. Returns null when it is not a new equity raise by an operating company.
export function parseFormD(xml) {
  const x = String(xml || ""), tag = (t, from = x) => { const m = from.match(new RegExp("<" + t + ">([\\s\\S]*?)</" + t + ">")); return m ? one(untag(m[1]), 200) : ""; };
  const num = (t) => Number(tag(t).replace(/[^0-9.]/g, "")) || 0;
  const issuer = (x.match(/<primaryIssuer>([\s\S]*?)<\/primaryIssuer>/) || [])[1] || "";
  const name = tag("entityName", issuer), industry = tag("industryGroupType"), sold = num("totalAmountSold");
  if (!name || tag("submissionType") !== "D" || /<isAmendment>\s*true/i.test(x)) return null; // amendments repeat an earlier filing
  if (!/<isEquityType>\s*true/i.test(x) || SEC_SKIP.test(industry)) return null;
  if (sold < 3000000 || sold > 150000000) return null; // the range that covers Series A and B
  const place = tag("stateOrCountryDescription", issuer), us = /^[A-Z]{2}$/.test(tag("stateOrCountry", issuer)) && !/^[A-Z]\d$/.test(tag("stateOrCountry", issuer));
  return { company: name, industry, amountM: Math.round(sold / 100000) / 10, country: us ? "United States" : place.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()), state: us ? place : "", date: tag("value", (x.match(/<dateOfFirstSale>([\s\S]*?)<\/dateOfFirstSale>/) || [])[1] || "").slice(0, 10) };
}
// ZoomInfo gives revenue in thousands of dollars. Shown as text, e.g. "$4.2M" or "$1.3B".
export const revenueText = (k) => { const usd = (Number(k) || 0) * 1000; return usd <= 0 ? "" : usd >= 1e9 ? "$" + Math.round(usd / 1e8) / 10 + "B" : usd >= 1e6 ? "$" + Math.round(usd / 1e5) / 10 + "M" : "Under $1M"; };
export const regionOf = (country) => { const c = String(country || "").toLowerCase(); return !c ? "" : /^(united states|usa|us|u\.s\.|america)$/.test(c) || /united states/.test(c) ? "us" : EUROPE.some((e) => e.toLowerCase() === c) || /^(uk|england|scotland|europe)$/.test(c) ? "europe" : "other"; };

// ---- A short brief on what each company does, written only from the company's own website text ----
const BRIEF_SYSTEM = `For each numbered company you are given text taken from its own website. Write a brief on what the company makes or does and who it serves.

Use ONLY the text given for that company. Add nothing from your own knowledge, even if you recognise the name. If the text does not say what the company does, is an error page, a cookie notice, a domain for sale, or is plainly about a different company, return an empty string for it.

One or two plain sentences, at most 35 words. No em dashes, no semicolons, no hype words. Do not mention funding.`;
const BRIEF_SCHEMA = { type: "object", properties: { results: { type: "array", items: { type: "object", properties: { n: { type: "integer" }, what: { type: "string" } }, required: ["n", "what"], additionalProperties: false } } }, required: ["results"], additionalProperties: false };
export async function writeBriefs(client, items, model = MODEL) {
  const response = await client.messages.create({
    model, max_tokens: 8000,
    output_config: { effort: "low", format: { type: "json_schema", schema: BRIEF_SCHEMA } },
    system: [{ type: "text", text: BRIEF_SYSTEM, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: items.map((it, i) => `${i + 1}. ${it.company}\nWEBSITE TEXT:\n${it.text}`).join("\n\n") }],
  });
  const out = items.map(() => "");
  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") return out;
  try { for (const r of JSON.parse(response.content.filter((b) => b.type === "text").map((b) => b.text).join("")).results || []) if (out[Number(r.n) - 1] === "") out[Number(r.n) - 1] = plain(r.what, 260); } catch {}
  return out;
}

export function createFunding({ store, jobs, zoominfo, logos = null, briefLimit = 150, client, model = MODEL, fetchFn = fetch, get, getText, feeds = FEEDS, secOn = true, secPause = 220, onDoc = () => {} }) {
  const api = client || (process.env.ANTHROPIC_API_KEY ? new Anthropic() : null);
  const db = store.raw;
  db.exec("CREATE TABLE IF NOT EXISTS funding_seen (link TEXT PRIMARY KEY, at INTEGER NOT NULL)");
  let running = false;
  const status = (patch = {}) => { const d = store.set("settings", "funding", { ...(store.get("settings", "funding") || {}), ...patch, enabled: !!api }); onDoc("settings", "funding", d); return d; };
  status({ running: false });
  const save = (id, doc) => { const d = store.set("funding", id, doc); onDoc("funding", id, d); return d; };

  // Make sure the company's job board is known, so the daily scan reads its roles.
  async function linkBoard(name) {
    const s = coKey(name), clean = String(name).replace(/[,.]?\s+(inc|llc|ltd|limited|corp|sas|gmbh|plc)\.?$/i, "");
    if (jobs.board(s)) return;
    try { jobs.saveBoard(clean, await findBoard({ name: clean, homepage: "" }, get, getText)); } catch {}
  }
  // Add one round, or fold a second report of the same round into the first.
  function record(r, source) {
    const s = coKey(r.company);
    if (!s) return false;
    const all = store.all().funding || {};
    const sameKey = Object.keys(all).find((k) => sameCo(all[k], r.company, r.country) && (all[k].round === r.round || all[k].round === "Not stated" || r.round === "Not stated") && Math.abs(new Date(all[k].date || all[k].at) - new Date(r.date || Date.now())) < 60 * 86400000);
    if (sameKey) {
      // One line per source: a second SEC filing, or a second story from the same feed, adds nothing.
      const old = all[sameKey], sources = (old.sources || []).some((x) => x.url === source.url || (source.kind === "Filing" && x.kind === "Filing")) ? old.sources : (old.sources || []).concat([source]);
      save(sameKey, { ...old, round: old.round === "Not stated" ? r.round : old.round, amount: old.amount || r.amount, amountM: old.amountM || r.amountM, investors: (old.investors || []).length ? old.investors : r.investors, what: old.what || r.what, industry: old.industry || r.industry || "", country: old.country || r.country, region: old.region || regionOf(r.country), legal: old.legal || (r.legal && coKey(r.legal) !== old.slug ? r.legal : ""), sources });
      return false;
    }
    save(("f-" + s + "-" + slug(r.round)).slice(0, 80), { company: r.company, slug: s, round: r.round, amount: r.amount, amountM: r.amountM, investors: r.investors, what: r.what, industry: r.industry || "", country: r.country, region: regionOf(r.country), date: r.date || localDate(), sources: [source], state: "new", at: new Date().toISOString() });
    return true;
  }

  async function run() {
    if (running) return false;
    running = true;
    status({ running: true, error: "" });
    let added = 0, read = 0, error = "";
    const failed = [];
    try {
      // 1. Public announcements.
      if (api) {
        const seen = db.prepare("SELECT 1 FROM funding_seen WHERE link = ?"), mark = db.prepare("INSERT OR IGNORE INTO funding_seen (link, at) VALUES (?, ?)");
        const fresh = [];
        for (const f of feeds) {
          try {
            const r = await fetchFn(f.url, { headers: { "User-Agent": "feed-reader/1.0", Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" } });
            if (!r.ok) throw new Error(String(r.status));
            for (const it of parseFeed(await r.text())) if (!seen.get(it.link)) { mark.run(it.link, Date.now()); if (HINT.test(it.title + " " + it.text)) fresh.push({ ...it, feed: f }); }
          } catch { failed.push(f.name); }
        }
        read = fresh.length;
        for (let i = 0; i < fresh.length && i < 150; i += 15) {
          for (const r of await extract(api, fresh.slice(i, i + 15), model)) {
            if (record({ ...r, date: r.item.date }, { name: r.item.feed.name, kind: r.item.feed.kind, url: r.item.link, title: r.item.title })) { added++; await linkBoard(r.company); }
          }
        }
      }
      // 1b. SEC Form D filings from the last three days. The SEC asks automated readers to say who they are,
      // so the request carries the user's own email, which they agreed to on 2026-11-18. No AI is involved:
      // the filing is a form, and only its stated fields are read. A Form D does not name the round.
      const contact = one(process.env.SEC_CONTACT || (store.get("settings", "gmail") || {}).email, 120);
      if (secOn && /^[^@\s]+@[^@\s]+$/.test(contact)) {
        try {
          const ua = { "User-Agent": "Harbor personal research " + contact, Accept: "application/json, application/xml, text/xml" };
          const seen = db.prepare("SELECT 1 FROM funding_seen WHERE link = ?"), mark = db.prepare("INSERT OR IGNORE INTO funding_seen (link, at) VALUES (?, ?)");
          const day = (d) => new Date(d).toISOString().slice(0, 10), todo = [];
          for (let from = 0; from < 600; from += 100) {
            const r = await fetchFn(`https://efts.sec.gov/LATEST/search-index?q=&forms=D&dateRange=custom&startdt=${day(Date.now() - 3 * 86400000)}&enddt=${day(Date.now())}&from=${from}`, { headers: ua });
            if (!r.ok) throw new Error(String(r.status));
            const hits = (((await r.json()) || {}).hits || {}).hits || [];
            for (const h of hits) {
              const src = h._source || {}, nm = String((src.display_names || [])[0] || ""), key = "sec:" + src.adsh;
              if (!src.adsh || src.form !== "D" || seen.get(key)) continue;
              mark.run(key, Date.now());
              if (!SEC_FUND.test(nm) && !secListed(nm)) todo.push({ adsh: src.adsh, cik: String(Number((src.ciks || [])[0]) || ""), filed: src.file_date || "" });
            }
            if (hits.length < 100) break;
          }
          for (const f of todo.slice(0, 80)) {
            if (!f.cik) continue;
            const base = `https://www.sec.gov/Archives/edgar/data/${f.cik}/${f.adsh.replace(/-/g, "")}`;
            let d = null;
            try { const r = await fetchFn(base + "/primary_doc.xml", { headers: ua }); if (r.ok) d = parseFormD(await r.text()); } catch {}
            await new Promise((ok) => setTimeout(ok, secPause)); // stay well inside the SEC's request limit
            if (!d || !/^(us|europe)$/.test(regionOf(d.country))) continue; // United States and Europe only
            read++;
            if (record({ company: d.company, legal: d.company, round: "Not stated", amount: "$" + d.amountM + "M", amountM: d.amountM, investors: [], what: "", country: d.country, date: d.date || f.filed, industry: d.industry }, { name: "SEC", kind: "Filing", url: base + "/xslFormDX01/primary_doc.xml", title: `Form D: $${d.amountM}M sold${d.industry ? ", " + d.industry : ""}` })) { added++; await linkBoard(d.company); }
          }
        } catch { failed.push("SEC"); }
      }
      // 2. ZoomInfo's list of companies whose latest round, in the last 30 days, is a Series A or B.
      // Searching is free. Amounts and investors are fetched only when the user asks, at one credit each.
      if (zoominfo && zoominfo.configured() && zoominfo.funded) {
        try {
          const list = await zoominfo.funded(), ids = new Set(list.map((c) => c.id));
          for (const c of list) {
            const s = coKey(c.name), all = store.all().funding || {};
            if (!s) continue;
            const key = Object.keys(all).find((k) => sameCo(all[k], c.name, c.country) && Date.now() - new Date(all[k].at).getTime() < 90 * 86400000);
            const zi = { name: "ZoomInfo", kind: "Data", url: "", title: `Recorded as a ${c.round} in the last 30 days` };
            if (key) {
              // Already known, from a feed or an earlier check: add ZoomInfo's round and id where they are missing.
              const old = all[key], sources = (old.sources || []).some((x) => x.name === "ZoomInfo") ? old.sources.map((x) => (x.name === "ZoomInfo" ? zi : x)) : (old.sources || []).concat([zi]);
              const filed = old.slug !== s && (old.sources || []).every((x) => x.kind === "Filing"); // known only by its legal name: show the everyday name
              const size = { ...(c.band ? { amountBand: c.band } : {}), ...(c.revenueK ? { revenue: revenueText(c.revenueK) } : {}), ...(c.employees ? { employees: c.employees } : {}) };
              if (old.round === "Not stated" || !old.zoomId || (size.revenue || "") !== (old.revenue || "") || (size.employees || 0) !== (old.employees || 0) || (size.amountBand || old.amountBand || "") !== (old.amountBand || "")) save(key, { ...old, ...size, ...(filed ? { company: c.name, slug: s, legal: old.legal || old.company } : {}), round: old.round === "Not stated" ? c.round : old.round, zoomId: old.zoomId || c.id, website: old.website || c.website || "", country: old.country || c.country || "", region: old.region || regionOf(c.country), sources });
              continue;
            }
            save(("f-" + s + "-zoominfo").slice(0, 80), { company: c.name, slug: s, round: c.round, amount: "", amountM: 0, investors: [], what: "", country: c.country || "", region: regionOf(c.country), date: "", website: c.website || "", zoomId: c.id, amountBand: c.band || "", revenue: revenueText(c.revenueK), employees: c.employees || 0, sources: [zi], state: "new", at: new Date().toISOString() });
            added++; await linkBoard(c.name);
          }
          // Entries from before the round filter existed, with no round and nothing else known, are dropped.
          for (const [k, d] of Object.entries(store.all().funding || {})) if (d.zoomId && d.round === "Not stated" && !d.detailed && d.state === "new" && (d.sources || []).every((x) => x.name === "ZoomInfo") && !ids.has(d.zoomId)) { store.delete("funding", k); onDoc("funding", k, null); }
        } catch (e) { failed.push("ZoomInfo" + (e.detail ? " (" + e.detail + ")" : "")); }
      }
      // 3. A brief for companies that have none (ZoomInfo and SEC entries say nothing about what the company does).
      // The company's own website is read and summarised. Only that public text is sent. Tried again after 14 days.
      if (api && logos) {
        try {
          const todo = Object.entries(store.all().funding || {}).filter(([, d]) => d && !d.what && d.state !== "hidden" && Date.now() - new Date(d.briefAt || 0).getTime() > 14 * 86400000).slice(0, briefLimit);
          for (let i = 0; i < todo.length; i += 10) {
            const batch = [];
            for (const [id, d] of todo.slice(i, i + 10)) {
              let site = "", text = "";
              try {
                site = /^https?:\/\//i.test(d.website || "") ? d.website.replace(/^http:/i, "https:") : d.website ? "https://" + String(d.website).replace(/^\/+/, "") : await logos.siteFor(d.slug);
                if (site) text = one(await logos.pageText(site), 2600);
              } catch {}
              batch.push({ id, site, text, company: d.company });
            }
            const withText = batch.filter((b) => b.text.length > 80);
            const briefs = withText.length ? await writeBriefs(api, withText, model) : [];
            for (const b of batch) {
              const d = store.get("funding", b.id), k = withText.indexOf(b), what = k >= 0 ? briefs[k] : "";
              if (d) save(b.id, { ...d, briefAt: new Date().toISOString(), ...(what ? { what, whatFrom: "website", website: d.website || b.site } : {}) });
            }
          }
        } catch (e) { if (e instanceof Anthropic.APIError) failed.push("Company briefs"); }
      }
    } catch (e) {
      error = e instanceof Anthropic.APIError ? "The AI could not read the announcements just now. It will try again later." : "Funding news could not be read just now. It will try again later.";
    }
    running = false;
    status({ running: false, lastRun: new Date().toISOString(), lastAdded: added, lastRead: read, failed, error: error || (!api ? "AI is not switched on, so announcements cannot be read yet." : "") });
    return true;
  }

  return {
    run,
    isRunning: () => running,
    // What each funded company has open right now, for the screen.
    roles() {
      const out = {};
      for (const d of Object.values(store.all().funding || {})) {
        if (!d || !d.slug || out[d.slug]) continue;
        const b = jobs.board(d.slug);
        if (!b) { out[d.slug] = { board: false, open: 0, matches: [] }; continue; }
        out[d.slug] = { board: b.status === "ok", open: b.open_jobs || 0, matches: db.prepare("SELECT title, rec FROM jobs WHERE slug = ? AND closed_at IS NULL AND match <> '' AND dismissed = 0 ORDER BY COALESCE(rec, 0) DESC LIMIT 4").all(d.slug) };
      }
      return out;
    },
    // Save, hide or restore an entry, or fetch its round details from ZoomInfo (one credit).
    async act(id, action) {
      const d = store.get("funding", String(id || ""));
      if (!d) return null;
      if (action === "save" || action === "hide" || action === "new") return save(id, { ...d, state: action === "save" ? "saved" : action === "hide" ? "hidden" : "new" });
      if (action === "details" && zoominfo && zoominfo.fundingDetails && d.zoomId) {
        const f = await zoominfo.fundingDetails(d.zoomId);
        if (f.code) return { ...d, problem: f.message || "ZoomInfo could not fetch the details." };
        return save(id, { ...d, round: f.round || d.round, amount: f.amount || d.amount, amountM: f.amountM || d.amountM, investors: f.investors.length ? f.investors : d.investors, what: d.what || f.what, date: f.date || d.date, detailed: true });
      }
      return d;
    },
    // Two minutes after starting, then every two hours. The feeds only carry their latest twenty or so
    // items, so checking often is what stops announcements being missed.
    schedule() {
      const tick = () => run().catch(() => {});
      setTimeout(tick, 2 * 60 * 1000).unref();
      setInterval(tick, 2 * 60 * 60 * 1000).unref();
    },
  };
}
