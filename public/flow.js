// The daily loop: review what the AI recommends, accept it into the queue, then apply.
// Loaded before app.js and uses its helpers (S, esc, fmt, toast, render, ...) when called.
const RV = { jobs: [], total: 0, fresh: 0, loaded: false, loading: false, busy: false, last: null };
const rvPost = (path, body) => fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json().catch(() => ({})).then((j) => ({ status: r.status, ...j })));
function rvLoad() {
  if (RV.loading) return;
  RV.loading = true;
  fetch("/api/review", { cache: "no-store" }).then((r) => r.json()).catch(() => ({ jobs: [], total: 0 })).then((o) => {
    RV.loading = false; RV.loaded = true;
    RV.jobs = o.jobs || []; RV.total = o.total || 0; RV.fresh = o.fresh || 0;
    if (location.hash === "#dashboard" || location.hash === "" || location.hash === "#home") safeRender();
  });
}
// ---- Have I been turned down here before? ----
// Compares a job with the roles in the tracker marked Rejected: the same company, and whether the title is the
// same or close. Worked out in the browser from the tracker alone. Nothing is sent anywhere.
const HX_STOP = new Set(["of", "the", "and", "for", "a", "an", "in", "to", "at", "with"]);
const HX_LEVEL = new Set(["vice", "president", "head", "director", "senior", "lead", "manager", "chief", "principal", "regional", "global", "area", "associate", "executive", "officer", "general", "staff"]);
const hxCo = (name) => String(name || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").replace(/\b(careers?|jobs|inc|incorporated|llc|ltd|limited|corp|corporation|gmbh|plc|hq)\b/g, " ").trim().replace(/\s+/g, " ");
const hxCoLoose = (name) => { const k = hxCo(name).replace(/\s+(ai|labs?|technologies|technology|software|systems)$/, ""); return k.length >= 4 ? k : hxCo(name); };
const hxWords = (title) => String(title || "").toLowerCase().replace(/\bsvp\b/g, "senior vice president").replace(/\bvp\b/g, "vice president").replace(/\bsr\b\.?/g, "senior").replace(/\bae\b/g, "account executive").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w && !HX_STOP.has(w));
const hxOverlap = (a, b) => { const A = new Set(a), B = new Set(b); if (!A.size || !B.size) return 0; let n = 0; A.forEach((w) => B.has(w) && n++); return n / (A.size + B.size - n); };
// "same", "similar" or "other" for two job titles.
function hxKind(a, b) {
  const x = hxWords(a), y = hxWords(b);
  if (x.length && [...new Set(x)].sort().join(" ") === [...new Set(y)].sort().join(" ")) return "same";
  const fx = x.filter((w) => !HX_LEVEL.has(w)), fy = y.filter((w) => !HX_LEVEL.has(w));
  return hxOverlap(x, y) >= 0.5 || hxOverlap(fx, fy) >= 0.6 ? "similar" : "other";
}
// The rejections on file at this job's company, closest title first. Empty when there are none.
function hxRejections(j) {
  const co = hxCo(j && j.company), loose = hxCoLoose(j && j.company), rank = { same: 0, similar: 1, other: 2 };
  if (!co) return [];
  return (S.roles || []).filter((r) => r.status === "Rejected" && (hxCo(r.company) === co || hxCoLoose(r.company) === loose))
    .map((r) => { const when = (r.activity || []).filter((x) => /reject/i.test(x.text || "")).map((x) => String(x.at || "").slice(0, 10)).sort().pop() || ""; return { id: r.id, role: r.role, company: r.company, kind: hxKind(j.title, r.role), when }; })
    .sort((a, b) => rank[a.kind] - rank[b.kind] || String(b.when).localeCompare(String(a.when)));
}
// The notice shown on a role in Today's picks and in the Jobs detail pane.
function hxNote(j) {
  const list = hxRejections(j);
  if (!list.length) return "";
  const r = list[0], on = r.when ? " on " + fmt(r.when) : "", link = (x) => `<a href="#role-${esc(x.id)}">${esc(x.role)}</a>`;
  const lead = r.kind === "same" ? `You were already rejected for this role at ${esc(r.company)}${on}.` : r.kind === "similar" ? `You were rejected for a similar role at ${esc(r.company)}${on}: ${link(r)}.` : `You were rejected at ${esc(r.company)} before${on}, for a different role: ${link(r)}.`;
  const rest = list.slice(1);
  return `<div class="hx-note${r.kind === "other" ? "" : " strong"}"><b>${r.kind === "same" ? "Rejected for this role" : r.kind === "similar" ? "Rejected for a similar role" : "Rejected here before"}</b><span>${lead}${r.kind === "same" ? ` ${link(r).replace(esc(r.role) + "</a>", "See it</a>")}` : ""}${rest.length ? ` Also: ${rest.slice(0, 3).map((x) => link(x) + (x.when ? " (" + fmt(x.when) + ")" : "")).join(", ")}${rest.length > 3 ? " and " + (rest.length - 3) + " more" : ""}.` : ""}</span></div>`;
}
// The short flag for a row in the Jobs list.
function hxFlag(j) {
  const r = hxRejections(j)[0];
  return r ? `<span class="hx-flag">${r.kind === "same" ? "Rejected for this role" : r.kind === "similar" ? "Rejected for a similar role" : "Rejected here before"}</span>` : "";
}

