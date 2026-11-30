// The fit profile: what the user has done and what they want, gathered by the
// intake on the "Fit profile" screen and used to score every role.
//
// It is kept as the "settings/fit" document. The AI steps read the user's saved
// resume, "My facts" and LinkedIn profile, so that text goes to the Anthropic
// API. Nothing is sent anywhere else. Each AI step runs in the background and
// the result arrives through the change stream.
import Anthropic from "@anthropic-ai/sdk";
import { RESUME_MODEL, MAX_PDF, resumeText, tidyResume } from "./resume.js";
import { INDUSTRIES } from "./industry.js";
import { slug } from "./store.js";
import { DEFAULT_SEARCH } from "./match.js";

// The kinds of role the intake asks about, and the search role type each one switches on or off.
export const KINDS = [["Sales leadership", /sales leadership/i], ["General management", /general manager/i], ["Senior individual seller", /individual/i], ["Partnerships and alliances", /partner/i], ["Customer success leadership", /customer success/i]];
const arr = (v) => (Array.isArray(v) ? v : String(v || "").split(",")).map((x) => String(x).trim()).filter(Boolean);

const str = { type: "string" };
const list = { type: "array", items: str };
const obj = (properties) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const one = (s, max) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, max);
const plain = (s, max) => one(s, max).replace(/\s*[—;]\s*/g, ", ");
const lines = (a, max, each) => (Array.isArray(a) ? a : []).map((x) => plain(x, each)).filter(Boolean).slice(0, max);

const LINKEDIN_SYSTEM = `You copy the career details out of a LinkedIn profile into plain text. Keep the headline, the About section, every job with its title, company, dates and description, education, and listed skills. Copy the wording as written. Leave out page furniture, contact details and recommendations from other people. Do not add or reword anything.`;

const BACKGROUND_SYSTEM = `You summarise one person's career for a job-matching tool, from their own resume, LinkedIn profile and notes. Use only what is written in the material. Never invent or round a number, title, employer or claim.

- "summary": at most 110 words, written to the person as "you". Say their current level and scope, the functions they have led, the kind of selling they have done, deal sizes and team sizes where stated, and the industries they have worked in.
- "highlights": 5 to 8 short facts, each at most 16 words, that matter most for judging which roles fit. Lead with the strongest.

Write plainly. No em dashes, no semicolons, no hype words.`;

const FOLLOWUP_SYSTEM = `You help a job-matching tool understand what one person wants next. You are given a summary of their career and their answers to a standard set of questions.

Write the 3 questions whose answers would most change which roles are a good fit for them. Each must be specific to something in THEIR background or THEIR answers, such as an unusual chapter, a tension between two answers, or a choice their history leaves open. Do not repeat anything they have already answered. Each question is one sentence of at most 28 words, addressed to them as "you". No em dashes, no semicolons.`;

const LOOKALIKE_SYSTEM = `A person has listed companies they find interesting. For each one you are given what a job-search tool holds on it: an industry label, a sample of the roles it is hiring for, and sometimes text from its own website.

Use ONLY that source text. Do not add anything you know about these companies from elsewhere. Say nothing about funding, valuation, investors or headcount.

- "traits": at most 80 words on what these companies have in common: what they sell, who they sell to, and what kind of company they appear to be. Written to the person as "The companies you like...". If there is no source text for a company, say you have nothing on file for it by name.
- "industries": the industry labels, from the list you are given, that companies like these fall under. One to three labels.

No em dashes, no semicolons.`;

