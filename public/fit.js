// The fit profile intake: six short steps that teach the scorer what a good role looks like.
// Loaded before app.js and uses its helpers (S, esc, fmt, toast, render, ...) when called.
const FIT = { step: 1, samples: null, similar: null, over: {}, waiting: 0, chain: Promise.resolve() };
const FIT_INDUSTRIES = ["Software & AI", "Cybersecurity", "Fintech & Payments", "Banking & Insurance", "Healthcare & Biotech", "Consumer & Retail", "Marketplaces & Delivery", "Media & Entertainment", "Education", "Hardware & Robotics", "Energy & Climate", "Industrial & Manufacturing", "Real Estate & Construction", "Transportation & Logistics", "Professional Services & Consulting", "Staffing & Recruiting", "Home & Local Services", "Travel & Hospitality", "Government & Nonprofit"];
const FIT_STEPS = ["Your background", "What you want", "A few follow-ups", "Companies you like", "Rate real roles", "Finish"];
// The standard questions. "many" allows several answers, "one" a single answer.
const FIT_QS = [
  { h: "The role" },
  { k: "kinds", q: "Which kinds of role do you want? Pick every kind you would consider.", many: ["Sales leadership", "General management", "Senior individual seller", "Partnerships and alliances", "Customer success leadership"], note: "Nothing is assumed here. Kinds you leave unpicked are treated as not wanted: they score low, and finishing switches the matching role types in your search off, so they stop showing in Matches." },
  { k: "titles", q: "Which titles are you aiming for?", tags: ["CRO", "VP Sales", "Head of Sales", "Regional VP", "Director of Sales", "GM"], ph: "Type another title and press Enter" },
  { k: "minLevel", q: "What is the lowest level you would take?", one: ["C-level", "VP", "Head of", "Director", "Manager"] },
  { k: "icOk", q: "Would you take a senior individual role at the right company?", one: ["Yes", "Only at an exceptional company", "No"] },
  { k: "team", q: "What size of team do you want to lead?", one: ["No team needed", "Up to 10", "10 to 50", "50 or more", "Any size"] },
  { h: "The company" },
  { k: "stages", q: "Which company stages?", many: ["Seed", "Series A to B", "Series C to D", "Late stage, private", "Public"] },
  { k: "industries", q: "Which industries? Unmarked ones count as fine.", industries: true },
  { k: "motion", q: "What do you want to sell, and to whom?", many: ["Enterprise", "Mid-market", "Small business", "Usage-based or API", "Through partners and resellers", "Product-led"] },
  { h: "Practical" },
  { k: "minBase", q: "Minimum base pay", number: "250000" },
  { k: "minTotal", q: "Minimum total pay, base plus variable", number: "500000" },
  { k: "locations", q: "Where can you work?", tags: ["Remote"], ph: "Type a city and press Enter" },
  { k: "relocate", q: "Which cities would you move to, if any?", tags: ["Not willing to relocate"], ph: "Type a city and press Enter" },
  { k: "remote", q: "Remote or office?", one: ["Remote only", "Remote or hybrid", "Any, including full time in an office"] },
  { k: "travel", q: "How much travel is fine?", one: ["Little or none", "Up to 25%", "Up to 50%", "Any amount"] },
  { h: "Judgment" },
  { k: "dealBreakers", q: "Deal-breakers: what rules a role out, however good the rest is?", area: "For example: no individual seller roles. Nothing below $250K base. No crypto." },
  { k: "priorities", q: "What matters most? Click them in order, most important first.", rank: ["Pay", "Level and scope", "Company trajectory", "The product", "Location", "The people"] },
  { k: "yes", q: "In your own words: what would make you say yes tomorrow?", area: "The role you would take without thinking twice." },
];
const fitDoc = () => S.fit || {};
// Answers as the user sees them: what is saved, plus anything still on its way to the server.
const fitAns = () => ({ ...(fitDoc().answers || {}), ...FIT.over });
// Saves go one at a time, in the order they were made, so quick clicks cannot land out of order.
function fitSave(patch) {
  FIT.waiting++;
  FIT.chain = FIT.chain.then(() => S.db.doc("settings/fit").update(patch)).catch(() => toast("That was not saved. Try again.")).then(() => { if (--FIT.waiting === 0) { FIT.over = {}; const el = document.querySelector(".fit-saved"); if (el) el.textContent = "All changes saved"; } });
  const el = document.querySelector(".fit-saved");
  if (el) el.textContent = "Saving…";
  return FIT.chain;
}
const fitPost = (path, body) => fetch("/api/fit/" + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) }).then((r) => r.json().catch(() => ({})).then((j) => ({ status: r.status, ...j })));
// A list answer, whatever shape it was saved in. Older answers were plain text.
const fitList = (k) => { const a = fitAns(), v = a[k], out = (Array.isArray(v) ? v : String(v || "").split(",")).map((x) => String(x).trim()).filter(Boolean); if (k === "titles") String(a.titlesOther || "").split(",").map((x) => x.trim()).filter(Boolean).forEach((x) => out.includes(x) || out.push(x)); return out; };
function fitSetList(k, list) {
  FIT.over[k] = list;
  if (k === "titles" && fitAns().titlesOther) { FIT.over.titlesOther = ""; fitSave({ answers: { titles: list, titlesOther: "" } }); } else fitSave({ answers: { [k]: list } });
  render();
}
function fitAddTag(input) {
  const k = input.dataset.fittag, cur = fitList(k), add = input.value.split(",").map((x) => x.trim().slice(0, 60)).filter((x) => x && !cur.some((c) => c.toLowerCase() === x.toLowerCase()));
  input.value = "";
  if (!add.length) return;
  fitSetList(k, cur.concat(add));
  const again = document.querySelector(`[data-fittag="${k}"]`);
  if (again) again.focus();
}
const FIT_ERR = { no_key: "AI is not switched on yet. Set the Anthropic API key first.", busy: "Another step is still running. Give it a moment.", no_source: "Save your resume or add your facts in Settings first.", too_large: "That file is too big. The limit is 5 MB.", not_pdf: "That file is not a PDF." };
const fitGo = (path, body) => fitPost(path, body).catch(() => ({ status: 0 })).then((o) => { if (o.status !== 202 && o.status !== 200) toast(FIT_ERR[o.code] || "That did not work. Try again."); return o; });

