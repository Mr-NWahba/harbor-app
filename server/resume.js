// The user's resume, and a tailored copy of it for one role.
//
// The master resume is uploaded once as a PDF in Settings. Claude reads it into
// sections, which are stored as the "resumes/master" document. The PDF itself is
// kept beside the database. A tailored copy is stored as its own document.
//
// What leaves the app, and when:
// - On upload, the PDF goes to the Anthropic API once so it can be read.
// - On tailoring, the work history, skills and "My facts" go with the public job
//   posting. The name and contact line are not sent. They are added back here.
//
// Tailoring may only reword, reorder and trim what is already in the resume and
// "My facts". Employers, titles, dates and education are never taken from the
// model: they are copied from the master resume. Any number in the tailored text
// that is not found in the resume or "My facts" is flagged for the user to check.
import Anthropic from "@anthropic-ai/sdk";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { postingText } from "./posting.js";
import { slug } from "./store.js";

// The model for everything the app writes: resumes, section rewrites, outreach drafts, the fit
// intake and role snapshots. Claude Opus 4.6, chosen by the user on 2026-11-16.
export const RESUME_MODEL = process.env.TRACKER_RESUME_MODEL || "claude-opus-4-6";
export const MAX_PDF = 5 * 1024 * 1024;

const str = { type: "string" };
const list = { type: "array", items: str };
const obj = (properties) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

const RESUME_SCHEMA = obj({
  name: str,
  contact: list,
  summary: str,
  experience: { type: "array", items: obj({ company: str, title: str, dates: str, location: str, bullets: list }) },
  education: { type: "array", items: obj({ school: str, degree: str, dates: str }) },
  skills: list,
  extra: { type: "array", items: obj({ heading: str, after: { type: "string", enum: ["top", "summary", "experience", "education", "skills"] }, lines: list }) },
});
const KEYWORD_SCHEMA = obj({ keywords: { type: "array", items: obj({ term: str, have: { type: "boolean" } }) } });
const TAILOR_SCHEMA = obj({
  summary: str,
  experience: { type: "array", items: obj({ n: { type: "integer" }, bullets: list }) },
  skills: list,
  left_out: list,
});

const READ_SYSTEM = `You copy a resume PDF into structured fields. Copy the wording exactly as written. Do not reword, shorten, correct, add or leave out anything.

- "name": the person's name.
- "contact": each item on the contact line (phone, email, city, links), one per entry.
- "summary": the summary or profile paragraph, or an empty string if there is none.
- "experience": every job in the order shown. "dates" and "location" exactly as written. One entry in "bullets" per bullet point.
- "education": every school, with the degree and dates as written. Use an empty string for anything not shown.
- "skills": each listed skill as its own entry, or an empty list.
- "extra": every other section (key wins, certifications, projects, awards, languages, a tech stack written as sentences), with its heading and its lines. Leave no section out. One entry in "lines" per bullet point, complete, never cut short. A sub-point indented under a bullet is its own entry that starts with "> ", placed right after the bullet it belongs to. "after" says where the section sits in the resume: the last of summary, experience, education or skills that comes before it, or "top" if it comes before all of them.`;

const KEYWORD_SYSTEM = `You compare a job posting with a resume. List the 8 to 12 skills, tools and qualifications the posting asks for that matter most for getting an interview. Each "term" is one to four words, written the way the posting writes it. No duplicates and no generic filler such as "team player".

Set "have" to true only when the resume clearly shows that skill or experience, in the same words or in other words. Otherwise false.`;

