// Labels each company with an industry, so roles can be filtered by it.
// Job boards do not state a company's industry, so Claude estimates it from
// the company's name and a sample of its open job titles. Only that public
// information is sent. Nothing about the user is included.
// Off unless ANTHROPIC_API_KEY is set, like the recommendations.
import Anthropic from "@anthropic-ai/sdk";
import { MODEL } from "./recommend.js";

export const INDUSTRIES = [
  "Software & AI", "Cybersecurity", "Fintech & Payments", "Banking & Insurance", "Healthcare & Biotech",
  "Consumer & Retail", "Marketplaces & Delivery", "Media & Entertainment", "Education", "Hardware & Robotics",
  "Energy & Climate", "Industrial & Manufacturing", "Real Estate & Construction", "Transportation & Logistics",
  "Professional Services & Consulting", "Staffing & Recruiting", "Home & Local Services", "Travel & Hospitality", "Government & Nonprofit", "Other",
];
const BATCH = 40;
const PER_RUN = 12000;

const SYSTEM = `You label companies by industry. For each numbered company you get its name and a sample of its open job titles. Choose the single best industry from this list, using exactly the text shown:

${INDUSTRIES.map((i) => "- " + i).join("\n")}

Guidance:
- "Software & AI" is for companies whose main product is software, data or AI, sold to businesses or consumers.
- "Home & Local Services" covers junk removal, cleaning, moving, repair, landscaping, salons, gyms and similar local or franchise service businesses.
- "Professional Services & Consulting" covers management and technology consulting, systems integrators, advisory, audit and accounting firms, law firms, and marketing or design agencies. These firms sell their own expertise and delivery work.
- "Staffing & Recruiting" covers staffing and temp agencies, recruiting and executive search firms, and outsourced hiring or talent-placement businesses. These firms sell other people's labour or fill other companies' jobs. A consulting firm that also places contractors is still "Professional Services & Consulting" unless placing people is its main business.
- Judge by what the company sells, not by the jobs it happens to be hiring for. A bank hiring engineers is still "Banking & Insurance".
- If the name and titles do not make it clear, choose "Other". Do not guess.

Return a result for every company, using its number.`;

const SCHEMA = {
  type: "object",
  properties: {
    results: {
      type: "array",
      items: { type: "object", properties: { n: { type: "integer" }, industry: { type: "string" } }, required: ["n", "industry"], additionalProperties: false },
    },
  },
  required: ["results"],
  additionalProperties: false,
};

export async function labelBatch(client, batch, model = MODEL) {
  const response = await client.messages.create({
    model,
    max_tokens: 16000,
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
    system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: "Companies:\n\n" + batch.map((c, i) => `${i + 1}. ${c.name} | open roles include: ${c.titles.join("; ") || "none listed"}`).join("\n") }],
  });
  const usage = response.usage || {};
  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") return { results: [], usage };
  let parsed;
  try {
    parsed = JSON.parse(response.content.filter((b) => b.type === "text").map((b) => b.text).join(""));
  } catch {
    return { results: [], usage };
  }
  const results = [];
  for (const r of Array.isArray(parsed.results) ? parsed.results : []) {
    const c = batch[Number(r.n) - 1];
    if (c) results.push({ slug: c.slug, industry: INDUSTRIES.includes(r.industry) ? r.industry : "Other" });
  }
  return { results, usage };
}

export function createIndustries({ store, jobs, onDoc = () => {}, client, model = MODEL, workers = 3 }) {
  const api = client || (process.env.ANTHROPIC_API_KEY ? new Anthropic() : null);
  let running = false;
  const status = (patch) => {
    const doc = store.set("settings", "industries", { ...(store.get("settings", "industries") || {}), ...patch });
    onDoc("settings", "industries", doc);
    return doc;
  };
  status({ enabled: !!api, running: false, ...jobs.industryCounts() });

  async function run() {
    if (!api || running) return false;
    const todo = jobs.unlabelled(PER_RUN);
    if (!todo.length) {
      status({ error: "", ...jobs.industryCounts() });
      return false;
    }
    running = true;
    status({ running: true, error: "", doing: todo.length, done: 0 });
    const batches = [];
    for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));
    let next = 0, done = 0, stop = "";
    await Promise.all(Array.from({ length: Math.min(workers, batches.length) }, async () => {
      while (next < batches.length && !stop) {
        const batch = batches[next++];
        try {
          const { results } = await labelBatch(api, batch, model);
          jobs.saveIndustries(results);
          done += batch.length;
          if (done % 400 < BATCH) status({ done });
        } catch (e) {
          if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) stop = "The Anthropic API key was not accepted.";
          else if (e instanceof Anthropic.RateLimitError) stop = "The Anthropic API is rate limiting requests. The rest will be labelled on the next run.";
          else if (e instanceof Anthropic.BadRequestError) stop = "The Anthropic API rejected the request: " + String(e.message).slice(0, 160);
          else stop = "Labelling was interrupted. The rest will be done on the next run.";
        }
      }
    }));
    running = false;
    status({ running: false, error: stop, done, ...jobs.industryCounts() });
    return true;
  }

  return {
    enabled: () => !!api,
    run,
    schedule() {
      if (api) setTimeout(() => run().catch(() => {}), 45000).unref();
    },
  };
}
