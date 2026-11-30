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
  // For emails with no clear match: choose the role they are about. Roles at the same company come first.
  const pick = (i) => {
    const co = String(i.company || "").toLowerCase(), same = (r) => co && (r.company.toLowerCase().includes(co) || co.includes(r.company.toLowerCase()));
    const rs = S.roles.slice().sort((a, b) => same(b) - same(a) || a.company.localeCompare(b.company) || a.role.localeCompare(b.role));
    return `<select class="input gm-pick" data-gmpick="${esc(i.id)}" aria-label="Which role is this about"><option value="">Which role?</option>${rs.map((r) => `<option value="${esc(r.id)}"${GM.pick[i.id] === r.id ? " selected" : ""}>${esc(r.company)} · ${esc(r.role)}</option>`).join("")}</select>`;
  };
  const tag = (i) => `<span class="tag" style="--c:var(${GM_COLOR[i.type] || "--s-review"})">${GM_LABEL[i.type] || "Email"}</span>`;
  const line = (i, isPending) => `<div class="gm-mail">${tag(i)}<span>${esc(i.summary || i.subject || "")}</span><span class="small muted">${isPending ? "" : what(i) + " · "}${fmt(i.emailDate)} · <a href="${esc(safeUrl(i.link) || "#")}" target="_blank" rel="noopener">Open email ↗</a></span></div>`;
  const row = (g, isPending) => {
    const i = g[0], ids = g.map((x) => x.id).join(","), titled = g.find((x) => x.title) || i, many = g.length > 1;
    const types = [...new Set(g.map((x) => x.type))];
    return `<div class="gm-row"><div class="gm-main"><div>${types.map((t) => tag({ type: t })).join(" ")} ${i.roleId ? `<a href="#role-${esc(i.roleId)}"><b>${esc(i.company || "")}</b> · ${esc(titled.title || "")}</a>` : `<b>${esc(i.company || "Unknown company")}</b>${titled.title ? " · " + esc(titled.title) : ""}`}${many ? ` <span class="gm-count">${g.length} emails</span>` : ""}</div>
      ${many ? `<details class="gm-more"><summary>${esc(i.summary || i.subject || "")} <span class="muted">· show all ${g.length}</span></summary>${g.map((x) => line(x, isPending)).join("")}</details>` : `<div class="small">${esc(i.summary || i.subject || "")}</div>`}
      <div class="small muted">${isPending ? esc(i.note || (i.roleId ? "Not sure enough to change it without you." : "No tracked role clearly matches.")) : many ? [...new Set(g.map(what))].slice(0, 3).join(" · ") : what(i)}${many ? "" : ` · ${fmt(i.emailDate)} · <a href="${esc(safeUrl(i.link) || "#")}" target="_blank" rel="noopener">Open email ↗</a>`}</div></div>
    <div class="gm-acts">${isPending ? `${i.roleId ? "" : pick(i)}<button class="btn" data-gmact="apply" data-id="${esc(i.id)}" data-ids="${esc(ids)}">${i.roleId ? (many ? "Accept all " + g.length : "Accept") : "Apply to role"}</button>${!i.roleId && i.company ? `<button class="btn" data-gmact="new" data-id="${esc(i.id)}" data-ids="${esc(ids)}" title="Start tracking this as a new role">+ Track as new role</button>` : ""}<button class="link-btn" data-gmact="dismiss" data-id="${esc(i.id)}" data-ids="${esc(ids)}">Dismiss${many ? " all" : ""}</button>` : `<button class="btn" data-gmact="done" data-id="${esc(i.id)}" data-ids="${esc(ids)}">Looks right</button><button class="link-btn" data-gmact="undo" data-id="${esc(i.id)}" data-ids="${esc(ids)}">Undo${many ? " all" : ""}</button>`}</div></div>`;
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
  if ((b = t("[data-gmact]"))) {
    const act = b.dataset.gmact, sel = document.querySelector(`[data-gmpick="${b.dataset.id}"]`), roleId = sel ? sel.value || GM.pick[b.dataset.id] || "" : "";
    if (act === "apply" && sel && !roleId) return toast("Choose which role this is about, or use Track as new role.");
    // A group is handled oldest email first, so stages move in the order things happened. Undo goes newest first.
    const items = (b.dataset.ids || b.dataset.id).split(",").map((id) => ({ id, ...((S.inbox || {})[id] || {}) })).sort((x, y) => String(x.emailDate || "").localeCompare(String(y.emailDate || "")));
    if (act === "undo") items.reverse();
    b.closest(".gm-acts").querySelectorAll("button").forEach((x) => (x.disabled = true));
    return void (async () => {
      let rid = roleId, ok = 0, last = {};
      for (const [n, it] of items.entries()) {
        const o = await gmPost("act", { id: it.id, action: act === "new" && n > 0 ? "apply" : act, roleId: rid }).catch(() => ({ status: 0 }));
        if (o.status === 200) { ok++; last = o; if (act === "new" && o.roleId) rid = o.roleId; }
      }
      const many = items.length > 1 ? " (" + ok + " emails)" : "";
      delete GM.pick[b.dataset.id];
      toast(!ok ? "That did not work. Try again." : act === "undo" ? "Undone" + many : act === "done" ? "Cleared. The change is kept." : act === "new" ? "Now tracking " + (last.company || "the role") + many + "." : act === "apply" ? (last.state === "applied" ? "Tracker updated" + many : "No matching role to update") : "Dismissed" + many);
      render();
    })();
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
document.addEventListener("change", (e) => {
  const id = e.target.dataset && e.target.dataset.gmpick;
  if (id) GM.pick[id] = e.target.value;
});