// Settings card.
function vFitSettings() {
  const f = fitDoc();
  return `<div class="card"><div class="card-h"><h2>Fit profile</h2><span class="small muted">Teaches the AI what a good role looks like for you</span></div><div class="card-b">
    ${f.done ? `<div><b>Done</b> <span class="muted">· last updated ${fmt(String(f.finishedAt || ""))}. Every role is scored against it.</span></div>` : `<div class="muted">Not done yet. It takes about ten minutes and makes the AI fit scores much more accurate.</div>`}
    <div class="actions"><a class="btn${f.done ? "" : " primary"}" href="#fit">${f.done ? "Review or change it" : "Start the intake"}</a></div></div></div>`;
}

// Whether a question has an answer yet.
function fitHas(k) {
  const v = fitAns()[k];
  if (["titles", "locations", "relocate"].includes(k)) return fitList(k).length > 0;
  return Array.isArray(v) ? v.length > 0 : v && typeof v === "object" ? Object.values(v).some(Boolean) : String(v == null ? "" : v).trim() !== "";
}
function fitStepDone(n) {
  const f = fitDoc();
  return n === 1 ? !!(f.background || {}).summary : n === 2 ? fitHas("kinds") && FIT_QS.filter((x) => x.k && fitHas(x.k)).length >= 6 : n === 3 ? (f.followups || []).some((x) => (x.a || "").trim()) : n === 4 ? ((f.lookalike || {}).companies || []).length > 0 : n === 5 ? (f.examples || []).filter((e) => e.rating).length >= 3 : !!f.done;
}
// The panel beside the questions: what the scorer will be told so far, in plain words.
function fitSummary() {
  const f = fitDoc(), a = fitAns(), ind = a.industries || {}, pick = (v) => Object.keys(ind).filter((k) => ind[k] === v);
  const money = (v) => (Number(v) > 0 ? "$" + Number(v).toLocaleString("en-US") : "");
  const rows = [
    ["Kinds of role", (a.kinds || []).join(", ")], ["Titles", fitList("titles").join(", ")], ["Lowest level", a.minLevel], ["Team size", a.team],
    ["Company stages", (a.stages || []).join(", ")], ["Industries wanted", pick("want").join(", ")], ["Industries to avoid", pick("avoid").join(", ")], ["Selling", (a.motion || []).join(", ")],
    ["Pay floor", [money(a.minBase) && money(a.minBase) + " base", money(a.minTotal) && money(a.minTotal) + " total"].filter(Boolean).join(", ")],
    ["Where", fitList("locations").join(", ")], ["Would move to", fitList("relocate").join(", ")], ["Office", a.remote], ["Travel", a.travel],
    ["Matters most", (a.priorities || []).map((x, i) => i + 1 + ". " + x).join("  ")], ["Deal-breakers", a.dealBreakers],
  ].filter(([, v]) => v && String(v).trim());
  const not = (a.kinds || []).length ? ["Sales leadership", "General management", "Senior individual seller", "Partnerships and alliances", "Customer success leadership"].filter((k) => !a.kinds.includes(k)) : [];
  const total = FIT_QS.filter((x) => x.k).length, done = FIT_QS.filter((x) => x.k && fitHas(x.k)).length;
  return `<div class="card fit-side"><div class="card-h"><h2>Your profile so far</h2><span class="small muted">${done} of ${total}</span></div><div class="card-b">
    <div class="rz-bar"><i style="width:${Math.round((done / total) * 100)}%"></i></div>
    ${(f.background || {}).summary ? `<div class="fit-sline"><span>Background</span><b>Read ✓</b></div>` : `<div class="fit-sline"><span>Background</span><b class="muted">Not read yet</b></div>`}
    ${rows.length ? rows.map(([l, v]) => `<div class="fit-sline"><span>${l}</span><b>${esc(v)}</b></div>`).join("") : `<div class="small muted">Your answers appear here as you tap them. This is what every role will be judged against.</div>`}
    ${not.length ? `<div class="fit-sline stop"><span>Not wanted</span><b>${esc(not.join(", "))}</b></div>` : ""}
  </div></div>`;
}
function fitQuestion(x) {
  const a = fitAns(), v = a[x.k];
  if (x.h) return `<h3 class="fit-h">${x.h}</h3>`;
  const chip = (label, on, attr) => `<button type="button" class="chip" ${attr} aria-pressed="${!!on}">${esc(label)}</button>`;
  let body = "";
  if (x.tags) { const cur = fitList(x.k), all = x.tags.concat(cur.filter((c) => !x.tags.includes(c))); body = `<div class="rz-chips">${all.map((o) => chip(o, cur.includes(o), `data-fitmany="${x.k}" data-v="${esc(o)}"`)).join("")}</div><div class="rz-add"><input class="input" data-fittag="${x.k}" placeholder="${esc(x.ph)}" aria-label="${esc(x.ph)}"><button type="button" class="btn" data-fittagadd="${x.k}">Add</button></div>`; }
  else if (x.many) body = `<div class="rz-chips">${x.many.map((o) => chip(o, (v || []).includes(o), `data-fitmany="${x.k}" data-v="${esc(o)}"`)).join("")}</div>${x.other ? `<input class="input" data-fittext="${x.k}Other" value="${esc(a[x.k + "Other"] || "")}" placeholder="${esc(x.other)}">` : ""}`;
  else if (x.one) body = `<div class="rz-chips">${x.one.map((o) => chip(o, v === o, `data-fitone="${x.k}" data-v="${esc(o)}"`)).join("")}</div>`;
  else if (x.rank) body = `<div class="rz-chips">${x.rank.map((o) => { const i = (v || []).indexOf(o); return chip((i >= 0 ? i + 1 + ". " : "") + o, i >= 0, `data-fitrank="${x.k}" data-v="${esc(o)}"`); }).join("")}</div>`;
  else if (x.industries) body = `<div class="rz-chips">${FIT_INDUSTRIES.map((o) => { const st = typeof srIndustryState === "function" ? srIndustryState(o) : (v || {})[o] || ""; return `<button type="button" class="chip fit-ind ${st}" data-fitind="${esc(o)}">${st === "want" ? "✓ " : st === "avoid" ? "✕ " : ""}${esc(o)}</button>`; }).join("")}</div>`;
  else if (x.area) body = `<textarea class="input" rows="3" data-fittext="${x.k}" placeholder="${esc(x.area)}">${esc(v || "")}</textarea>`;
  else if (x.number) body = `<div class="fit-money"><span>$</span><input class="input" inputmode="numeric" data-fitnum="1" data-fittext="${x.k}" value="${Number(v) > 0 ? Number(v).toLocaleString("en-US") : ""}" placeholder="${Number(x.number).toLocaleString("en-US")}"><span class="muted">a year</span></div>`;
  else body = `<input class="input" data-fittext="${x.k}" value="${esc(v || "")}" placeholder="${esc(x.text || "")}">`;
  if (x.industries) body += `<div class="fit-legend"><span class="chip fit-ind want">✓ Want</span><span class="chip fit-ind avoid">✕ Avoid</span><span class="small muted">Click a bubble once for Want, twice for Avoid, a third time to clear.</span></div>`;
  return `<div class="fit-q${fitHas(x.k) ? " done" : ""}"><label><i class="fit-dot"></i>${esc(x.q)}</label>${body}${x.note ? `<div class="small muted">${esc(x.note)}</div>` : ""}</div>`;
}

