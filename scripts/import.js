// Loads the export in data/ into the database.
//   npm run import            adds records that are not in the database yet
//   npm run import -- --force also overwrites records that already exist
// Safe to run more than once.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { dirname, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { openStore, validId, isPlainObject } from "../server/store.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const force = args.includes("--force");
const from = resolve(ROOT, args.find((a) => !a.startsWith("--")) || "data");

export function importFolder(store, dir, { force = false } = {}) {
  const report = {};
  const problems = [];
  // Each folder in the export is one collection. The file name is the record's ID.
  for (const collection of ["roles", "interviews", "leads", "companies", "settings"]) {
    const folder = resolve(dir, collection);
    const tally = (report[collection] = { added: 0, replaced: 0, skipped: 0 });
    if (!existsSync(folder)) continue;
    for (const file of readdirSync(folder).filter((f) => f.endsWith(".json")).sort()) {
      const id = basename(file, ".json");
      let data;
      try {
        data = JSON.parse(readFileSync(resolve(folder, file), "utf8"));
      } catch {
        problems.push(`${collection}/${file}: not valid JSON, skipped`);
        continue;
      }
      if (!validId(id) || !isPlainObject(data)) {
        problems.push(`${collection}/${file}: unexpected name or contents, skipped`);
        continue;
      }
      delete data.id;
      const exists = !!store.get(collection, id);
      if (exists && !force) {
        tally.skipped++;
        continue;
      }
      store.set(collection, id, data);
      exists ? tally.replaced++ : tally.added++;
    }
  }
  return { report, problems };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!existsSync(from)) {
    console.error(`There is no folder at ${from}`);
    process.exit(1);
  }
  const store = openStore();
  const { report, problems } = importFolder(store, from, { force });
  console.log(`Imported from ${from}`);
  for (const [name, t] of Object.entries(report)) {
    console.log(`  ${name.padEnd(11)} ${t.added} added, ${t.replaced} replaced, ${t.skipped} already there`);
  }
  problems.forEach((p) => console.log("  Problem: " + p));
  const c = store.counts();
  const dir = store.get("settings", "directory");
  console.log(
    `Database now holds ${c.roles} roles, ${c.interviews} interviews, ${c.leads} funding leads, ` +
      `${c.companies} company notes and ${dir && Array.isArray(dir.companies) ? dir.companies.length : 0} directory companies.`
  );
  store.close();
}
