// Builds the list of company job boards the scan reads.
//   npm run discover
// Most startups post jobs through Ashby, Greenhouse or Lever, and every
// company's board there has a public web address. This script looks those
// addresses up in Common Crawl, a free public index of the web, and writes
// the board names to server/boards-seed.json. Run it every month or so to pick
// up new companies. It reads public index files only and sends nothing about you.
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { gunzipSync } from "node:zlib";
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = resolve(ROOT, "server", "boards-seed.json");
const DATA = "https://data.commoncrawl.org/";
// Web addresses in the index are written back to front: jobs.ashbyhq.com/x is "com,ashbyhq,jobs)/x".
const SOURCES = [
  ["ashby", "com,ashbyhq,jobs)/"],
  ["greenhouse", "io,greenhouse,boards)/"],
  ["greenhouse", "io,greenhouse,job-boards)/"],
  ["greenhouse", "io,greenhouse,eu,boards)/"],
  ["greenhouse", "io,greenhouse,eu,job-boards)/"],
  ["lever", "co,lever,jobs)/"],
  ["levereu", "co,lever,eu,jobs)/"],
];
const NOT_A_COMPANY = new Set(["robots.txt", "favicon.ico", "sitemap.xml", "api", "embed", "static", "assets", "js", "css", "images", "img", "fonts", "_next", "cdn-cgi", "jobs", "job", "search", "login", "signin", "internal", "apply", "404", "index.html", "v1", "users", "widget", "include", "privacy", "terms", "security", "404.html"]);

async function get(url, headers = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(120000) });
      if (res.ok) return res;
      throw new Error("HTTP " + res.status);
    } catch (e) {
      if (attempt >= 3) throw e;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
}

// Download a whole file, starting over if the connection drops part way.
async function getBuffer(url, headers = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return Buffer.from(await (await get(url, headers)).arrayBuffer());
    } catch (e) {
      if (attempt >= 4) throw e;
      await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
    }
  }
}

async function latestCrawls(n) {
  const list = await (await get("https://index.commoncrawl.org/collinfo.json")).json();
  return list.slice(0, n).map((c) => c.id);
}

// The index is split into small sorted blocks. Find the blocks that can hold our addresses.
async function blocksFor(crawl) {
  const text = await getBuffer(`${DATA}cc-index/collections/${crawl}/indexes/cluster.idx`);
  const want = SOURCES.map(([kind, prefix]) => ({ kind, prefix, blocks: [], prev: null, done: false }));
  for await (const line of createInterface({ input: Readable.from([text]) })) {
    const [keyTs, file, offset, length] = line.split("\t");
    const key = keyTs.split(" ")[0];
    const block = { file, offset: Number(offset), length: Number(length) };
    for (const w of want) {
      if (w.done) continue;
      if (key < w.prefix) w.prev = block; // the block just before may contain the first entries
      else if (key.startsWith(w.prefix)) w.blocks.push(block);
      else {
        w.done = true;
      }
    }
  }
  for (const w of want) if (w.prev) w.blocks.unshift(w.prev);
  return want;
}

function tokenOf(key, prefix) {
  if (!key.startsWith(prefix)) return "";
  const rest = key.slice(prefix.length);
  const embed = rest.match(/^embed\/job_(?:board|app)\?(?:.*&)?for=([a-z0-9_-]+)/);
  const t = embed ? embed[1] : rest.split(/[/?#]/)[0];
  return /^[a-z0-9][a-z0-9_-]{1,59}$/.test(t) && !NOT_A_COMPANY.has(t) ? t : "";
}

async function collect(crawl, found) {
  console.log(`Reading the index for ${crawl} ...`);
  const want = await blocksFor(crawl);
  for (const w of want) {
    let i = 0;
    const set = found[w.kind];
    const before = set.size;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (i < w.blocks.length) {
        const b = w.blocks[i++];
        const text = gunzipSync(await getBuffer(`${DATA}cc-index/collections/${crawl}/indexes/${b.file}`, { Range: `bytes=${b.offset}-${b.offset + b.length - 1}` })).toString("utf8");
        for (const line of text.split("\n")) {
          const t = tokenOf(line.slice(0, line.indexOf(" ")), w.prefix);
          if (t) set.add(t);
        }
      }
    }));
    console.log(`  ${w.prefix.padEnd(32)} ${String(w.blocks.length).padStart(4)} blocks, ${set.size - before} new boards`);
  }
}

const found = { ashby: new Set(), greenhouse: new Set(), lever: new Set(), levereu: new Set() };
// Keep what earlier runs found, so the list only grows.
if (existsSync(OUT)) {
  try {
    const old = JSON.parse(readFileSync(OUT, "utf8")).boards || {};
    for (const k of Object.keys(found)) for (const t of old[k] || []) found[k].add(t);
  } catch {}
}
const crawls = await latestCrawls(Number(process.argv[2]) || 2);
for (const crawl of crawls) await collect(crawl, found);
const boards = Object.fromEntries(Object.entries(found).map(([k, s]) => [k, [...s].sort()]));
writeFileSync(OUT, JSON.stringify({ generated: new Date().toISOString().slice(0, 10), crawls, boards }) + "\n");
console.log(`Saved ${Object.values(boards).reduce((a, b) => a + b.length, 0)} boards to ${OUT}`);
for (const [k, list] of Object.entries(boards)) console.log(`  ${k}: ${list.length}`);