function vFit() {
  const f = fitDoc(), busy = f.busy || "", bg = f.background || {}, lk = f.lookalike || {}, st = FIT.step;
  const master = (S.resumes || {}).master, hasResume = master && Array.isArray(master.experience) && master.experience.length;
  const wait = (name, text) => (busy === name ? `<div class="rz-note">${text}</div>` : "");
  let body = "", cards = "";
  if (st === 4 && FIT.similar === null && lk.traits && busy !== "lookalike") fitLoadSimilar();
  if (st === 1) body = `<p>First the app reads what you have done, so the questions that follow can be about what you want.</p>
    <div class="fit-src"><div><b>Your resume</b><div class="small muted">${hasResume ? esc(master.fileName || "Saved") + " · saved " + fmt(String(master.uploadedAt || "")) : "Not saved yet"}</div></div>${hasResume ? `<span class="tag" style="--c:var(--s-offer)">Ready</span>` : `<a class="btn" href="#settings">Upload in Settings</a>`}</div>
    <div class="fit-src"><div><b>Your LinkedIn profile</b><div class="small muted">${f.linkedinText ? esc(f.linkedinName || "Added") : "On your LinkedIn profile, click More, then Save to PDF, and upload that file. Or paste the text."}</div></div><label class="btn${busy ? " disabled" : ""}">${f.linkedinText ? "Replace PDF" : "Upload PDF"}<input type="file" id="fit-li-file" accept="application/pdf,.pdf" hidden${busy ? " disabled" : ""}></label></div>
    <details class="fit-paste"><summary>Or paste your LinkedIn text</summary><textarea class="input" rows="6" id="fit-li-text" placeholder="Paste your About and Experience sections here.">${f.linkedinName === "Pasted text" ? esc(f.linkedinText || "") : ""}</textarea><div class="actions"><button class="btn" data-fit="paste">Save pasted text</button></div></details>
    ${wait("linkedin", "Reading your LinkedIn profile. This takes up to a minute.")}${wait("background", "Reading your background. This takes up to a minute.")}
    <div class="actions"><button class="btn${bg.summary ? "" : " primary"}" data-fit="background"${busy ? " disabled" : ""}>${bg.summary ? "Read it again" : "Read my background"}</button></div>
    ${bg.summary ? `<div class="fit-q"><label>Here is what the app understands about you. Correct anything that is wrong.</label><textarea class="input" rows="6" data-fitbg="summary">${esc(bg.summary)}</textarea></div>
      <div class="fit-q"><label>Key facts, one per line</label><textarea class="input" rows="${Math.max(5, (bg.highlights || []).length + 1)}" data-fitbg="highlights">${esc((bg.highlights || []).join("\n"))}</textarea></div>` : ""}`;
  else if (st === 2) {
    const groups = [];
    FIT_QS.forEach((x) => (x.h ? groups.push({ h: x.h, qs: [] }) : groups[groups.length - 1].qs.push(x)));
    const intro = { "The role": "What you would do, and at what level.", "The company": "The kind of place you want to do it.", Practical: "Pay, place and travel.", Judgment: "The calls only you can make. These carry the most weight." };
    cards = `<div class="fit-intro">Tap your answers. Skip anything that does not matter to you. Everything saves as you go.</div>` + groups.map((g) => { const n = g.qs.filter((x) => fitHas(x.k)).length; return `<div class="card"><div class="card-h"><div><h2>${g.h}</h2><div class="small muted">${intro[g.h] || ""}</div></div><span class="tag"${n === g.qs.length ? ` style="--c:var(--s-offer)"` : ""}>${n} of ${g.qs.length}</span></div><div class="card-b fit-body">${g.qs.map(fitQuestion).join("")}</div></div>`; }).join("");
  }
  else if (st === 3) body = `<p>A few questions written from your own background and answers, to settle what the standard questions leave open.</p>
    ${wait("followups", "Writing your follow-up questions.")}
    ${(f.followups || []).map((x, i) => `<div class="fit-q"><label>${esc(x.q)}</label><textarea class="input" rows="2" data-fitfollow="${i}">${esc(x.a || "")}</textarea></div>`).join("")}
    <div class="actions"><button class="btn${(f.followups || []).length ? "" : " primary"}" data-fit="followups"${busy ? " disabled" : ""}>${(f.followups || []).length ? "Ask me different ones" : "Write my follow-ups"}</button></div>`;
  else if (st === 4) body = `<p>List a few companies you find interesting. The app works out what they have in common and uses it to judge every other company.</p>
    <div class="fit-q"><label>Companies, separated by commas</label><textarea class="input" rows="2" id="fit-cos" placeholder="For example: Anthropic, Stripe, Ramp, Cognition">${esc((lk.companies || []).join(", "))}</textarea></div>
    <div class="actions"><button class="btn${lk.traits ? "" : " primary"}" data-fit="lookalike"${busy ? " disabled" : ""}>${lk.traits ? "Work it out again" : "Find what they have in common"}</button></div>
    ${wait("lookalike", "Reading what the app holds on those companies.")}
    ${lk.traits ? `<div class="fit-q"><label>What they have in common. Correct it if it misses the point.</label><textarea class="input" rows="4" data-fitlk="traits">${esc(lk.traits)}</textarea><div class="small muted">Written only from each company's own website and job listings held in the app. It says nothing about funding or size, because the app has no reliable source for those.</div></div>
      ${(lk.industries || []).length ? `<div class="small muted">Companies like these are usually in: ${lk.industries.map(esc).join(", ")}.</div>` : ""}
      <div class="fit-q"><label>Companies like these with open roles that match your search</label>${FIT.similar === null ? `<div class="muted small">Loading…</div>` : FIT.similar.length ? `<div class="fit-sim">${FIT.similar.map((c) => `<a href="#jobs" data-jco="${esc(c.slug)}" data-jconame="${esc(c.name)}" class="pilltag">${esc(c.name)} · ${c.roles}</a>`).join("")}</div>` : `<div class="muted small">None found yet.</div>`}</div>` : ""}`;
  else if (st === 5) {
    const ex = new Map((f.examples || []).map((e) => [e.jobId, e]));
    body = `<p>Rate these real roles from your scan. They become worked examples for the scorer, so say why in a few words where you can.</p>
      ${FIT.samples === null ? `<div class="muted">Loading roles…</div>` : !FIT.samples.length ? `<div class="muted">No scanned roles to rate yet. You can finish without this step and come back later.</div>` : FIT.samples.map((j) => { const e = ex.get(j.id) || {}; return `<div class="fit-job"><div class="fit-job-h"><div><b>${esc(j.title)}</b><div class="small muted">${[j.company, j.industry && j.industry !== "Other" ? j.industry : "", j.location, j.comp].filter(Boolean).map(esc).join(" · ")}</div></div><div class="seg" role="group">${["Great fit", "Maybe", "Not for me"].map((r) => `<button type="button" data-fitrate="${esc(j.id)}" data-v="${r}" aria-pressed="${e.rating === r}">${r}</button>`).join("")}</div></div>
        ${j.descr ? `<div class="small muted fit-descr">${esc(j.descr)}</div>` : ""}
        ${e.rating ? `<input class="input" data-fitwhy="${esc(j.id)}" value="${esc(e.why || "")}" placeholder="Why? A few words. Optional.">` : ""}</div>`; }).join("")}`;
  } else {
    const n = Object.keys(fitAns()).filter((k) => { const v = fitAns()[k]; return Array.isArray(v) ? v.length : v && typeof v === "object" ? Object.values(v).some(Boolean) : String(v || "").trim(); }).length;
    body = `<p>Here is what the scorer will be told about you. When you finish, every role is scored again against it. The best first-pass scores then get their full posting read by the stronger model.</p>
      <div class="fit-sum"><div><b>${bg.summary ? "✓" : "–"}</b> Background read</div><div><b>${n}</b> questions answered</div><div><b>${(f.followups || []).filter((x) => (x.a || "").trim()).length}</b> follow-ups answered</div><div><b>${(lk.companies || []).length}</b> companies you like</div><div><b>${(f.examples || []).filter((e) => e.rating).length}</b> roles rated</div></div>
      ${f.done ? `<div class="rz-note">Last saved ${fmt(String(f.finishedAt || ""))}. Saving again rescores everything.</div>` : ""}
      <div class="small muted">Use the button at the bottom of the page when you are ready.</div>
      ${f.profile ? `<details class="fit-paste"><summary>See exactly what the scorer is told</summary><pre class="fit-pre">${esc(f.profile)}</pre></details>` : ""}`;
  }
  const saving = FIT.waiting > 0;
  return `<div class="head"><div><h1>Fit profile</h1><div class="muted">Teaches the AI what a good role looks like for you. About ten minutes.</div></div></div>
    <div class="fit-steps">${FIT_STEPS.map((s, i) => { const done = fitStepDone(i + 1); return `<button type="button" class="fit-step${i + 1 === st ? " on" : ""}${done ? " done" : ""}" data-fitstep="${i + 1}"><b>${done ? "✓" : i + 1}</b><span>${s}</span></button>`; }).join("")}</div>
    ${f.error ? `<div class="rz-note warn">${esc(f.error)}</div>` : ""}
    <div class="fit-grid"><div class="fit-main">${cards || `<div class="card"><div class="card-h"><div><h2>${FIT_STEPS[st - 1]}</h2><div class="small muted">Step ${st} of ${FIT_STEPS.length}</div></div></div><div class="card-b fit-body">${body}</div></div>`}</div>
      <div class="fit-aside">${fitSummary()}</div></div>
    <div class="fit-foot"><div class="fit-foot-in">${st > 1 ? `<button class="btn" data-fitstep="${st - 1}">Back</button>` : `<span></span>`}<span class="small muted fit-saved">${saving ? "Saving…" : "All changes saved"}</span>${st < FIT_STEPS.length ? `<button class="btn primary" data-fitstep="${st + 1}">Next: ${FIT_STEPS[st]}</button>` : `<button class="btn primary" data-fit="finish">${f.done ? "Save and rescore" : "Finish and rescore"}</button>`}</div></div>`;
}
function fitLoadSimilar() {
  if (FIT.simBusy) return;
  FIT.simBusy = true;
  fetch("/api/fit/similar", { cache: "no-store" }).then((r) => r.json()).catch(() => ({ companies: [] })).then((o) => { FIT.simBusy = false; FIT.similar = o.companies || []; if (location.hash === "#fit") safeRender(); });
}
function fitEnter(step) {
  FIT.step = Math.max(1, Math.min(FIT_STEPS.length, step));
  if (FIT.step === 5 && FIT.samples === null) fetch("/api/fit/samples", { cache: "no-store" }).then((r) => r.json()).catch(() => ({ jobs: [] })).then((o) => { FIT.samples = o.jobs || []; render(); });
  if (FIT.step === 4) { FIT.similar = null; }
  render(); scrollTo(0, 0);
}
function fitExample(jobId, patch) {
  const j = (FIT.samples || []).find((x) => x.id === jobId), list = (fitDoc().examples || []).slice(), i = list.findIndex((e) => e.jobId === jobId);
  const base = i >= 0 ? list[i] : { jobId, title: j ? j.title : "", company: j ? j.company : "" };
  if (i >= 0) list[i] = { ...base, ...patch }; else list.push({ ...base, ...patch });
  S.fit = { ...fitDoc(), examples: list };
  fitSave({ examples: list });
}

