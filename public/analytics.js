// The Analytics screen: how the search is going, in numbers and simple charts.
// Everything is worked out in the browser from the roles and interviews already
// loaded. Loaded before app.js and uses its helpers (S, esc, fmt, ...) when called.
const AN = { range: "all" };
const AN_RANGES = [["all", "All time"], ["30", "Last 30 days"], ["90", "Last 90 days"]];

// How a role started. "Inbound" means they came to you, "Outbound" means you went to them.
const DIRECTIONS = ["Inbound", "Outbound"];
function roleDirection(r) {
  if (DIRECTIONS.includes(r.direction)) return r.direction;
  if (r.direction === "Not set") return "";
  if (["LinkedIn inbound", "Recruiter outreach"].includes(r.source)) return "Inbound";
  if (["Applied directly", "scan", "manual"].includes(r.source)) return "Outbound";
  return "";
}

const anDay = (d) => { const p = String(d).slice(0, 10).split("-").map(Number); return new Date(p[0], p[1] - 1, p[2]); };
const anIso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const anPct = (a, b) => (b ? Math.round((a / b) * 100) + "%" : "n/a");
const anTip = (text) => ` data-tip="${esc(text)}"`;

function anData() {
  const cutoff = AN.range === "all" ? "" : anIso(new Date(Date.now() - Number(AN.range) * 86400000));
  const when = (r) => r.appliedOn || r.found || "";
  const roles = S.roles.filter((r) => !cutoff || when(r) >= cutoff);
  const ivsOf = (r) => S.ivs.filter((i) => i.roleId === r.id && i.status !== "Cancelled");
  const applied = (r) => ["Applied", "Interviewing", "Offer", "Rejected"].includes(r.status) || !!r.appliedOn;
  const interviewed = (r) => ivsOf(r).length > 0 || ["Interviewing", "Offer"].includes(r.status);
  const pursued = roles.filter((r) => applied(r) || interviewed(r));
  const gotIv = pursued.filter(interviewed);
  const second = gotIv.filter((r) => ivsOf(r).length >= 2 || ["Hiring manager", "Panel", "Final", "Offer"].includes(r.ivStage) || r.status === "Offer");
  const offers = pursued.filter((r) => r.status === "Offer");
  const ids = new Set(roles.map((r) => r.id));
  const ivs = S.ivs.filter((i) => ids.has(i.roleId) && i.status !== "Cancelled");
  // Applications per week, for the last ten weeks (weeks start on Monday).
  const monday = (d) => { const x = new Date(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); x.setHours(0, 0, 0, 0); return x; };
  const weeks = [];
  for (let i = 9; i >= 0; i--) { const start = monday(new Date()); start.setDate(start.getDate() - i * 7); weeks.push({ start, key: anIso(start), n: 0 }); }
  for (const r of S.roles) {
    if (!r.appliedOn) continue;
    const w = weeks.find((x) => x.key === anIso(monday(anDay(r.appliedOn))));
    if (w) w.n++;
  }
  const outcome = (label, f) => ({ label, n: pursued.filter(f).length });
  const outcomes = [
    outcome("Waiting to hear back", (r) => r.status === "Applied"),
    outcome("In interviews", (r) => r.status === "Interviewing"),
    outcome("Offer", (r) => r.status === "Offer"),
    outcome("Rejected", (r) => r.status === "Rejected"),
    outcome("Withdrew", (r) => r.status === "Withdrew"),
  ];
  const byDir = ["Inbound", "Outbound", ""].map((d) => {
    const mine = pursued.filter((r) => roleDirection(r) === d);
    return { label: d || "Not set", roles: mine.length, interviews: mine.filter(interviewed).length, rejected: mine.filter((r) => r.status === "Rejected").length };
  });
  // Days from applying to a rejection, where both dates are on file.
  const waits = [];
  for (const r of pursued) {
    const rej = (r.activity || []).find((a) => /reject/i.test(a.text || ""));
    if (r.status === "Rejected" && r.appliedOn && rej && rej.at) { const days = Math.round((new Date(rej.at) - anDay(r.appliedOn)) / 86400000); if (days >= 0 && days < 400) waits.push(days); }
  }
  // The path each pursued role took: how it started, whether it reached an interview, where it stands.
  const standing = (r) => (r.status === "Offer" ? "Offer" : r.status === "Rejected" ? "Rejected" : r.status === "Withdrew" ? "Withdrew" : interviewed(r) ? "In interviews" : "Waiting to hear back");
  const paths = pursued.map((r) => [roleDirection(r) || "Not set", interviewed(r) ? "Got an interview" : "No interview yet", standing(r)]);
  return {
    roles, pursued, gotIv, second, offers, weeks, outcomes, byDir, ivs, paths,
    applications: roles.filter(applied).length,
    held: ivs.filter((i) => i.status === "Completed").length,
    upcoming: ivs.filter((i) => i.status === "Scheduled" && (!i.date || i.date >= anIso(new Date()))).length,
    avgWait: waits.length ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length) : null, waitCount: waits.length,
  };
}