// Home: one recommended role at a time, best fit first.
function reviewCard() {
  if (!RV.loaded) { rvLoad(); return ""; }
  const j = RV.jobs[0], auto = ((S.resumeAI || {}).auto !== false) && typeof rzMaster === "function" && rzMaster();
  const undo = RV.last ? `<button class="link-btn" data-rv="undo">Undo: ${esc(RV.last.label)}</button>` : "";
  if (!j) return RV.last ? `<div class="card"><div class="card-h"><h2>Today's picks</h2>${undo}</div><div class="card-b"><div class="muted">You are all caught up. New recommended roles show here after each daily scan.</div></div></div>` : "";
  const u = safeUrl(j.url), tags = [j.location, j.workplace, j.comp || "No salary listed", j.level ? (j.level === "Head" ? "Head of" : j.level === "Individual" ? "Individual role" : j.level + " level") : "", j.industry && j.industry !== "Other" ? j.industry : "", typeof jobDaysAgo === "function" ? jobDaysAgo(j.posted) : ""].filter(Boolean);
  return `<div class="card rv"><div class="card-h"><h2>Today's picks</h2><span class="small muted" style="margin-right:auto;margin-left:10px">${RV.total} recommended role${RV.total === 1 ? "" : "s"} to review${RV.fresh ? ` · ${RV.fresh} new since yesterday` : ""}, best fit first</span>${undo}</div>
    <div class="card-b"><div class="rv-top"><div class="kco">${typeof jobAva === "function" ? jobAva(j) : ""}<div style="min-width:0"><div class="rv-title">${esc(j.title)}</div><div class="muted">${esc(j.company)}</div></div></div>
      <div class="rv-acts"><button class="btn primary" data-rv="accept"${RV.busy ? " disabled" : ""}>Accept and add to queue</button><button class="btn" data-rv="skip"${RV.busy ? " disabled" : ""}>Skip for now</button><button class="btn" data-rv="no"${RV.busy ? " disabled" : ""}>Not for me</button></div></div>
      <div class="kmeta">${tags.map((t) => `<span class="pilltag">${esc(t)}</span>`).join("")}</div>
      ${hxNote(j)}
      ${typeof jobFit === "function" ? jobFit(j) : ""}
      ${j.descr ? `<div class="small muted rv-descr">${esc(j.descr)}</div>` : ""}
      <div class="rv-foot"><span class="small muted">${auto ? "Accepting starts a tailored resume for this role straight away." : "Accepting adds it to your queue."} Keys: A accept, S skip, N not for me.</span><span>${u ? `<a href="${esc(u)}" target="_blank" rel="noopener">Read the full posting ↗</a>` : ""}</span></div>
    </div></div>`;
}
function rvAct(kind) {
  const j = RV.jobs[0];
  if (!j || RV.busy) return;
  RV.busy = true; render();
  const call = kind === "accept" ? rvPost("/api/jobs/track", { id: j.id }) : kind === "no" ? rvPost("/api/jobs/dismiss", { id: j.id }) : rvPost("/api/review/skip", { id: j.id });
  call.catch(() => ({ status: 0 })).then((o) => {
    RV.busy = false;
    if (o.status !== 200) { toast("That did not save. Try again."); return render(); }
    RV.last = { kind, id: j.id, roleId: o.roleId || "", label: (kind === "accept" ? "added " : kind === "no" ? "hid " : "skipped ") + j.company };
    RV.jobs.shift(); RV.total = Math.max(0, RV.total - 1);
    toast(kind === "accept" ? (o.tailoring ? "Added to your queue. Writing a tailored resume now." : "Added to your queue.") : kind === "no" ? "Hidden. You will not see this role again." : "Skipped. It stays in Jobs.");
    if (RV.jobs.length < 3 && RV.total > RV.jobs.length) rvLoad();
    render();
  });
}
function rvUndo() {
  const l = RV.last;
  if (!l) return;
  RV.last = null;
  const done = () => { rvLoad(); toast("Undone"); };
  if (l.kind === "no") return void rvPost("/api/jobs/dismiss", { id: l.id, undo: true }).then(done, done);
  if (l.kind === "skip") return void rvPost("/api/review/skip", { id: l.id, undo: true }).then(done, done);
  // Undoing an accept removes the role from the queue again, and puts the job back in the review.
  if (l.roleId) S.db.doc("roles/" + l.roleId).delete().then(() => rvPost("/api/jobs/dismiss", { id: l.id, undo: true })).then(done, done);
}

