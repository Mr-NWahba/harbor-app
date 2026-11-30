// The full text of a job posting, for the resume, outreach and snapshot writers.
// A role the daily scan holds is read from its board. A role added by hand or from a pasted link is read
// from its posting address: the board when the link is on Ashby, Greenhouse or Lever, otherwise the page.
import { readJobDetail, htmlToBlocks, fetchJson } from "./boards.js";

// A posting address on one of the three job board services: which board, and which job.
export function parseBoardLink(raw) {
  let u;
  try { u = new URL(String(raw || "").trim()); } catch { return null; }
  const p = u.pathname.split("/").filter(Boolean), h = u.hostname.toLowerCase();
  if (h === "jobs.ashbyhq.com" && p.length >= 2) return { kind: "ashby", token: decodeURIComponent(p[0]), jobId: p[1] };
  if ((h === "boards.greenhouse.io" || h === "job-boards.greenhouse.io" || h === "boards.eu.greenhouse.io" || h === "job-boards.eu.greenhouse.io") && p.length >= 3 && p[1] === "jobs") return { kind: "greenhouse", token: p[0], jobId: p[2] };
  if ((h === "boards.greenhouse.io" || h === "job-boards.greenhouse.io") && p[0] === "embed" && u.searchParams.get("for") && u.searchParams.get("token")) return { kind: "greenhouse", token: u.searchParams.get("for"), jobId: u.searchParams.get("token") };
  if ((h === "jobs.lever.co" || h === "jobs.eu.lever.co") && p.length >= 2) return { kind: h === "jobs.lever.co" ? "lever" : "levereu", token: p[0], jobId: p[1] };
  return null;
}

const lines = (blocks) => blocks.map((b) => (b.t === "li" ? "- " : "") + b.x).join("\n");
// The JobPosting description a page publishes about itself, if it has one.
function describedOn(html) {
  let out = "";
  const walk = (x) => { if (out) return; if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === "object") { const t = x["@type"]; if ((t === "JobPosting" || (Array.isArray(t) && t.includes("JobPosting"))) && x.description) out = String(x.description); else if (x["@graph"]) walk(x["@graph"]); } };
  for (const m of String(html || "").matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) { try { walk(JSON.parse(m[1].trim())); } catch {} }
  return out.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

// job: the scanned job row, if any. url: the role's posting address. page: reads a public page's contents.
export async function postingText({ job, url, get = fetchJson, page = null, max = 12000 }) {
  let text = "";
  if (job) {
    try { const [kind, token, ...rest] = String(job.id).split(":"); text = lines(await readJobDetail(kind, token, rest.join(":"), get)); } catch {}
    if (!text) text = job.descr || "";
  }
  const link = String(url || "");
  if (!text && /^https?:\/\//i.test(link)) {
    const b = parseBoardLink(link);
    if (b) { try { text = lines(await readJobDetail(b.kind, b.token, b.jobId, get)); } catch {} }
    let host = "";
    try { host = new URL(link).hostname; } catch {}
    if (!text && page && host && !/(^|\.)linkedin\.com$/i.test(host)) {
      try {
        const html = await page(link), d = describedOn(html);
        if (d) text = lines(htmlToBlocks(d));
        else if (html) { const body = lines(htmlToBlocks(html.replace(/<(script|style|noscript|svg|nav|header|footer)[\s\S]*?<\/\1>/gi, " "))); if (body.length > 600) text = body; }
      } catch {}
    }
  }
  return text.slice(0, max);
}
