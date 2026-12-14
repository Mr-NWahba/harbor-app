// Gmail: the Settings card, the "Inbox updates" list on Home, and saving a draft to Gmail.
// Loaded before app.js and uses its helpers (S, esc, fmt, toast, render, ...) when called.
const GM = { busy: "", pick: {} };
const gmDoc = () => S.gmail || {};
const gmPost = (path, body) => fetch("/api/gmail/" + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) }).then((r) => r.json().catch(() => ({})).then((j) => ({ status: r.status, ...j })));
const GM_LABEL = { rejection: "Rejection", application_received: "Application received", interview_request: "Interview request", offer: "Offer", recruiter_reply: "Reply" };
const GM_COLOR = { rejection: "--warn", application_received: "--s-applied", interview_request: "--s-interview", offer: "--s-offer", recruiter_reply: "--s-review" };

function vGmailSettings() {
  const g = gmDoc();
  return `<div class="card"><div class="card-h"><h2>Gmail</h2><span class="small muted">Keeps the tracker in step with your inbox</span></div><div class="card-b">
    ${!g.configured ? `<div class="muted">Gmail is not set up yet. It needs a one-time setup with Google first.</div>`
    : g.connected ? `<div><b>Connected to ${esc(g.email || "Gmail")}</b> <span class="muted">· ${g.running ? "checking now…" : g.lastScan ? "last checked " + fmt(String(g.lastScan)) + (g.lastFound ? `, ${g.lastFound} update${g.lastFound === 1 ? "" : "s"} found` : ", nothing new") : "first check starting"}</span></div>
      ${g.ai ? "" : `<div class="rz-note warn">AI is not switched on, so emails cannot be read yet. Set the Anthropic API key first.</div>`}
      <div class="actions"><button class="btn" data-gm="scan"${g.running ? " disabled" : ""}>${g.running ? "Checking…" : "Check now"}</button><button class="btn" data-gm="disconnect">${GM.busy === "confirm" ? "Confirm disconnect" : "Disconnect"}</button></div>`
    : `<div>Connect your personal Gmail so rejections, interview requests and application confirmations update the tracker by themselves.</div><div class="actions"><a class="btn primary" href="/api/gmail/connect">Connect Gmail</a></div>`}
    ${g.error ? `<div class="rz-note warn">${esc(g.error)}</div>` : ""}
    <div class="small muted">Checked every three hours. Only emails that look job-related are read, and their text goes to the Anthropic API to work out what they mean. The app can read mail and save drafts. It never sends, deletes or changes an email. Only a personal @gmail.com address can be connected.</div>
  </div></div>`;
}

