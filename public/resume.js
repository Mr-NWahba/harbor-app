// My resume (Settings), the "Tailor my resume" dialog, and the resume page.
// Loaded before app.js and uses its helpers (S, esc, fmt, toast, render, ...) when called.
const RZ = { show: true, ai: {}, tab: "editor", sec: "summary", dlg: null, busy: false, draft: null, draftId: "", dirty: false, del: "" };
const rzDocs = () => S.resumes || {};
const rzMaster = () => { const m = rzDocs().master; return m && Array.isArray(m.experience) && m.experience.length ? m : null; };
// The resumes a tailored copy can start from: the main one first, then any others the user added.
const rzIsBase = (id) => id === "master" || /^base-/.test(String(id || ""));
const rzReady = (d) => !!(d && Array.isArray(d.experience) && d.experience.length);
const rzBases = () => Object.entries(rzDocs()).filter(([id, d]) => d && rzIsBase(id)).sort((a, b) => (a[0] === "master" ? -1 : b[0] === "master" ? 1 : String(a[1].label || "").localeCompare(String(b[1].label || ""))));
const rzBaseName = (id, d) => (d && d.label) || (id === "master" ? "Main resume" : (d && d.fileName) || "Resume");
const rzDefault = () => { const id = (S.resumeAI || {}).defaultBase; return rzReady(rzDocs()[id]) && rzIsBase(id) ? id : "master"; };
// The tailored copy already made for a job or a tracked role, if any.
function rzFor({ jobId, roleId }) {
  return Object.entries(rzDocs()).find(([id, d]) => !rzIsBase(id) && d && ((jobId && d.jobId === jobId) || (roleId && d.roleId === roleId))) || null;
}
const rzPost = (path, body) => fetch("/api/resume/" + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json().catch(() => ({})).then((j) => ({ status: r.status, ...j })));
const RZ_ERRORS = { no_key: "AI is not switched on yet. Set the Anthropic API key first (see the AI card in Settings).", no_resume: "Add your resume in Settings first.", empty_section: "There is nothing in this section to improve yet.", too_large: "That file is too big. The limit is 5 MB.", not_pdf: "That file is not a PDF.", not_found: "That role could not be found." };
const rzError = (o) => RZ_ERRORS[o.code] || o.message || "That did not work. Try again.";

// When the main resume was saved, with the time, so a replacement is easy to confirm.
const rzWhen = (iso) => { const d = new Date(String(iso || "")); return isNaN(d) ? "" : d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + " at " + d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }); };
// ---- Settings card ----
function vResumeSettings() {
  const bases = rzBases(), def = rzDefault(), busy = bases.some(([, d]) => d.status === "working") || RZ.busy;
  const pickBtn = (id, text, primary) => `<label class="btn${primary ? " primary" : ""}${busy ? " disabled" : ""}">${text}<input type="file" data-rzup="${esc(id)}" accept="application/pdf,.pdf" hidden${busy ? " disabled" : ""}></label>`;
  const row = ([id, m]) => {
    const ok = rzReady(m), working = m.status === "working";
    return `<div class="rz-base"><div class="rz-base-main"><div><b>${esc(rzBaseName(id, m))}</b>${id === def && bases.length > 1 ? ` <span class="tag" style="--c:var(--s-offer)">Used by default</span>` : ""}</div>
      ${working ? `<div class="rz-note">Reading this resume. This takes up to a minute.</div>` : ok ? `<div class="small muted">${esc(m.fileName || "Resume")} · saved ${esc(rzWhen(m.uploadedAt) || fmt(String(m.uploadedAt || "")))} · ${m.experience.length} job${m.experience.length === 1 ? "" : "s"} read</div>` : `<div class="small muted">Not read yet.</div>`}
      ${m.status === "error" && m.error ? `<div class="rz-note warn">${esc(m.error)}</div>` : ""}</div>
      <div class="rz-base-acts">${ok ? `<a class="btn" href="#resume-${esc(id)}">View and edit</a>` : ""}${pickBtn(id, ok ? "Replace PDF" : "Upload PDF", !ok)}${ok && id !== def ? `<button class="link-btn" data-rzdefault="${esc(id)}">Use by default</button>` : ""}${id !== "master" ? `<button class="link-btn" data-rzrename="${esc(id)}">Rename</button><button class="link-btn" data-rzdel="${esc(id)}">${RZ.del === id ? "Confirm delete" : "Delete"}</button>` : ""}</div></div>`;
  };
  return `<div class="card"><div class="card-h"><h2>My resumes</h2><span class="small muted">The starting point for every tailored resume</span></div><div class="card-b">
    ${bases.length ? bases.map(row).join("") : `<div class="muted">No resume saved yet. Upload it as a PDF.</div><div class="actions">${pickBtn("master", "Upload my resume", true)}</div>`}
    ${RZ.uploadMsg && !busy ? `<div class="rz-note${RZ.uploadOk ? "" : " warn"}">${esc(RZ.uploadMsg)}</div>` : ""}
    ${rzMaster() ? `<div class="rz-newbase"><div><b>Add another resume</b><div class="small muted">For a different kind of role, for example one that leads with partnerships. You pick which resume to start from each time you tailor.</div></div>
      <div class="rz-add"><input class="input" id="rz-newlabel" placeholder="Name it, for example: Partnerships" maxlength="60" value="${esc(RZ.newLabel || "")}">${pickBtn("new", "Choose PDF")}</div></div>` : ""}
    <div class="small muted">Uploading sends the PDF to the Anthropic API once, so it can be read into sections. Tailoring sends your work history and your extra facts with the job posting. Your name and contact line are not sent when tailoring. Nothing is sent anywhere else.</div>
  </div></div>`;
}
function rzUpload(file, to) {
  if (!file) return;
  const isNew = to === "new", label = isNew ? String((document.getElementById("rz-newlabel") || {}).value || "").trim() : "";
  const target = isNew ? { label } : { id: to || "master" }, what = isNew ? "added" : "replaced";
  // The result stays on the card, not only in a passing message, so a failed upload cannot be missed.
  const say = (ok, text) => { RZ.uploadOk = ok; RZ.uploadMsg = text; toast(text); render(); };
  if (isNew && !label) return say(false, "Give the new resume a name first, for example Partnerships, then choose the PDF.");
  if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") return say(false, `"${file.name}" is not a PDF, so nothing was changed. Save it as a PDF and upload that.`);
  if (file.size > 5 * 1024 * 1024) return say(false, `"${file.name}" is too big (the limit is 5 MB), so nothing was changed.`);
  const fr = new FileReader();
  fr.onload = () => {
    RZ.busy = true; render();
    rzPost("upload", { name: file.name, data: String(fr.result).split(",")[1] || "", ...target }).catch(() => ({ status: 0 })).then((o) => {
      RZ.busy = false;
      if (o.status === 202) { RZ.newLabel = ""; say(true, isNew ? `"${file.name}" was saved as "${label}". You can pick it when you tailor a resume.` : `"${file.name}" was saved. New tailored copies made from this resume will use it.`); }
      else say(false, `"${file.name}" was not saved, so nothing was changed. ` + (o.status === 0 ? "The app could not be reached. Check your connection and try again." : o.status === 401 ? "You were signed out. Sign in and try again." : rzError(o)));
    });
  };
  fr.onerror = () => say(false, `"${file.name}" could not be read from your computer, so nothing was changed.`);
  fr.readAsDataURL(file);
}

