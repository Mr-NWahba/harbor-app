// "Paste a job link": work out the company, title, location and pay from a job posting's address.
// Three ways, tried in order: a role the daily scan already holds, a posting on Ashby, Greenhouse or Lever
// (read through the same public listings the scan uses), then any other public page, read from the job
// details the page itself publishes. When a page has no such details, its text is sent to the Anthropic API
// to pick them out. Only the posting's public text is sent. Nothing about the user is included.
// LinkedIn pages are not read, and nothing here signs in anywhere or disguises the request.
import Anthropic from "@anthropic-ai/sdk";
import { MODEL } from "./recommend.js";
import { readBoard, prettyName, fetchJson } from "./boards.js";
import { parseBoardLink } from "./posting.js";

const one = (s, max) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, max);
const decode = (s) => String(s || "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;|&rsquo;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n)));

export { parseBoardLink };

// The job details a page publishes about itself (schema.org JobPosting), which most careers sites include.
export function fromJsonLd(html) {
  const found = [];
  const walk = (x) => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === "object") { const t = x["@type"]; if (t === "JobPosting" || (Array.isArray(t) && t.includes("JobPosting"))) found.push(x); if (x["@graph"]) walk(x["@graph"]); } };
  for (const m of String(html || "").matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) { try { walk(JSON.parse(m[1].trim())); } catch {} }
  const j = found[0];
  if (!j) return null;
  const org = j.hiringOrganization, company = one(decode(typeof org === "string" ? org : org && org.name), 120);
  const places = [].concat(j.jobLocation || []).map((l) => { const a = (l && l.address) || {}; return typeof a === "string" ? a : [a.addressLocality, a.addressRegion, typeof a.addressCountry === "object" && a.addressCountry ? a.addressCountry.name : a.addressCountry].filter(Boolean).join(", "); }).filter(Boolean);
  if (/TELECOMMUTE/i.test(String(j.jobLocationType || ""))) places.push("Remote");
  const v = (j.baseSalary && j.baseSalary.value) || {}, cur = one((j.baseSalary && j.baseSalary.currency) || "", 6), n = (x) => (Number(x) > 0 ? Number(x).toLocaleString("en-US") : "");
  const unit = { YEAR: " a year", HOUR: " an hour", MONTH: " a month" }[String(v.unitText || "").toUpperCase()] || "";
  const pay = typeof v === "object" && (n(v.minValue) || n(v.value)) ? [cur === "USD" ? "$" : cur ? cur + " " : "", n(v.minValue) || n(v.value), n(v.maxValue) && n(v.maxValue) !== n(v.minValue) ? " to " + (cur === "USD" ? "$" : "") + n(v.maxValue) : "", unit].join("") : "";
  return { company, role: one(decode(j.title), 160), location: one(decode([...new Set(places)].join(" / ")), 160), comp: one(pay, 80), posted: /^\d{4}-\d{2}-\d{2}/.test(String(j.datePosted || "")) ? String(j.datePosted).slice(0, 10) : "" };
}

const SYSTEM = `You are given the text of a web page that someone believes is a job posting. Pull out the facts it states.

Use ONLY the text given. Add nothing from your own knowledge. Leave a field as an empty string when the text does not state it.
- "is_job": true only when the page is one specific job posting. False for a list of jobs, a sign-in page, an error page or anything else.
- "company": the employer's name as written.
- "role": the job title as written, without the company name or location.
- "location": where the job is based, as written. "Remote" when it says so.
- "comp": the pay range, only when the text gives figures.`;
const SCHEMA = { type: "object", properties: { is_job: { type: "boolean" }, company: { type: "string" }, role: { type: "string" }, location: { type: "string" }, comp: { type: "string" } }, required: ["is_job", "company", "role", "location", "comp"], additionalProperties: false };
export async function readPosting(client, text, model = MODEL) {
  const response = await client.messages.create({ model, max_tokens: 2000, output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } }, system: SYSTEM, messages: [{ role: "user", content: "PAGE TEXT:\n" + text }] });
  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") return null;
  try { const o = JSON.parse(response.content.filter((b) => b.type === "text").map((b) => b.text).join("")); return o.is_job ? { company: one(o.company, 120), role: one(o.role, 160), location: one(o.location, 160), comp: one(o.comp, 80), posted: "" } : null; } catch { return null; }
}

export function createLinkReader({ jobs, logos, client, model = MODEL, get = fetchJson }) {
  const api = client || (process.env.ANTHROPIC_API_KEY ? new Anthropic() : null);
  const fromJob = (j, how) => ({ ok: true, how, company: one(j.company, 120), role: one(j.title, 160), location: j.location || "", comp: j.comp || "", posted: j.posted || "", postingUrl: j.url || "", jobId: j.id });
  return {
    async read(raw) {
      let u;
      try { u = new URL(String(raw || "").trim()); } catch { return { ok: false, message: "That does not look like a web address." }; }
      if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, message: "That does not look like a web address." };
      const link = u.href, bare = u.origin + u.pathname;
      // 1. A role the daily scan already holds.
      const known = jobs.jobFor({ url: link }) || jobs.jobFor({ url: bare }) || jobs.jobFor({ url: bare.replace(/\/(application|apply)\/?$/, "") });
      if (known) return fromJob(known, "scan");
      // 2. A posting on Ashby, Greenhouse or Lever.
      const b = parseBoardLink(link);
      if (b) {
        const held = jobs.jobFor({ jobId: `${b.kind}:${b.token}:${b.jobId}` });
        if (held) return fromJob(held, "scan");
        try {
          const board = await readBoard(b.kind, b.token, get), j = board.jobs.find((x) => String(x.jobId) === String(b.jobId));
          if (j) return { ok: true, how: "board", company: board.name || prettyName(b.token), role: one(j.title, 160), location: one(j.location || (j.isRemote ? "Remote" : ""), 160), comp: one(j.comp, 80), posted: j.posted || "", postingUrl: j.url || link, jobId: "" };
        } catch {}
      }
      // 3. Any other public page.
      if (/(^|\.)linkedin\.com$/i.test(u.hostname)) return { ok: false, postingUrl: link, message: "LinkedIn does not let its pages be read. The link is saved below. Type the company and role, or paste the link from the company's own careers page." };
      let html = "";
      try { html = logos ? await logos.page(link) : ""; } catch {}
      if (!html) return { ok: false, postingUrl: link, message: "That page could not be read. The link is saved below. Type the company and role." };
      const meta = (re) => one(decode((html.match(re) || [])[1]), 200);
      let d = fromJsonLd(html), how = "page";
      if ((!d || !d.company || !d.role) && api) {
        const text = html.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
        try { const ai = await readPosting(api, [meta(/<title[^>]*>([^<]{1,200})/i), meta(/property=["']og:site_name["']\s+content=["']([^"']{1,120})/i), text.slice(0, 6000)].filter(Boolean).join("\n"), model); if (ai) { d = { ...ai, ...Object.fromEntries(Object.entries(d || {}).filter(([, v]) => v)) }; how = "ai"; } } catch {}
      }
      if (!d || (!d.company && !d.role)) return { ok: false, postingUrl: link, role: meta(/property=["']og:title["']\s+content=["']([^"']{1,200})/i) || meta(/<title[^>]*>([^<]{1,200})/i), message: "The details could not be read from that page. The link is saved below. Check the role and type the company." };
      return { ok: !!(d.company && d.role), how, company: d.company, role: d.role, location: d.location, comp: d.comp, posted: d.posted, postingUrl: link, jobId: "", message: d.company && d.role ? "" : "Part of the posting could not be read. Fill in what is missing." };
    },
  };
}
