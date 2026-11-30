// AI recommendations. For roles that already match one of the user's role
// types, asks Claude how well each fits the user's experience and stores a
// score and a one-line reason.
//
// This is the only place the app sends anything about the user to an outside
// service: the "My facts" text and a list of public job postings go to the
// Anthropic API, using the user's own API key. The key is read from the
// ANTHROPIC_API_KEY environment variable and never reaches the browser.
// With no key set, this feature is off and nothing is sent.
import Anthropic from "@anthropic-ai/sdk";
import { readJobDetail } from "./boards.js";
import { userFacts } from "./facts.js";

export const MODEL = process.env.TRACKER_MODEL || "claude-opus-5-5";
export const RECOMMEND_AT = 75; // a score at or above this shows as "Recommended"
const FALLBACK_MODELS = /^claude-(fable|opus-5|sonnet-5-5)/;
const BATCH = 25;
const PER_RUN = Number(process.env.TRACKER_REC_LIMIT) || 1500; // spending guard: roles scored per run

export const DEEP_MODEL = process.env.TRACKER_DEEP_MODEL || "claude-opus-5-5";
const DEEP_LIMIT = process.env.TRACKER_DEEP_LIMIT === undefined ? 100 : Number(process.env.TRACKER_DEEP_LIMIT) || 0; // roles given the in-depth second read per run
const DEEP_MIN = 70; // first-pass score needed to earn the second read
const PARTS = ["level", "domain", "location", "pay", "company"];

const SYSTEM = `You help one person triage job openings. You will get a numbered list of open roles. For each one, judge how well it fits this person, using only what is written in WHAT I WANT and MY FACTS below.

Give each role five part scores from 0 to 100:
- "level": seniority and scope against the level this person holds and wants.
- "domain": the function, the kind of selling and the industry against their experience and what they want.
- "location": where the work is against where they live, will work and will move to.
- "pay": the stated pay against their floor. If no pay is stated, use 60.
- "company": the company against the stages, industries and companies they like. If you know nothing about the company, use 60.

Then an overall "score" from 0 to 100:
- 85 to 100: a strong fit. Level, domain and what they want all line up.
- 70 to 84: a good fit with one real gap.
- 40 to 69: a stretch, or a step sideways or down.
- 0 to 39: wrong function, far too junior, or not a realistic match.

Weigh level heavily. This person should not be recommended roles well below their current level. Weigh the parts by the priorities in WHAT I WANT when it gives any.

"dealbreaker": if the role clearly hits one of the deal-breakers listed in WHAT I WANT, name it in a few words. Otherwise an empty string. Only use a deal-breaker that is written there. A role that hits one scores 30 or lower.

"why": one plain sentence of at most 20 words on the strongest reason this fits, or why it does not.
"gap": one plain sentence of at most 16 words on the biggest gap or risk. An empty string if there is none.

Write "why" and "gap" to the person, as "you" and "your", never "I", "my", "he" or "his". Refer only to facts found in WHAT I WANT and MY FACTS. Never invent a number, title, employer or claim about this person. Do not use em dashes or semicolons.

Return a result for every role in the list, using its number.

`;

const SCHEMA = {
  type: "object",
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        properties: { n: { type: "integer" }, score: { type: "integer" }, level: { type: "integer" }, domain: { type: "integer" }, location: { type: "integer" }, pay: { type: "integer" }, company: { type: "integer" }, dealbreaker: { type: "string" }, why: { type: "string" }, gap: { type: "string" } },
        required: ["n", "score", "level", "domain", "location", "pay", "company", "dealbreaker", "why", "gap"],
        additionalProperties: false,
      },
    },
  },
  required: ["results"],
  additionalProperties: false,
};