const TAILOR_SYSTEM = `You tailor a resume to one job posting for the person whose resume it is.

Hard rules:
- Use only what is in THE RESUME and MY FACTS. Never invent or change a number, employer, title, date, customer name, tool, skill or claim. If something is not written there, it does not go in.
- THE RESUME is the source of truth. Every figure, title, date and name that THE RESUME states for a job must appear exactly as THE RESUME states it. MY FACTS may be older, so where MY FACTS gives a different figure for the same thing, ignore MY FACTS. Use MY FACTS only for details THE RESUME does not cover at all.
- You may reword, reorder, merge, shorten and drop bullets, so the experience most relevant to this posting comes first and reads in the posting's language.
- A keyword from KEYWORDS TO WORK IN may be used only where the resume or MY FACTS already supports it. If nothing supports a keyword, do not use it. List it in "left_out" instead.
- Follow EXTRA INSTRUCTIONS where they do not conflict with these rules.

What to return:
- "summary": a professional summary of at most 70 words aimed at this role.
- "experience": one entry for every job in THE RESUME, using its number as "n". Each job keeps at most the number of bullets it has now. Each bullet is one sentence of at most 40 words that starts with a strong verb.
- "skills": the resume's skills, most relevant first. Add nothing that is not in the resume or MY FACTS. Empty if the resume lists none.
- "left_out": the keywords you could not support.

Write plainly. No em dashes, no semicolons, no hype words.`;

const textOf = (response) => response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
const clean = (s, max) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, max);
const plain = (s, max) => clean(s, max).replace(/\s*[—;]\s*/g, ", ");
const lines = (a, max, each, f = clean) => (Array.isArray(a) ? a : []).map((x) => f(x, each)).filter(Boolean).slice(0, max);

// Keep only the fields a resume has, at sensible sizes.
export function tidyResume(r) {
  r = r || {};
  return {
    name: clean(r.name, 120),
    contact: lines(r.contact, 8, 120),
    summary: clean(r.summary, 1500),
    experience: (Array.isArray(r.experience) ? r.experience : []).slice(0, 20).map((e) => ({ company: clean(e && e.company, 120), title: clean(e && e.title, 160), dates: clean(e && e.dates, 60), location: clean(e && e.location, 80), bullets: lines(e && e.bullets, 14, 600) })),
    education: (Array.isArray(r.education) ? r.education : []).slice(0, 8).map((e) => ({ school: clean(e && e.school, 160), degree: clean(e && e.degree, 200), dates: clean(e && e.dates, 60) })),
    skills: lines(r.skills, 60, 80),
    // "after" keeps a section where the resume has it, for example key wins between the summary and the jobs.
    extra: (Array.isArray(r.extra) ? r.extra : []).slice(0, 8).map((e) => ({ heading: clean(e && e.heading, 80), ...(["top", "summary", "experience", "education", "skills"].includes(e && e.after) ? { after: e.after } : {}), lines: lines(e && e.lines, 30, 700) })).filter((e) => e.heading || e.lines.length),
  };
}

// The resume as text for the model, without the name and contact line.
export function resumeText(r) {
  const out = [];
  if (r.summary) out.push("SUMMARY\n" + r.summary);
  (r.experience || []).forEach((e, i) => out.push(`JOB ${i + 1}: ${e.title} at ${e.company} (${e.dates})\n` + (e.bullets || []).map((b) => "- " + b).join("\n")));
  if ((r.education || []).length) out.push("EDUCATION\n" + r.education.map((e) => [e.degree, e.school, e.dates].filter(Boolean).join(", ")).join("\n"));
  if ((r.skills || []).length) out.push("SKILLS\n" + r.skills.join(", "));
  (r.extra || []).forEach((e) => out.push(e.heading.toUpperCase() + "\n" + e.lines.join("\n")));
  return out.join("\n\n");
}

// Numbers in the tailored text that appear nowhere in the source text.
const numbersIn = (s) => (String(s).match(/\d[\d,.]*\d|\d/g) || []).map((n) => n.replace(/[,.]+$/, "").replace(/,/g, ""));
export function newNumbers(tailored, source) {
  const known = new Set(numbersIn(source));
  const text = [tailored.summary, ...(tailored.experience || []).flatMap((e) => e.bullets || []), ...(tailored.skills || [])].join("\n");
  return [...new Set(numbersIn(text).filter((n) => !known.has(n)))];
}

async function ask(client, model, { system, content, schema, effort }) {
  const response = await client.messages.create({
    model,
    max_tokens: 16000,
    output_config: { effort, format: { type: "json_schema", schema } },
    system,
    messages: [{ role: "user", content }],
  });
  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") throw new Error("no_answer");
  return { out: JSON.parse(textOf(response)), usage: response.usage || {} };
}