// Home: what Gmail changed, and what is waiting for an OK.
// Emails about the same role from the same sender are shown as one row, so they are approved once.
function gmGroups(items) {
  const addr = (i) => ((String(i.from || "").match(/<([^<>\s]+)>/) || [])[1] || String(i.from || "")).toLowerCase();
  const sl = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const buckets = new Map();
  for (const i of items) {
    const k = i.roleId ? "r:" + i.roleId : "c:" + sl(i.company) + "|" + addr(i);
    (buckets.get(k) || buckets.set(k, []).get(k)).push(i);
  }
  const out = [];
  for (const list of buckets.values()) {
    if (list[0].roleId) { out.push(list); continue; }
    // Same company and sender: split by the title named, and let emails that name no title join the first group.
    const byTitle = new Map(), bare = [];
    list.forEach((i) => (i.title ? (byTitle.get(sl(i.title)) || byTitle.set(sl(i.title), []).get(sl(i.title))).push(i) : bare.push(i)));
    const groups = [...byTitle.values()];
    if (groups.length) groups[0].push(...bare); else groups.push(bare);
    out.push(...groups);
  }
  // Newest email first inside a group, and groups ordered by their newest email.
  out.forEach((g) => g.sort((a, b) => String(b.emailDate || "").localeCompare(String(a.emailDate || "")) || String(b.at || "").localeCompare(String(a.at || ""))));
  return out.sort((a, b) => String(b[0].at || "").localeCompare(String(a[0].at || "")));
}
// Home: what Gmail changed, and what is waiting for an OK.
function inboxCard() {
  const all = Object.entries(S.inbox || {}).map(([id, d]) => ({ id, ...d }));
  const week = new Date(Date.now() - 7 * 86400000).toISOString();
  const pending = gmGroups(all.filter((i) => i.state === "pending")), done = gmGroups(all.filter((i) => i.state === "applied" && String(i.at) > week)), recent = done.slice(0, GM.all ? 60 : 5);
  if (!pending.length && !recent.length) return "";
  const what = (i) => {
    const parts = [i.created ? "Added to the tracker in " + esc(i.createdIn || ((i.filled || []).join(" ").match(/New role added in (\w[\w ]*)/) || [])[1] || "Applied") : i.change && i.change.status ? `Moved from ${esc(i.before && i.before.status === "Approved" ? "In queue" : (i.before && i.before.status) || "")} to ${esc(i.change.status)}` : ""].concat((i.filled || []).filter((x) => !x.startsWith("New role added")).map(esc)).filter(Boolean);
    return parts.length ? parts.join(" · ") : i.change && i.change.appliedOn ? "Applied date set" : "Noted on the role";
  };
  // For emails with no clear match: a button opens a searchable list of roles (gmPickOpen).
  const tag = (i) => `<span class="tag" style="--c:var(${GM_COLOR[i.type] || "--s-review"})">${GM_LABEL[i.type] || "Email"}</span>`;
  const line = (i, isPending) => `<div class="gm-mail">${tag(i)}<span>${esc(i.summary || i.subject || "")}</span><span class="small muted">${isPending ? "" : what(i) + " · "}${fmt(i.emailDate)} · <a href="${esc(safeUrl(i.link) || "#")}" target="_blank" rel="noopener">Open email ↗</a></span></div>`;
  const row = (g, isPending) => {
    const i = g[0], ids = g.map((x) => x.id).join(","), titled = g.find((x) => x.title) || i, many = g.length > 1;
    const types = [...new Set(g.map((x) => x.type))];
    return `<div class="gm-row"><div class="gm-main"><div>${types.map((t) => tag({ type: t })).join(" ")} ${i.roleId ? `<a href="#role-${esc(i.roleId)}"><b>${esc(i.company || "")}</b> · ${esc(titled.title || "")}</a>` : `<b>${esc(i.company || "Unknown company")}</b>${titled.title ? " · " + esc(titled.title) : ""}`}${many ? ` <span class="gm-count">${g.length} emails</span>` : ""}</div>
      ${many ? `<details class="gm-more"><summary>${esc(i.summary || i.subject || "")} <span class="muted">· show all ${g.length}</span></summary>${g.map((x) => line(x, isPending)).join("")}</details>` : `<div class="small">${esc(i.summary || i.subject || "")}</div>`}
      <div class="small muted">${isPending ? esc(i.note || (i.roleId ? "Not sure enough to change it without you." : "No tracked role clearly matches.")) : many ? [...new Set(g.map(what))].slice(0, 3).join(" · ") : what(i)}${many ? "" : ` · ${fmt(i.emailDate)} · <a href="${esc(safeUrl(i.link) || "#")}" target="_blank" rel="noopener">Open email ↗</a>`}</div></div>
    <div class="gm-acts">${isPending ? `${i.roleId ? `<button class="btn" data-gmact="apply" data-id="${esc(i.id)}" data-ids="${esc(ids)}">${many ? "Accept all " + g.length : "Accept"}</button>` : `<button class="btn primary" data-gmchoose="${esc(i.id)}" data-ids="${esc(ids)}">Choose the role</button>`}${!i.roleId && i.company ? `<button class="btn" data-gmact="new" data-id="${esc(i.id)}" data-ids="${esc(ids)}" title="Start tracking this as a new role">+ Track as new role</button>` : ""}<button class="link-btn" data-gmact="dismiss" data-id="${esc(i.id)}" data-ids="${esc(ids)}">Dismiss${many ? " all" : ""}</button>` : `<button class="btn" data-gmact="done" data-id="${esc(i.id)}" data-ids="${esc(ids)}">Looks right</button><button class="link-btn" data-gmact="undo" data-id="${esc(i.id)}" data-ids="${esc(ids)}">Undo${many ? " all" : ""}</button>`}</div></div>`;
  };
  const waiting = pending.reduce((n, g) => n + g.length, 0);
  return `<div class="card"><div class="card-h"><h2>Inbox updates</h2><span class="small muted" style="margin-right:auto;margin-left:10px">From Gmail${pending.length ? ` · ${pending.length} waiting for you${waiting > pending.length ? " (" + waiting + " emails)" : ""}` : ""}</span>${recent.length ? `<button class="link-btn" data-gm="seenall">All look right, clear them</button>` : ""}</div>
    <div class="gm-list">${pending.map((g) => row(g, true)).join("")}${recent.map((g) => row(g, false)).join("")}</div>
    ${!GM.all && done.length > 5 ? `<div class="card-b"><button class="link-btn" data-gm="more">Show all from the last week</button></div>` : ""}</div>`;
}

document.addEventListener("click", (e) => {
  const t = (sel) => e.target.closest && e.target.closest(sel);
  let b;
  if ((b = t("[data-gm]"))) {
    const a = b.dataset.gm;
    if (a === "more") { GM.all = true; return render(); }
    if (a === "seenall") { b.disabled = true; return void Promise.all(Object.entries(S.inbox || {}).filter(([, d]) => d.state === "applied").map(([id]) => gmPost("act", { id, action: "done" }))).then(() => toast("Cleared. The changes are kept.")); }
    if (a === "scan") return void gmPost("scan").then((o) => toast(o.status === 202 ? "Checking Gmail now." : "Gmail is not connected."));
    if (a === "disconnect") {
      if (GM.busy !== "confirm") { GM.busy = "confirm"; return render(); }
      GM.busy = "";
      return void gmPost("disconnect").then(() => { toast("Gmail disconnected"); render(); });
    }
  }
  if ((b = t("[data-gmchoose]"))) return gmPickOpen(b.dataset.gmchoose, b.dataset.ids || b.dataset.gmchoose);
  if ((b = t("[data-gmto]"))) {
    const d = GM.dlg;
    if (!d) return;
    document.querySelectorAll("#dlg-gmpick button").forEach((x) => (x.disabled = true));
    return void gmRun(b.dataset.gmto === "+new" ? "new" : "apply", d.ids, b.dataset.gmto === "+new" ? "" : b.dataset.gmto).then(() => { GM.dlg = null; closeDlg(gmPickDialog()); });
  }
  if ((b = t("[data-gmact]"))) {
    b.closest(".gm-acts").querySelectorAll("button").forEach((x) => (x.disabled = true));
    return void gmRun(b.dataset.gmact, b.dataset.ids || b.dataset.id, "");
  }
  if ((b = t("[data-gmdraft]"))) {
    const id = b.dataset.gmdraft, g = (x) => (document.getElementById(x) || {}).value || "";
    b.disabled = true;
    // Save what is on screen first, so the draft matches it.
    return void S.db.doc("roles/" + id).update({ outreach: { to: g("o-to"), subject: g("o-subject").trim(), body: g("o-body").trim() } })
      .then(() => gmPost("draft", { id }))
      .then((o) => { b.disabled = false; toast(o.status === 200 ? "Saved to your Gmail drafts. Nothing was sent." : { no_address: "Pick a contact with an email address first.", no_body: "Write the email first.", not_connected: "Connect Gmail in Settings first." }[o.code] || "Gmail did not save the draft. Try again."); })
      .catch(() => { b.disabled = false; toast("Gmail did not save the draft. Try again."); });
  }
});
// Search as you type, and the switch that brings back roles that have ended.
document.addEventListener("input", (e) => { if (e.target.id === "gmp-q" && GM.dlg) { GM.dlg.q = e.target.value; gmPickList(); } });
document.addEventListener("change", (e) => { if (e.target.id === "gmp-ended" && GM.dlg) { GM.dlg.ended = e.target.checked; gmPickList(); } });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.target.id !== "gmp-q") return;
  e.preventDefault();
  const first = document.querySelector("#gmp-list [data-gmto]");
  if (first) first.click();
});

// Carry out one action on an email, or on every email in a group, and say what happened.
// A group is handled oldest email first, so stages move in the order things happened. Undo goes newest first.
async function gmRun(act, ids, roleId) {
  const items = String(ids).split(",").map((id) => ({ id, ...((S.inbox || {})[id] || {}) })).sort((x, y) => String(x.emailDate || "").localeCompare(String(y.emailDate || "")));
  if (act === "undo") items.reverse();
  let rid = roleId, ok = 0, last = {};
  for (const [n, it] of items.entries()) {
    const o = await gmPost("act", { id: it.id, action: act === "new" && n > 0 ? "apply" : act, roleId: rid }).catch(() => ({ status: 0 }));
    if (o.status === 200) { ok++; last = o; if (act === "new" && o.roleId) rid = o.roleId; }
  }
  const many = items.length > 1 ? " (" + ok + " emails)" : "";
  toast(!ok ? "That did not work. Try again." : act === "undo" ? "Undone" + many : act === "done" ? "Cleared. The change is kept." : act === "new" ? "Now tracking " + (last.company || "the role") + many + "." : act === "apply" ? (last.state === "applied" ? "Tracker updated" + many : "No matching role to update") : "Dismissed" + many);
  render();
}

// ---- Choosing the role an email is about: a searchable list in place of one long menu ----
// Roles at the email's company come first. Roles that have ended (Rejected, Withdrew) are left out unless asked for.
// The first choice is always to start tracking it as a new role.
function gmPickDialog() {
  let d = document.getElementById("dlg-gmpick");
  if (!d) { d = document.createElement("dialog"); d.id = "dlg-gmpick"; d.className = "wide"; document.body.appendChild(d); }
  return d;
}
function gmPickOpen(id, ids) {
  const i = (S.inbox || {})[id];
  if (!i) return;
  GM.dlg = { id, ids, q: "", ended: false };
  const titled = String(ids).split(",").map((x) => (S.inbox || {})[x] || {}).find((x) => x.title) || i;
  gmPickDialog().innerHTML = `<form onsubmit="return false"><h1>Which role is this about?</h1>
    <div class="muted"><b>${esc(i.company || "Unknown company")}</b>${titled.title ? " · " + esc(titled.title) : ""}</div>
    <div class="small muted">${esc(i.summary || i.subject || "")}</div>
    <input class="input" id="gmp-q" type="search" placeholder="Search your roles by company or title" autocomplete="off">
    <div id="gmp-list" class="gmp-list"></div>
    <div class="gmp-foot"><label class="fcheck small"><input type="checkbox" id="gmp-ended"> <span>Also show rejected and withdrawn roles</span></label><button type="button" class="btn" data-close>Cancel</button></div></form>`;
  gmPickList();
  openDlg(gmPickDialog());
  const q = document.getElementById("gmp-q");
  if (q) q.focus();
}
function gmPickList() {
  const d = GM.dlg, box = document.getElementById("gmp-list");
  if (!d || !box) return;
  const i = (S.inbox || {})[d.id] || {}, titled = String(d.ids).split(",").map((x) => (S.inbox || {})[x] || {}).find((x) => x.title) || i;
  const co = String(i.company || "").toLowerCase().trim(), same = (r) => !!co && (String(r.company || "").toLowerCase().includes(co) || co.includes(String(r.company || "").toLowerCase()));
  const words = String(d.q || "").toLowerCase().split(/\s+/).filter(Boolean), hit = (r) => { const t = (r.company + " " + r.role + " " + (r.location || "")).toLowerCase(); return words.every((w) => t.includes(w)); };
  const live = (r) => d.ended || (r.status !== "Rejected" && r.status !== "Withdrew");
  const rs = S.roles.filter((r) => live(r) && hit(r)).sort((a, b) => same(b) - same(a) || String(a.company).localeCompare(String(b.company)) || String(a.role).localeCompare(String(b.role)));
  const mine = rs.filter(same), rest = rs.filter((r) => !same(r)), hidden = S.roles.filter((r) => !live(r) && hit(r)).length;
  const row = (r) => `<button type="button" class="gmp-row" data-gmto="${esc(r.id)}">${ava(r.company, slug(r.company))}<span class="gmp-main"><b>${esc(r.company)}</b><span>${esc(r.role)}</span></span><span class="tag" style="${cvar(r.status)}">${esc(r.status === "Approved" ? "In queue" : r.status)}</span></button>`;
  const fresh = i.company && !words.length ? `<button type="button" class="gmp-row new" data-gmto="+new"><span class="gmp-plus">+</span><span class="gmp-main"><b>Track as a new role</b><span>${esc(i.company)}${titled.title ? " · " + esc(titled.title) : ""}</span></span></button>` : "";
  box.innerHTML = fresh
    + (mine.length ? `<div class="eyebrow">At ${esc(i.company)}</div>${mine.map(row).join("")}` : "")
    + (rest.length ? `<div class="eyebrow">${mine.length ? "Your other roles" : "Your roles"} · ${rest.length}</div>${rest.slice(0, 60).map(row).join("")}${rest.length > 60 ? `<div class="small muted gmp-more">${rest.length - 60} more. Type to narrow the list.</div>` : ""}` : "")
    + (!rs.length ? `<div class="muted gmp-none">No role matches${words.length ? ` "${esc(d.q)}"` : ""}.${hidden ? ` ${hidden} rejected or withdrawn role${hidden === 1 ? "" : "s"} would match. Tick the box below to see ${hidden === 1 ? "it" : "them"}.` : ""}</div>${i.company && words.length ? `<button type="button" class="gmp-row new" data-gmto="+new"><span class="gmp-plus">+</span><span class="gmp-main"><b>Track as a new role</b><span>${esc(i.company)}${titled.title ? " · " + esc(titled.title) : ""}</span></span></button>` : ""}` : "");
}
