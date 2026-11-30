// Reads public job boards. Most startups post openings through one of three
// hiring services (Ashby, Greenhouse, Lever), and each offers a public,
// read-only list of a company's open roles. Only those public lists are
// requested. Nothing about the user is ever sent.
import { slug } from "./store.js";

const AGENT = { "User-Agent": "job-board-reader", Accept: "application/json, text/html" };

export async function fetchJson(url, ms = 20000) {
  const res = await fetch(url, { headers: AGENT, signal: AbortSignal.timeout(ms), redirect: "follow" });
  if (!res.ok) throw Object.assign(new Error("HTTP " + res.status), { status: res.status });
  return res.json();
}
export async function fetchText(url, ms = 8000) {
  const res = await fetch(url, { headers: AGENT, signal: AbortSignal.timeout(ms), redirect: "follow" });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return (await res.text()).slice(0, 1500000);
}

const day = (v) => {
  if (!v) return "";
  const d = new Date(v);
  return isNaN(d) ? "" : d.toISOString().slice(0, 10);
};
const uniq = (list) => [...new Set(list.map((s) => String(s || "").trim()).filter(Boolean))];
const https = (u) => (/^https:\/\//i.test(u || "") ? u : "");

// Each reader returns jobs in one common shape.
const READERS = {
  ashby: {
    url: (t) => `https://api.ashbyhq.com/posting-api/job-board/${t}?includeCompensation=true`,
    link: (t) => `https://jobs.ashbyhq.com/${t}`,
    mark: (t) => `ashbyhq.com/${t}`,
    parse: (data) =>
      (Array.isArray(data && data.jobs) ? data.jobs : [])
        .filter((j) => j && j.isListed !== false)
        .map((j) => ({
          jobId: String(j.id),
          title: j.title,
          location: uniq([j.location, ...(j.secondaryLocations || []).map((s) => s && s.location)]).join(" / "),
          workplace: j.workplaceType,
          isRemote: j.isRemote === true,
          department: uniq([j.department, j.team]).join(" / "),
          url: https(j.jobUrl),
          posted: day(j.publishedAt),
          comp: (j.compensation && (j.compensation.scrapeableCompensationSalarySummary || j.compensation.compensationTierSummary)) || "",
          descr: String(j.descriptionPlain || "").replace(/\s+/g, " ").trim().slice(0, 600),
        })),
  },
  greenhouse: {
    url: (t) => `https://boards-api.greenhouse.io/v1/boards/${t}/jobs`,
    link: (t) => `https://boards.greenhouse.io/${t}`,
    mark: (t) => `greenhouse.io/${t}`,
    parse: (data) =>
      (Array.isArray(data && data.jobs) ? data.jobs : []).map((j) => ({
        jobId: String(j.id),
        title: j.title,
        location: (j.location && j.location.name) || "",
        workplace: "",
        isRemote: false,
        department: "",
        url: https(j.absolute_url),
        posted: day(j.first_published || j.updated_at),
        comp: "",
      })),
  },
  lever: {
    url: (t) => `https://api.lever.co/v0/postings/${t}?mode=json`,
    link: (t) => `https://jobs.lever.co/${t}`,
    mark: (t) => `lever.co/${t}`,
    parse: (data) => leverJobs(data),
  },
  levereu: {
    url: (t) => `https://api.eu.lever.co/v0/postings/${t}?mode=json`,
    link: (t) => `https://jobs.eu.lever.co/${t}`,
    mark: (t) => `eu.lever.co/${t}`,
    parse: (data) => leverJobs(data),
  },
};
// Amazon (including AWS) runs its own careers site, with a public search that
// its pages use. It holds tens of thousands of roles, so only commercial roles
// are requested: a handful of searches, newest first, up to 3,000 results each.
const AMAZON_SEARCHES = ["sales", "partner sales", "partner development", "partnerships", "alliances", "account executive", "business development", "general manager"];
async function readAmazon(get) {
  const seen = new Map();
  for (const q of AMAZON_SEARCHES) {
    for (let offset = 0; offset < 3000; offset += 100) {
      const data = await get(`https://www.amazon.jobs/en/search.json?base_query=${encodeURIComponent(q)}&result_limit=100&offset=${offset}&sort=recent`);
      const list = Array.isArray(data && data.jobs) ? data.jobs : [];
      for (const j of list) {
        const id = String(j.id_icims || j.id || "");
        if (!id || !j.title || j.is_intern || seen.has(id)) continue;
        seen.set(id, {
          jobId: id,
          title: j.title,
          company: j.business_category === "aws" ? "Amazon Web Services" : "Amazon",
          location: String(j.normalized_location || j.location || ""),
          workplace: "",
          isRemote: false,
          department: uniq([j.job_category, j.job_family]).join(" / "),
          url: j.job_path ? "https://www.amazon.jobs" + j.job_path : "",
          posted: day(j.posted_date),
          comp: "",
          descr: String(j.description_short || "").replace(/\s+/g, " ").trim().slice(0, 600),
        });
      }
      if (list.length < 100) break;
    }
  }
  return [...seen.values()];
}
const leverJobs = (data) =>
      (Array.isArray(data) ? data : []).map((j) => {
        const c = j.categories || {};
        return {
          jobId: String(j.id),
          title: j.text,
          location: uniq([c.location, ...(c.allLocations || [])]).join(" / "),
          workplace: j.workplaceType,
          isRemote: false,
          department: uniq([c.department, c.team]).join(" / "),
          url: https(j.hostedUrl),
          posted: day(j.createdAt),
          comp: "",
          descr: String(j.descriptionPlain || "").replace(/\s+/g, " ").trim().slice(0, 600),
        };
      });
export const KINDS = Object.keys(READERS);
export const boardLink = (kind, token) => (READERS[kind] ? READERS[kind].link(token) : "");

// "black-forest-labs" -> "Black Forest Labs", for boards that do not state the company name.
export const prettyName = (token) =>
  String(token).replace(/[-_]+/g, " ").trim().replace(/\b[a-z]/g, (c) => c.toUpperCase()) || String(token);

// All open jobs on one board, plus the company's name when the board states it.
export async function readBoard(kind, token, get = fetchJson) {
  if (kind === "amazon") return { jobs: await readAmazon(get), name: "" };
  const r = READERS[kind];
  if (!r) throw new Error("unknown board kind");
  const data = await get(r.url(token));
  const first = kind === "greenhouse" && data && Array.isArray(data.jobs) ? data.jobs.find((j) => j && j.company_name) : null;
  return { jobs: r.parse(data).filter((j) => j.jobId && j.title), name: first ? String(first.company_name).trim().slice(0, 120) : "" };
}

// Find a company's board by trying likely names on each service.
// Returns { kind, token, verified } or null. "verified" means the company's
// own website links to that board, so it is certainly theirs.
export async function findBoard(company, get = fetchJson, getText = fetchText) {
  const s = slug(company.name);
  let host = "";
  try {
    host = new URL(company.homepage).hostname.replace(/^www\./, "").split(".")[0];
  } catch {}
  const tokens = uniq([s, s.replace(/-/g, ""), host, s.replace(/-ai$/, ""), s.replace(/-/g, "") + "ai"]).filter((t) => /^[a-z0-9-]{2,60}$/.test(t));
  for (const token of tokens) {
    for (const kind of KINDS) {
      let jobs;
      try {
        jobs = (await readBoard(kind, token, get)).jobs;
      } catch {
        continue;
      }
      if (!jobs.length) continue;
      let verified = false;
      if (https(company.homepage)) {
        const base = company.homepage.replace(/\/+$/, "");
        for (const page of [base, base + "/careers"]) {
          try {
            if ((await getText(page)).toLowerCase().includes(READERS[kind].mark(token))) {
              verified = true;
              break;
            }
          } catch {}
        }
      }
      return { kind, token, verified };
    }
  }
  return null;
}

// ---- Full text of one posting, fetched when the user opens a role ----
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', ndash: "-", mdash: "-", hellip: "...", bull: "•" };
const decode = (s) =>
  String(s || "").replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x10ffff ? String.fromCodePoint(n) : " ";
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });

