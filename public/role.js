// The top of a role page: links to the company's website and the job listing,
// and a short snapshot of the company and the role.
// Loaded before app.js and uses its helpers (S, esc, fmt, safeUrl, slug, ...) when called.
const RS = { busy: {}, tried: {} };

function roleSite(r) {
  const sl = slug(r.company), d = (S.dir || []).find((c) => c && slug(c.name) === sl);
  return safeUrl((S.cos[sl] || {}).website) || safeUrl((r.snapshot || {}).site) || safeUrl(d && d.homepage);
}
function roleListing(r) {
  return safeUrl(r.postingUrl) || safeUrl((r.snapshot || {}).listing);
}
// Buttons in the role page header.
function roleLinks(r) {
  const site = roleSite(r), post = roleListing(r);
  return (site ? `<a class="btn" href="${esc(site)}" target="_blank" rel="noopener">Company website ↗</a>` : "") + (post ? `<a class="btn primary" href="${esc(post)}" target="_blank" rel="noopener">Job listing ↗</a>` : "");
}
function roleSnapLoad(id) {
  RS.tried[id] = true; RS.busy[id] = true;
  fetch("/api/roles/snapshot", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) })
    .catch(() => null)
    .then(() => { delete RS.busy[id]; if (typeof safeRender === "function") safeRender(); });
}
function roleSnapshot(r) {
  const sn = r.snapshot;
  // Build it the first time the page is opened.
  if (!sn && !RS.tried[r.id]) roleSnapLoad(r.id);
  const sl = slug(r.company), d = (S.dir || []).find((c) => c && slug(c.name) === sl) || {}, s = sn || {};
  const site = roleSite(r), post = roleListing(r), busy = RS.busy[r.id];
  const coTags = [s.industry && s.industry !== "Other" ? s.industry : d.category, d.stage && d.stage !== "Unknown" ? d.stage : "", d.hq ? "Based in " + d.hq : "", s.openRoles ? Number(s.openRoles).toLocaleString() + " open role" + (s.openRoles === 1 ? "" : "s") : ""].filter(Boolean);
  const roleTags = [r.location, s.workplace, r.comp || "", s.level ? (s.level === "Head" ? "Head of" : s.level === "Individual" ? "Individual role" : s.level + " level") : "", s.posted ? "Posted " + fmt(s.posted) : "", s.closed ? "No longer listed" : ""].filter(Boolean);
  const tag = (t) => `<span class="pilltag">${esc(t)}</span>`;
  const wait = `<p class="muted">Putting the snapshot together…</p>`;
  return `<div class="card snap"><div class="card-h"><h2>Snapshot</h2><button class="link-btn" data-snap="${esc(r.id)}"${busy ? " disabled" : ""}>${busy ? "Updating…" : "Refresh"}</button></div><div class="card-b">
    <div class="snapgrid">
      <div class="snapcol"><span class="eyebrow">The company</span>
        ${s.company ? `<p>${esc(s.company)}</p>` : busy ? wait : `<p class="muted">${d.category ? esc(d.name + " sells " + d.category.toLowerCase() + ".") : "No description of this company is on file yet."}</p>`}
        ${coTags.length ? `<div class="kmeta">${coTags.map(tag).join("")}</div>` : ""}
        ${site ? "" : `<div class="snaplinks"><a href="#co-${sl}">Add the company's website</a></div>`}
      </div>
      <div class="snapcol"><span class="eyebrow">The role</span>
        ${(s.role || []).length ? `<ul>${s.role.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : busy ? wait : `<p class="muted">${post ? "No summary of this role yet. Open the job listing to read it, or try Refresh." : "No job listing is linked to this role yet. Paste its link under Details."}</p>`}
        ${roleTags.length ? `<div class="kmeta">${roleTags.map(tag).join("")}</div>` : ""}
        ${s.fit != null ? `<div class="jd-fit${s.fit >= 75 ? " good" : ""}"><div><b>AI fit ${s.fit}</b>${s.fit >= 75 ? ` <span class="tag rec">Recommended</span>` : ""}</div><div class="small">${esc(s.fitReason || "")}</div></div>` : ""}
      </div>
    </div>
    ${sn ? `<div class="small muted">${s.ai ? "The two write-ups were written by AI from the job posting and the company's website" : "Facts on file"}${s.at ? ", " + fmt(String(s.at)) : ""}.${s.ai ? " Check anything important against the source." : ""} ${esc(s.error || "")}</div>` : ""}
  </div></div>`;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-snap]");
  if (b) roleSnapLoad(b.dataset.snap);
});

