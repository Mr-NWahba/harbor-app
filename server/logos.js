// Company logos. The first time a company's logo is asked for, the server
// finds the company's own website (from its public job board), takes that
// site's icon, and keeps a copy on disk. After that it is served from the copy.
// The browser only ever talks to this app, so no outside service learns which
// companies the user is looking at.
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync, readdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { lookup } from "node:dns/promises";
import { slug } from "./store.js";
import { boardLink } from "./boards.js";

const MAX_BYTES = 400 * 1024;
const RETRY_MISSING_MS = 14 * 24 * 60 * 60 * 1000;
// What kind of image a file is, judged from its first bytes and not from what the server claims.
export function imageType(buf) {
  const h = buf.subarray(0, 12).toString("hex");
  if (h.startsWith("89504e47")) return "image/png";
  if (h.startsWith("ffd8ff")) return "image/jpeg";
  if (h.startsWith("47494638")) return "image/gif";
  if (h.startsWith("00000100")) return "image/x-icon";
  if (h.startsWith("52494646") && h.slice(16, 24) === "57454250") return "image/webp";
  return "";
}
const AGENT = { "User-Agent": "job-board-reader", Accept: "text/html,image/*" };

// Only fetch from ordinary public web addresses, never from this machine or a private network.
const privateIp = (ip) => /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|::1$|f[cd][0-9a-f]{2}:|fe80:)/i.test(ip);
export async function publicUrl(raw, resolveHost = lookup) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.port) return null;
  const host = u.hostname.toLowerCase();
  if (!host.includes(".") || /^[\d.]+$/.test(host) || host.includes(":") || /(^|\.)(localhost|internal|local|flycast)$/.test(host)) return null;
  try {
    const found = await resolveHost(host, { all: true });
    if (!found.length || found.some((a) => privateIp(a.address))) return null;
  } catch {
    return null;
  }
  return u;
}

// Fetch, following a few redirects by hand so every hop is checked.
async function safeFetch(url, resolveHost) {
  let next = url;
  for (let hop = 0; hop < 5; hop++) {
    const u = await publicUrl(next, resolveHost);
    if (!u) return null;
    const res = await fetch(u, { headers: AGENT, redirect: "manual", signal: AbortSignal.timeout(15000) });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      // Some sites send a visitor to their plain http address first (kaltura.com does). Plain http is never
      // fetched: the same address is tried over https instead, and every hop is still checked.
      next = new URL(res.headers.get("location"), u).href.replace(/^http:\/\//i, "https://");
      continue;
    }
    if (!res.ok) return null;
    res.finalUrl = u.href;
    return res;
  }
  return null;
}
// A page's HTML and the address it finally came from (after any redirects).
async function getPage(url, resolveHost) {
  try {
    const res = await safeFetch(url, resolveHost);
    return res ? { html: (await res.text()).slice(0, 1500000), url: res.finalUrl } : { html: "", url: "" };
  } catch {
    return { html: "", url: "" };
  }
}
async function getImage(url, resolveHost) {
  try {
    const res = await safeFetch(url, resolveHost);
    if (!res) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    const type = imageType(buf);
    return type && buf.length > 60 && buf.length <= MAX_BYTES ? { buf, type } : null;
  } catch {
    return null;
  }
}

const attr = (tag, name) => (tag.match(new RegExp(name + '\\s*=\\s*["\']([^"\']+)["\']', "i")) || [])[1] || "";
// The best icon a web page declares: a touch icon first, then the largest ordinary icon.
export function iconLinks(html, base) {
  const out = [];
  for (const tag of String(html).match(/<link\b[^>]*>/gi) || []) {
    const rel = attr(tag, "rel").toLowerCase(), href = attr(tag, "href");
    if (!href || !/icon/.test(rel) || /\.svg(\?|$)/i.test(href) || /svg/i.test(attr(tag, "type"))) continue;
    const size = parseInt(attr(tag, "sizes"), 10) || 0;
    let url;
    try {
      url = new URL(href, base).href;
    } catch {
      continue;
    }
    out.push({ url, score: (/apple-touch/.test(rel) ? 1000 : 0) + size });
  }
  return out.sort((a, b) => b.score - a.score).map((x) => x.url);
}