export async function readResume(client, pdf, model = RESUME_MODEL) {
  const { out, usage } = await ask(client, model, {
    system: READ_SYSTEM, schema: RESUME_SCHEMA, effort: "low",
    content: [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf.toString("base64") } }, { type: "text", text: "Copy this resume into the fields." }],
  });
  return { resume: tidyResume(out), usage };
}

export async function findKeywords(client, { posting, resume }, model = RESUME_MODEL) {
  const { out, usage } = await ask(client, model, { system: KEYWORD_SYSTEM, schema: KEYWORD_SCHEMA, effort: "low", content: `JOB POSTING:\n${posting}\n\nRESUME:\n${resumeText(resume)}` });
  const seen = new Set();
  const keywords = (Array.isArray(out.keywords) ? out.keywords : []).map((k) => ({ term: clean(k && k.term, 50), have: !!(k && k.have) })).filter((k) => k.term && !seen.has(k.term.toLowerCase()) && seen.add(k.term.toLowerCase())).slice(0, 12);
  return { keywords, usage };
}

// The writing options from "AI settings", as plain instructions.
export function optionText(o = {}) {
  const out = [];
  if (o.metrics === "heavy") out.push("Lead with numbers. Wherever the resume or MY FACTS gives a figure for a result, put it in the bullet, near the start.");
  else if (o.metrics === "none") out.push("Do not add any figure to a bullet or to the summary beyond the figures that bullet already has.");
  else out.push("Use figures where they add the most weight for this role.");
  if (o.bulletSummary) out.push('Write "summary" as three short points, one per line, separated by line breaks, with no bullet characters.');
  return out.join("\n");
}

export async function tailorResume(client, { resume, facts, posting, company, title, keywords, instructions, options }, model = RESUME_MODEL) {
  const { out, usage } = await ask(client, model, {
    system: TAILOR_SYSTEM, schema: TAILOR_SCHEMA, effort: "high",
    content: `THE JOB: ${title} at ${company}\n\nJOB POSTING:\n${posting}\n\nKEYWORDS TO WORK IN:\n${keywords.length ? keywords.join(", ") : "(none chosen)"}\n\nWRITING OPTIONS:\n${optionText(options)}\n\nEXTRA INSTRUCTIONS:\n${instructions || "(none)"}\n\nTHE RESUME:\n${resumeText(resume)}\n\nMY FACTS:\n${facts || "(nothing more)"}`,
  });
  // Employers, titles, dates, education and the contact line always come from the master resume.
  const byN = new Map((Array.isArray(out.experience) ? out.experience : []).map((e) => [Number(e && e.n), e]));
  const experience = resume.experience.map((e, i) => {
    const t = byN.get(i + 1), bullets = t ? lines(t.bullets, Math.max(1, e.bullets.length), 600, plain) : [];
    return { ...e, bullets: bullets.length ? bullets : e.bullets };
  });
  // A skill is kept only if the resume or "My facts" already mentions it.
  const source = resumeText(resume) + "\n" + (facts || ""), lower = source.toLowerCase();
  const skills = lines(out.skills, 60, 80).filter((x) => lower.includes(x.toLowerCase()));
  const tailored = { ...resume, summary: (options && options.bulletSummary ? String(out.summary || "").split("\n").map((x) => plain(x.replace(/^\s*[-•*]\s*/, ""), 300)).filter(Boolean).slice(0, 4).join("\n") : plain(out.summary, 900)) || resume.summary, experience, skills: skills.length ? skills : resume.skills };
  // Figures found nowhere are flagged. Figures found only in the extra facts, and not on the resume, are listed
  // separately, since that box can hold older numbers.
  const check = newNumbers(tailored, source), offResume = newNumbers(tailored, resumeText(resume)).filter((n) => !check.includes(n));
  return { resume: tailored, leftOut: lines(out.left_out, 12, 50), check, offResume, usage };
}