// A list of horizontal bars. Each row: { label, value, note }.
function anBars(rows, color) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return `<div class="hbars">${rows.map((r) => `<div class="hbar"${anTip(r.label + ": " + r.value + (r.note ? " (" + r.note + ")" : ""))}><span class="hbar-l">${esc(r.label)}</span><span class="hbar-t"><i style="width:${Math.max(r.value ? 1.5 : 0, (r.value / max) * 100)}%;background:var(${color})"></i></span><span class="hbar-v num"><b>${r.value}</b>${r.note ? ` <span class="muted">${esc(r.note)}</span>` : ""}</span></div>`).join("")}</div>`;
}
const anTable = (head, rows) => `<details class="antable"><summary>See the numbers</summary><table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${i ? ' class="num"' : ""}>${esc(String(c))}</td>`).join("")}</tr>`).join("")}</tbody></table></details>`;

// A flow chart: three columns of bars, with bands showing how roles move from one to the next.
const FLOW_COLS = [
  { title: "How it started", order: ["Inbound", "Outbound", "Not set"] },
  { title: "Interview", order: ["Got an interview", "No interview yet"] },
  { title: "Where it stands", order: ["Offer", "In interviews", "Waiting to hear back", "Rejected", "Withdrew"] },
];
const FLOW_COLOR = { Inbound: "var(--viz2)", Outbound: "var(--viz1)", "Not set": "var(--vizmute)", "Got an interview": "var(--viz3)", "No interview yet": "var(--vizmute)", Offer: "var(--viz3)", "In interviews": "var(--viz2)", "Waiting to hear back": "var(--viz1)", Rejected: "var(--viz4)", Withdrew: "var(--viz5)" };
function anFlow(paths) {
  const total = paths.length;
  if (!total) return "";
  const W = 1000, H = 380, top = 34, nodeW = 16, gap = 16, left = 150, right = 210;
  const xs = [left, (left + (W - right)) / 2, W - right];
  // Bars in each column, sized by how many roles pass through them.
  const cols = FLOW_COLS.map((c, ci) => c.order.map((name) => ({ name, n: paths.filter((p) => p[ci] === name).length })).filter((x) => x.n > 0));
  const scale = Math.min(...cols.map((c) => (H - top - gap * (c.length - 1)) / total));
  cols.forEach((c) => { let y = top; c.forEach((node) => { node.y = y; node.h = Math.max(2, node.n * scale); node.out = 0; node.in = 0; y += node.h + gap; }); });
  // Bands between neighbouring columns.
  let bands = "";
  for (let ci = 0; ci < 2; ci++) {
    for (const a of cols[ci]) {
      for (const b of cols[ci + 1]) {
        const n = paths.filter((p) => p[ci] === a.name && p[ci + 1] === b.name).length;
        if (!n) continue;
        const h = n * scale, x0 = xs[ci] + nodeW, x1 = xs[ci + 1], y0 = a.y + a.out, y1 = b.y + b.in, mx = (x0 + x1) / 2;
        a.out += h; b.in += h;
        bands += `<path class="flowband" d="M${x0} ${y0.toFixed(1)}C${mx} ${y0.toFixed(1)},${mx} ${y1.toFixed(1)},${x1} ${y1.toFixed(1)}L${x1} ${(y1 + h).toFixed(1)}C${mx} ${(y1 + h).toFixed(1)},${mx} ${(y0 + h).toFixed(1)},${x0} ${(y0 + h).toFixed(1)}Z" style="fill:${FLOW_COLOR[a.name]}"${anTip(a.name + " to " + b.name.toLowerCase() + ": " + n + " role" + (n === 1 ? "" : "s") + " (" + anPct(n, total) + ")")}></path>`;
      }
    }
  }
  const bars = cols.map((c, ci) => c.map((node) => {
    const cy = node.y + node.h / 2, label = `<tspan class="flowname">${esc(node.name)}</tspan><tspan class="flownum" dx="7">${node.n}</tspan>`;
    const text = ci === 0 ? `<text x="${xs[0] - 10}" y="${cy}" text-anchor="end">${label}</text>` : `<text x="${xs[ci] + nodeW + 10}" y="${cy}" class="${ci === 1 ? "flowhalo" : ""}">${label}</text>`;
    return `<rect x="${xs[ci]}" y="${node.y.toFixed(1)}" width="${nodeW}" height="${node.h.toFixed(1)}" rx="3" style="fill:${FLOW_COLOR[node.name]}"${anTip(node.name + ": " + node.n + " role" + (node.n === 1 ? "" : "s") + " (" + anPct(node.n, total) + ")")}></rect>${text}`;
  }).join("")).join("");
  const heads = FLOW_COLS.map((c, ci) => `<text class="flowhead" x="${ci === 0 ? xs[0] + nodeW : xs[ci]}" y="14" text-anchor="${ci === 0 ? "end" : "start"}">${c.title}</text>`).join("");
  return `<div class="flowwrap"><svg class="flow" viewBox="0 0 ${W} ${H}" role="img" aria-label="Flow of pursued roles from how they started, through interviews, to where they stand now">${heads}${bands}${bars}</svg></div>`;
}