// The company's own website, as stated on its job board page.
export function websiteFrom(kind, html) {
  const h = String(html);
  let m = null;
  if (kind === "ashby") m = h.match(/"publicWebsite"\s*:\s*"(https:\/\/[^"]+)"/);
  else if (kind === "lever" || kind === "levereu") m = h.match(/<a[^>]+class="[^"]*main-header-logo[^"]*"[^>]+href="(https:\/\/[^"]+)"/i) || h.match(/<a[^>]+href="(https:\/\/[^"]+)"[^>]+class="[^"]*main-header-logo/i);
  else if (kind === "greenhouse") m = h.match(/<a[^>]+href="(https:\/\/[^"]+)"[^>]*>\s*<img[^>]+(?:id="logo"|class="[^"]*logo)/i);
  return m && !/greenhouse\.io|ashbyhq\.com|lever\.co/.test(m[1]) ? m[1] : "";
}
// A logo image shown on the board page itself, used when the website gives nothing.
export function boardLogoFrom(kind, html) {
  const h = String(html);
  let m = null;
  if (kind === "lever" || kind === "levereu") m = h.match(/<img[^>]+alt="[^"]* logo"[^>]+src="(https:\/\/[^"]+)"/i);
  else if (kind === "ashby") m = h.match(/property="og:image"\s+content="(https:\/\/[^"]*org-theme-logo[^"]+)"/i);
  else if (kind === "greenhouse") m = h.match(/<img[^>]+src="(https:\/\/[^"]*greenhouse_job_boards\/logos\/[^"]+)"/i) || h.match(/<img[^>]+class="[^"]*\blogo\b[^"]*"[^>]+src="(https:\/\/[^"]+)"/i) || h.match(/<img[^>]+id="logo"[^>]+src="(https:\/\/[^"]+)"/i) || h.match(/<img[^>]+src="(https:\/\/[^"]+)"[^>]+id="logo"/i);
  return m ? m[1].replace(/&amp;/g, "&") : "";
}

