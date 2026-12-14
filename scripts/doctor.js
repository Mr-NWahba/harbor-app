// "npm run doctor": says in plain words what is set up and what is not. It never prints a key.
// Used by the setup guide, and handy whenever something seems off.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { readStarter } from "../server/starter.js";

const env = process.env, has = (k) => !!String(env[k] || "").trim();
const line = (ok, what, missing, ready) => { const note = ok ? ready : missing; console.log(`${ok ? "  ready  " : "  not set"}  ${what}${note ? "  (" + note + ")" : ""}`); };
const major = Number(process.versions.node.split(".")[0]);
console.log("\nHarbor setup check\n");
line(major >= 24, `Node.js ${process.versions.node}`, "version 24 or newer is needed");
line(existsSync(resolve("node_modules", "@anthropic-ai", "sdk")), "Packages installed", "npm install");
line(existsSync(".env"), "Settings file .env", "copy .env.example to .env");
const starter = readStarter();
line(!!starter.search, "Starter settings config/starter.json", "without it the app starts with sales leadership roles", starter.search ? `${starter.search.types.length} kinds of role` : "");
line(existsSync(env.TRACKER_DB || resolve("var", "tracker.db")), "Database", "created the first time the app starts");
console.log("\nOptional connections\n");
line(has("ANTHROPIC_API_KEY"), "AI: Anthropic API key", "fit scores, resume tailoring and drafts stay off", `scoring ${env.TRACKER_MODEL || "claude-opus-5-5"}, writing ${env.TRACKER_RESUME_MODEL || "claude-opus-4-6"}, closer read ${env.TRACKER_DEEP_MODEL || "claude-opus-5-5"}`);
line(has("APOLLO_API_KEY"), "Contacts: Apollo");
line(has("ZOOMINFO_CLIENT_ID") && has("ZOOMINFO_CLIENT_SECRET"), "Contacts: ZoomInfo");
line(has("GOOGLE_CLIENT_ID") && has("GOOGLE_CLIENT_SECRET"), "Gmail");
line(has("TRACKER_TZ"), "Time zone", "defaults to America/Chicago", env.TRACKER_TZ);
console.log("\nStart the app with: npm start   then open http://localhost:4317\n");
