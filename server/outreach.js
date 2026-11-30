// Outreach drafts for one role: an email, a LinkedIn connection note and a longer
// LinkedIn message. The app never sends anything. The user copies each draft and
// sends it themselves.
//
// Sent to the Anthropic API: the "My facts" text, the role, the recipient's name
// and title, the user's notes on the role, and the public job posting.
// The drafts may use only facts found in "My facts".
import Anthropic from "@anthropic-ai/sdk";
import { RESUME_MODEL } from "./resume.js";
import { postingText } from "./posting.js";
import { userFacts } from "./facts.js";

export const KINDS = {
  "Cold outreach": "Say why this role and why now, name one or two facts that match the role, be honest about the gap if one is listed, and ask for a short call.",
  "Follow-up, no reply yet": "This follows an earlier note that got no reply. Do not repeat the first email. Add one new, specific reason to talk, stay friendly and brief, and make it easy to say yes or to point to the right person.",
  "Thank-you after an interview": "Thank them for the conversation, refer to something specific from the debrief notes if any are given, restate interest in one line, and do not re-pitch the resume. Do not ask for a call.",
  "Check-in after an interview": "Politely ask where the process stands after the interview, restate interest in one line, and offer anything else they need.",
  "Reply to a recruiter": "Reply to a recruiter who reached out about this role. Confirm interest, give two facts that show fit, and offer to talk this week.",
  "Referral or intro request": "Ask the recipient for a short conversation or an introduction to the hiring manager for this role. Give one line on why the role fits and keep the ask small.",
  "Custom, use my instructions": "Follow MY INSTRUCTIONS for the purpose and content of each draft.",
};

const SYSTEM = `You draft short outreach for one person about one job. They will rewrite each draft and send it themselves. Write in their voice: plain and direct, the way a sales leader writes a short note.

Hard rules:
- Use only facts found in MY FACTS. Never invent a number, title, employer or claim about this person. If MY FACTS does not support a point, leave it out.
- Say nothing about the recipient or the company that is not in the material you are given.
- No em dashes, no semicolons, no hyphens used as pauses, no corporate polish, no flattery.

Return three drafts with the same purpose:
- "subject" and "body": an email. The body is 5 lines or fewer and under 90 words. It opens with the recipient's first name and ends with the sender's name as given.
- "linkedin": a connection note of at most 280 characters. No greeting line, no sign-off.
- "message": a LinkedIn message for after connecting, or an InMail. 5 lines or fewer and under 80 words. It opens with the recipient's first name and has no sign-off.`;

const SCHEMA = {
  type: "object",
  properties: { subject: { type: "string" }, body: { type: "string" }, linkedin: { type: "string" }, message: { type: "string" } },
  required: ["subject", "body", "linkedin", "message"],
  additionalProperties: false,
};
// Keep line breaks, drop the punctuation the user's writing rules forbid.
const voice = (s, max) => String(s || "").replace(/\s*[—–]\s*/g, ", ").replace(/;/g, ".").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
const one = (s, max) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, max);

export async function writeOutreach(client, { facts, sender, role, contact, kind, instructions, context, posting }, model = RESUME_MODEL) {
  const guide = KINDS[kind] || KINDS["Cold outreach"];
  const response = await client.messages.create({
    model,
    max_tokens: 8000,
    output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: "user", content: `TYPE OF NOTE: ${KINDS[kind] ? kind : "Cold outreach"}. ${guide}
MY INSTRUCTIONS (they override the type guidance, but never the hard rules): ${instructions || "(none)"}
SENDER'S NAME: ${sender || "(sign with no name)"}
ROLE: ${role.role} at ${role.company}. Location: ${role.location || "not stated"}. Fit: ${role.fit || "not stated"}.
RECIPIENT: ${contact.name || "the hiring manager"}${contact.title ? ", " + contact.title : ""}.
GAP: ${role.gap || "none listed"}.
MY NOTES ON THIS ROLE: ${one(role.notes, 1500) || "none"}
CONTEXT: ${context || "none"}

JOB POSTING:
${posting || "(not available)"}

MY FACTS:
${facts}` }],
  });
  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") throw new Error("no_answer");
  const out = JSON.parse(response.content.filter((b) => b.type === "text").map((b) => b.text).join(""));
  const draft = { subject: one(out.subject, 200).replace(/[—–;]/g, ","), body: voice(out.body, 2000), linkedin: voice(out.linkedin, 300).replace(/\n+/g, " ").slice(0, 300), message: voice(out.message, 1500) };
  if (!draft.body) throw new Error("no_answer");
  return { draft, usage: response.usage || {} };
}

export function createOutreach({ store, jobs, client, model = RESUME_MODEL, get, page = null }) {
  const api = client || (process.env.ANTHROPIC_API_KEY ? new Anthropic() : null);
  return {
    enabled: () => !!api,
    // Returns { draft } or { code } when something the user can fix is missing.
    async write({ id, kind, instructions, to, only }) {
      const role = store.get("roles", String(id || ""));
      if (!role) return { code: "not_found" };
      // The user's resume, LinkedIn profile and extra facts. Drafts may use these and nothing else.
      const facts = userFacts(store), rawFacts = facts;
      if (!facts) return { code: "no_facts" };
      instructions = one(instructions, 1000);
      if (kind === "Custom, use my instructions" && !instructions) return { code: "no_instructions" };
      const contacts = Array.isArray(role.contacts) ? role.contacts : [];
      const contact = contacts.find((c) => c && (c.email === to || "name:" + c.name === to)) || contacts[0] || {};
      // The sender signs with the name on their saved resume, when there is one.
      const sender = one((store.get("resumes", "master") || {}).name, 80).toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
      const ivs = Object.values(store.all().interviews || {}).filter((i) => i && i.roleId === id).sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
      const done = ivs.filter((i) => i.status === "Completed").pop();
      const earlier = role.outreach && role.outreach.body && /follow/i.test(kind || "") ? "Earlier email text: " + one(role.outreach.body, 800) : "";
      const context = [role.appliedOn ? "Applied on " + role.appliedOn : "Not applied yet", role.outreachOn ? "Earlier outreach sent " + role.outreachOn : "", done ? `Last interview: ${done.round || "round not named"}${done.date ? " on " + done.date : ""}${done.with ? " with " + done.with : ""}. Debrief notes: ${one(done.notes, 800) || "none"}` : "", earlier].filter(Boolean).join(". ");
      let posting = "";
      const job = jobs.jobFor({ jobId: role.jobId, url: role.postingUrl, company: role.company, title: role.role });
      posting = await postingText({ job, url: role.postingUrl, get, page, max: 6000 });
      if (!posting) posting = one((store.get("resumes", Object.keys(store.all().resumes || {}).find((k) => (store.get("resumes", k) || {}).roleId === id) || "") || {}).posting, 6000);
      const { draft, usage } = await writeOutreach(api, { facts: rawFacts, sender, role, contact, kind, instructions, context, posting }, model);
      // "Write with AI" on one section keeps the other sections as they are.
      const part = only === "linkedin" ? { linkedin: draft.linkedin } : only === "message" ? { message: draft.message } : only === "email" ? { subject: draft.subject, body: draft.body } : draft;
      return { draft: part, kind: KINDS[kind] ? kind : "Cold outreach", usage };
    },
  };
}