const IMPROVE_SYSTEM = `You improve one section of a person's resume. You will get the section as it is now, what they want changed, and their full resume and MY FACTS for reference.

Hard rules:
- Use only what is in the section, THE RESUME and MY FACTS. Never invent or change a number, employer, title, date, customer name, tool, skill or claim.
- The section as it is now is the source of truth for its own figures. Keep each figure exactly as written there. MY FACTS may be older, so never swap in a different figure from MY FACTS for the same thing.
- Keep every fact that is in the section now unless WHAT TO CHANGE asks you to cut.
- If a job posting is given, use its language where the facts already support it. Never add a requirement from the posting that the person does not have.

Return "lines":
- For a summary: one entry holding the whole paragraph, at most 70 words. If the section now has several lines, return one entry per line instead.
- For a job's bullets: one entry per bullet, no more bullets than there are now. Each is one sentence of at most 40 words that starts with a strong verb.

Write plainly. No em dashes, no semicolons, no hype words.`;
const IMPROVE_SCHEMA = obj({ lines: list });

// Rewrite one section. Returns the new lines and any figures not found in the source text.
export async function improveSection(client, { kind, label, text, instruction, posting, keywords, resume, facts }, model = RESUME_MODEL) {
  const now = String(text || "").split("\n").map((x) => clean(x, 600)).filter(Boolean);
  const { out, usage } = await ask(client, model, {
    system: IMPROVE_SYSTEM, schema: IMPROVE_SCHEMA, effort: "medium",
    content: `SECTION TYPE: ${kind === "summary" ? "summary" : "a job's bullets"}${label ? " (" + label + ")" : ""}\n\nTHE SECTION NOW:\n${now.map((x) => (kind === "summary" ? x : "- " + x)).join("\n")}\n\nWHAT TO CHANGE:\n${instruction || "Make it tighter and stronger. Keep the facts."}\n\nJOB POSTING THIS RESUME IS AIMED AT:\n${posting || "(none, this is the general resume)"}\n\nKEYWORDS CHOSEN FOR IT:\n${(keywords || []).join(", ") || "(none)"}\n\nTHE RESUME:\n${resumeText(resume)}\n\nMY FACTS:\n${facts || "(nothing more)"}`,
  });
  const max = kind === "summary" ? Math.max(1, Math.min(4, now.length)) : Math.max(1, now.length);
  const out2 = lines(out.lines, max, 600, plain);
  if (!out2.length) throw new Error("no_answer");
  const source = now.join("\n") + "\n" + resumeText(resume) + "\n" + (facts || "");
  return { lines: out2, check: newNumbers({ summary: out2.join("\n") }, source), usage };
}

const friendly = (e) =>
  e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError ? "The Anthropic API key was not accepted. Set it again."
  : e instanceof Anthropic.RateLimitError ? "The Anthropic API is busy. Try again in a minute."
  : e instanceof Anthropic.BadRequestError ? "The Anthropic API rejected the request: " + String(e.message).slice(0, 160)
  : e instanceof Anthropic.APIError ? `The Anthropic API returned an error (${e.status || "no status"}). Try again.`
  : "That did not work. Try again.";