// The roles behind the numbers: pick a group, see each role in it, and set "How it started" in place.
function anRoles(pursued) {
  const groups = [["Not set", (r) => !roleDirection(r)], ["Inbound", (r) => roleDirection(r) === "Inbound"], ["Outbound", (r) => roleDirection(r) === "Outbound"], ["Rejected", (r) => r.status === "Rejected"]].map(([label, f]) => ({ label, roles: pursued.filter(f) }));
  if (!groups.some((g) => g.label === AN.group)) AN.group = groups[0].roles.length ? "Not set" : "Inbound";
  const g = groups.find((x) => x.label === AN.group), rows = g.roles.slice().sort((a, b) => String(b.appliedOn || b.found || "").localeCompare(String(a.appliedOn || a.found || "")));
  const pickDir = (r) => `<select class="input an-dir" data-role="${esc(r.id)}" data-f="direction" aria-label="How it started">${[["", "Not set"], ["Inbound", "Inbound"], ["Outbound", "Outbound"]].map(([v, l]) => `<option value="${v}"${(r.direction || "") === v ? " selected" : ""}>${l}${!r.direction && v === "" && roleDirection(r) ? " (" + roleDirection(r) + ", from source)" : ""}</option>`).join("")}</select>`;
  return `<div class="card"><div class="card-h"><h2>The roles behind the numbers</h2><span class="small muted">Pick a group to see its roles</span></div>
    <div class="card-b"><div class="toolbar">${groups.map((x) => `<button class="chip" data-angroup="${esc(x.label)}" aria-pressed="${x.label === AN.group}">${esc(x.label)} <b class="num">${x.roles.length}</b></button>`).join("")}</div>
    ${AN.group === "Not set" && rows.length ? `<div class="small muted">These roles do not say who made the first move, so they sit outside Inbound and Outbound. Set it here and the charts update.</div>` : ""}</div>
    ${rows.length ? `<div class="tablewrap"><table class="tracker"><thead><tr><th>Role</th><th>Company</th><th>Stage</th><th>How it started</th><th>Source</th><th class="num">Applied</th></tr></thead><tbody>${rows.map((r) => `<tr><td><a class="trole" href="#role-${esc(r.id)}">${esc(r.role)}</a></td><td><a class="kco" href="#co-${slug(r.company)}">${ava(r.company, slug(r.company))}<span>${esc(r.company)}</span></a></td><td><span class="tag" style="${cvar(r.status)}">${esc(r.status)}</span></td><td>${pickDir(r)}</td><td class="muted">${esc(r.source || "")}</td><td class="num muted">${fmt(r.appliedOn) || ""}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">No roles in this group for this period.</div>`}</div>`;
}
function vAnalytics() {
  const d = anData(), P = d.pursued.length;
  const tile = (label, value, sub) => `<div class="card tile"><span class="eyebrow">${label}</span><b class="num">${value}</b>${sub ? `<span class="small muted">${esc(sub)}</span>` : ""}</div>`;
  const empty = `<div class="empty">Nothing to show for this period yet.</div>`;

  // 1. The funnel: how far roles get.
  const funnel = [
    { label: "Pursued", value: P, note: "" },
    { label: "Got an interview", value: d.gotIv.length, note: anPct(d.gotIv.length, P) + " of pursued" },
    { label: "Past the first round", value: d.second.length, note: anPct(d.second.length, d.gotIv.length) + " of interviewed" },
    { label: "Offer", value: d.offers.length, note: anPct(d.offers.length, P) + " of pursued" },
  ];

  // 2. Applications per week.
  const wmax = Math.max(1, ...d.weeks.map((w) => w.n));
  const weekly = `<div class="vbars" role="img" aria-label="Applications sent per week for the last ten weeks">${d.weeks.map((w, i) => `<div class="vbar"${anTip("Week of " + fmt(w.key) + ": " + w.n + " application" + (w.n === 1 ? "" : "s"))}><span class="vbar-v num">${w.n || ""}</span><span class="vbar-t"><i style="height:${(w.n / wmax) * 100}%"></i></span><span class="vbar-l">${i % 2 ? "" : esc(fmt(w.key))}&nbsp;</span></div>`).join("")}</div>`;

  // 3. Inbound against outbound.
  const dirs = d.byDir.filter((x) => x.roles > 0 || x.label !== "Not set");
  const dmax = Math.max(1, ...dirs.map((x) => x.roles));
  const direction = `<div class="legend2"><span><i style="background:var(--viz1)"></i>Roles pursued</span><span><i style="background:var(--viz2)"></i>Got an interview</span></div>
    <div class="gbars">${dirs.map((x) => `<div class="gbar"><div class="gbar-l"><b>${esc(x.label)}</b><span class="small muted">${anPct(x.interviews, x.roles)} got an interview</span></div><div class="gbar-b">
      <div class="gline"${anTip(x.label + ": " + x.roles + " roles pursued")}><span class="hbar-t"><i style="width:${Math.max(x.roles ? 1.5 : 0, (x.roles / dmax) * 100)}%;background:var(--viz1)"></i></span><span class="num"><b>${x.roles}</b></span></div>
      <div class="gline"${anTip(x.label + ": " + x.interviews + " got an interview")}><span class="hbar-t"><i style="width:${Math.max(x.interviews ? 1.5 : 0, (x.interviews / dmax) * 100)}%;background:var(--viz2)"></i></span><span class="num"><b>${x.interviews}</b></span></div>
    </div></div>`).join("")}</div>`;

  // 4. Where pursued roles stand now: one thin bar split into parts, with the figures listed beside it.
  const shown = d.outcomes.filter((o) => o.n > 0);
  const split = `<div class="segbar" role="img" aria-label="Where pursued roles stand now">${shown.map((o) => `<i style="flex:${o.n};background:var(--viz${d.outcomes.indexOf(o) + 1})"${anTip(o.label + ": " + o.n + " (" + anPct(o.n, P) + ")")}></i>`).join("")}</div>
    <div class="seglist">${d.outcomes.map((o, i) => `<div><span class="segkey"><i style="background:var(--viz${i + 1})"></i>${esc(o.label)}</span><span class="num"><b>${o.n}</b> <span class="muted">${anPct(o.n, P)}</span></span></div>`).join("")}</div>`;

  return `<div class="head"><div><h1>Analytics</h1>${(S.gmail || {}).connected ? `<div class="small muted">${S.gmail.running ? "Checking Gmail for updates…" : S.gmail.lastScan ? "Gmail last checked " + new Date(S.gmail.lastScan).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : ""}</div>` : ""}</div><div class="head-actions"><button class="btn" data-anrefresh${(S.gmail || {}).running ? " disabled" : ""}>${(S.gmail || {}).running ? "Refreshing…" : "↻ Refresh"}</button><label class="sortby">Period <select class="input" data-anrange aria-label="Period">${AN_RANGES.map(([v, l]) => `<option value="${v}"${AN.range === v ? " selected" : ""}>${l}</option>`).join("")}</select></label></div></div>
  <div class="tiles">${tile("Applications sent", d.applications)}${tile("Got an interview", d.gotIv.length, anPct(d.gotIv.length, P) + " of roles pursued")}${tile("Interviews held", d.held)}${tile("Coming up", d.upcoming, "interviews scheduled")}${tile("Rejected", d.outcomes[3].n, anPct(d.outcomes[3].n, P) + " of roles pursued")}${tile("Days to a rejection", d.avgWait == null ? "n/a" : d.avgWait, d.avgWait == null ? "not enough dates on file" : "average over " + d.waitCount)}</div>
  <div class="card"><div class="card-h"><h2>The path your roles take</h2><span class="small muted">${P} pursued, read left to right</span></div><div class="card-b">${P ? anFlow(d.paths) + anTable(["How it started", "Interview", "Where it stands", "Roles"], Object.entries(d.paths.reduce((m, p) => { const k = p.join(" | "); m[k] = (m[k] || 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]).map(([k, n]) => [...k.split(" | "), n])) + `<div class="small muted">Each band is a group of roles. The thicker the band, the more roles took that path. Hover over a band or a bar for its count.</div>` : empty}</div></div>
  ${P ? anRoles(d.pursued) : ""}
  <div class="angrid">
    <div class="card"><div class="card-h"><h2>How far roles get</h2><span class="small muted">${P} pursued</span></div><div class="card-b">${P ? anBars(funnel, "--viz1") + anTable(["Step", "Roles", "Share"], funnel.map((f) => [f.label, f.value, f.note || "100%"])) : empty}</div></div>
    <div class="card"><div class="card-h"><h2>Inbound against outbound</h2><span class="small muted">Who made the first move</span></div><div class="card-b">${P ? direction + anTable(["How it started", "Roles pursued", "Got an interview", "Interview rate", "Rejected"], d.byDir.map((x) => [x.label, x.roles, x.interviews, anPct(x.interviews, x.roles), x.rejected])) + `<div class="small muted">Inbound means a company or recruiter came to you. Outbound means you applied or reached out. Change it on any role under Details.</div>` : empty}</div></div>
    <div class="card"><div class="card-h"><h2>Applications sent per week</h2><span class="small muted">Last ten weeks, by applied date</span></div><div class="card-b">${weekly}${anTable(["Week of", "Applications"], d.weeks.map((w) => [fmt(w.key), w.n]))}</div></div>
    <div class="card"><div class="card-h"><h2>Where pursued roles stand</h2><span class="small muted">${P} roles</span></div><div class="card-b">${P ? split : empty}</div></div>
  </div>
  <div class="small muted">"Pursued" means a role you applied to or interviewed for. Roles still in Needs review or In queue are not counted. The period uses each role's applied date, or the date it was added when there is none. Applications per week always shows the last ten weeks.</div>
  <div id="antip" hidden></div>`;
}

document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-angroup]");
  if (b) { AN.group = b.dataset.angroup; render(); }
});
document.addEventListener("change", (e) => {
  if (e.target.dataset && "anrange" in e.target.dataset) { AN.range = e.target.value; render(); }
});
// One small tooltip that follows the pointer over any chart mark.
document.addEventListener("mousemove", (e) => {
  const tip = document.getElementById("antip");
  if (!tip) return;
  const mark = e.target.closest && e.target.closest("[data-tip]");
  if (!mark) { tip.hidden = true; return; }
  tip.textContent = mark.dataset.tip;
  tip.hidden = false;
  const w = tip.offsetWidth, x = Math.min(window.innerWidth - w - 12, e.clientX + 14);
  tip.style.left = Math.max(8, x) + "px";
  tip.style.top = e.clientY + 16 + "px";
});

// Refresh: check Gmail for new replies now, then redraw from the latest data.
// The numbers follow the tracker live, so new updates appear as they are found.
document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-anrefresh]");
  if (!b) return;
  if (!(S.gmail || {}).connected) { render(); return toast("Numbers are up to date. Connect Gmail in Settings to also pull in new replies."); }
  b.disabled = true;
  fetch("/api/gmail/scan", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
    .then((r) => toast(r.status === 202 ? "Checking Gmail now. The numbers update as replies are found." : "Could not start the check. Try again."))
    .catch(() => toast("Could not start the check. Try again."))
    .then(() => render());
});
