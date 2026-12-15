// Bring applications sent elsewhere (for example by AIApply) into the tracker.
//
//   node scripts/import-roles.js < applications.json
//
// The input is { "source": "AIApply", "items": [{ company, title, url, appliedOn, ext }] }.
// Run it on the machine where the app runs. It reads the import key from the file beside
// the database and calls the app on this same machine, so the key never travels.
import { request } from "node:http";
import { importKey, keyFile } from "../server/importer.js";

const port = Number(process.env.PORT) || 4317;
const publicHost = process.env.PUBLIC_HOST || (process.env.FLY_APP_NAME ? process.env.FLY_APP_NAME + ".fly.dev" : "");
const hostHeader = publicHost || `localhost:${port}`;

let text = "";
for await (const chunk of process.stdin) text += chunk;
let body;
try {
  body = JSON.parse(text);
} catch {
  console.error("The input is not valid JSON.");
  process.exit(1);
}
const key = importKey(keyFile());
if (!key) {
  console.error("The import key could not be read.");
  process.exit(1);
}
const payload = JSON.stringify(body);
const req = request({ host: "127.0.0.1", port, path: "/api/import/roles", method: "POST", headers: { Host: hostHeader, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload), "x-import-key": key } }, (res) => {
  let out = "";
  res.on("data", (c) => (out += c));
  res.on("end", () => {
    if (res.statusCode !== 200) {
      console.error(`The app answered ${res.statusCode}. ${out.slice(0, 200)}`);
      process.exit(1);
    }
    const r = JSON.parse(out);
    console.log(`Added ${r.added.length}, updated ${r.updated.length}, skipped ${r.skipped.length}.`);
    for (const a of r.added) console.log(`  + ${a.role}${a.location ? " · " + a.location : ""}${a.comp ? " · " + a.comp : ""}`);
    for (const u of r.updated) console.log(`  ~ ${u.role}: ${u.what}`);
    for (const s of r.skipped) console.log(`  - ${s.role}: ${s.why}`);
  });
});
req.on("error", (e) => {
  console.error("The app could not be reached on this machine. Is it running? " + e.message);
  process.exit(1);
});
req.end(payload);