// Turn a posting's HTML into plain blocks: headings, paragraphs and bullet points.
// Everything is reduced to text, so nothing from the posting can run in the page.
export function htmlToBlocks(html) {
  const text = decode(
    String(html || "")
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
      // A paragraph that is entirely bold is a heading.
      .replace(/<(p|div)[^>]*>\s*<(strong|b)[^>]*>([^<]{2,90})<\/\2>\s*(<br\s*\/?>)?\s*<\/\1>/gi, "\n\u0002$3\n")
      .replace(/<li[^>]*>/gi, "\n\u0001")
      .replace(/<h[1-6][^>]*>/gi, "\n\u0002")
      .replace(/<(p|div|br|ul|ol|tr|\/li|\/h[1-6]|\/p|\/div)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, "")
  );
  const blocks = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+/g, " ").trim();
    const body = line.replace(/^[\u0001\u0002]\s*/, "").replace(/^[•\-*·]\s+/, "").trim();
    if (!body) continue;
    const isBullet = line[0] === "\u0001" || /^[•\-*·]\s+/.test(line);
    const isHead = line[0] === "\u0002" || (!isBullet && body.length <= 60 && /:$/.test(body));
    blocks.push({ t: isBullet ? "li" : isHead ? "h" : "p", x: body.replace(/:$/, isHead ? "" : ":").slice(0, 1200) });
    if (blocks.length >= 220) break;
  }
  // A short line with no full stop that sits right above a bullet list is a heading too.
  blocks.forEach((b, i) => {
    if (b.t === "p" && blocks[i + 1] && blocks[i + 1].t === "li" && b.x.length <= 60 && !/[.!?]$/.test(b.x)) b.t = "h";
  });
  return blocks;
}