export function createResumes({ store, jobs, dir, client, model = RESUME_MODEL, get, page = null, onDoc = () => {} }) {
  const api = client || (process.env.ANTHROPIC_API_KEY ? new Anthropic() : null);
  // The user can keep several resumes to start from: the main one ("master") and any number of others
  // ("base-<name>"), each for a kind of role. Each has its own PDF beside the database.
  const isBase = (id) => id === "master" || /^base-[a-z0-9-]+$/.test(String(id || ""));
  const fileOf = (id) => resolve(dir, (isBase(id) ? id : "master") + ".pdf");
  const readyDoc = (id) => { const m = isBase(id) ? store.get("resumes", id) : null; return m && Array.isArray(m.experience) && m.experience.length ? m : null; };
  // The resume to start from: the one asked for, else the user's default, else the main one.
  const pick = (from) => { for (const id of [from, (store.get("settings", "resume-ai") || {}).defaultBase, "master"]) { const doc = readyDoc(id); if (doc) return { id, doc }; } return null; };
  const nameOf = (b) => clean(b.doc.label, 60) || (b.id === "master" ? "Main resume" : clean(b.doc.fileName, 60) || "Resume");
  const save = (id, doc) => { const d = store.set("resumes", id, doc); onDoc("resumes", id, d); return d; };
  const master = () => { const m = store.get("resumes", "master"); return m && Array.isArray(m.experience) && m.experience.length ? m : null; };
  // Anything left "working" by a restart can never finish, so say so.
  for (const [id, d] of Object.entries(store.all().resumes || {})) if (d && d.status === "working") save(id, { ...d, status: d.experience ? "ready" : "error", error: "This was interrupted. Try again." });

  // The role or scanned job a request is about, and the posting text for it.
  async function target({ jobId, roleId, posting }) {
    const role = roleId ? store.get("roles", String(roleId)) : null;
    const job = role ? jobs.jobFor({ jobId: role.jobId, url: role.postingUrl, company: role.company, title: role.role }) : jobId ? jobs.jobFor({ jobId: String(jobId) }) : null;
    if (!role && !job) return null;
    let text = clean(posting, 12000);
    if (!text) text = await postingText({ job, url: role ? role.postingUrl : "", get, page, max: 12000 });
    const company = role ? role.company : job.company, title = role ? role.role : job.title;
    return { company, title, posting: text, roleId: role ? String(roleId) : "", jobId: job ? job.id : "", id: slug("for-" + company + "-" + title) };
  }

  return {
    enabled: () => !!api,
    master,
    file: (id) => readFile(fileOf(id || "master")),
    // A resume to start from was deleted: its PDF goes too. The main one cannot be removed this way.
    async dropFile(id) { if (isBase(id) && id !== "master") await rm(fileOf(id), { force: true }); },
    // Save the PDF, then read it into sections in the background. With an id, that resume is replaced.
    // With a label and no id, a new resume to start from is added. With neither, the main resume is replaced.
    async upload(name, pdf, { id = "", label = "" } = {}) {
      label = clean(label, 60);
      if (!(isBase(id) && (id === "master" || store.get("resumes", id)))) {
        id = "master";
        if (label) { const root = "base-" + (slug(label) || "resume").slice(0, 50); id = root; for (let n = 2; store.get("resumes", id); n++) id = root + "-" + n; }
      }
      await mkdir(dir, { recursive: true });
      await writeFile(fileOf(id), pdf);
      const before = store.get("resumes", id) || {};
      const head = { fileName: clean(name, 120) || "resume.pdf", uploadedAt: new Date().toISOString(), ...(id === "master" ? {} : { kind: "base", label: label || before.label || clean(name, 60).replace(/\.pdf$/i, "") }) };
      save(id, { ...before, ...head, status: "working", error: "" });
      readResume(api, pdf, model)
        .then(({ resume }) => save(id, resume.experience.length ? { ...resume, ...head, status: "ready", error: "" } : { ...before, ...head, status: "error", error: "No work history could be read from that PDF. Check it is a text PDF, not a scan." }))
        .catch((e) => save(id, { ...before, ...head, status: "error", error: friendly(e) }));
      return id;
    },
    async keywords(body) {
      const t = await target(body);
      if (!t) return null;
      if (!t.posting) return { ...t, keywords: [] };
      return { ...t, ...(await findKeywords(api, { posting: t.posting, resume: pick(body.from).doc }, model)) };
    },
    // Start a tailored copy. It is written in the background and arrives through the change stream.
    async tailor(body) {
      const t = await target(body);
      if (!t) return null;
      const before = store.get("resumes", t.id);
      // "Tailor again" reuses the posting text saved with the first copy.
      if (!t.posting && before && before.posting) t.posting = before.posting;
      if (!t.posting) return { ...t, empty: true };
      // Start from the resume the user picked, or the one this copy was made from before, or their default.
      const chosen = pick(body.from || (before && before.from)), m = chosen.doc, facts = clean((store.get("settings", "profile") || {}).facts, 12000);
      const keywords = lines(body.keywords, 16, 50), instructions = clean(body.instructions, 1000);
      const o = body.options || {}, options = { metrics: ["heavy", "none"].includes(o.metrics) ? o.metrics : "balanced", bulletSummary: !!o.bulletSummary, headline: !!o.headline };
      const allKeywords = [...new Set(lines(body.allKeywords, 20, 50).concat(keywords))];
      // The wording as it stood before tailoring, kept with the copy so the page can show what changed.
      const base = { summary: m.summary || "", experience: (m.experience || []).map((e) => ({ company: e.company || "", title: e.title || "", bullets: e.bullets || [] })), skills: m.skills || [] };
      const head = { base, from: chosen.id, fromName: nameOf(chosen), company: t.company, title: t.title, roleId: t.roleId, jobId: t.jobId, keywords, allKeywords, instructions, options, posting: t.posting, headline: options.headline ? clean(t.title, 120) : "", layout: (before && before.layout) || m.layout || {}, at: new Date().toISOString() };
      save(t.id, { ...(before && before.experience ? before : {}), ...head, status: "working", error: "" });
      tailorResume(api, { resume: tidyResume(m), facts, posting: t.posting, company: t.company, title: t.title, keywords, instructions, options }, model)
        .then(({ resume, leftOut, check, offResume, usage }) => save(t.id, { ...resume, ...head, leftOut, check, offResume, status: "ready", error: "", tokensIn: usage.input_tokens || 0, tokensOut: usage.output_tokens || 0, model }))
        .catch((e) => save(t.id, { ...(before && before.experience ? before : {}), ...head, status: "error", error: friendly(e) }));
      return t;
    },
    // A role was just added to the queue: write its tailored copy without asking. The keywords used are
    // the ones the posting asks for that the resume already supports. Runs in the background.
    autoTailor(roleId) {
      const m = master(), ai = store.get("settings", "resume-ai") || {};
      if (!api || !m || ai.auto === false) return false;
      const self = this;
      (async () => {
        const t = await target({ roleId });
        if (!t || store.get("resumes", t.id)) return;
        save(t.id, { company: t.company, title: t.title, roleId: t.roleId, jobId: t.jobId, at: new Date().toISOString(), status: "working", error: "", auto: true });
        if (!t.posting) return void save(t.id, { ...store.get("resumes", t.id), status: "error", error: "The posting for this role could not be read, so no resume was written. Use Tailor my resume and paste the posting in." });
        const k = await findKeywords(api, { posting: t.posting, resume: (pick("") || { doc: m }).doc }, model);
        await self.tailor({ roleId, from: (pick("") || {}).id, posting: t.posting, keywords: k.keywords.filter((x) => x.have).map((x) => x.term), allKeywords: k.keywords.map((x) => x.term), instructions: String(ai.prompt || ""), options: ai });
      })().catch((e) => { const id = Object.keys(store.all().resumes || {}).find((x) => (store.get("resumes", x) || {}).roleId === roleId && (store.get("resumes", x) || {}).status === "working"); if (id) save(id, { ...store.get("resumes", id), status: "error", error: friendly(e) }); });
      return true;
    },
    // Suggest a rewrite of one section of a saved resume. Nothing is saved until the user accepts it.
    async improve({ id, kind, index, text, instruction }) {
      const doc = store.get("resumes", String(id || "")), m = (pick(isBase(id) ? id : doc && doc.from) || {}).doc;
      if (!doc || !m) return null;
      const job = kind === "exp" ? (doc.experience || [])[Number(index)] : null;
      if (kind !== "summary" && !job) return null;
      if (!clean(text, 10)) return { empty: true };
      return improveSection(api, { kind: kind === "summary" ? "summary" : "bullets", label: job ? `${job.title} at ${job.company}` : "", text: String(text).slice(0, 6000), instruction: clean(instruction, 500), posting: clean(doc.posting, 8000), keywords: doc.keywords, resume: tidyResume(m), facts: clean((store.get("settings", "profile") || {}).facts, 12000) }, model);
    },
    friendly,
  };
}