export function createLogos({ store, jobs, dir, resolveHost = lookup }) {
  mkdirSync(dir, { recursive: true });
  // The way logos are found improved, so forget earlier misses once and try them again.
  const marker = resolve(dir, ".found-v2");
  if (!existsSync(marker)) {
    for (const f of readdirSync(dir)) if (f.endsWith(".none")) rmSync(resolve(dir, f), { force: true });
    writeFileSync(marker, "");
  }
  const inFlight = new Map();
  let active = 0;
  const waiting = [];
  const slot = () => new Promise((go) => (active < 4 ? (active++, go()) : waiting.push(go)));
  const release = () => (waiting.length ? waiting.shift()() : active--);

  let names = null, namesAt = 0;
  // A role's company name may differ slightly from its board's key, so match on the name too.
  function boardFor(s) {
    const direct = jobs.board(s);
    if (direct) return direct;
    if (!names || Date.now() - namesAt > 60 * 60 * 1000) {
      names = new Map(jobs.boards().map((b) => [slug(b.name), b.slug]));
      namesAt = Date.now();
    }
    return names.has(s) ? jobs.board(names.get(s)) : null;
  }
  const ATS = /(greenhouse\.io|ashbyhq\.com|lever\.co|myworkdayjobs\.com|myworkdaysite\.com|linkedin\.com|indeed\.com)$/;
  // Websites we already know for a company: one the user typed in, the directory's,
  // a tracked role's posting address, or a contact's email address at the company.
  function knownSites(s) {
    const out = [];
    const mine = store.get("companies", s);
    if (mine && /^https:\/\//.test(mine.website || "")) out.push(mine.website);
    const d = store.get("settings", "directory");
    const c = (d && Array.isArray(d.companies) ? d.companies : []).find((x) => x && slug(x.name) === s);
    if (c && /^https:\/\//.test(c.homepage || "")) out.push(c.homepage);
    const base = s.replace(/-/g, "");
    for (const { data } of store.list("roles")) {
      if (slug(data.company) !== s) continue;
      try {
        const u = new URL(data.postingUrl);
        if (u.protocol === "https:" && !ATS.test(u.hostname)) out.push(u.origin);
      } catch {}
      for (const person of data.contacts || []) {
        const domain = String(person.email || "").split("@")[1] || "";
        // Only when the address is at the company itself, not at a recruiting firm.
        if (domain && domain.split(".")[0].replace(/-/g, "").toLowerCase() === base) out.push("https://" + domain.toLowerCase());
      }
    }
    return [...new Set(out)];
  }
  // Last resort: try the obvious web addresses for the name, and accept one
  // only if that site's own title mentions the company.
  async function guessSite(s, name) {
    const base = s.replace(/-/g, "");
    if (base.length < 3) return "";
    const want = String(name || s).toLowerCase().replace(/[^a-z0-9]/g, "");
    // "Unframe AI" is more likely unframe.ai than unframeai.com, so try that first.
    const stem = /-ai$/.test(s) ? s.slice(0, -3).replace(/-/g, "") : "";
    for (const host of [...(stem.length >= 3 ? [`${stem}.ai`, `www.${stem}.ai`] : []), `www.${base}.com`, `${base}.ai`, `${base}.io`, `${base}.co`]) {
      const page = await getPage("https://" + host, resolveHost);
      const title = ((page.html.match(/<title[^>]*>([^<]{1,200})/i) || [])[1] || "") + " " + ((page.html.match(/property="og:site_name"\s+content="([^"]{1,100})"/i) || [])[1] || "");
      const seen = title.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (page.html && (seen.includes(want) || (stem && seen.includes(stem)))) return page.url;
    }
    return "";
  }
  function nameFor(s) {
    for (const { data } of store.list("roles")) if (slug(data.company) === s) return data.company;
    return "";
  }

  async function find(s) {
    const board = boardFor(s);
    const sites = knownSites(s);
    let site = sites[0] || "", boardHtml = "";
    if (board && board.status === "ok" && board.kind !== "amazon") {
      const page = await getPage(boardLink(board.kind, board.token), resolveHost);
      boardHtml = page.html;
      if (!site) site = websiteFrom(board.kind, boardHtml);
      // Some boards simply forward to the company's own careers site.
      if (!site && page.url && !/(greenhouse\.io|ashbyhq\.com|lever\.co)$/.test(new URL(page.url).hostname)) site = new URL(page.url).origin;
      if (!site && board.kind === "greenhouse") {
        const u = jobs.outsideUrl(board.slug); // a posting hosted on the company's own careers site
        if (u) site = new URL(u).origin;
      }
    }
    if (board && board.kind === "amazon") site = "https://www.amazon.com";
    // A company with no board on file (one the user added by hand): work out its website from its name.
    if (!site && !board) site = await guessSite(s, nameFor(s));
    for (const candidate of [...new Set([site, ...sites].filter(Boolean))].slice(0, 3)) {
      // Icons are looked for where the site actually lives, which may be another address after redirects.
      const page = await getPage(candidate, resolveHost), html = page.html, at = page.url || candidate, origin = new URL(at).origin;
      for (const url of [...iconLinks(html, at).slice(0, 3), origin + "/apple-touch-icon.png", origin + "/favicon.ico"]) {
        const img = await getImage(url, resolveHost);
        if (img) return img;
      }
    }
    const fallback = board ? boardLogoFrom(board.kind, boardHtml) : "";
    return fallback ? getImage(fallback, resolveHost) : null;
  }

  return {
    // The company's own website, worked out the same way as for logos. "" if unknown.
    async siteFor(s) {
      const known = knownSites(s);
      if (known[0]) return known[0];
      const board = boardFor(s);
      if (board && board.kind === "amazon") return "https://www.amazon.com";
      if (board && board.status === "ok") {
        const page = await getPage(boardLink(board.kind, board.token), resolveHost);
        const site = websiteFrom(board.kind, page.html);
        if (site) return site;
        if (page.url && !/(greenhouse\.io|ashbyhq\.com|lever\.co)$/.test(new URL(page.url).hostname)) return new URL(page.url).origin;
        const u = board.kind === "greenhouse" ? jobs.outsideUrl(board.slug) : "";
        return u ? new URL(u).origin : "";
      }
      return board ? "" : guessSite(s, nameFor(s));
    },
    // The raw contents of a public web page (https only, never a private address). "" when it cannot be read.
    async page(url) {
      return (await getPage(url, resolveHost)).html;
    },
    // The readable text of a web page: its title, its description, then its visible words.
    async pageText(url) {
      const html = (await getPage(url, resolveHost)).html;
      if (!html) return "";
      const meta = (re) => ((html.match(re) || [])[1] || "").trim();
      const body = html.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
      return [meta(/<title[^>]*>([^<]{1,200})/i), meta(/name="description"\s+content="([^"]{1,400})"/i) || meta(/property="og:description"\s+content="([^"]{1,400})"/i), body.slice(0, 2500)].filter(Boolean).join("\n");
    },
    // Forget what is stored for a company, so its logo is looked up afresh (used when its website changes).
    forget(s) {
      if (!/^[a-z0-9][a-z0-9-]{0,99}$/.test(s)) return;
      for (const f of [s, s + ".type", s + ".none"]) rmSync(resolve(dir, f), { force: true });
    },
    // Forget only a remembered miss, keeping a logo that was found.
    forgetMiss(s) {
      if (/^[a-z0-9][a-z0-9-]{0,99}$/.test(s)) rmSync(resolve(dir, s + ".none"), { force: true });
    },
    // Returns { buf, type } or null. Cached on disk either way.
    async get(s) {
      if (!/^[a-z0-9][a-z0-9-]{0,99}$/.test(s)) return null;
      const file = resolve(dir, s), none = file + ".none";
      if (existsSync(file) && existsSync(file + ".type")) return { buf: readFileSync(file), type: readFileSync(file + ".type", "utf8") };
      if (existsSync(none) && Date.now() - statSync(none).mtimeMs < RETRY_MISSING_MS) return null;
      if (inFlight.has(s)) return inFlight.get(s);
      const work = (async () => {
        await slot();
        try {
          const img = await find(s).catch(() => null);
          if (img) {
            writeFileSync(file, img.buf, { mode: 0o600 });
            writeFileSync(file + ".type", img.type);
          } else writeFileSync(none, "");
          return img;
        } finally {
          release();
          inFlight.delete(s);
        }
      })();
      inFlight.set(s, work);
      return work;
    },
  };
}
