// Writes everything in the database to a dated folder inside backups/,
// in the same layout as data/. That folder can be copied to a USB drive or
// loaded back in with: npm run import -- backups/<folder> --force
import { mkdirSync, writeFileSync, chmodSync, existsSync, readdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { openStore, COLLECTIONS } from "../server/store.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function backupTo(store, dir) {
  let files = 0;
  for (const collection of COLLECTIONS) {
    const docs = store.list(collection);
    if (!docs.length) continue;
    const folder = resolve(dir, collection);
    mkdirSync(folder, { recursive: true });
    for (const { id, data } of docs) {
      writeFileSync(resolve(folder, id + ".json"), JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
      files++;
    }
  }
  return files;
}

const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// Called by the app while it runs. Makes one backup per day in backups/auto/
// and keeps the newest 30. Returns the new folder, or null if today's exists.
export function autoBackup(store, root = resolve(ROOT, "backups"), keep = 30, day = localDate()) {
  const auto = resolve(root, "auto");
  const dir = resolve(auto, day);
  if (existsSync(dir)) return null;
  const c = store.counts();
  if (!Object.values(c).some(Boolean)) return null; // nothing to back up yet
  mkdirSync(dir, { recursive: true });
  chmodSync(root, 0o700);
  backupTo(store, dir);
  const days = readdirSync(auto).filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n)).sort();
  for (const old of days.slice(0, Math.max(0, days.length - keep))) rmSync(resolve(auto, old), { recursive: true, force: true });
  return dir;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const dir = resolve(ROOT, "backups", stamp);
  mkdirSync(dir, { recursive: true });
  chmodSync(resolve(ROOT, "backups"), 0o700);
  const store = openStore();
  const files = backupTo(store, dir);
  store.close();
  console.log(`Backup written: ${files} files in ${dir}`);
}