const boardCache = new Map(); // Ashby returns every posting at once, so keep it briefly.
export async function readJobDetail(kind, token, jobId, get = fetchJson) {
  if (kind === "greenhouse") {
    const j = await get(`https://boards-api.greenhouse.io/v1/boards/${token}/jobs/${encodeURIComponent(jobId)}`);
    return htmlToBlocks(decode(j && j.content));
  }
  if (kind === "lever" || kind === "levereu") {
    const j = await get(`https://api.${kind === "levereu" ? "eu." : ""}lever.co/v0/postings/${token}/${encodeURIComponent(jobId)}`);
    const lists = (j.lists || []).map((l) => `<h3>${l.text || ""}</h3><ul>${l.content || ""}</ul>`).join("");
    return htmlToBlocks((j.description || "") + lists + (j.additional || ""));
  }
  if (kind === "ashby") {
    const key = "ashby:" + token, hit = boardCache.get(key);
    let data = hit && Date.now() - hit.at < 10 * 60 * 1000 ? hit.data : null;
    if (!data) {
      data = await get(READERS.ashby.url(token));
      boardCache.set(key, { at: Date.now(), data });
      if (boardCache.size > 30) boardCache.delete(boardCache.keys().next().value);
    }
    const job = (data.jobs || []).find((x) => String(x.id) === String(jobId));
    return job ? htmlToBlocks(job.descriptionHtml || job.descriptionPlain || "") : [];
  }
  if (kind === "amazon") {
    const data = await get(`https://www.amazon.jobs/en/search.json?base_query=${encodeURIComponent(jobId)}&result_limit=5`);
    const job = (data.jobs || []).find((x) => String(x.id_icims) === String(jobId));
    if (!job) return [];
    return htmlToBlocks((job.description || "") + (job.basic_qualifications ? "<h3>Basic qualifications</h3>" + job.basic_qualifications : "") + (job.preferred_qualifications ? "<h3>Preferred qualifications</h3>" + job.preferred_qualifications : ""));
  }
  return [];
}