// ---- Apply kit on a role page: resume, the application page, your standard answers, mark applied ----
const AK = { edit: false };
const ZI = { busy: "" };
// Settings card for the contact platform: ZoomInfo, Apollo, or none.
const ctPost = (body) => rvPost("/api/contacts/settings", body).then((o) => { if (o.status === 200) S.contacts = o; else toast("That was not saved. Try again."); render(); });
function vZoomSettings() {
  const c = S.contacts || {}, opts = c.options || [], ready = opts.filter((o) => o.configured), pick = c.provider === "none" ? "none" : c.active || "";
  const choice = ready.length > 1 || c.provider === "none" ? `<label class="f">Which one to use<select class="input" data-ctprovider>${ready.map((o) => `<option value="${esc(o.id)}"${pick === o.id ? " selected" : ""}>${esc(o.name)}</option>`).join("")}<option value="none"${pick === "none" ? " selected" : ""}>None. I will add contacts myself</option></select></label>` : "";
  return `<div class="card"><div class="card-h"><h2>Contact platform</h2><span class="small muted">Finds the people to reach for each role</span></div><div class="card-b">
    ${c.configured ? `<div><b>${esc(c.name)} is connected</b> <span class="muted">· ${c.used ? c.used + " contact record" + (c.used === 1 ? "" : "s") + " fetched so far" : "no lookups yet"}${c.lastRun ? " · last used " + fmt(String(c.lastRun)) : ""}</span></div>`
    : `<div class="muted">${pick === "none" && ready.length ? "Switched off. Contacts are added by hand and through the LinkedIn search links on each role." : "None connected. The app works without one: contacts are added by hand and through the LinkedIn search links on each role."}</div>`}
    ${choice}
    ${c.configured ? `<button type="button" class="rz-toggle" data-ziauto aria-pressed="${c.auto !== false}"><span><b>Look up contacts when I add a role to my queue</b><span class="small muted">Finds a recruiter, a hiring leader and a founder or CEO where it can, up to ${c.perRole || 3} people a role.</span></span><i></i></button>
      <label class="f">Titles that mark a hiring leader in your field<input class="input" data-ctleader value="${esc((c.leaderShown || c.leader || []).join(", "))}" placeholder="sales, revenue, chief revenue officer"><span class="small muted fhint">Separate with commas. These are the people a role like yours reports to.</span></label>` : ""}
    ${c.error ? `<div class="rz-note warn">${esc(c.error)}</div>` : ""}
    <div class="small muted">${opts.map((o) => `${esc(o.name)}: ${o.configured ? "keys set" : "no keys"}`).join(" · ")}. Keys are set outside the app and never shown here. Only the company's name or website and job-title words are sent. Searching is free. Fetching a person's email uses that platform's credits, one for each new person.</div>
  </div></div>`;
}
const AK_FIELDS = [["linkedin", "LinkedIn profile"], ["phone", "Phone"], ["email", "Email"], ["city", "City"], ["authorized", "Authorized to work in the US?"], ["sponsorship", "Need visa sponsorship?"], ["salary", "Salary expectations"], ["start", "Earliest start date"], ["heard", "How did you hear about us?"], ["website", "Website or portfolio"]];
// Standard answers: what you saved, or what your resume's contact line gives.
function akAnswers() {
  const a = Object.assign({}, S.apply || {}), c = (((S.resumes || {}).master || {}).contact || []).map(String);
  const pick = (re) => c.find((x) => re.test(x)) || "";
  if (!a.linkedin) a.linkedin = pick(/linkedin\.com/i);
  if (!a.email) a.email = pick(/^[^@\s]+@[^@\s]+$/);
  if (!a.phone) a.phone = pick(/\d{3}[^\d]*\d{3}[^\d]*\d{4}/);
  if (!a.city) a.city = c.find((x) => /^[A-Za-z .'-]+,\s*[A-Z]{2}$/.test(x.trim())) || "";
  return a;
}
function applyKit(r) {
  const post = typeof roleListing === "function" ? roleListing(r) : safeUrl(r.postingUrl), have = typeof rzFor === "function" ? rzFor({ roleId: r.id }) : null, d = have && have[1];
  const ready = d && Array.isArray(d.experience) && d.experience.length && d.status !== "working", open = ["Needs review", "Approved"].includes(r.status), a = akAnswers();
  if (!open && r.status !== "Applied") return "";
  const step = (n, title, body) => `<div class="ak-step"><span class="ak-n">${n}</span><div class="ak-body"><b>${title}</b>${body}</div></div>`;
  const rows = AK_FIELDS.filter(([k]) => AK.edit || a[k]);
  return `<div class="card"><div class="card-h"><h2>Apply</h2><span class="small muted">${r.status === "Applied" ? "Applied " + (fmt(r.appliedOn) || "") : "You submit it yourself. This gets everything ready."}</span></div><div class="card-b ak">
    ${step(1, "Your resume", !d ? `<div class="small muted">No tailored resume yet. Use Tailor my resume above, or apply with your main resume.</div>` : d.status === "working" ? `<div class="small muted">Being written now. It will be ready in a minute or two.</div>` : !ready ? `<div class="small muted">${esc(d.error || "It did not finish. Use Tailor again above.")}</div>` : `<div class="actions"><button class="btn" data-akword="${esc(have[0])}">Download Word</button><a class="btn" href="#resume-${esc(have[0])}">Open to save as PDF</a></div>${(d.check || []).length || (d.offResume || []).length ? `<div class="small warn-text">It has figures to check first. Open it before you send it.</div>` : ""}`)}
    ${step(2, "The application", post ? `<div class="actions"><a class="btn primary" href="${esc(post)}" target="_blank" rel="noopener">Open the application ↗</a></div>` : `<div class="small muted">No job listing is linked to this role. Paste its link under Details.</div>`)}
    ${step(3, "Your standard answers", `${rows.length ? `<div class="ak-rows">${rows.map(([k, l]) => (AK.edit ? `<label class="f">${l}<input class="input" data-akf="${k}" value="${esc(a[k] || "")}"></label>` : `<div class="ak-row"><span class="small muted">${l}</span><span class="ak-val">${esc(a[k])}</span><button class="link-btn" data-akcopy="${esc(a[k])}">Copy</button></div>`)).join("")}</div>` : `<div class="small muted">Save the answers you get asked on every form, then copy them with one click.</div>`}
      <div class="actions"><button class="link-btn" data-akedit>${AK.edit ? "Done" : rows.length ? "Edit my answers" : "Add my answers"}</button></div>`)}
    ${open ? step(4, "When you have submitted it", `<div class="actions"><button class="btn" data-akdone="${esc(r.id)}">Mark as applied</button></div><div class="small muted">Sets today as the applied date. Gmail also does this when the confirmation email arrives.</div>`) : ""}
  </div></div>`;
}
// Ready-made LinkedIn searches for the people worth reaching at this company.
function contactFinder(r) {
  const li = (words) => "https://www.linkedin.com/search/results/people/?keywords=" + encodeURIComponent(r.company + " " + words);
  const link = (label, words) => `<a class="pilltag" href="${esc(li(words))}" target="_blank" rel="noopener">${label} ↗</a>`;
  const z = S.contacts || {};
  return `${z.configured ? `<div class="ak-find"><button class="btn" data-zifind="${esc(r.id)}"${ZI.busy === r.id ? " disabled" : ""}>${ZI.busy === r.id ? `Searching ${esc(z.name)}…` : `Find contacts with ${esc(z.name)}`}</button><span class="small muted">Adds up to ${z.perRole || 3} people. Each new email uses one ${esc(z.name)} credit.</span></div>` : ""}<div class="ak-find"><span class="small muted">Find people on LinkedIn:</span>${link("Recruiters", "recruiter OR talent acquisition")}${link("Sales leaders", "CRO OR VP Sales OR Head of Sales")}${link("Founders and CEO", "founder OR CEO")}</div>`;
}

document.addEventListener("click", (e) => {
  const t = (sel) => e.target.closest && e.target.closest(sel);
  let b;
  if (t("[data-ziauto]")) return void ctPost({ auto: (S.contacts || {}).auto === false });
  if ((b = t("[data-zifind]"))) {
    const id = b.dataset.zifind;
    ZI.busy = id; render();
    return void rvPost("/api/roles/contacts", { id }).catch(() => ({ status: 0 })).then((o) => {
      ZI.busy = "";
      const pn = o.name || (S.contacts || {}).name || "The contact platform";
      toast(o.status === 200 ? (o.added ? `Added ${o.added} contact${o.added === 1 ? "" : "s"} from ${pn}.` : o.found ? `${pn} found people, but they were already on this role.` : `${pn} found no one for this company.`) : o.message || (o.code === "busy" ? "A lookup for this role is already running." : "No contact platform is set up yet."));
      render();
    });
  }
  if ((b = t("[data-rv]"))) return b.dataset.rv === "undo" ? rvUndo() : rvAct(b.dataset.rv);
  if (t("[data-akedit]")) { AK.edit = !AK.edit; return render(); }
  if ((b = t("[data-akcopy]"))) return void (navigator.clipboard ? navigator.clipboard.writeText(b.dataset.akcopy).then(() => toast("Copied"), () => toast("Could not copy. Select the text and copy it by hand.")) : toast("Could not copy. Select the text and copy it by hand."));
  if ((b = t("[data-akdone]"))) { const r = S.roles.find((x) => x.id === b.dataset.akdone); if (r && typeof moveStage === "function") { moveStage(r, "Applied"); toast("Marked as applied."); } return; }
  if ((b = t("[data-akword]"))) {
    const d = (S.resumes || {})[b.dataset.akword];
    if (!d || typeof rzWord !== "function") return;
    const name = [d.name, d.company || "Resume"].filter(Boolean).join(" ").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "Resume";
    const url = URL.createObjectURL(new Blob(["﻿" + rzWord(d)], { type: "application/msword" })), a = document.createElement("a");
    a.href = url; a.download = name + ".doc"; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return toast("Word document downloaded.");
  }
});
document.addEventListener("change", (e) => {
  const k = e.target.dataset && e.target.dataset.akf;
  if (!k) return;
  S.apply = Object.assign({}, S.apply || {}, { [k]: e.target.value.trim() });
  S.db.doc("settings/apply").set(S.apply).catch(() => toast("That was not saved. Try again."));
});
// A, S and N on Home, when you are not typing.
document.addEventListener("keydown", (e) => {
  if (!(location.hash === "#dashboard" || location.hash === "" || location.hash === "#home") || e.metaKey || e.ctrlKey || e.altKey || !RV.jobs.length) return;
  const a = document.activeElement;
  if ((a && (["INPUT", "TEXTAREA", "SELECT"].includes(a.tagName) || a.isContentEditable)) || document.querySelector("dialog[open]")) return;
  const k = e.key.toLowerCase(), act = k === "a" ? "accept" : k === "s" ? "skip" : k === "n" ? "no" : "";
  if (act) { e.preventDefault(); rvAct(act); }
});

document.addEventListener("change", (e) => {
  const d = e.target.dataset || {};
  if (d.ctprovider != null) return void ctPost({ provider: e.target.value });
  if (d.ctleader != null) return void ctPost({ leader: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) });
});