// ---- The role page: header button and the Resume card ----
const rzAI = () => Object.assign({ metrics: "balanced", bulletSummary: false, headline: false, prompt: "", auto: true }, S.resumeAI || {});
function rzButton(ref) {
  const have = rzFor(ref);
  return have ? `<a class="btn" href="#resume-${esc(have[0])}">${have[1].status === "working" ? "Writing resume…" : "Tailored resume"}</a>` : `<button class="btn" data-tailor-role="${esc(ref.roleId)}">Tailor my resume</button>`;
}
// Which of the posting's keywords the resume text covers.
function rzMatch(d) {
  const terms = (d.allKeywords && d.allKeywords.length ? d.allKeywords : d.keywords) || [];
  const text = [d.headline, d.summary, ...(d.experience || []).flatMap((e) => [e.title].concat(e.bullets || [])), ...(d.skills || []), ...(d.extra || []).flatMap((x) => x.lines || [])].join(" ").toLowerCase();
  const rows = terms.map((t) => ({ term: t, hit: t.toLowerCase().split(/[^a-z0-9+#]+/).filter((w) => w.length > 2 || /\d/.test(w)).every((w) => text.includes(w)) }));
  return { rows, hit: rows.filter((r) => r.hit).length, total: rows.length };
}
function roleResumeCard(r) {
  const have = rzFor({ roleId: r.id }), d = have && have[1], ready = d && Array.isArray(d.experience) && d.experience.length && d.status !== "working";
  const m = ready ? rzMatch(d) : null, tailor = `data-tailor-role="${esc(r.id)}"`;
  return `<div class="card"><div class="card-h"><h2>Resume</h2>${ready ? `<span class="small muted">Written ${fmt(String(d.at || ""))}</span>` : ""}</div><div class="card-b">
    ${!rzMaster() ? `<div class="muted">Save your resume in Settings first. Then you can make a copy aimed at this role.</div><div class="actions"><a class="btn" href="#settings">Open Settings</a></div>`
    : !d ? `<div>Make a copy of your resume aimed at this role. You pick the keywords, and it only uses what is already on your resume and in your extra facts.</div><div class="actions"><button class="btn primary" ${tailor}>Tailor my resume</button></div>`
    : d.status === "working" ? `<div class="rz-note">Writing your tailored resume. This takes a minute or two. It will show here when it is ready.</div>`
    : `${d.status === "error" && d.error ? `<div class="rz-note warn">${esc(d.error)}</div>` : ""}
      ${ready ? `<div class="rz-cardrow">${m.total ? `<div class="rz-score"><b>${m.hit} of ${m.total}</b><span class="small muted">keywords from the posting covered</span><div class="rz-bar"><i style="width:${Math.round((m.hit / m.total) * 100)}%"></i></div></div>` : ""}<div class="small muted">${rzStale(d) ? `<b>Made from an earlier resume.</b> Open it to rebuild from your latest. ` : ""}${(d.check || []).length ? `<b>${d.check.length} figure${d.check.length === 1 ? "" : "s"} to check</b> before sending. ` : ""}Read it before you send it.</div></div>` : ""}
      <div class="actions">${ready ? `<a class="btn primary" href="#resume-${esc(have[0])}">Open and edit</a>` : ""}<button class="btn" ${tailor}>${ready ? "Tailor again" : "Try again"}</button></div>`}
  </div></div>`;
}

// ---- The Resumes screen: your resume, every tailored copy, and queued roles still without one ----
function vResumes() {
  const m = rzDocs().master, ok = rzMaster(), roleOf = (d) => S.roles.find((r) => r.id === d.roleId);
  const rows = Object.entries(rzDocs()).filter(([id]) => !rzIsBase(id)).sort((a, b) => String(b[1].at || "").localeCompare(String(a[1].at || "")));
  const state = (d) => d.status === "working" ? ["Writing…", "--s-applied"] : d.status === "error" && !(d.experience || []).length ? ["Did not finish", "--warn"] : rzStale(d) ? ["Older resume", "--warn"] : (d.check || []).length ? ["Figures to check", "--warn"] : ["Ready", "--s-offer"];
  const waiting = S.roles.filter((r) => r.status === "Approved" && !rzFor({ roleId: r.id }));
  return `<div class="head"><div><h1>Resumes</h1><div class="muted">Your resume and every copy tailored for a role</div></div></div>
  <div class="card"><div class="card-h"><h2>My resumes</h2><span class="small muted">The starting point for every tailored copy</span></div><div class="card-b">
    ${rzBases().length ? rzBases().map(([id, b]) => `<div class="rz-base"><div class="rz-base-main"><div><b>${esc(rzBaseName(id, b))}</b>${id === rzDefault() && rzBases().length > 1 ? ` <span class="tag" style="--c:var(--s-offer)">Used by default</span>` : ""}</div><div class="small muted">${b.status === "working" ? "Being read now" : rzReady(b) ? `${esc(b.fileName || "Resume")} · saved ${esc(rzWhen(b.uploadedAt))}` : "Not read yet"}</div></div><div class="rz-base-acts">${rzReady(b) ? `<a class="btn" href="#resume-${esc(id)}">View and edit</a>` : ""}</div></div>`).join("") + `<div class="actions"><a class="btn" href="#settings">Add or replace in Settings</a></div>` : `<div class="muted">No resume saved yet.</div><div class="actions"><a class="btn primary" href="#settings">Upload it in Settings</a></div>`}
  </div></div>
  ${rows.some(([, d]) => rzStale(d)) ? `<div class="rz-note warn">${rows.filter(([, d]) => rzStale(d)).length} of these were written before you last replaced the resume they started from, so they still use the older wording. Use Rebuild on any you still need.</div>` : ""}
  <div class="card tablewrap">${rows.length ? `<table class="tracker"><thead><tr><th>Role</th><th>Company</th><th>Status</th><th>Keywords covered</th><th>Written</th><th>Role stage</th><th aria-label="Open"></th></tr></thead><tbody>${rows.map(([id, d]) => { const [label, c] = state(d), mt = (d.experience || []).length ? rzMatch(d) : { total: 0 }, r = roleOf(d); return `<tr><td><a class="trole" href="#resume-${esc(id)}">${esc(d.title || "")}</a>${rzBases().length > 1 ? `<div class="small muted">from ${esc(d.fromName || "Main resume")}</div>` : ""}</td><td>${r ? `<a class="kco" href="#role-${esc(r.id)}">${ava(d.company, slug(d.company))}<span>${esc(d.company || "")}</span></a>` : esc(d.company || "")}</td><td><span class="tag" style="--c:var(${c})">${label}</span></td><td>${mt.total ? `<div class="rz-mini"><span class="num">${mt.hit} of ${mt.total}</span><div class="rz-bar"><i style="width:${Math.round((mt.hit / mt.total) * 100)}%"></i></div></div>` : `<span class="muted">Not set</span>`}</td><td class="muted num">${fmt(String(d.at || ""))}</td><td>${r ? `<span class="tag" style="${cvar(r.status)}">${esc(r.status === "Approved" ? "In queue" : r.status)}</span>` : `<span class="muted">Not tracked</span>`}</td><td class="rz-acts"><a class="btn" href="#resume-${esc(id)}">Open</a>${rzStale(d) ? `<button class="link-btn" data-rzrebuild="${esc(id)}">Rebuild</button>` : ""}<button class="link-btn" data-rzdel="${esc(id)}">${RZ.del === id ? "Confirm delete" : "Delete"}</button></td></tr>`; }).join("")}</tbody></table>` : `<div class="empty">No tailored resumes yet. Add a role to your queue from Jobs, or open a role and choose Tailor my resume.</div>`}</div>
  ${waiting.length ? `<div class="card"><div class="card-h"><h2>In your queue, no tailored resume yet</h2><span class="small muted">${waiting.length} role${waiting.length === 1 ? "" : "s"}</span></div><div class="rows">${waiting.map((r) => `<div class="rowlink"><a class="kco" href="#role-${esc(r.id)}">${ava(r.company, slug(r.company))}<div style="min-width:0"><div class="trunc"><b>${esc(r.company)}</b> · ${esc(r.role)}</div><div class="small muted">${esc(r.location || "")}</div></div></a><button class="btn" data-tailor-role="${esc(r.id)}">Tailor my resume</button></div>`).join("")}</div></div>` : ""}`;
}

// ---- The dialog: choose keywords, add instructions, start ----
function rzDialog() {
  let d = document.getElementById("dlg-tailor");
  if (!d) {
    d = document.createElement("dialog");
    d.id = "dlg-tailor"; d.className = "wide";
    document.body.appendChild(d);
  }
  return d;
}
function rzPaint() {
  const s = RZ.dlg, d = rzDialog();
  if (!s) return;
  const chip = (k, i) => `<button type="button" class="chip" data-rzk="${i}" aria-pressed="${!!k.on}">${k.have ? "✓ " : ""}${esc(k.term)}</button>`;
  const have = s.keywords.map((k, i) => [k, i]).filter(([k]) => k.have), missing = s.keywords.map((k, i) => [k, i]).filter(([k]) => !k.have);
  d.innerHTML = `<form id="form-tailor"><h1>${s.queued ? "Added to your queue" : "Tailor my resume"}</h1>
    ${s.queued ? `<div>Want a copy of your resume aimed at this role? It is saved on the role page.</div>` : ""}
    <div class="muted">${esc(s.title || "")}${s.company ? " at " + esc(s.company) : ""}</div>
    ${s.stop ? `<div class="rz-note warn">${esc(s.stop)}</div>${s.stopLink ? `<div><a class="btn" href="#settings" data-close>Open Settings</a></div>` : ""}` : s.loading ? `<div class="rz-note">Reading the posting and comparing it with your resume…</div>` : `
      ${s.hasPosting ? "" : `<label class="f">Paste the job posting<textarea class="input" id="rz-posting" rows="7" placeholder="The posting for this role could not be read automatically. Paste its text here.">${esc(s.posting || "")}</textarea></label><div><button type="button" class="btn" data-rzfind>Find the keywords it asks for</button></div>`}
      ${rzBases().filter(([, b]) => rzReady(b)).length > 1 ? `<label class="f">Start from<select class="input" id="rz-from">${rzBases().filter(([, b]) => rzReady(b)).map(([id, b]) => `<option value="${esc(id)}"${id === s.from ? " selected" : ""}>${esc(rzBaseName(id, b))}${id === rzDefault() ? " (default)" : ""}</option>`).join("")}</select></label>` : ""}
      ${have.length ? `<div><span class="eyebrow">Already on your resume</span><div class="rz-chips">${have.map(([k, i]) => chip(k, i)).join("")}</div></div>` : ""}
      ${missing.length ? `<div><span class="eyebrow">Asked for, not found on your resume</span><div class="rz-chips">${missing.map(([k, i]) => chip(k, i)).join("")}</div><div class="small muted">Tick only the ones that are true for you. A keyword is used only where your resume or your extra facts backs it up.</div></div>` : ""}
      <label class="f">Add a keyword<span class="rz-add"><input class="input" id="rz-custom" placeholder="For example: channel partnerships"><button type="button" class="btn" data-rzadd>Add</button></span></label>
      <label class="f">Anything else to tell the writer<textarea class="input" id="rz-inst" rows="3" placeholder="For example: lead with the partnerships work.">${esc(s.instructions || "")}</textarea></label>
      ${s.error ? `<div class="rz-note warn">${esc(s.error)}</div>` : ""}`}
    <div class="actions" style="justify-content:flex-end"><button type="button" class="btn" data-close>${s.queued ? "Not now" : "Cancel"}</button>${s.stop || s.loading ? "" : `<button class="btn primary" type="submit"${s.sending ? " disabled" : ""}>${s.sending ? "Starting…" : "Write tailored resume"}</button>`}</div></form>`;
}
function rzKeep() {
  const s = RZ.dlg, g = (id) => document.getElementById(id);
  if (!s) return;
  if (g("rz-inst")) s.instructions = g("rz-inst").value;
  if (g("rz-posting")) s.posting = g("rz-posting").value;
}
function rzOpen(ref, queued) {
  const made = rzFor(ref), s = (RZ.dlg = { ref, queued: !!queued, keywords: [], loading: true, title: "", company: "", from: made && rzReady(rzDocs()[made[1].from]) ? made[1].from : rzDefault() });
  const j = ref.jobId && typeof J !== "undefined" ? (J.rows || []).find((x) => x.id === ref.jobId) : null, r = ref.roleId ? S.roles.find((x) => x.id === ref.roleId) : null;
  s.title = j ? j.title : r ? r.role : ""; s.company = j ? j.company : r ? r.company : "";
  if (!rzMaster()) { s.loading = false; s.stop = (rzDocs().master || {}).status === "working" ? "Your resume is still being read. Try again in a minute." : RZ_ERRORS.no_resume; s.stopLink = true; }
  else rzLoadKeywords();
  rzPaint(); openDlg(rzDialog());
}
function rzLoadKeywords() {
  const s = RZ.dlg;
  s.loading = true; s.error = "";
  rzPost("keywords", { ...s.ref, from: s.from, posting: s.posting || "" }).catch(() => ({ status: 0 })).then((o) => {
    if (RZ.dlg !== s) return;
    s.loading = false;
    if (o.status !== 200) { s.stop = rzError(o); s.stopLink = o.code === "no_resume" || o.code === "no_key"; }
    else { s.hasPosting = !!o.hasPosting || !!s.posting; s.title = o.title || s.title; s.company = o.company || s.company; s.keywords = (o.keywords || []).map((k) => ({ term: k.term, have: !!k.have, on: !!k.have })).concat(s.keywords.filter((k) => k.custom)); }
    rzPaint();
  });
}
function rzSend() {
  const s = RZ.dlg;
  rzKeep();
  if (!s.hasPosting && !(s.posting || "").trim()) { s.error = "Paste the job posting first."; return rzPaint(); }
  s.sending = true; s.error = ""; rzPaint();
  rzPost("tailor", { ...s.ref, from: s.from, posting: s.hasPosting && !s.posting ? "" : s.posting || "", keywords: s.keywords.filter((k) => k.on).map((k) => k.term), allKeywords: s.keywords.map((k) => k.term), instructions: [rzAI().prompt, s.instructions].filter(Boolean).join(" "), options: rzAI() }).catch(() => ({ status: 0 })).then((o) => {
    if (RZ.dlg !== s) return;
    s.sending = false;
    if (o.status !== 200 || !o.id) { s.error = o.status === 200 ? "Paste the job posting first." : rzError(o); return rzPaint(); }
    RZ.dlg = null; closeDlg(rzDialog());
    toast("Writing your tailored resume. It will show on the role page.");
    if (location.hash === "#resumes") render(); else if (s.ref.roleId && location.hash !== "#role-" + s.ref.roleId) location.hash = "role-" + s.ref.roleId; else if (!s.ref.roleId) location.hash = "resume-" + o.id; else render();
  });
}

// ---- The resume page: editor, layout and AI settings on the left, the page in the middle ----
const RZ_SECTIONS = [["summary", "Professional summary"], ["experience", "Professional experience"], ["education", "Education"], ["skills", "Skills"], ["extra", "Other sections"]];
// Fonts every computer has, so the page, the PDF and the Word file all look the same.
const RZ_FONTS = { times: ["Times New Roman", "'Times New Roman',Times,serif"], georgia: ["Georgia", "Georgia,'Times New Roman',serif"], garamond: ["Garamond", "Garamond,'EB Garamond','Times New Roman',serif"], arial: ["Arial", "Arial,Helvetica,sans-serif"], helvetica: ["Helvetica", "Helvetica,Arial,sans-serif"], calibri: ["Calibri", "Calibri,Carlito,Arial,sans-serif"] };
const RZ_MARGINS = { narrow: ["Narrow", 0.5], normal: ["Normal", 0.75], wide: ["Wide", 1] };
// The font actually used: the one picked, or the template's own.
const rzFontOf = (L) => (L.font ? RZ_FONTS[L.font][1] : L.template === "modern" ? "Arial,Helvetica,sans-serif" : "'Times New Roman',Times,serif");
const rzLayout = (d) => { const l = d.layout || {}, order = (l.order || []).filter((k) => RZ_SECTIONS.some(([x]) => x === k)); RZ_SECTIONS.forEach(([k]) => order.includes(k) || order.push(k)); return { template: l.template || "classic", size: l.size || "m", font: RZ_FONTS[l.font] ? l.font : "", margin: RZ_MARGINS[l.margin] ? l.margin : "normal", order, hidden: l.hidden || [] }; };
// A tailored copy made before the resume was last replaced still holds the older wording.
function rzStale(d) {
  const from = d && rzDocs()[d.from], m = rzReady(from) ? from : rzMaster();
  return !!(m && d && d.at && m.uploadedAt && d.status !== "working" && String(d.at) < String(m.uploadedAt));
}
// Write a copy again from the resume as it is now, with the same keywords and instructions.
function rzRebuild(id) {
  const d = rzDocs()[id];
  if (!d) return Promise.resolve();
  return rzPost("tailor", { roleId: d.roleId || "", jobId: d.roleId ? "" : d.jobId || "", keywords: d.keywords || [], allKeywords: d.allKeywords || [], instructions: d.instructions || "", options: d.options || rzAI() }).catch(() => ({ status: 0 })).then((o) => {
    if (o.status !== 200) toast(rzError(o)); else if (!o.hasPosting) toast("The posting could not be read. Open the copy and use Pick new keywords to paste it in."); else { if (RZ.draftId === id) RZ.dirty = false; toast("Rebuilding from your latest resume. This takes a minute or two."); }
    return o;
  });
}
// ---- What changed when a copy was tailored ----
// The wording before tailoring: saved with the copy, or your main resume for copies made before that was kept.
function rzBaseOf(id) {
  if (!id || rzIsBase(id)) return null;
  const doc = rzDocs()[id] || {};
  return doc.base || rzMaster();
}
const rzWords = (t) => String(t || "").split(/\s+/).filter(Boolean);
const rzNorm = (w) => w.toLowerCase().replace(/[^a-z0-9$%+]/g, "");
// Compare one line with the lines it could have come from. Returns the line with new or changed words marked.
function rzDiff(now, olds) {
  const a = rzWords(now), text = a.join(" ");
  if (!a.length) return { state: "same", html: "" };
  if ((olds || []).some((o) => rzWords(o).join(" ") === text)) return { state: "same", html: esc(now) };
  let best = null, score = 0;
  const na = new Set(a.map(rzNorm));
  for (const o of olds || []) {
    const nb = new Set(rzWords(o).map(rzNorm)), both = [...na].filter((w) => w && nb.has(w)).length, sc = both / Math.max(1, new Set([...na, ...nb]).size);
    if (sc > score) { score = sc; best = o; }
  }
  // Nothing close enough in the original: the whole line is new wording.
  if (!best || score < 0.25) return { state: "new", html: `<mark class="chg">${esc(text)}</mark>`, was: "" };
  const b = rzWords(best), n = a.length, m = b.length, t = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = rzNorm(a[i]) === rzNorm(b[j]) ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const keep = new Array(n).fill(false);
  for (let i = 0, j = 0; i < n && j < m; ) { if (rzNorm(a[i]) === rzNorm(b[j])) { keep[i] = true; i++; j++; } else if (t[i + 1][j] >= t[i][j + 1]) i++; else j++; }
  let html = "", run = [];
  const flush = () => { if (run.length) { html += `<mark class="chg" title="Before: ${esc(best)}">${esc(run.join(" "))}</mark> `; run = []; } };
  a.forEach((w, i) => { if (keep[i]) { flush(); html += esc(w) + " "; } else run.push(w); });
  flush();
  return { state: keep.every(Boolean) ? "cut" : "changed", html: html.trim(), was: best };
}
// A tally of what tailoring did, for the Changes card.
function rzChanges(d, base) {
  const out = { summary: false, reworded: 0, added: 0, removed: [], skills: false };
  if (!base) return out;
  out.summary = rzWords(d.summary).join(" ") !== rzWords(base.summary).join(" ");
  (d.experience || []).forEach((e, i) => {
    const olds = ((base.experience || [])[i] || {}).bullets || [], used = new Set();
    (e.bullets || []).forEach((b) => { const r = rzDiff(b, olds); if (r.state === "new") out.added++; else if (r.state !== "same") out.reworded++; const hit = r.state === "same" ? olds.find((o) => rzWords(o).join(" ") === rzWords(b).join(" ")) : r.was; if (hit) used.add(hit); });
    olds.filter((o) => !used.has(o)).forEach((o) => out.removed.push({ job: e.title || "", text: o }));
  });
  out.skills = (d.skills || []).join("|") !== (base.skills || []).join("|");
  return out;
}
function rzChangesCard(d) {
  const base = rzBaseOf(RZ.draftId);
  if (!base) return "";
  const c = rzChanges(d, base), any = c.summary || c.reworded || c.added || c.removed.length || c.skills;
  const bits = [c.summary ? "Summary rewritten" : "", c.reworded ? `${c.reworded} bullet${c.reworded === 1 ? "" : "s"} reworded` : "", c.added ? `${c.added} new bullet${c.added === 1 ? "" : "s"}` : "", c.removed.length ? `${c.removed.length} bullet${c.removed.length === 1 ? "" : "s"} removed` : "", c.skills ? "Skills reordered or trimmed" : ""].filter(Boolean);
  return `<div class="card"><div class="card-h"><h2>Changes</h2><button type="button" class="link-btn" data-rzshow>${RZ.show ? "Hide highlights" : "Show highlights"}</button></div><div class="card-b">
    ${any ? `<div class="rz-chg-list">${bits.map((b) => `<span>${b}</span>`).join("")}</div>
      <div class="small muted"><mark class="chg">Highlighted text</mark> on the page was added or reworded. Hover over it to see the original. Highlights are never printed or exported.</div>
      ${c.removed.length ? `<details class="gm-more"><summary>See the ${c.removed.length} removed bullet${c.removed.length === 1 ? "" : "s"}</summary>${c.removed.map((r) => `<div class="rz-cut"><span class="small muted">${esc(r.job)}</span>${esc(r.text)}</div>`).join("")}</details>` : ""}` : `<div class="small muted">This copy matches your resume word for word.</div>`}
  </div></div>`;
}
// Sections beyond the standard four keep their place in the resume: each is drawn after the section its "after"
// names ("top" comes first). One with no place is drawn in the "Other sections" slot.
const RZ_AFTER = ["top", "summary", "experience", "education", "skills"];
function rzOrdered(d, L, parts, extraOne) {
  const ex = (d.extra || []).map((x, i) => [x, i]).filter(([x]) => x.heading || (x.lines || []).length), at = (k) => ex.filter(([x]) => x.after === k).map(([x, i]) => extraOne(x, i)).join("");
  return at("top") + L.order.map((k) => (k === "extra" ? (L.hidden.includes("extra") ? "" : ex.filter(([x]) => !RZ_AFTER.includes(x.after)).map(([x, i]) => extraOne(x, i)).join("")) : (L.hidden.includes(k) ? "" : parts[k]()) + (L.hidden.includes("extra") ? "" : at(k)))).join("");
}
// A line that starts with "> " is a sub-point under the bullet before it. A short label before a colon is bold.
const rzSub = (l) => /^>\s?/.test(String(l || ""));
const rzLead = (t) => { const m = String(t || "").match(/^([A-Z][^:.!?]{1,70}:)(\s[\s\S]*)?$/); return m ? `<b>${esc(m[1])}</b>${esc(m[2] || "")}` : esc(t || ""); };
// The page itself. Every piece of text carries a path, so it can be edited in place.
function rzPaper(d) {
  const L = rzLayout(d), base = RZ.show ? rzBaseOf(RZ.draftId) : null;
  // Mark what tailoring changed, comparing each line with the lines it could have come from.
  const mark = (text, olds) => (base ? rzDiff(text, olds).html : null);
  const ed = (path, text, ph, tag = "span", html = null) => `<${tag} class="pe" contenteditable="plaintext-only" spellcheck="true" data-rzp="${path}" data-ph="${esc(ph || "")}">${html != null ? html : esc(text || "")}</${tag.split(" ")[0]}>`;
  const baseSummary = base ? String(base.summary || "").split("\n").filter(Boolean) : [], baseBullets = (i) => (base ? ((base.experience || [])[i] || {}).bullets || [] : []);
  const sec = (h, body) => (body ? `<h3>${h}</h3>${body}` : "");
  const summary = String(d.summary || "").split("\n").filter(Boolean);
  const parts = {
    summary: () => sec("Professional summary", summary.length > 1 ? `<ul>${summary.map((x, j) => ed("summary." + j, x, "", "li", mark(x, baseSummary.length > 1 ? baseSummary : [baseSummary.join(" ")]))).join("")}</ul>` : summary.length ? ed("summary.0", summary[0], "", "p", mark(summary[0], [baseSummary.join(" ")])) : ""),
    experience: () => sec("Professional experience", (d.experience || []).map((e, i) => `<div class="paper-job"><div class="paper-row"><b>${ed(`exp.${i}.company`, e.company, "Company")}</b><b>${ed(`exp.${i}.dates`, e.dates, "Dates")}</b></div><div class="paper-row"><i>${ed(`exp.${i}.title`, e.title, "Title")}</i><i>${ed(`exp.${i}.location`, e.location, "Location")}</i></div><ul>${(e.bullets || []).map((b, j) => ed(`exp.${i}.b.${j}`, b, "", "li", mark(b, baseBullets(i)))).join("")}</ul></div>`).join("")),
    education: () => sec("Education", (d.education || []).map((e, i) => `<div class="paper-edu"><div class="paper-row"><b>${ed(`edu.${i}.school`, e.school, "School")}</b><b class="paper-date">${ed(`edu.${i}.dates`, e.dates, "Dates")}</b></div><div class="paper-row"><i>${ed(`edu.${i}.degree`, e.degree, "Degree")}</i></div></div>`).join("")),
    skills: () => sec("Skills", (d.skills || []).length ? ed("skills", d.skills.join(", "), "", "p") : ""),
    // A section with no heading and no lines is not drawn at all.
  };
  const extraOne = (x, i) => `<h3>${ed(`extra.${i}.heading`, x.heading, "Section heading")}</h3><ul>${(x.lines || []).map((l, j) => { const t = String(l).replace(/^>\s?/, ""); return ed(`extra.${i}.l.${j}`, t, "", rzSub(l) ? 'li class="sub"' : "li", rzLead(t)); }).join("")}</ul>`;
  return `<div class="paper t-${esc(L.template)} sz-${esc(L.size)}" id="rz-paper" style="font-family:${rzFontOf(L)};--pm:${RZ_MARGINS[L.margin][1]}in"><table class="pp"><thead><tr><td class="pp-gap"></td></tr></thead><tfoot><tr><td class="pp-gap"></td></tr></tfoot><tbody><tr><td>
    <h2>${ed("name", d.name, "Your name")}</h2>
    ${d.headline ? `<div class="paper-headline">${ed("headline", d.headline, "")}</div>` : ""}
    <div class="paper-contact">${ed("contact", (d.contact || []).join("  |  "), "Phone  |  Email  |  City")}</div>
    ${rzOrdered(d, L, parts, extraOne)}
  </td></tr></tbody></table></div>`;
}
// Apply an edit made on the page to the working copy.
function rzSetP(d, path, v) {
  const p = path.split("."), t = v.replace(/\s+/g, " ").trim();
  if (p[0] === "name" || p[0] === "headline") d[p[0]] = t;
  else if (p[0] === "contact") d.contact = t.split("|").map((x) => x.trim()).filter(Boolean);
  else if (p[0] === "skills") d.skills = t.split(",").map((x) => x.trim()).filter(Boolean);
  else if (p[0] === "summary") { const rows = String(d.summary || "").split("\n"); rows[Number(p[1])] = t; d.summary = rows.join("\n"); }
  else if (p[0] === "exp" && d.experience[p[1]]) { if (p[2] === "b") d.experience[p[1]].bullets[Number(p[3])] = t; else d.experience[p[1]][p[2]] = t; }
  else if (p[0] === "edu" && d.education[p[1]]) d.education[p[1]][p[2]] = t;
  else if (p[0] === "extra" && d.extra[p[1]]) { if (p[2] === "l") d.extra[p[1]].lines[Number(p[3])] = (rzSub(d.extra[p[1]].lines[Number(p[3])]) && t ? "> " : "") + t; else d.extra[p[1]].heading = t; }
}
// Drop bullets and lines left empty, before saving.
function rzTidyDraft(d) {
  d.summary = String(d.summary || "").split("\n").map((x) => x.trim()).filter(Boolean).join("\n");
  (d.experience || []).forEach((e) => (e.bullets = (e.bullets || []).filter((x) => String(x).trim())));
  (d.extra || []).forEach((x) => (x.lines = (x.lines || []).filter((l) => String(l).trim())));
}
// The resume as a Word document. Word, Pages and Google Docs all open this format.
function rzWord(d) {
  const L = rzLayout(d), sans = L.template === "modern", size = { s: 10, m: 11, l: 12 }[L.size] || 11, font = rzFontOf(L), m = RZ_MARGINS[L.margin][1];
  const h = (t) => `<p style="margin:10pt 0 3pt;border-bottom:1pt solid #000;font-weight:bold;text-transform:uppercase;font-size:${size + 0.5}pt">${esc(t)}</p>`;
  const ul = (rows) => (rows.length ? `<ul style="margin:2pt 0 0 0">${rows.map((x) => `<li style="margin:0 0 1pt">${esc(x)}</li>`).join("")}</ul>` : "");
  const two = (l, r) => `<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse"><tr><td style="padding:0">${l}</td><td align="right" style="padding:0;white-space:nowrap">${r}</td></tr></table>`;
  const summary = String(d.summary || "").split("\n").filter(Boolean);
  const parts = {
    summary: () => (summary.length ? h("Professional summary") + (summary.length > 1 ? ul(summary) : `<p style="margin:0">${esc(summary[0])}</p>`) : ""),
    experience: () => ((d.experience || []).length ? h("Professional experience") + d.experience.map((e) => two(`<b>${esc(e.company)}</b>`, `<b>${esc(e.dates)}</b>`) + two(`<i>${esc(e.title)}</i>`, `<i>${esc(e.location)}</i>`) + ul(e.bullets || []) + `<p style="margin:0;font-size:4pt">&nbsp;</p>`).join("") : ""),
    education: () => ((d.education || []).length ? h("Education") + d.education.map((e) => two(`<b>${esc(e.school)}</b>`, `<b>${esc(e.dates)}</b>`) + (e.degree ? `<p style="margin:0 0 3pt"><i>${esc(e.degree)}</i></p>` : "")).join("") : ""),
    skills: () => ((d.skills || []).length ? h("Skills") + `<p style="margin:0">${d.skills.map(esc).join(", ")}</p>` : ""),
  };
  const extraOne = (x) => h(x.heading || "") + ((x.lines || []).length ? `<ul style="margin:2pt 0 0 0">${x.lines.map((l) => `<li style="margin:0 0 1pt${rzSub(l) ? " 18pt;list-style-type:circle" : ""}">${rzLead(String(l).replace(/^>\s?/, ""))}</li>`).join("")}</ul>` : "");
  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>${esc(d.name || "Resume")}</title><!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]--><style>@page WordSection1{size:8.5in 11.0in;margin:${m}in ${m}in ${m}in ${m}in;mso-header-margin:.3in;mso-footer-margin:.3in;mso-paper-source:0}div.WordSection1{page:WordSection1}body,p,li,td,div{font-family:${font};font-size:${size}pt}p,li{line-height:115%;mso-line-height-rule:exactly}ul{margin-top:0;margin-bottom:0}</style></head><body><div class="WordSection1">
    <p style="margin:0;text-align:${sans ? "left" : "center"};font-size:22pt;font-weight:bold;${sans ? "" : "text-transform:uppercase"}">${esc(d.name || "")}</p>
    ${d.headline ? `<p style="margin:0;text-align:${sans ? "left" : "center"}"><i>${esc(d.headline)}</i></p>` : ""}
    <p style="margin:2pt 0 6pt;text-align:${sans ? "left" : "center"};font-size:${size - 1}pt">${(d.contact || []).map(esc).join(" &nbsp;|&nbsp; ")}</p>
    ${rzOrdered(d, L, parts, extraOne)}</div></body></html>`;
}
function rzDownloadWord() {
  const d = RZ.draft, doc = rzDocs()[RZ.draftId] || {};
  const name = [d.name, doc.company && !rzIsBase(RZ.draftId) ? doc.company : "Resume"].filter(Boolean).join(" ").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "Resume";
  const url = URL.createObjectURL(new Blob(["﻿" + rzWord(d)], { type: "application/msword" })), a = document.createElement("a");
  a.href = url; a.download = name + ".doc";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast("Word document downloaded.");
}
// "Improve with AI" under a section: an optional instruction, then a suggestion to accept or discard.
function rzAIBox(key) {
  const a = RZ.ai[key] || {};
  return `<div class="rz-ai"><input class="input" data-rzinst="${key}" value="${esc(a.inst || "")}" placeholder="Optional: what to change. Shorter, lead with partnerships…" aria-label="What to change"><button type="button" class="btn" data-rzimprove="${key}"${a.busy ? " disabled" : ""}>${a.busy ? "Writing…" : "✦ Improve with AI"}</button></div>
    ${a.error ? `<div class="rz-note warn">${esc(a.error)}</div>` : ""}
    ${a.lines ? `<div class="rz-sug"><span class="eyebrow">Suggested</span>${a.lines.length > 1 ? `<ul>${a.lines.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : `<p>${esc(a.lines[0])}</p>`}
      ${(a.check || []).length ? `<div class="small warn-text"><b>Check these figures:</b> ${a.check.map(esc).join(", ")}. They are not on your resume or in your extra facts.</div>` : ""}
      <div class="actions"><button type="button" class="btn primary" data-rzuse="${key}">Use this</button><button type="button" class="btn" data-rzimprove="${key}">Try again</button><button type="button" class="btn" data-rzdrop="${key}">Discard</button></div></div>` : ""}`;
}
function rzImprove(key) {
  const id = RZ.draftId, d = RZ.draft, a = RZ.ai[key] || (RZ.ai[key] = {}), exp = key.startsWith("exp") ? Number(key.slice(3)) : -1;
  const text = exp >= 0 ? ((d.experience[exp] || {}).bullets || []).join("\n") : d.summary || "";
  a.busy = true; a.error = ""; render();
  rzPost("improve", { id, kind: exp >= 0 ? "exp" : "summary", index: exp, text, instruction: a.inst || "" }).catch(() => ({ status: 0 })).then((o) => {
    a.busy = false;
    if (o.status === 200 && Array.isArray(o.lines)) { a.lines = o.lines; a.check = o.check || []; } else a.error = rzError(o);
    if (RZ.draftId === id) render();
  });
}
function rzEditorTab(d) {
  const open = (k) => RZ.sec === k, f = (label, path, val, rows) => `<label class="f">${label}${rows ? `<textarea class="input" data-rzf="${path}" rows="${rows}">${esc(val)}</textarea>` : `<input class="input" data-rzf="${path}" value="${esc(val)}">`}</label>`;
  const block = (k, title, body, n) => `<div class="rz-sec${open(k) ? " open" : ""}"><button type="button" class="rz-sec-h" data-rzsec="${k}" aria-expanded="${open(k)}"><span>${title}</span><span class="muted">${n != null ? n + " · " : ""}${open(k) ? "−" : "+"}</span></button>${open(k) ? `<div class="rz-sec-b">${body}</div>` : ""}</div>`;
  const rm = (key, label) => `<div class="rz-rm"><button type="button" class="link-btn" data-rzrm="${key}">${RZ.rm === key ? "Click again to remove" : label}</button></div>`;
  const add = (what, label) => `<button type="button" class="rz-addrow" data-rznew="${what}">+ ${label}</button>`;
  return block("header", "Name and contact", f("Name", "name", d.name || "") + f("Headline under your name (optional)", "headline", d.headline || "") + f("Contact line, separated by |", "contact", (d.contact || []).join(" | ")))
    + block("summary", "Professional summary", f("Summary", "summary", d.summary || "", 6) + `<div class="small muted">Put each point on its own line to show it as bullets.</div>` + rzAIBox("summary"))
    + (d.experience || []).map((e, i) => block("exp" + i, esc(e.title || "New job"), `<div class="small muted">${esc([e.company, e.dates].filter(Boolean).join(" · "))}</div>` + f("Title", `exp.${i}.title`, e.title || "") + `<div class="formgrid">${f("Company", `exp.${i}.company`, e.company || "")}${f("Dates", `exp.${i}.dates`, e.dates || "")}</div>` + f("Location", `exp.${i}.location`, e.location || "") + f("Bullets, one per line", `exp.${i}.bullets`, (e.bullets || []).join("\n"), Math.max(5, (e.bullets || []).length * 2)) + rzAIBox("exp" + i) + rm("exp." + i, "Remove this job"), (e.bullets || []).length)).join("")
    + add("exp", "Add a job")
    + block("education", "Education", ((d.education || []).map((e, i) => `<div class="rz-entry">${f("School", `edu.${i}.school`, e.school || "")}<div class="formgrid">${f("Degree", `edu.${i}.degree`, e.degree || "")}${f("Dates", `edu.${i}.dates`, e.dates || "")}</div>${rm("edu." + i, "Remove this entry")}</div>`).join("") || `<div class="muted small">No education on this resume.</div>`) + add("edu", "Add education"), (d.education || []).length)
    + block("skills", "Skills", f("Skills, separated by commas", "skills", (d.skills || []).join(", "), 4), (d.skills || []).length)
    + (d.extra || []).map((x, i) => block("extra" + i, esc(x.heading || "New section"), f("Heading", `extra.${i}.heading`, x.heading || "") + f("Lines, one per line. Start a line with > to indent it under the one above.", `extra.${i}.lines`, (x.lines || []).join("\n"), 4) + `<label class="f">Where it goes<select class="input" data-rzafter="${i}">${[["", "With the other sections"], ["top", "Before the summary"], ["summary", "After the summary"], ["experience", "After experience"], ["education", "After education"], ["skills", "After skills"]].map(([v, l]) => `<option value="${v}"${(x.after || "") === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>` + rm("extra." + i, "Remove this section"), (x.lines || []).length)).join("")
    + add("extra", "Add a section")
    + `<div class="small muted">You can also click any text on the page and type. Changes are saved when you click away.</div>`;
}
function rzLayoutTab(d) {
  const L = rzLayout(d), seg = (key, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-rzlay="${key}:${v}" aria-pressed="${L[key] === v}">${l}</button>`).join("")}</div>`;
  return `<div class="rz-opt"><b>Template</b>${seg("template", [["classic", "Classic"], ["modern", "Modern"], ["compact", "Compact"]])}<div class="small muted">Classic is the serif look of a traditional resume. Modern uses a clean sans-serif. Compact tightens spacing to fit more on a page.</div></div>
    <div class="rz-opt"><b>Font</b><select class="input" data-rzfont aria-label="Font"><option value="">Template default (${L.template === "modern" ? "Arial" : "Times New Roman"})</option>${Object.entries(RZ_FONTS).map(([k, [n]]) => `<option value="${k}"${L.font === k ? " selected" : ""}>${n}</option>`).join("")}</select></div>
    <div class="rz-opt"><b>Margins</b>${seg("margin", Object.entries(RZ_MARGINS).map(([k, [n, v]]) => [k, `${n} ${v}"`]))}<div class="small muted">Used on the page, the PDF and the Word file.</div></div>
    <div class="rz-opt"><b>Text size</b>${seg("size", [["s", "Small"], ["m", "Medium"], ["l", "Large"]])}</div>
    <div class="rz-opt"><b>Section order and display</b><div class="rz-order">${L.order.map((k, i) => `<div class="rz-orow${L.hidden.includes(k) ? " off" : ""}"><span>${RZ_SECTIONS.find(([x]) => x === k)[1]}</span><span><button type="button" class="link-btn" data-rzmove="${k}:-1"${i ? "" : " disabled"} aria-label="Move up">↑</button><button type="button" class="link-btn" data-rzmove="${k}:1"${i < L.order.length - 1 ? "" : " disabled"} aria-label="Move down">↓</button><button type="button" class="link-btn" data-rzhide="${k}">${L.hidden.includes(k) ? "Show" : "Hide"}</button></span></div>`).join("")}</div></div>`;
}
function rzAITab(d, master) {
  const a = rzAI(), card = (v, t, x) => `<button type="button" class="rz-radio" data-rzai="metrics:${v}" aria-pressed="${a.metrics === v}"><b>${t}</b><span class="small muted">${x}</span></button>`;
  const tog = (k, t, x) => `<button type="button" class="rz-toggle" data-rzai="${k}" aria-pressed="${!!a[k]}"><span><b>${t}</b><span class="small muted">${x}</span></span><i></i></button>`;
  return `<div class="rz-opt"><b>Measurable results</b><div class="small muted">How your numbers are used.</div>
      ${card("balanced", "Balanced", "Uses your figures where they add the most weight.")}${card("heavy", "Metrics-heavy", "Leads with numbers wherever your resume has them.")}${card("none", "As written", "Keeps each bullet's figures exactly as they are.")}</div>
    <div class="rz-opt"><b>Summary and headline</b>${tog("bulletSummary", "Bullet points in the summary", "Writes the summary as three short points.")}${tog("headline", "Show the target job title", "Adds the role's title as a headline under your name.")}</div>
    <div class="rz-opt"><b>When you add a role to your queue</b>${tog("auto", "Write a tailored resume automatically", "Starts as soon as you accept a role, using the posting's keywords your resume already supports. Turn it off to pick keywords yourself each time.")}</div>
    <div class="rz-opt"><b>Standing instructions</b><textarea class="input" id="rz-aiprompt" rows="3" placeholder="For example: keep it to one page. Lead with partnerships.">${esc(a.prompt || "")}</textarea><div class="small muted">Used every time a resume is tailored. Only figures and facts from your resume and your extra facts are ever used, whatever is set here.</div></div>
    ${master ? "" : `<div class="actions"><button type="button" class="btn primary" data-rzagain>Tailor again with these settings</button></div><div class="small muted">This replaces the current copy, including your edits.</div>`}`;
}
function rzRight(d) {
  const m = rzMatch(d);
  return rzChangesCard(d) + `<div class="card"><div class="card-h"><h2>Match</h2></div><div class="card-b">
    ${m.total ? `<div class="rz-score"><b>${m.hit} of ${m.total}</b><span class="small muted">keywords from the posting covered</span><div class="rz-bar"><i style="width:${Math.round((m.hit / m.total) * 100)}%"></i></div></div>
    <div class="rz-kw">${m.rows.map((r) => `<div class="${r.hit ? "hit" : "miss"}"><span>${r.hit ? "✓" : "–"}</span>${esc(r.term)}</div>`).join("")}</div>
    <div class="small muted">A missing keyword is fine if it is not true for you. Add one in the editor only where it honestly fits.</div>` : `<div class="muted small">No keywords were picked for this copy.</div>`}
    ${(d.leftOut || []).length ? `<div class="small muted">Not worked in, because nothing on your resume backs them up: ${d.leftOut.map(esc).join(", ")}.</div>` : ""}
  </div></div>`;
}
function vResume(id) {
  const doc = rzDocs()[id], master = rzIsBase(id);
  if (!doc) return `<div class="card empty">This resume is not here any more. <a href="#settings">Open Settings</a></div>`;
  if (RZ.draftId !== id || !RZ.dirty) { RZ.draft = JSON.parse(JSON.stringify(doc)); RZ.draftId = id; RZ.dirty = false; }
  const d = RZ.draft, has = Array.isArray(d.experience) && d.experience.length, working = doc.status === "working";
  const ref = doc.roleId ? `data-tailor-role="${esc(doc.roleId)}"` : "";
  const tab = (k, l) => `<button type="button" data-rztab="${k}" aria-pressed="${RZ.tab === k}">${l}</button>`;
  return `<div class="head noprint"><div><h1>${master ? esc(id === "master" && !(doc.label) ? "My resume" : rzBaseName(id, doc)) : `Resume for ${esc(doc.title || "")}`}</h1>${master ? `<div class="muted">${rzBases().length > 1 ? "One of the resumes a tailored copy can start from" : "The starting point for every tailored copy"}</div>` : `<div class="muted">${esc(doc.company || "")}${doc.at ? " · written " + fmt(String(doc.at)) : ""}${(() => { const b = rzReady(rzDocs()[doc.from]) ? rzDocs()[doc.from] : rzMaster(); return b && !rzStale(doc) ? ` · from ${esc(rzBases().length > 1 ? rzBaseName(doc.from || "master", b) + " (" + (b.fileName || "resume") + ")" : b.fileName || "your resume")}, saved ${esc(rzWhen(b.uploadedAt))}` : ""; })()}${doc.roleId ? ` · <a href="#role-${esc(doc.roleId)}">Open the role</a>` : ""}</div>`}</div>
    <div class="head-actions">${has && !working ? `${!master && ref ? `<button class="btn" ${ref}>Pick new keywords</button>` : ""}${master ? "" : `<button class="btn" data-rzdel="${esc(id)}">${RZ.del === id ? "Confirm delete" : "Delete"}</button>`}<span class="small muted rz-saved">${RZ.dirty ? "Unsaved changes" : "All changes saved"}</span><button class="btn" data-rzsavenow>Save</button><button class="btn" data-rzword>Download Word</button><button class="btn primary" data-rzprint title="Opens the print window. Choose Save as PDF there.">Save as PDF</button>` : ""}</div></div>
    <div class="noprint">${working ? `<div class="rz-note">${master ? "Reading your resume." : "Writing your tailored resume."} This takes up to a minute or two. You can leave this page and come back.</div>` : ""}
    ${doc.status === "error" && doc.error ? `<div class="rz-note warn">${esc(doc.error)}</div>` : ""}
    ${!master && has && !working ? `<div class="rz-note">Read it before you send it. It was written by AI from your resume and your extra facts only. Employers, titles, dates and education start as exact copies from your resume.</div>` : ""}
    ${!master && has && rzStale(doc) ? `<div class="rz-note warn"><b>This copy was made from an earlier version of your resume.</b> You replaced your resume on ${fmt(String(rzMaster().uploadedAt))}, after this was written, so it does not include those changes. <button class="btn" data-rzrebuild="${esc(id)}">Rebuild from my latest resume</button><div class="small muted">Rebuilding writes it again with the same keywords, and replaces any edits you made to this copy.</div></div>` : ""}
    ${!master && (doc.offResume || []).length && !working ? `<div class="rz-note warn"><b>These figures are not on your resume:</b> ${doc.offResume.map(esc).join(", ")}. They came from your Extra facts box in Settings, which may hold older numbers. Check each one against your resume, and clear out anything in Extra facts that your resume has replaced.</div>` : ""}
    ${(doc.check || []).length && !working ? `<div class="rz-note warn"><b>Check these figures:</b> ${doc.check.map(esc).join(", ")}. They do not appear in your resume or your extra facts. Correct or remove them before sending.</div>` : ""}</div>
    ${has && !working ? `<div class="rz-grid${master ? " two" : ""}">
      <div class="rz-side noprint"><div class="seg rz-tabs" role="group">${tab("editor", "Editor")}${tab("layout", "Layout")}${tab("ai", "AI settings")}</div>
        <div class="rz-panel">${RZ.tab === "layout" ? rzLayoutTab(d) : RZ.tab === "ai" ? rzAITab(d, master) : rzEditorTab(d)}</div></div>
      <div class="rz-mid" id="rz-mid">${rzPaper(d)}</div>
      ${master ? "" : `<div class="rz-right noprint" id="rz-right">${rzRight(d)}</div>`}
    </div>` : has ? rzPaper(d) : ""}`;
}
function rzSet(d, path, v) {
  const [a, i, k] = path.split("."), rows = (x) => x.split("\n").map((t) => t.replace(/^\s*[-•]\s*/, "").trim()).filter(Boolean);
  if (a === "contact") d.contact = v.split("|").map((x) => x.trim()).filter(Boolean);
  else if (a === "skills") d.skills = v.split(",").map((x) => x.trim()).filter(Boolean);
  else if (a === "summary") d.summary = rows(v).join("\n");
  else if (a === "exp" && d.experience[i]) d.experience[i][k] = k === "bullets" ? rows(v) : v.trim();
  else if (a === "edu" && d.education[i]) d.education[i][k] = v.trim();
  else if (a === "extra" && d.extra[i]) d.extra[i][k] = k === "lines" ? rows(v) : v.trim();
  else if (a === "name" || a === "headline") d[a] = v.trim();
}
function rzRepaint() {
  const mid = document.getElementById("rz-mid"), right = document.getElementById("rz-right");
  if (mid) mid.innerHTML = rzPaper(RZ.draft);
  if (right) right.innerHTML = rzRight(RZ.draft);
}
const rzSaved = (text) => { const el = document.querySelector(".rz-saved"); if (el) el.textContent = text; };
// Save a moment after the last keystroke, so nothing is lost if the page is closed.
const rzAutosave = () => { clearTimeout(RZ.timer); RZ.timer = setTimeout(() => { if (RZ.dirty) rzSaveDraft(); }, 1500); };
function rzSaveDraft() {
  let d = RZ.draft; const id = RZ.draftId;
  if (!d || !id) return Promise.resolve();
  clearTimeout(RZ.timer);
  // Save a tidied copy, and leave the working copy alone so the cursor's place on the page stays valid.
  const live = d;
  d = JSON.parse(JSON.stringify(live));
  rzTidyDraft(d);
  const patch = { name: d.name || "", headline: d.headline || "", contact: d.contact || [], summary: d.summary || "", experience: d.experience || [], education: d.education || [], skills: d.skills || [], extra: d.extra || [], layout: rzLayout(d) };
  rzSaved("Saving…");
  return S.db.doc("resumes/" + id).update(patch).then(() => { if (RZ.draftId === id) RZ.dirty = false; rzSaved("All changes saved"); }).catch(() => toast("The changes were not saved. Try again."));
}
function rzSaveAI(patch) {
  S.resumeAI = Object.assign(rzAI(), patch);
  return S.db.doc("settings/resume-ai").set(S.resumeAI).catch(() => toast("That setting was not saved. Try again."));
}

document.addEventListener("input", (e) => {
  if (e.target.id === "rz-newlabel") { RZ.newLabel = e.target.value; return; }
  const k = e.target.dataset && e.target.dataset.rzinst;
  if (k) { (RZ.ai[k] || (RZ.ai[k] = {})).inst = e.target.value; return; }
  const p = e.target.dataset && e.target.dataset.rzf;
  if (!p || !RZ.draft) return;
  rzSet(RZ.draft, p, e.target.value); RZ.dirty = true; rzSaved("Unsaved changes"); rzRepaint(); rzAutosave();
});
document.addEventListener("change", (e) => {
  if (e.target.dataset && e.target.dataset.rzafter != null && RZ.draft && (RZ.draft.extra || [])[Number(e.target.dataset.rzafter)]) { const x = RZ.draft.extra[Number(e.target.dataset.rzafter)]; if (e.target.value) x.after = e.target.value; else delete x.after; RZ.dirty = true; rzSaved("Unsaved changes"); rzRepaint(); return rzAutosave(); }
  if (e.target.matches && e.target.matches("[data-rzup]")) return rzUpload(e.target.files[0], e.target.dataset.rzup);
  if (e.target.id === "rz-from" && RZ.dlg) { rzKeep(); RZ.dlg.from = e.target.value; RZ.dlg.keywords = RZ.dlg.keywords.filter((k) => k.custom); return rzLoadKeywords(), rzPaint(); }
  if (e.target.dataset && "rzfont" in e.target.dataset && RZ.draft) { const L = rzLayout(RZ.draft); L.font = e.target.value; RZ.draft.layout = L; RZ.dirty = true; rzSaveDraft(); return render(); }
  if (e.target.id === "rz-aiprompt") return void rzSaveAI({ prompt: e.target.value.trim().slice(0, 600) });
  if (e.target.dataset && e.target.dataset.rzf) rzSaveDraft();
});
document.addEventListener("submit", (e) => { if (e.target.id === "form-tailor") { e.preventDefault(); rzSend(); } });
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.dataset && e.target.dataset.rzinst) { e.preventDefault(); rzImprove(e.target.dataset.rzinst); } });
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.id === "rz-custom") { e.preventDefault(); e.target.nextElementSibling.click(); } });
document.addEventListener("click", (e) => {
  const t = (sel) => e.target.closest && e.target.closest(sel);
  let b;
  if ((b = t("[data-tailor-role]"))) return rzOpen({ roleId: b.dataset.tailorRole });
  if ((b = t("[data-rzk]")) && RZ.dlg) { rzKeep(); const k = RZ.dlg.keywords[Number(b.dataset.rzk)]; if (k) k.on = !k.on; return rzPaint(); }
  if (t("[data-rzfind]") && RZ.dlg) { rzKeep(); if (!(RZ.dlg.posting || "").trim()) { RZ.dlg.error = "Paste the job posting first."; return rzPaint(); } rzLoadKeywords(); return rzPaint(); }
  if (t("[data-rzadd]") && RZ.dlg) {
    rzKeep();
    const v = document.getElementById("rz-custom").value.trim().slice(0, 50);
    if (v && !RZ.dlg.keywords.some((k) => k.term.toLowerCase() === v.toLowerCase())) RZ.dlg.keywords.push({ term: v, have: false, on: true, custom: true });
    return rzPaint();
  }
  if ((b = t("[data-rzrebuild]"))) { b.disabled = true; return void rzRebuild(b.dataset.rzrebuild).then(() => render()); }
  if ((b = t("[data-rzdefault]"))) return void rzSaveAI({ defaultBase: b.dataset.rzdefault }).then(() => { toast("New tailored copies will start from this resume."); render(); });
  if ((b = t("[data-rzrename]"))) {
    const rid = b.dataset.rzrename, cur = rzBaseName(rid, rzDocs()[rid]), name = (window.prompt("Name for this resume", cur) || "").trim().slice(0, 60);
    if (name && name !== cur) S.db.doc("resumes/" + rid).update({ label: name }).then(() => render()).catch(() => toast("The name was not saved. Try again."));
    return;
  }
  if ((b = t("[data-rzdel]"))) {
    const del = b.dataset.rzdel, onPage = location.hash === "#resume-" + del;
    if (RZ.del !== del) { RZ.del = del; return render(); }
    RZ.del = ""; RZ.dirty = false;
    return void S.db.doc("resumes/" + del).delete().then(() => { toast(rzIsBase(del) ? "Resume deleted" : "Tailored resume deleted"); if (onPage) history.back(); else render(); }).catch(() => toast("It was not deleted. Try again."));
  }
  const id = location.hash.startsWith("#resume-") ? location.hash.slice(8) : "";
  if (!id) return;
  if ((b = t("[data-rzimprove]"))) return rzImprove(b.dataset.rzimprove);
  if ((b = t("[data-rzdrop]"))) { const a = RZ.ai[b.dataset.rzdrop]; if (a) { a.lines = null; a.check = []; } return render(); }
  if ((b = t("[data-rzuse]"))) {
    const k = b.dataset.rzuse, a = RZ.ai[k];
    if (!a || !a.lines) return;
    rzSet(RZ.draft, k === "summary" ? "summary" : `exp.${k.slice(3)}.bullets`, a.lines.join("\n"));
    a.lines = null; a.check = []; a.inst = ""; RZ.dirty = true; rzSaveDraft(); toast("Section updated"); return render();
  }
  if ((b = t("[data-rztab]"))) { RZ.tab = b.dataset.rztab; return render(); }
  if (t("[data-rzshow]")) { RZ.show = !RZ.show; return render(); }
  if (t("[data-rzsavenow]")) return void rzSaveDraft().then(() => toast("Saved. It will be here when you come back."));
  if (t("[data-rzword]")) return void (RZ.dirty ? rzSaveDraft() : Promise.resolve()).then(rzDownloadWord);
  if ((b = t("[data-rznew]"))) {
    const d = RZ.draft, w = b.dataset.rznew;
    if (w === "exp") { d.experience = (d.experience || []).concat([{ company: "", title: "", dates: "", location: "", bullets: [] }]); RZ.sec = "exp" + (d.experience.length - 1); }
    else if (w === "edu") { d.education = (d.education || []).concat([{ school: "", degree: "", dates: "" }]); RZ.sec = "education"; }
    else { d.extra = (d.extra || []).concat([{ heading: "", lines: [] }]); RZ.sec = "extra" + (d.extra.length - 1); }
    RZ.dirty = true; RZ.rm = ""; rzSaveDraft(); return render();
  }
  if ((b = t("[data-rzrm]"))) {
    const key = b.dataset.rzrm;
    if (RZ.rm !== key) { RZ.rm = key; return render(); }
    const [kind, i] = key.split("."), d = RZ.draft, list = kind === "exp" ? "experience" : kind === "edu" ? "education" : "extra";
    d[list] = (d[list] || []).filter((x, n) => n !== Number(i));
    RZ.rm = ""; RZ.ai = {}; if (kind !== "edu") RZ.sec = ""; RZ.dirty = true; rzSaveDraft(); toast("Removed"); return render();
  }
  if ((b = t("[data-rzsec]"))) { RZ.sec = RZ.sec === b.dataset.rzsec ? "" : b.dataset.rzsec; return render(); }
  if ((b = t("[data-rzlay]")) || (b = t("[data-rzmove]")) || (b = t("[data-rzhide]"))) {
    const L = rzLayout(RZ.draft);
    if (b.dataset.rzlay) { const [k, v] = b.dataset.rzlay.split(":"); L[k] = v; }
    else if (b.dataset.rzmove) { const [k, dir] = b.dataset.rzmove.split(":"), i = L.order.indexOf(k), j = i + Number(dir); if (j >= 0 && j < L.order.length) { L.order.splice(i, 1); L.order.splice(j, 0, k); } }
    else { const k = b.dataset.rzhide; L.hidden = L.hidden.includes(k) ? L.hidden.filter((x) => x !== k) : L.hidden.concat(k); }
    RZ.draft.layout = L; RZ.dirty = true; rzSaveDraft(); return render();
  }
  if ((b = t("[data-rzai]"))) {
    const [k, v] = b.dataset.rzai.split(":");
    rzSaveAI(v ? { [k]: v } : { [k]: !rzAI()[k] }); return render();
  }
  if (t("[data-rzagain]")) {
    const d = rzDocs()[id];
    if (!d) return;
    return void rzPost("tailor", { roleId: d.roleId || "", jobId: d.roleId ? "" : d.jobId || "", keywords: d.keywords || [], allKeywords: d.allKeywords || [], instructions: [rzAI().prompt, d.instructions && d.instructions !== rzAI().prompt ? d.instructions : ""].filter(Boolean).join(" ").slice(0, 1000), options: rzAI() }).catch(() => ({ status: 0 })).then((o) => { if (o.status !== 200) toast(rzError(o)); else if (!o.hasPosting) toast("The posting could not be read. Use Pick new keywords and paste it in."); else { RZ.dirty = false; toast("Writing a new copy."); } });
  }
  if (t("[data-rzprint]")) return void (RZ.dirty ? rzSaveDraft() : Promise.resolve()).then(() => {
    const d = RZ.draft, doc = rzDocs()[RZ.draftId] || {}, was = document.title;
    // The browser uses the page title as the PDF's file name and header.
    document.title = [d.name, doc.company && !rzIsBase(RZ.draftId) ? doc.company : "Resume"].filter(Boolean).join(" ");
    const back = () => { document.title = was; removeEventListener("afterprint", back); };
    addEventListener("afterprint", back);
    window.print();
  });
});
addEventListener("hashchange", () => { RZ.del = ""; RZ.ai = {}; RZ.rm = ""; if (RZ.dirty) rzSaveDraft(); });

// Typing on the page itself. The working copy follows each keystroke, and it is saved when the text loses focus.
document.addEventListener("input", (e) => {
  const p = e.target.dataset && e.target.dataset.rzp;
  if (!p || !RZ.draft) return;
  rzSetP(RZ.draft, p, e.target.textContent || "");
  RZ.dirty = true; rzSaved("Unsaved changes"); rzAutosave();
  const right = document.getElementById("rz-right");
  if (right) right.innerHTML = rzRight(RZ.draft);
});
document.addEventListener("focusout", (e) => {
  if (!(e.target.dataset && e.target.dataset.rzp) || !RZ.dirty) return;
  // Wait a moment: if the cursor only moved to another piece of text on the page, keep typing without a redraw.
  setTimeout(() => { const a = document.activeElement; if (a && a.dataset && a.dataset.rzp) return void rzSaveDraft(); rzSaveDraft().then(() => render()); }, 60);
});
document.addEventListener("keydown", (e) => {
  const p = e.target.dataset && e.target.dataset.rzp;
  if (!p || e.key !== "Enter") return;
  e.preventDefault();
  // Enter in a bullet starts a new bullet under it. Anywhere else it just finishes the edit.
  const q = p.split("."), d = RZ.draft, isBullet = (q[0] === "exp" && q[2] === "b") || (q[0] === "extra" && q[2] === "l") || (q[0] === "summary" && String(d.summary || "").includes("\n"));
  if (!isBullet) return e.target.blur();
  rzSetP(d, p, e.target.textContent || "");
  let next;
  if (q[0] === "exp") { d.experience[q[1]].bullets.splice(Number(q[3]) + 1, 0, ""); next = `exp.${q[1]}.b.${Number(q[3]) + 1}`; }
  else if (q[0] === "extra") { d.extra[q[1]].lines.splice(Number(q[3]) + 1, 0, ""); next = `extra.${q[1]}.l.${Number(q[3]) + 1}`; }
  else { const rows = d.summary.split("\n"); rows.splice(Number(q[1]) + 1, 0, " "); d.summary = rows.join("\n"); next = "summary." + (Number(q[1]) + 1); }
  RZ.dirty = true;
  const mid = document.getElementById("rz-mid");
  if (mid) mid.innerHTML = rzPaper(d);
  const el = document.querySelector(`[data-rzp="${next}"]`);
  if (el) el.focus();
});
