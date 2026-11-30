// Everything the app knows about the user, as one block of text for the AI features.
// It is made of the saved resume, the LinkedIn profile from the fit intake, and the
// optional "Extra facts" box in Settings. The AI may use these facts and nothing else.
import { resumeText, tidyResume } from "./resume.js";

export function userFacts(store, max = 16000) {
  const m = store.get("resumes", "master");
  const resume = m && Array.isArray(m.experience) && m.experience.length ? resumeText(tidyResume(m)) : "";
  const linkedin = String((store.get("settings", "fit") || {}).linkedinText || "").trim().slice(0, 5000);
  const extra = String((store.get("settings", "profile") || {}).facts || "").trim().slice(0, 12000);
  const parts = [["FROM MY RESUME", resume], ["FROM MY LINKEDIN PROFILE", linkedin], ["EXTRA FACTS I ADDED (these may be older than my resume. Where they disagree with my resume, my resume is right)", extra]].filter(([, v]) => v);
  // With a single source there is nothing to tell apart, so it goes in as it is.
  return (parts.length === 1 ? parts[0][1] : parts.map(([h, v]) => h + ":\n" + v).join("\n\n")).slice(0, max);
}