// The profile as text for the scoring model. Built from the saved answers, never by a model.
export function compileProfile(fit, hidden = []) {
  const a = fit.answers || {}, out = [];
  const say = (label, v) => { const t = Array.isArray(v) ? v.filter(Boolean).join(", ") : one(v, 600); if (t) out.push(`${label}: ${t}`); };
  const bg = fit.background || {};
  if (bg.summary) out.push("WHO I AM: " + one(bg.summary, 900));
  if ((bg.highlights || []).length) out.push("KEY FACTS: " + bg.highlights.join(". "));
  // Kinds of role: what the person picked, and by the same answer what they did not.
  const kinds = arr(a.kinds), unwanted = kinds.length ? KINDS.map(([k]) => k).filter((k) => !kinds.includes(k)) : [];
  say("KINDS OF ROLE I WANT", kinds);
  say("KINDS OF ROLE I DO NOT WANT", unwanted);
  say("TITLES I WANT", arr(a.titles).concat(arr(a.titlesOther)));
  say("LOWEST LEVEL I WOULD TAKE", a.minLevel);
  say("A SENIOR INDIVIDUAL ROLE", a.icOk);
  say("TEAM SIZE I WANT TO LEAD", a.team);
  say("COMPANY STAGES I WANT", a.stages);
  const ind = a.industries || {}, pick = (v) => Object.keys(ind).filter((k) => ind[k] === v);
  say("INDUSTRIES I WANT", pick("want"));
  say("INDUSTRIES I AM FINE WITH", pick("fine"));
  // Industries hidden in the Job search settings count as avoided too.
  say("INDUSTRIES TO AVOID", [...new Set(pick("avoid").concat(Array.isArray(hidden) ? hidden : []))]);
  say("WHAT I WANT TO SELL, AND TO WHOM", a.motion);
  if (Number(a.minBase) > 0) out.push("MINIMUM BASE PAY: $" + Number(a.minBase).toLocaleString("en-US"));
  if (Number(a.minTotal) > 0) out.push("MINIMUM TOTAL PAY: $" + Number(a.minTotal).toLocaleString("en-US"));
  say("WHERE I CAN WORK", arr(a.locations));
  say("WOULD RELOCATE TO", arr(a.relocate));
  say("REMOTE OR OFFICE", a.remote);
  say("TRAVEL", a.travel);
  say("WHAT MATTERS MOST, IN ORDER", a.priorities);
  say("WHAT WOULD MAKE ME SAY YES", a.yes);
  for (const f of fit.followups || []) if (f && f.q && one(f.a, 10)) out.push(`Q: ${one(f.q, 240)} A: ${one(f.a, 500)}`);
  const lk = fit.lookalike || {};
  if ((lk.companies || []).length) out.push("COMPANIES I FIND INTERESTING: " + lk.companies.join(", "));
  if (lk.traits) out.push("WHAT THOSE COMPANIES HAVE IN COMMON: " + one(lk.traits, 700));
  if ((lk.industries || []).length) out.push("COMPANIES LIKE THOSE ARE USUALLY IN: " + lk.industries.join(", "));
  const ex = (fit.examples || []).filter((e) => e && e.rating);
  if (ex.length) out.push("ROLES I RATED:\n" + ex.map((e) => `- ${e.title} at ${e.company}: ${e.rating}${one(e.why, 5) ? ". " + one(e.why, 200) : ""}`).join("\n"));
  // Deal-breakers go last and stand alone, so they are hard to miss.
  const breakers = [one(a.dealBreakers, 600), unwanted.length ? "Any role that is mainly one of these kinds: " + unwanted.join(", ") + "." : ""].filter(Boolean).join(" ");
  if (breakers) out.push("DEAL-BREAKERS (a role that hits one of these is not a fit, whatever else is true): " + breakers);
  return out.join("\n");
}

async function ask(client, model, { system, content, schema, effort = "medium" }) {
  const response = await client.messages.create({ model, max_tokens: 16000, output_config: { effort, format: { type: "json_schema", schema } }, system, messages: [{ role: "user", content }] });
  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") throw new Error("no_answer");
  return JSON.parse(response.content.filter((b) => b.type === "text").map((b) => b.text).join(""));
}

