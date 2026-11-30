// Helpers for the "Job search" settings: turn a plain-words description of a kind of role
// into the title rules the daily scan uses. Only the user's typed description is sent to
// the Anthropic API. Nothing else about them is included.
import Anthropic from "@anthropic-ai/sdk";
import { MODEL } from "./recommend.js";

const SYSTEM = `You help someone set up a job search. They describe a kind of role in plain words. Turn it into rules that are matched against job titles.

How matching works: a job title matches when it contains at least one "include" word or phrase, and, if "also" is not empty, at least one "also" word or phrase too, and none of the "exclude" words. Matching is on whole words, not case sensitive.

Return:
- "name": a short label for this kind of role, two to four words, in sentence case.
- "about": one plain sentence of at most 22 words saying which roles this catches.
- "include": 2 to 10 lowercase words or short phrases that name the function or the title itself. Include common variants and abbreviations.
- "also": lowercase seniority words to require, such as "vp", "vice president", "head of", "director", "chief". Leave empty when "include" already names complete titles, or when the person did not ask for a level.
- "exclude": up to 12 lowercase words that mark look-alike titles the person would not want, such as other departments that share a word.

Do not use em dashes or semicolons.`;

const SCHEMA = {
  type: "object",
  properties: { name: { type: "string" }, about: { type: "string" }, include: { type: "array", items: { type: "string" } }, also: { type: "array", items: { type: "string" } }, exclude: { type: "array", items: { type: "string" } } },
  required: ["name", "about", "include", "also", "exclude"],
  additionalProperties: false,
};
const one = (s, max) => String(s == null ? "" : s).replace(/[—;]/g, ",").replace(/\s+/g, " ").trim().slice(0, max);
const words = (a, max) => [...new Set((Array.isArray(a) ? a : []).map((x) => one(x, 40).toLowerCase()).filter(Boolean))].slice(0, max);

export async function suggestType(client, text, model = MODEL) {
  const response = await client.messages.create({
    model, max_tokens: 4000,
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: "user", content: "The kind of role I want: " + one(text, 300) }],
  });
  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") throw new Error("no_answer");
  const out = JSON.parse(response.content.filter((b) => b.type === "text").map((b) => b.text).join(""));
  const type = { name: one(out.name, 50), about: one(out.about, 200), on: true, include: words(out.include, 10), also: words(out.also, 10), exclude: words(out.exclude, 12) };
  if (!type.name || !type.include.length) throw new Error("no_answer");
  return type;
}

export function createSearchHelp({ client, model = MODEL }) {
  const api = client || (process.env.ANTHROPIC_API_KEY ? new Anthropic() : null);
  return { enabled: () => !!api, suggest: (text) => suggestType(api, text, model) };
}
