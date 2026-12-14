// The daily scan. Once a day it finds the job board for each company in the
// tracker, reads every open role, and records what is new and what has closed.
// It only ever adds to the jobs list. It never edits or deletes tracked roles.
import { slug } from "./store.js";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readBoard, findBoard, prettyName, fetchJson, fetchText } from "./boards.js";
import { DEFAULT_SEARCH } from "./match.js";
import { readStarter } from "./starter.js";

// Large companies whose career sites cannot be read automatically. The app keeps
// a link to each one's careers page for the user to check by hand. Editable on the Jobs screen.
export const DEFAULT_WATCH = {
  companies: [
    ["Adobe", "https://careers.adobe.com/us/en/search-results?keywords=partner"],
    ["CrowdStrike", "https://www.crowdstrike.com/en-us/careers/"],
    ["DocuSign", "https://careers.docusign.com/careers-home"],
    ["Google", "https://www.google.com/about/careers/applications/jobs/results?q=partnerships"],
    ["HubSpot", "https://www.hubspot.com/careers/jobs"],
    ["Meta", "https://www.metacareers.com/jobsearch/?q=partner"],
    ["Microsoft", "https://apply.careers.microsoft.com/careers?q=partner"],
    ["Nvidia", "https://www.nvidia.com/en-us/about-nvidia/careers/"],
    ["Oracle", "https://careers.oracle.com/en/sites/jobsearch/jobs?keyword=partner"],
    ["Salesforce", "https://www.salesforce.com/company/careers/jobs/?search=partner"],
    ["Workday", "https://www.workday.com/en-us/company/careers/overview.html"],
  ].map(([name, url]) => ({ name, url, checked: "" })),
};

const DAY = 24 * 60 * 60 * 1000;
const RETRY_MISSING_AFTER = 7 * DAY;
const SEED = fileURLToPath(new URL("./boards-seed.json", import.meta.url));

