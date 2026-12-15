// The Home screen: a tracker of every role you are following.
// A bar of stages with counts across the top, then a sortable table.
// Loaded before app.js and uses its helpers (S, STAGES, put, fmt, ...) when called.
const D = { stage: "", sort: "found", dir: -1, psort: "found", ivsort: "next", ivdir: "" };
try { D.psort = localStorage.getItem("jst-psort") || "found"; D.ivsort = localStorage.getItem("jst-ivsort") || "next"; const h = (localStorage.getItem("jst-hsort") || "").split(":"); if (h[0]) { D.sort = h[0]; D.dir = Number(h[1]) || -1; } } catch (e) {}
if (D.psort === "excitement") D.psort = "found";
if (D.ivsort === "excitement") D.ivsort = "next";
if (D.sort === "excitement") { D.sort = "found"; D.dir = -1; }
// All, Inbound or Outbound, on the Interviews screen.
const dirSeg = () => `<div class="seg" role="group" aria-label="How it started">${[["", "All"], ["Inbound", "Inbound"], ["Outbound", "Outbound"]].map(([v, l]) => `<button data-ivdir="${v}" aria-pressed="${D.ivdir === v}">${l}</button>`).join("")}</div>`;
const dirTag = (r) => { const x = roleDirection(r); return x ? `<span class="tag dir-${x.toLowerCase()}">${x}</span>` : ""; };

// ---- Sort by, on Pipeline, Interviews and Home ----
const ROLE_SORTS = [["found", "Newest first"], ["company", "Company A to Z"], ["role", "Job title A to Z"], ["applied", "Recently applied"], ["followup", "Follow-up soonest"], ["pay", "Highest pay"]];
const IV_SORTS = [["next", "Next interview soonest"], ["company", "Company A to Z"], ["done", "Most rounds completed"], ["inbound", "Inbound first"], ["outbound", "Outbound first"]];
const HOME_SORTS = [["found:-1", "Newest first"], ["company:1", "Company A to Z"], ["role:1", "Job title A to Z"], ["applied:-1", "Recently applied"], ["found:1", "Oldest first"], ["status:1", "Stage"], ["location:1", "Location A to Z"], ["max:-1", "Highest pay"], ["min:1", "Lowest pay"]];
const sortSelect = (name, options, value) => `<label class="sortby">Sort by <select class="input" data-sortby="${name}" aria-label="Sort by">${options.map(([v, l]) => `<option value="${v}"${v === value ? " selected" : ""}>${l}</option>`).join("")}</select></label>`;
const byCompany = (a, b) => a.company.localeCompare(b.company) || a.role.localeCompare(b.role);
// Order roles for the Pipeline. Roles missing the value sorted on go last.
function roleCompare(key) {
  const desc = (f) => (a, b) => String(f(b)).localeCompare(String(f(a))) || byCompany(a, b);
  const lastIfEmpty = (f, dir) => (a, b) => { const x = f(a), y = f(b); return x && y ? (x < y ? -dir : x > y ? dir : byCompany(a, b)) : x ? -1 : y ? 1 : byCompany(a, b); };
  if (key === "company") return byCompany;
  if (key === "role") return (a, b) => a.role.localeCompare(b.role) || byCompany(a, b);
  if (key === "applied") return lastIfEmpty((r) => r.appliedOn || "", -1);
  if (key === "followup") return lastIfEmpty((r) => r.followUpOn || "", 1);
  if (key === "excitement") return (a, b) => (Number(b.excitement) || 0) - (Number(a.excitement) || 0) || byCompany(a, b);
  if (key === "pay") { const top = (r) => { const p = payRange(r.comp); return p.max || p.min; }; return (a, b) => top(b) - top(a) || byCompany(a, b); }
  return desc((r) => r.found || "");
}
// Order roles on the Interviews board.
function ivCompare(key) {
  const mine = (r) => S.ivs.filter((i) => i.roleId === r.id);
  const next = (r) => { const n = mine(r).filter(ivIsUp).sort(ivSort)[0]; return n ? (n.date || "9999-12-30") + " " + (n.time || "") : "9999-12-31"; };
  if (key === "company") return byCompany;
  if (key === "done") return (a, b) => mine(b).filter((i) => i.status === "Completed").length - mine(a).filter((i) => i.status === "Completed").length || byCompany(a, b);
  if (key === "inbound" || key === "outbound") { const rank = (r) => { const d = roleDirection(r); return d === (key === "inbound" ? "Inbound" : "Outbound") ? 0 : d ? 1 : 2; }; return (a, b) => rank(a) - rank(b) || next(a).localeCompare(next(b)) || byCompany(a, b); }
  return (a, b) => next(a).localeCompare(next(b)) || byCompany(a, b);
}