document.addEventListener("click", (e) => {
  if (location.hash !== "#fit") return;
  const t = (sel) => e.target.closest && e.target.closest(sel);
  let b;
  const set = (k, v) => { FIT.over[k] = v; fitSave({ answers: { [k]: v } }); render(); };
  if ((b = t("[data-fitstep]"))) return fitEnter(Number(b.dataset.fitstep));
  if ((b = t("[data-fittagadd]"))) return fitAddTag(document.querySelector(`[data-fittag="${b.dataset.fittagadd}"]`));
  if ((b = t("[data-fitmany]"))) { const k = b.dataset.fitmany, cur = fitList(k), v = b.dataset.v; return fitSetList(k, cur.includes(v) ? cur.filter((x) => x !== v) : cur.concat(v)); }
  if ((b = t("[data-fitone]"))) return set(b.dataset.fitone, fitAns()[b.dataset.fitone] === b.dataset.v ? "" : b.dataset.v);
  if ((b = t("[data-fitrank]"))) { const k = b.dataset.fitrank, cur = fitAns()[k] || [], v = b.dataset.v; return set(k, cur.includes(v) ? cur.filter((x) => x !== v) : cur.concat(v)); }
  if ((b = t("[data-fitind]"))) {
    // The same choice as in Settings, Job search: Avoid also hides the industry everywhere in Jobs.
    const k = b.dataset.fitind, st = typeof srIndustryState === "function" ? srIndustryState(k) : (fitAns().industries || {})[k] || "", next = st === "want" ? "avoid" : st === "avoid" ? "" : "want";
    const cur = { ...(fitAns().industries || {}) }; cur[k] = next;
    if (typeof saveSearch === "function" && J.cfg) saveSearch((c) => { const hs = new Set(c.hideIndustries || []); next === "avoid" ? hs.add(k) : hs.delete(k); c.hideIndustries = [...hs]; });
    return set("industries", cur);
  }
  if ((b = t("[data-fitrate]"))) { fitExample(b.dataset.fitrate, { rating: b.dataset.v }); return render(); }
  if ((b = t("[data-fit]"))) {
    const a = b.dataset.fit;
    if (a === "paste") return void fitGo("linkedin", { text: document.getElementById("fit-li-text").value }).then((o) => { if (o.status === 202) toast("LinkedIn text saved."); });
    if (a === "background" || a === "followups") return void fitGo(a);
    if (a === "lookalike") { FIT.similar = null; return void fitGo("lookalike", { companies: document.getElementById("fit-cos").value.split(/[,\n]/).map((x) => x.trim()).filter(Boolean) }); }
    if (a === "finish") { b.disabled = true; return void fitGo("finish").then((o) => { if (o.status === 200) { toast(o.scoring ? "Saved. Rescoring every role now." : "Saved. Scoring starts once the AI key is set."); location.hash = "jobs"; } }); }
  }
});
document.addEventListener("change", (e) => {
  const d = e.target.dataset || {};
  if (e.target.id === "fit-li-file") {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return toast(FIT_ERR.too_large);
    const fr = new FileReader();
    fr.onload = () => fitGo("linkedin", { name: file.name, data: String(fr.result).split(",")[1] || "" });
    return fr.readAsDataURL(file);
  }
  if (d.fittext) { const v = d.fitnum ? String(e.target.value).replace(/[^0-9]/g, "") : e.target.value.trim(); FIT.over[d.fittext] = v; return void fitSave({ answers: { [d.fittext]: v } }); }
  if (d.fitbg) { const bg = { ...(fitDoc().background || {}) }; bg[d.fitbg] = d.fitbg === "highlights" ? e.target.value.split("\n").map((x) => x.trim()).filter(Boolean) : e.target.value.trim(); S.fit = { ...fitDoc(), background: bg }; return void fitSave({ background: bg }); }
  if (d.fitfollow) { const list = (fitDoc().followups || []).slice(), i = Number(d.fitfollow); if (list[i]) { list[i] = { ...list[i], a: e.target.value.trim() }; S.fit = { ...fitDoc(), followups: list }; fitSave({ followups: list }); } return; }
  if (d.fitlk) { const lk = { ...(fitDoc().lookalike || {}), [d.fitlk]: e.target.value.trim() }; S.fit = { ...fitDoc(), lookalike: lk }; return void fitSave({ lookalike: lk }); }
  if (d.fitwhy) fitExample(d.fitwhy, { why: e.target.value.trim() });
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || !(e.target.dataset && e.target.dataset.fittag)) return;
  e.preventDefault();
  fitAddTag(e.target);
});