const line = (j, i) =>
  `${i + 1}. ${j.title} | ${j.company}` + (j.industry && j.industry !== "Other" ? ` | industry: ${j.industry}` : "") + (j.level ? ` | level: ${j.level}` : "") + (j.location ? ` | ${j.location}` : "") + (j.workplace ? ` | ${j.workplace}` : "") + (j.comp ? ` | pay: ${j.comp}` : "") + (j.posting ? `\n   Full posting:\n${j.posting}` : j.descr ? `\n   About the role: ${j.descr}` : "");
const tidyText = (s, max) => String(s || "").replace(/[—;]/g, ",").replace(/\s+/g, " ").trim().slice(0, max);
const pct = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(100, Math.round(Number(v)))) : null);

// Ask Claude to score one batch. Returns { results, usage }.
// "profile" is the text built from the fit intake. It is empty until the user has done it.
export async function scoreBatch(client, facts, batch, model = MODEL, profile = "") {
  const request = {
    model,
    max_tokens: 16000,
    output_config: { effort: batch.some((j) => j.posting) ? "medium" : "low", format: { type: "json_schema", schema: SCHEMA } },
    // The instructions, profile and facts are identical for every batch, so they are cached.
    system: [{ type: "text", text: SYSTEM + "WHAT I WANT:\n" + (profile || "(The person has not filled this in yet. Judge on MY FACTS alone.)") + "\n\nMY FACTS:\n" + facts, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: "Roles to score:\n\n" + batch.map(line).join("\n") }],
  };
  // On the larger models, if the model declines a request the API can retry it on a
  // fallback model. Claude Haiku has no such fallback, so it uses the plain request.
  const response = FALLBACK_MODELS.test(model)
    ? await client.beta.messages.create({ ...request, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
    : await client.messages.create(request);
  const usage = response.usage || {};
  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") return { results: [], usage };
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { results: [], usage };
  }
  const results = [];
  for (const r of Array.isArray(parsed.results) ? parsed.results : []) {
    const job = batch[Number(r.n) - 1];
    if (!job || !Number.isFinite(Number(r.score))) continue;
    const dealbreaker = tidyText(r.dealbreaker, 80), parts = Object.fromEntries(PARTS.map((k) => [k, pct(r[k])]).filter(([, v]) => v !== null));
    results.push({
      id: job.id,
      // A role that hits a deal-breaker can never score above 30, whatever the model returned.
      score: Math.min(pct(r.score), dealbreaker ? 30 : 100),
      reason: tidyText(r.why || r.reason, 200),
      detail: { gap: tidyText(r.gap, 160), parts, dealbreaker },
    });
  }
  return { results, usage };
}

export function createRecommender({ store, jobs, onDoc = () => {}, client, model = MODEL, perRun = PER_RUN, workers = 3, get, deepModel = DEEP_MODEL, deepLimit = client ? 0 : DEEP_LIMIT }) {
  // The SDK reads ANTHROPIC_API_KEY from the environment. No key means the feature is off.
  const api = client || (process.env.ANTHROPIC_API_KEY ? new Anthropic() : null);
  let running = false;

  const status = (patch) => {
    const doc = store.set("settings", "recs", { ...(store.get("settings", "recs") || {}), ...patch });
    onDoc("settings", "recs", doc);
    return doc;
  };
  status({ enabled: !!api, running: false, model: api ? model : "" });

  async function run() {
    if (!api || running) return false;
    const facts = userFacts(store);
    if (!facts) {
      status({ error: "Save your resume in Settings first. Recommendations are judged against it." });
      return false;
    }
    const fit = store.get("settings", "fit") || {}, sig = jobs.signals ? jobs.signals() : { queued: [], hidden: [] };
    const names = (list) => list.map((j) => `${j.title} at ${j.company}`).join(". ");
    // The fit profile from the intake, plus what the user has queued and hidden lately.
    const profile = [String(fit.profile || "").slice(0, 9000), sig.queued.length ? "ROLES I ADDED TO MY QUEUE LATELY (I like these): " + names(sig.queued) : "", sig.hidden.length ? "ROLES I HID LATELY (not for me): " + names(sig.hidden) : ""].filter(Boolean).join("\n\n");
    const todo = jobs.unscored(perRun), deepTodo = deepLimit && jobs.deepTodo ? jobs.deepTodo(DEEP_MIN, deepLimit) : [];
    if (!todo.length && !deepTodo.length) {
      status({ error: "", ...jobs.recCounts() });
      return false;
    }
    running = true;
    status({ running: true, error: "", doing: todo.length, done: 0 });
    const batches = [];
    for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));
    const used = { input: 0, output: 0 };
    let done = 0, next = 0, stop = "";
    await Promise.all(Array.from({ length: Math.min(workers, batches.length) }, async () => {
      while (next < batches.length && !stop) {
        const batch = batches[next++];
        try {
          const { results, usage } = await scoreBatch(api, facts, batch, model, profile);
          jobs.saveScores(results);
          used.input += (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0);
          used.output += usage.output_tokens || 0;
          done += batch.length;
          status({ done });
        } catch (e) {
          if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) stop = "The Anthropic API key was not accepted. Set it again.";
          else if (e instanceof Anthropic.RateLimitError) stop = "The Anthropic API is rate limiting requests. The rest will be scored on the next run.";
          else if (e instanceof Anthropic.BadRequestError) stop = "The Anthropic API rejected the request: " + String(e.message).slice(0, 160);
          else if (e instanceof Anthropic.APIError) stop = `The Anthropic API returned an error (${e.status || "no status"}). The rest will be scored on the next run.`;
          else stop = "Scoring was interrupted. The rest will be scored on the next run.";
        }
      }
    }));
    // Second pass: the best first-pass scores get their full posting read by the stronger model, one role at a time.
    const deep = { input: 0, output: 0, done: 0 };
    if (!stop && deepLimit) {
      const list = jobs.deepTodo(DEEP_MIN, deepLimit);
      let at = 0;
      status({ deepDoing: list.length, deepDone: 0 });
      await Promise.all(Array.from({ length: Math.min(workers, list.length) }, async () => {
        while (at < list.length && !stop) {
          const job = list[at++];
          let posting = "";
          try {
            const [kind, token, ...rest] = String(job.id).split(":");
            posting = (await readJobDetail(kind, token, rest.join(":"), get)).map((b) => (b.t === "li" ? "- " : "") + b.x).join("\n").slice(0, 6000);
          } catch {}
          try {
            // With no full posting to read, the first-pass score stands and the role is not asked about again.
            if (!posting) { jobs.markDeep(job.id, 2); continue; }
            const { results, usage } = await scoreBatch(api, facts, [{ ...job, posting }], deepModel, profile);
            if (results.length) jobs.saveScores(results, 1);
            deep.input += (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0);
            deep.output += usage.output_tokens || 0;
            status({ deepDone: ++deep.done });
          } catch (e) {
            stop = e instanceof Anthropic.RateLimitError ? "The Anthropic API is rate limiting requests. The rest will be scored on the next run." : e instanceof Anthropic.APIError ? `The in-depth pass stopped on an API error (${e.status || "no status"}). The rest will be done on the next run.` : "The in-depth pass was interrupted. The rest will be done on the next run.";
          }
        }
      }));
    }
    running = false;
    const before = store.get("settings", "recs") || {};
    status({
      running: false, error: stop, lastRun: new Date().toISOString(),
      tokensIn: (before.tokensIn || 0) + used.input, tokensOut: (before.tokensOut || 0) + used.output,
      deepIn: (before.deepIn || 0) + deep.input, deepOut: (before.deepOut || 0) + deep.output, deepModel: deepLimit ? deepModel : "",
      ...jobs.recCounts(),
    });
    return true;
  }

  return {
    enabled: () => !!api,
    isRunning: () => running,
    run,
    // Score anything waiting shortly after the app starts (for example right after the key is added).
    schedule() {
      if (api) setTimeout(() => run().catch(() => {}), 30000).unref();
    },
  };
}