export function createFit({ store, jobs, logos, recs, client, model = RESUME_MODEL, onDoc = () => {} }) {
  const api = client || (process.env.ANTHROPIC_API_KEY ? new Anthropic() : null);
  const get = () => store.get("settings", "fit") || {};
  const save = (patch) => { const d = store.update("settings", "fit", patch) || store.set("settings", "fit", patch); onDoc("settings", "fit", d); return d; };
  if (!store.get("settings", "fit")) store.set("settings", "fit", { busy: "", error: "" });
  else if (get().busy) save({ busy: "", error: "That step was interrupted. Try it again." });
  const friendly = (e) => e instanceof Anthropic.AuthenticationError ? "The Anthropic API key was not accepted. Set it again." : e instanceof Anthropic.RateLimitError ? "The Anthropic API is busy. Try again in a minute." : e instanceof Anthropic.APIError ? `The Anthropic API returned an error (${e.status || "no status"}). Try again.` : "That did not work. Try again.";
  // Run one AI step in the background. The screen shows "busy" until it lands.
  function step(name, work) {
    if (get().busy) return false;
    save({ busy: name, error: "" });
    Promise.resolve().then(work).then((patch) => save({ ...patch, busy: "", error: "" })).catch((e) => save({ busy: "", error: friendly(e) }));
    return true;
  }
  const source = () => {
    const m = store.get("resumes", "master"), facts = one((store.get("settings", "profile") || {}).facts, 12000);
    return { resume: m && Array.isArray(m.experience) && m.experience.length ? resumeText(tidyResume(m)) : "", facts, linkedin: one(get().linkedinText, 14000) };
  };

  return {
    enabled: () => !!api,
    // The LinkedIn profile, as an uploaded PDF (read by the model) or pasted text (kept as it is).
    linkedin({ data, text, name }) {
      if (text != null && !data) { save({ linkedinText: one(text, 14000), linkedinName: one(text, 5) ? "Pasted text" : "" }); return true; }
      const pdf = Buffer.from(String(data || ""), "base64");
      if (pdf.length > MAX_PDF) return "too_large";
      if (pdf.subarray(0, 5).toString("latin1") !== "%PDF-") return "not_pdf";
      return step("linkedin", async () => {
        const out = await ask(api, model, { system: LINKEDIN_SYSTEM, schema: obj({ text: str }), effort: "low", content: [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf.toString("base64") } }, { type: "text", text: "Copy the career details from this profile." }] });
        if (!one(out.text, 40)) throw new Error("no_answer");
        return { linkedinText: String(out.text).slice(0, 14000), linkedinName: one(name, 120) || "LinkedIn profile" };
      }) || "busy";
    },
    background() {
      const s = source();
      if (!s.resume && !s.facts && !s.linkedin) return "no_source";
      return step("background", async () => {
        const out = await ask(api, model, { system: BACKGROUND_SYSTEM, schema: obj({ summary: str, highlights: list }), content: `RESUME:\n${s.resume || "(none saved)"}\n\nLINKEDIN PROFILE:\n${s.linkedin || "(none given)"}\n\nMY OWN NOTES:\n${s.facts || "(none)"}` });
        return { background: { summary: plain(out.summary, 900), highlights: lines(out.highlights, 8, 160), at: new Date().toISOString() } };
      }) || "busy";
    },
    followups() {
      const f = get();
      return step("followups", async () => {
        const out = await ask(api, model, { system: FOLLOWUP_SYSTEM, schema: obj({ questions: list }), content: `THEIR BACKGROUND:\n${one((f.background || {}).summary, 900)}\n${((f.background || {}).highlights || []).join("\n")}\n\nTHEIR ANSWERS SO FAR:\n${compileProfile({ answers: f.answers }) || "(none yet)"}` });
        const old = new Map((f.followups || []).map((x) => [x.q, x.a]));
        return { followups: lines(out.questions, 3, 260).map((q) => ({ q, a: old.get(q) || "" })) };
      }) || "busy";
    },
    // Describe what the listed companies have in common, from what the app holds on each.
    lookalike(names) {
      const companies = [...new Set(lines(names, 12, 60))];
      if (!companies.length) { save({ lookalike: { companies: [], traits: "", industries: [] } }); return true; }
      return step("lookalike", async () => {
        const blocks = [];
        for (const name of companies) {
          const s = slug(name), f = jobs.companyFacts(s);
          let site = "";
          if (logos) { try { const url = await logos.siteFor(s); if (url) site = one(await logos.pageText(url), 1500); } catch {} }
          blocks.push(`COMPANY: ${name}\n${f ? `Industry label: ${f.industry || "none"}\nRoles it is hiring for: ${f.titles.join(". ") || "none on file"}` : "Nothing on file from job boards."}\nFrom its website: ${site || "(nothing on file)"}`);
        }
        const out = await ask(api, model, { system: LOOKALIKE_SYSTEM, schema: obj({ traits: str, industries: list }), content: `INDUSTRY LABELS YOU MAY USE: ${INDUSTRIES.filter((x) => x !== "Other").join(", ")}\n\n${blocks.join("\n\n")}` });
        return { lookalike: { companies, traits: plain(out.traits, 700), industries: lines(out.industries, 3, 60).filter((x) => INDUSTRIES.includes(x)) } };
      }) || "busy";
    },
    // The Job search settings changed: keep the Fit profile's kinds of role in step with which role types
    // are switched on, and rebuild the profile text. No rescoring: new roles are judged against the new text.
    syncKinds(cfg) {
      const f = get(), a = f.answers || {};
      if (!Array.isArray(a.kinds) || !a.kinds.length) return false;
      const kinds = new Set(a.kinds);
      for (const [kind, re] of KINDS) {
        const t = (cfg.types || []).filter((x) => re.test(x.name || ""));
        if (!t.length) continue;
        if (t.some((x) => x.on)) kinds.add(kind); else kinds.delete(kind);
      }
      const next = KINDS.map(([k]) => k).filter((k) => kinds.has(k));
      if (!next.length || next.join("|") === a.kinds.join("|")) return false;
      const answers = { ...a, kinds: next };
      save({ answers, ...(f.done ? { profile: compileProfile({ ...f, answers }, cfg.hideIndustries) } : {}) });
      return true;
    },
    samples: () => jobs.samples(),
    similar() {
      const lk = get().lookalike || {};
      return jobs.similar(lk.industries || [], (lk.companies || []).map((n) => slug(n)));
    },
    // Save the finished profile and score every role again against it.
    finish() {
      const search0 = store.get("settings", "search") || {};
      const f = get(), profile = compileProfile(f, search0.hideIndustries);
      save({ profile, done: true, finishedAt: new Date().toISOString(), version: (f.version || 0) + 1 });
      // The kinds of role picked also switch the matching role types in the search on or off,
      // so roles of a kind the person does not want stop showing up as matches at all.
      const kinds = arr((f.answers || {}).kinds);
      if (kinds.length) {
        const cfg = JSON.parse(JSON.stringify(store.get("settings", "search") || DEFAULT_SEARCH));
        let changed = false;
        for (const t of cfg.types || []) {
          const kind = KINDS.find(([, re]) => re.test(t.name || ""));
          if (kind && !!t.on !== kinds.includes(kind[0])) { t.on = kinds.includes(kind[0]); changed = true; }
        }
        if (changed) { const d = store.set("settings", "search", cfg); onDoc("settings", "search", d); jobs.rematch(d); }
      }
      jobs.resetScores();
      if (recs && recs.enabled() && !recs.isRunning()) recs.run().catch(() => {});
      return profile;
    },
  };
}