// Outreach: drafts for LinkedIn and email. The app never sends anything.
// The card folds away. Whether it is open is remembered on this device.
const RO = { open: false };
try { RO.open = localStorage.getItem("jst-outreach") === "1"; } catch (e) {}
function roleOutreach(r) {
  const id = r.id, o = r.outreach || {}, cs = (r.contacts || []).filter((c) => c && c.name), m = ui.msg[id], busy = ui.busy[id] || "", g = ui.gen[id] || {};
  const val = (c) => c.email || "name:" + c.name, toSel = cs.some((c) => val(c) === o.to) ? o.to : cs[0] ? val(cs[0]) : "";
  const c = cs.find((x) => val(x) === toSel), first = c ? c.name.split(" ")[0] : "";
  const li = c ? safeUrl(c.linkedin) || "https://www.linkedin.com/search/results/people/?keywords=" + encodeURIComponent(c.name + " " + r.company) : "";
  const at = `data-role="${esc(id)}"`, n = (o.linkedin || "").length;
  const ai = (only, has) => `<button class="btn" data-act="gen" data-only="${only}" ${at}${busy ? " disabled" : ""}>${busy === "gen" + only ? "Writing…" : has ? "✦ Rewrite with AI" : "✦ Write with AI"}</button>`;
  const have = [o.linkedin ? "note" : "", o.message ? "message" : "", o.body ? "email" : ""].filter(Boolean);
  const head = `<button type="button" class="card-h card-fold" data-rofold aria-expanded="${RO.open}"><h2>Outreach</h2><span class="small muted">${r.outreachOn ? "Sent " + fmt(r.outreachOn) : have.length ? "Drafted: " + have.join(", ") : "Drafts only. You send them yourself."}</span><span class="fold-mark">${RO.open ? "−" : "+"}</span></button>`;
  if (!RO.open) return `<div class="card">${head}</div>`;
  return `<div class="card">${head}<div class="card-b">
    <div class="formgrid"><label class="f">Who to reach<select class="input" id="o-to" ${at} data-f="outreach.to">${cs.map((x) => `<option value="${esc(val(x))}"${val(x) === toSel ? " selected" : ""}>${esc(x.name)}${x.title ? ", " + esc(x.title) : ""}</option>`).join("") || `<option value="">Add a contact under Contacts first</option>`}</select></label>
      <label class="f">Type of note<select class="input" id="o-kind">${EMAIL_KINDS.map((k) => `<option${k === (g.kind || EMAIL_KINDS[0]) ? " selected" : ""}>${k}</option>`).join("")}</select></label></div>
    <label class="f">Your instructions (optional)<input class="input" id="o-prompt" value="${esc(g.prompt || "")}" placeholder="Mention the roadshow, keep it to three lines"></label>
    <div class="actions"><button class="btn primary" data-act="gen" ${at}${busy ? " disabled" : ""}>${busy === "gen" ? "Writing…" : "✦ Write all three with AI"}</button><span class="small muted">Written only from your resume, LinkedIn profile and extra facts. Or write one section at a time below.</span></div>
    ${m ? `<div class="status${m.err ? " err" : ""}">${esc(m.text)}</div>` : ""}
    <div class="ostep"><div class="ostep-h"><b>1. LinkedIn connection note</b><span class="small muted">${n} of 300 characters</span></div>
      <textarea class="input" id="o-li" rows="3" maxlength="300" ${at} data-f="outreach.linkedin" placeholder="A short note to send with a connection request.">${esc(o.linkedin || "")}</textarea>
      <div class="actions">${ai("linkedin", o.linkedin)}<button class="btn" data-act="copy-li" ${at}>Copy note</button>${li ? `<a class="btn" href="${esc(li)}" target="_blank" rel="noopener">${safeUrl(c.linkedin) ? "Open" : "Find"} ${esc(first)} on LinkedIn ↗</a>` : ""}</div></div>
    <div class="ostep"><div class="ostep-h"><b>2. LinkedIn message</b><span class="small muted">For after you connect, or as an InMail</span></div>
      <textarea class="input" id="o-msg" rows="5" ${at} data-f="outreach.message" placeholder="A slightly longer message.">${esc(o.message || "")}</textarea>
      <div class="actions">${ai("message", o.message)}<button class="btn" data-act="copy-msg" ${at}>Copy message</button></div></div>
    <div class="ostep"><div class="ostep-h"><b>3. Email</b><span class="small muted">${c && c.email ? esc(c.email) : c ? "No email address on file for " + esc(first) : ""}</span></div>
      <label class="f">Subject<input class="input" id="o-subject" value="${esc(o.subject || "")}" ${at} data-f="outreach.subject"></label>
      <textarea class="input" id="o-body" rows="8" ${at} data-f="outreach.body" placeholder="Write the email here, or use Write with AI." aria-label="Email">${esc(o.body || "")}</textarea>
      <div class="actions">${ai("email", o.body)}${c && c.email ? `<button class="btn" data-act="copy-addr" data-v="${esc(c.email)}" ${at}>Copy address</button>` : ""}<button class="btn" data-act="copy-subject" ${at}>Copy subject</button><button class="btn" data-act="copy-email" ${at}>Copy email</button>${(S.gmail || {}).connected && c && c.email ? `<button class="btn primary" data-gmdraft="${esc(id)}">Save to Gmail drafts</button>` : ""}</div></div>
    <div class="actions"><button class="btn" data-act="sent" ${at}>Mark outreach sent</button><span class="small muted">Sets a follow-up reminder for a week later.</span></div>
  </div></div>`;
}
document.addEventListener("click", (e) => {
  if (!(e.target.closest && e.target.closest("[data-rofold]"))) return;
  RO.open = !RO.open;
  try { localStorage.setItem("jst-outreach", RO.open ? "1" : "0"); } catch (x) {}
  render();
});