export function createScanner({ store, jobs, onDoc = () => {}, get = fetchJson, getText = fetchText, workers = 4, seedFile = process.env.TRACKER_SEED_FILE === "none" ? null : SEED, afterScan = () => {}, starter = null }) {
  let running = false;
  // A new copy begins with the person's own starter settings when they have written them, else the built-in ones.
  if (!store.get("settings", "search") || !store.get("settings", "watch")) {
    const mine = starter || readStarter();
    if (!store.get("settings", "search")) store.set("settings", "search", mine.search || DEFAULT_SEARCH);
    if (!store.get("settings", "watch")) store.set("settings", "watch", mine.watch || DEFAULT_WATCH);
    if (mine.leader && !((store.get("settings", "contacts") || {}).leader || []).length) store.set("settings", "contacts", { ...(store.get("settings", "contacts") || {}), leader: mine.leader });
  }

  const status = (patch) => {
    const doc = store.set("settings", "scan", { ...(store.get("settings", "scan") || {}), ...patch });
    onDoc("settings", "scan", doc);
    return doc;
  };
  // A scan that was cut off by a restart is not still running.
  if ((store.get("settings", "scan") || {}).running) status({ running: false });

  // Every company the tracker knows: the directory plus companies with tracked roles.
  function companies() {
    const out = new Map();
    const dir = store.get("settings", "directory");
    for (const c of (dir && Array.isArray(dir.companies) ? dir.companies : [])) if (c && c.name) out.set(slug(c.name), { name: c.name, homepage: c.homepage || "" });
    for (const { data } of store.list("roles")) if (data.company && !out.has(slug(data.company))) out.set(slug(data.company), { name: data.company, homepage: "" });
    return [...out.values()];
  }

  // The list of boards from "npm run discover", and a label that changes when the list does.
  function readSeed() {
    try {
      return seedFile && existsSync(seedFile) ? JSON.parse(readFileSync(seedFile, "utf8")) : null;
    } catch {
      return null;
    }
  }
  // The trailing tag changes when new sources are added, which triggers one fresh scan.
  const seedLabel = (seed) => (seed ? `${seed.generated}:${Object.values(seed.boards || {}).reduce((a, l) => a + l.length, 0)}` : "") + ":amazon1";

  async function pool(items, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(workers, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    }));
  }

  async function run() {
    if (running) return false;
    running = true;
    const started = new Date().toISOString();
    status({ running: true, startedAt: started, step: "Finding job boards" });
    const totals = { added: 0, matched: 0, failed: [] };
    try {
      // 1. Find boards for companies we have not placed yet (or failed to find over a week ago).
      const todo = companies().filter((c) => {
        const b = jobs.board(slug(c.name));
        return !b || (b.status === "none" && Date.now() - new Date(b.checked_at || 0).getTime() > RETRY_MISSING_AFTER);
      });
      await pool(todo, async (c) => {
        try {
          jobs.saveBoard(c.name, await findBoard(c, get, getText));
        } catch {
          jobs.saveBoard(c.name, null);
        }
      });
      // 2. Add any boards found by "npm run discover" that are not known yet.
      const seed = readSeed();
      if (seed) jobs.seedBoards(seed, prettyName);
      // Large companies with their own careers sites that can be read directly.
      jobs.seedBoards({ boards: { amazon: ["amazon"] } }, prettyName);
      // 3. Read every board.
      const boards = jobs.boards().filter((b) => b.status === "ok");
      let done = 0;
      status({ step: `Reading ${boards.length.toLocaleString("en-US")} job boards` });
      await pool(boards, async (b) => {
        try {
          const out = await readBoard(b.kind, b.token, get);
          if (out.name && b.source === "discovered" && out.name !== b.name) jobs.renameBoard(b.slug, out.name), (b.name = out.name);
          const r = jobs.saveBoardJobs(b, out.jobs, started);
          totals.added += r.added;
          totals.matched += r.matched;
        } catch (e) {
          // A board that has been taken down is dropped. Anything else is retried tomorrow.
          if ((e.status === 404 || e.status === 410) && b.kind !== "amazon") jobs.boardGone(b.slug, e.message);
          else {
            jobs.boardFailed(b.slug, e.message);
            totals.failed.push(b.name);
          }
        }
        if (++done % 250 === 0) status({ step: `Reading job boards: ${done.toLocaleString("en-US")} of ${boards.length.toLocaleString("en-US")}` });
      });
      // Roles that closed more than a month ago are forgotten.
      jobs.purgeClosed(new Date(Date.now() - 30 * DAY).toISOString());
      const c = jobs.counts(), sum = jobs.boardSummary();
      status({
        running: false, step: "", finishedAt: new Date().toISOString(), ok: true,
        newJobs: totals.added, newMatches: totals.matched, failed: totals.failed.slice(0, 20),
        openJobs: c.open, matches: c.matches,
        boardsRead: sum.reading - totals.failed.length, failedCount: totals.failed.length,
        boardsMissing: sum.missing, seed: seedLabel(seed),
      });
      afterScan(); // score the new matches, if AI recommendations are on
    } catch (e) {
      status({ running: false, step: "", finishedAt: new Date().toISOString(), ok: false, error: String(e.message || e).slice(0, 200) });
    } finally {
      running = false;
    }
    return true;
  }

  return {
    run,
    isRunning: () => running,
    // Scan once a day: shortly after start if the last one is old, then check hourly.
    schedule() {
      const due = () => {
        const doc = store.get("settings", "scan") || {};
        // Due once a day, or straight away when a new list of boards has arrived.
        return !doc.finishedAt || Date.now() - new Date(doc.finishedAt).getTime() > 20 * 60 * 60 * 1000 || (doc.seed || "") !== seedLabel(readSeed());
      };
      const tick = () => {
        if (due()) run().catch(() => {});
      };
      setTimeout(tick, 15000).unref();
      setInterval(tick, 60 * 60 * 1000).unref();
    },
  };
}