// "$182K - $334K" -> { min: 182000, max: 334000, cur: "$" }
function payRange(comp) {
  const text = String(comp || "").replace(/,/g, ""), hasK = /\d\s*k/i.test(text), nums = [];
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*(k|m)?/gi)) {
    let n = Number(m[1]);
    if (/k/i.test(m[2] || "")) n *= 1000;
    else if (/m/i.test(m[2] || "")) n *= 1000000;
    else if (n < 1000 && hasK) n *= 1000;
    if (n >= 20000 && n <= 5000000) nums.push(Math.round(n));
  }
  return { min: nums[0] || 0, max: nums[1] || 0, cur: (text.match(/[$£€]/) || ["$"])[0] };
}
const money = (n, cur) => (n ? cur + n.toLocaleString() : "");
function starsHtml(r) {
  const n = Number(r.excitement) || 0;
  return `<span class="stars" role="group" aria-label="Excitement, ${n} of 5">${[1, 2, 3, 4, 5].map((i) => `<button class="star${i <= n ? " on" : ""}" data-star="${i}" data-role="${esc(r.id)}" aria-label="${i} star${i === 1 ? "" : "s"}">★</button>`).join("")}</span>`;
}

// Home filters, on top of the stage bar: a search box, who made the first move, and a few switches.
const HF = { q: "", dir: "", live: false, remote: false, pay: false, ai: false, limit: 30 };
const HOME_PAGE = 30;
const hfOn = () => !!(HF.q.trim() || HF.dir || HF.live || HF.remote || HF.pay || HF.ai);
function homeRows() {
  const words = HF.q.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = S.roles.filter((r) => (!D.stage || r.status === D.stage)
    && (!words.length || words.every((w) => (r.company + " " + r.role + " " + (r.location || "")).toLowerCase().includes(w)))
    && (!HF.dir || (HF.dir === "none" ? !roleDirection(r) : roleDirection(r) === HF.dir))
    && (!HF.live || !ENDED.includes(r.status))
    && (!HF.remote || /remote/i.test(r.location || ""))
    && (!HF.ai || isAiApply(r))).map((r) => ({ r, pay: payRange(r.comp) })).filter((x) => !HF.pay || x.pay.min);
  const key = {
    role: (x) => x.r.role.toLowerCase(), company: (x) => x.r.company.toLowerCase(), min: (x) => x.pay.min, max: (x) => x.pay.max || x.pay.min,
    location: (x) => String(x.r.location || "").toLowerCase(), status: (x) => STAGES.indexOf(x.r.status), excitement: (x) => Number(x.r.excitement) || 0,
    applied: (x) => x.r.appliedOn || "", found: (x) => x.r.found || "",
  }[D.sort] || ((x) => x.r.found || "");
  return rows.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0) * D.dir || a.r.company.localeCompare(b.r.company));
}
// A reminder when AIApply has not been synced lately. Shown only once it has been used.
function aiNudge() {
  const sy = aiSync();
  if (!sy) return "";
  const days = Math.floor((Date.now() - new Date(sy.at).getTime()) / 864e5);
  if (days < 1) return "";
  return `<div class="ai-nudge"><span><b>AIApply was last synced ${esc(aiAgo(sy.at))}.</b> It only shows its latest 20 applications, so some may be missed. Open Claude in this project and say "sync AIApply".</span><a class="link-btn" href="#settings">Details</a></div>`;
}
function homeFilters() {
  const chip = (k, label) => `<button type="button" class="chip" data-hf="${k}" aria-pressed="${!!HF[k]}">${label}</button>`;
  return `<div class="hfbar"><input class="input hf-q" id="hf-q" type="search" placeholder="Search company, title or location" autocomplete="off" value="${esc(HF.q)}" aria-label="Search your roles">
    <label class="sortby"><span>Came from</span><select class="input" data-hfdir aria-label="Inbound or outbound">${[["", "Anywhere"], ["Inbound", "Inbound"], ["Outbound", "Outbound"], ["none", "Not set"]].map(([v, l]) => `<option value="${v}"${HF.dir === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>
    ${chip("live", "Hide rejected and withdrawn")}${chip("remote", "Remote")}${chip("pay", "Salary listed")}${S.roles.some(isAiApply) || HF.ai ? chip("ai", "Applied by AIApply") : ""}
    ${hfOn() ? `<button type="button" class="link-btn" data-hf="clear">Clear filters</button>` : ""}
    <span class="hf-sort">${sortSelect("home", HOME_SORTS.some(([v]) => v === D.sort + ":" + D.dir) ? HOME_SORTS : HOME_SORTS.concat([[D.sort + ":" + D.dir, "Custom, by column"]]), D.sort + ":" + D.dir)}</span></div>`;
}
// The table and the line under it. Redrawn by itself while typing in the search box, so the box keeps its place.
function homeList() {
  const R = S.roles, rows = homeRows(), shown = rows.slice(0, HF.limit), left = rows.length - shown.length;
  const th = (k, label, cls) => `<th${cls ? ` class="${cls}"` : ""}><button class="thbtn" data-dsort="${k}" aria-label="Sort by ${label}">${label}<span class="sortmark">${D.sort === k ? (D.dir > 0 ? "▲" : "▼") : ""}</span></button></th>`;
  const scope = D.stage ? ` in ${esc(D.stage === "Approved" ? "In queue" : D.stage)}` : "";
  return `<div class="card tablewrap">${rows.length ? `<table class="tracker"><thead><tr>${th("role", "Job position")}${th("company", "Company")}${th("min", "Min. salary", "num")}${th("max", "Max. salary", "num")}${th("location", "Location")}${th("status", "Status")}${th("applied", "Applied", "num")}<th class="thplain">Remove</th></tr></thead><tbody>${shown.map(({ r, pay }) => `<tr><td><a class="trole" href="#role-${esc(r.id)}">${esc(r.role)}</a> ${flags(r)}</td><td><a class="kco" href="#co-${slug(r.company)}">${ava(r.company, slug(r.company))}<span>${esc(r.company)}</span></a></td><td class="num">${money(pay.min, pay.cur)}</td><td class="num">${money(pay.max, pay.cur)}</td><td class="muted">${esc(r.location || "")}</td><td>${stageSelect(r)}</td><td class="num muted">${fmt(r.appliedOn)}</td><td class="tdrop">${["Needs review", "Approved"].includes(r.status) ? `<button class="link-btn" data-drop="${esc(r.id)}">${D.drop === r.id ? "Confirm" : "Not interested"}</button>` : ""}</td></tr>`).join("")}</tbody></table>${left > 0 ? `<div class="hf-more"><button type="button" class="btn" data-hf="more">Show ${Math.min(HOME_PAGE, left)} more</button><button type="button" class="link-btn" data-hf="all">Show all ${rows.length}</button></div>` : ""}` : `<div class="empty">${!R.length ? "No roles tracked yet. Use Find roles to browse openings, or New role to add one." : hfOn() ? "No roles match these filters." : "No roles in this stage."}${hfOn() ? ` <button class="link-btn" data-hf="clear">Clear filters</button>` : ""}${D.stage ? ` <button class="link-btn" data-dstage="${esc(D.stage)}">Show all stages</button>` : ""}</div>`}</div>
  <div class="small muted">${rows.length ? `Showing ${shown.length} of ${rows.length} role${rows.length === 1 ? "" : "s"}${scope}${hfOn() ? " that match your filters" : ""}.` : ""}${D.stage ? " Click the stage again to show all stages." : !hfOn() ? " Click a stage to filter, and a column heading to sort." : ""}</div>`;
}
function homeRedraw() { const box = document.getElementById("home-list"); if (box) box.innerHTML = homeList(); else render(); }

function vTracker() {
  const R = S.roles, count = (s) => R.filter((r) => r.status === s).length;

  // What needs attention, as before.
  const due = R.filter(isDue), noOut = R.filter((r) => r.status === "Applied" && !r.outreachOn && !isDue(r)), review = R.filter((r) => r.status === "Needs review");
  const att = due.map((r) => [r, "Follow-up due " + fmt(r.followUpOn), "--warn"]).concat(noOut.map((r) => [r, "Applied, no outreach sent yet", "--s-applied"]), review.slice(0, 6).map((r) => [r, r.fresh ? "Fresh posting to review" : "Waiting for your review", "--s-review"])).slice(0, 10);
  const upIv = ivUpcoming();
  upIv.filter((i) => i.date && i.date <= plusDays(7)).reverse().forEach((i) => { const r = role(i.roleId); if (r) att.unshift([r, "Interview " + fmt(i.date) + (i.round ? " · " + i.round : ""), "--s-interview"]); });
  S.ivs.filter((i) => i.status === "Completed" && !i.thanks).forEach((i) => { const r = role(i.roleId); if (r) att.push([r, "Thank-you note not sent" + (i.round ? " · " + i.round : ""), "--warn"]); });
  const acts = [];
  R.forEach((r) => (r.activity || []).forEach((a) => acts.push({ r, a })));
  acts.sort((x, y) => String(y.a.at).localeCompare(String(x.a.at)));

  return `<div class="head"><h1>Job tracker</h1><div class="head-actions"><a class="btn" href="#jobs">Find roles</a><button class="btn primary" data-new-role="">New role</button></div></div>
  ${reviewCard()}
  ${inboxCard()}
  <div class="stagebar" role="group" aria-label="Stages">${STAGES.map((s) => `<button class="stagestep" data-dstage="${s}" aria-pressed="${D.stage === s}"><b class="num">${count(s)}</b><span>${s === "Approved" ? "In queue" : s}</span></button>`).join("")}</div>
  ${aiNudge()}
  ${homeFilters()}
  <div id="home-list">${homeList()}</div>
  <div class="two">
    <div class="card"><div class="card-h"><h2>Needs your attention</h2><a class="small" href="#pipeline">Open pipeline</a></div><div class="rows">${att.length ? att.map(([r, why, c]) => `<a class="rowlink" href="#role-${esc(r.id)}"><div class="kco">${ava(r.company, slug(r.company))}<div style="min-width:0"><div class="trunc"><b>${esc(r.company)}</b> · ${esc(r.role)}</div><div class="small muted">${esc(why)}</div></div></div><span class="tag" style="--c:var(${c})">${esc(r.status)}</span></a>`).join("") : `<div class="empty">Nothing needs you right now.</div>`}</div></div>
    <div class="card"><div class="card-h"><h2>Recent activity</h2></div><div class="card-b">${acts.length ? `<div class="timeline">${acts.slice(0, 8).map((x) => `<div><span class="muted">${fmt(String(x.a.at))}</span><span><a href="#role-${esc(x.r.id)}">${esc(x.r.company)}</a> · ${esc(x.a.text)}</span></div>`).join("")}</div>` : `<div class="muted small">Stage changes, drafts and outreach you log will show here.</div>`}</div></div>
  </div>`;
}

document.addEventListener("click", (e) => {
  const el = (sel) => e.target.closest && e.target.closest(sel);
  let b;
  if ((b = el("[data-ivdir]"))) { D.ivdir = b.dataset.ivdir; render(); return; }
  if ((b = el("[data-dstage]"))) { D.stage = D.stage === b.dataset.dstage ? "" : b.dataset.dstage; HF.limit = HOME_PAGE; render(); return; }
  if ((b = el("[data-hf]"))) {
    const k = b.dataset.hf;
    if (k === "more") { HF.limit += HOME_PAGE; return homeRedraw(); }
    if (k === "all") { HF.limit = Infinity; return homeRedraw(); }
    if (k === "clear") Object.assign(HF, { q: "", dir: "", live: false, remote: false, pay: false, ai: false }); else HF[k] = !HF[k];
    HF.limit = HOME_PAGE; render(); return;
  }
  if ((b = el("[data-dsort]"))) {
    const k = b.dataset.dsort;
    if (D.sort === k) D.dir = -D.dir; else { D.sort = k; D.dir = ["min", "max", "excitement", "applied"].includes(k) ? -1 : 1; }
    try { localStorage.setItem("jst-hsort", D.sort + ":" + D.dir); } catch (x) {}
    render(); return;
  }
  if ((b = el("[data-drop]"))) {
    const id = b.dataset.drop, r = role(id);
    if (!r) return;
    // First click arms it, second click removes the role.
    if (D.drop !== id) { D.drop = id; render(); return; }
    D.drop = "";
    S.db.doc("roles/" + id).delete().then(() => toast("Removed. " + r.company + " will not be suggested for this role again.")).catch(() => toast("That role was not removed. Try again."));
    return;
  }
  if (D.drop && !el("[data-drop]")) { D.drop = ""; }
  if ((b = el("[data-star]"))) {
    const r = role(b.dataset.role), n = Number(b.dataset.star);
    if (r) put("roles/" + r.id, { excitement: Number(r.excitement) === n ? 0 : n });
  }
});

// The Pipeline's Sort by sits in its toolbar, which is part of the page itself.
(function () {
  const wrap = document.getElementById("p-sortwrap");
  if (wrap) wrap.innerHTML = sortSelect("pipeline", ROLE_SORTS, D.psort);
})();
document.addEventListener("change", (e) => {
  const t = e.target, name = t.dataset && t.dataset.sortby;
  if (!name) return;
  const save = (k, v) => { try { localStorage.setItem(k, v); } catch (x) {} };
  if (name === "pipeline") { D.psort = t.value; save("jst-psort", t.value); }
  else if (name === "ivsort") { D.ivsort = t.value; save("jst-ivsort", t.value); }
  else if (name === "home") { const [k, d] = t.value.split(":"); D.sort = k; D.dir = Number(d) || -1; save("jst-hsort", t.value); }
  render();
});

// Home search: filter as you type, redrawing only the table.
document.addEventListener("input", (e) => { if (e.target.id === "hf-q") { HF.q = e.target.value; HF.limit = HOME_PAGE; homeRedraw(); } });
document.addEventListener("change", (e) => { if (e.target.dataset && e.target.dataset.hfdir != null) { HF.dir = e.target.value; HF.limit = HOME_PAGE; render(); } });