// Previous and Next on a role page: step through the roles in the same stage, in the Pipeline's order.
// The list is fixed when you start, so moving a role to Applied does not lose your place.
const RN = { ids: [], stage: "" };
function roleNav(r) {
  RN.ids = RN.ids.filter((id) => S.roles.some((x) => x.id === id));
  // A new run starts from the role you opened: its stage, in the Pipeline's order.
  if (!RN.ids.includes(r.id)) {
    RN.stage = r.status;
    RN.ids = S.roles.filter((x) => x.status === r.status).sort(typeof roleCompare === "function" ? roleCompare(D.psort) : () => 0).map((x) => x.id);
  }
  // Previous and Next only ever land on roles that are in that stage right now. A role you have
  // just moved on (say, to Applied) keeps its place in the order, so Next carries on from it.
  const inStage = (id) => (S.roles.find((x) => x.id === id) || {}).status === RN.stage;
  const at = RN.ids.indexOf(r.id), live = RN.ids.filter(inStage);
  let prev = "", next = "";
  for (let i = at - 1; i >= 0; i--) if (inStage(RN.ids[i])) { prev = RN.ids[i]; break; }
  for (let i = at + 1; i < RN.ids.length; i++) if (inStage(RN.ids[i])) { next = RN.ids[i]; break; }
  if (!prev && !next) return "";
  const name = RN.stage === "Approved" ? "In queue" : RN.stage, here = live.indexOf(r.id);
  const label = here >= 0 ? `${here + 1} of ${live.length} · ${esc(name)}` : `Moved to ${esc(r.status === "Approved" ? "In queue" : r.status)} · ${live.length} left in ${esc(name)}`;
  const btn = (id, text, key) => (id ? `<a class="btn" href="#role-${esc(id)}" data-rolenav="${key}">${text}</a>` : `<span class="btn disabled" aria-disabled="true">${text}</span>`);
  return `<div class="rolenav"><span class="small muted">${label}</span>${btn(prev, "‹ Previous", "prev")}${btn(next, "Next ›", "next")}</div>`;
}
// Left and right arrow keys do the same, when you are not typing.
document.addEventListener("keydown", (e) => {
  if (!location.hash.startsWith("#role-") || e.metaKey || e.ctrlKey || e.altKey) return;
  const a = document.activeElement, typing = a && (["INPUT", "TEXTAREA", "SELECT"].includes(a.tagName) || a.isContentEditable);
  if (typing || document.querySelector("dialog[open]")) return;
  const el = e.key === "ArrowRight" ? document.querySelector('[data-rolenav="next"]') : e.key === "ArrowLeft" ? document.querySelector('[data-rolenav="prev"]') : null;
  if (el) { e.preventDefault(); location.hash = el.getAttribute("href"); }
});
// Leaving the role pages ends the run, so the next role you open starts a fresh list.
addEventListener("hashchange", () => { if (!location.hash.startsWith("#role-") && !location.hash.startsWith("#resume-")) RN.ids = []; });
