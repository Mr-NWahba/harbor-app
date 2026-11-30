// A short snapshot of a company and a role, shown at the top of the role page.
// The facts (website, industry, pay, location) come from what the app already
// holds. The two short write-ups are written by Claude, using only the job
// posting and the company's own website as source text, never from memory.
// Only that public text is sent. Nothing about the user is included.
import Anthropic from "@anthropic-ai/sdk";
import { RESUME_MODEL as MODEL } from "./resume.js";
import { postingText } from "./posting.js";
import { slug } from "./store.js";

const SYSTEM = `You write a brief snapshot of a company and a job for someone deciding whether to pursue the role.

Use ONLY the source text you are given. Do not add anything from your own knowledge. If the source text does not say what the company does, return an empty string for "company". If it does not describe the job, return an empty list for "role".

- "company": two plain sentences, at most 45 words, on what the company makes or does and who it serves.
- "role": three or four short points, each at most 16 words, on what the job involves and what they ask for. Lead with the most important.

Write plainly. No em dashes, no semicolons, no hype words.`;

const SCHEMA = {
  type: "object",
  properties: { company: { type: "string" }, role: { type: "array", items: { type: "string" } } },
  required: ["company", "role"],
  additionalProperties: false,
};
const tidy = (s, max) => String(s || "").replace(/[—;]/g, ",").replace(/\s+/g, " ").trim().slice(0, max);

export async function writeSnapshot(client, { company, title, posting, site }, model = MODEL) {
  const response = await client.messages.create({
    model,
    max_tokens: 16000,
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: "user", content: `COMPANY NAME: ${company}\nJOB TITLE: ${title}\n\nSOURCE TEXT FROM THE JOB POSTING:\n${posting || "(none available)"}\n\nSOURCE TEXT FROM THE COMPANY'S WEBSITE:\n${site || "(none available)"}` }],
  });
  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") return { company: "", role: [] };
  try {
    const out = JSON.parse(response.content.filter((b) => b.type === "text").map((b) => b.text).join(""));
    return { company: tidy(out.company, 400), role: (Array.isArray(out.role) ? out.role : []).map((x) => tidy(x, 160)).filter(Boolean).slice(0, 4) };
  } catch {
    return { company: "", role: [] };
  }
}

export function createSnapshots({ store, jobs, logos, client, model = MODEL, get }) {
  const api = client || (process.env.ANTHROPIC_API_KEY ? new Anthropic() : null);
  const inFlight = new Map();

  async function build(id) {
    const role = store.get("roles", id);
    if (!role) return null;
    const s = slug(role.company);
    const job = jobs.jobFor({ jobId: role.jobId, url: role.postingUrl, company: role.company, title: role.role });
    const board = job ? jobs.board(job.slug) : jobs.board(s);
    const snap = { at: new Date().toISOString(), company: "", role: [], site: "", error: "", ai: false, industry: (board && board.industry) || "", openRoles: (board && board.open_jobs) || 0 };
    if (job) Object.assign(snap, { level: job.level || "", workplace: job.workplace || "", posted: job.posted || "", fit: job.rec, fitReason: job.rec_reason || "", listing: job.url || "", closed: !!job.closed_at });

    // Source text: the posting, then the company's own website.
    const posting = await postingText({ job, url: role.postingUrl, get, page: logos ? logos.page : null, max: 7000 });
    let siteText = "";
    if (logos) {
      try {
        snap.site = await logos.siteFor(s);
        if (snap.site) siteText = await logos.pageText(snap.site);
      } catch {}
    }
    if (api && (posting || siteText)) {
      try {
        Object.assign(snap, await writeSnapshot(api, { company: role.company, title: role.role, posting, site: siteText }, model));
        snap.ai = true;
      } catch (e) {
        snap.error = e instanceof Anthropic.APIError ? "The AI write-up could not be made just now." : "";
      }
    }
    const doc = store.update("roles", id, { snapshot: snap });
    return doc;
  }

  return {
    enabled: () => !!api,
    // One build at a time per role.
    build(id) {
      if (!inFlight.has(id)) inFlight.set(id, build(id).finally(() => inFlight.delete(id)));
      return inFlight.get(id);
    },
  };
}
