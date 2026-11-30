// The Jobs screen and the "What to look for" settings.
// Loaded before app.js. It only defines functions and document-level
// listeners, and uses app.js helpers ($, esc, fmt, toast, safeRender, S) when called.
const J = {
  tab: "sales", q: "", region: "", workplace: "", func: "", type: "", company: "", companyName: "", place: "", sort: "", fresh: false, level: "", size: "", minrec: "", minpay: "", paid: false, sub: "", not: "", industry: "", ind: null, sel: "", pill: "",
  rows: [], total: 0, page: 0, facets: {}, counts: null, loaded: false, loading: false, seq: 0,
  cfg: null, scan: null, recs: null, rec: false, boards: null, timer: null, watch: null,
};
try { J.not = localStorage.getItem("jst-not") || ""; } catch (e) {}
const J_TABS = [["sales", "Sales roles"], ["matches", "Matches"], ["all", "All roles"]];
const J_WATCH = ["watch", "Watch list"];
const J_LEVELS = [["C-level", "C-level"], ["VP", "VP"], ["Head", "Head of"], ["Director", "Director"], ["Manager", "Manager"], ["Individual", "Individual"]];
const J_SIZES = [["small", "Small, under 10"], ["medium", "Medium, 10 to 49"], ["large", "Large, 50 to 249"], ["xlarge", "Very large, 250+"]];
// The hidden-words list is remembered on this device.
function jobsSaveNot() { try { localStorage.setItem("jst-not", J.not); } catch (e) {} }
const J_REGIONS = [["us", "United States"], ["europe", "Europe"], ["remote", "Remote, anywhere"]];

function jobsParams(page) {
  const p = new URLSearchParams({ tab: J.tab, page: String(page || 0) });
  for (const k of ["q", "region", "workplace", "func", "type", "company", "place", "sort", "level", "size", "minrec", "minpay", "not", "industry", "titles"]) if (J[k]) p.set(k, J[k]);
  if (J.fresh) p.set("fresh", "1");
  if (J.hidden) p.set("hidden", "1");
  if (J.paid) p.set("paid", "1");
  if (J.sub && J.tab === "sales") p.set("sub", J.sub);
  return p.toString();
}
async function jobsLoad(more) {
  const seq = ++J.seq;
  J.loading = true;
  try {
    const res = await fetch("/api/jobs?" + jobsParams(more ? J.page + 1 : 0), { cache: "no-store" });
    if (!res.ok) throw new Error("failed");
    const out = await res.json();
    if (seq !== J.seq) return;
    J.rows = more ? J.rows.concat(out.jobs) : out.jobs;
    J.total = out.total; J.page = out.page; J.facets = out.facets; J.counts = out.counts; J.error = false;
  } catch (e) {
    if (seq !== J.seq) return;
    J.error = true;
  }
  J.loading = false; J.loaded = true;
  jobsBadge();
  if (route().v === "jobs" && J.tab !== "watch") jobsPaint();
}
function jobsBadge() {
  const n = document.getElementById("n-jobs");
  if (n) n.textContent = J.counts && J.counts.matches ? J.counts.matches : "";
}
function jobsReload() { J.loaded = false; jobsLoad(false); }

function jobsScanLine() {
  const s = J.scan;
  if (!s) return "No scan has run yet.";
  if (s.running) return "Scanning now. " + (s.step || "");
  if (!s.finishedAt) return "No scan has finished yet.";
  if (s.ok === false) return "The last scan failed. Try Scan now.";
  const when = new Date(s.finishedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return `Last scan ${when}: ${(s.boardsRead || 0).toLocaleString()} companies read, ${(s.newJobs || 0).toLocaleString()} new roles, ${(s.newMatches || 0).toLocaleString()} new matches.` + (s.failedCount ? ` ${s.failedCount} could not be read and will be retried.` : "");
}
function recsLine() {
  const r = J.recs;
  if (!r || !r.enabled) return "AI recommendations are off until an Anthropic API key is added.";
  if (r.running) return `Scoring matches against your facts: ${(r.done || 0).toLocaleString()} of ${(r.doing || 0).toLocaleString()}.`;
  if (r.error) return r.error;
  if (r.scored == null) return "AI recommendations are on.";
  return `AI has scored ${r.scored.toLocaleString()} matches and recommends ${(r.recommended || 0).toLocaleString()}.` + (r.waiting ? ` ${r.waiting.toLocaleString()} more are waiting for the next run.` : "");
}
const PIN = `<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>`;
function postedText(d) {
  const t = today();
  if (d === t) return "Posted today";
  if (d === plusDays(-1)) return "Posted yesterday";
  return "Posted " + fmt(d);
}
// ---- Watch list: big companies whose sites can't be scanned, checked by hand ----
function watchSave(change) {
  const w = JSON.parse(JSON.stringify(J.watch || { companies: [] }));
  w.companies = w.companies || [];
  change(w.companies);
  w.companies.sort((a, b) => a.name.localeCompare(b.name));
  J.watch = w;
  S.db.doc("settings/watch").set(w).catch(() => toast("That change was not saved. Try again in a moment."));
  render();
}
function vWatch() {
  const list = (J.watch && J.watch.companies) || [];
  return `<div class="card"><div class="card-h"><h2>Watch list</h2><span class="small muted">Companies the daily scan can't read</span></div><div class="card-b">
    <div class="small muted">These companies' career sites block automated reading, so the app can't list their roles. Open each one's careers page here and check it yourself. If you find a role, add it with New role on the Pipeline.</div>
    <div class="rows wlist">${list.map((c, i) => { const u = safeUrl(c.url); return `<div class="wrow"><div style="min-width:0"><div class="trunc"><b>${esc(c.name)}</b></div><div class="small muted">${c.checked ? "Last checked " + fmt(c.checked) : "Not checked yet"}</div></div><span class="actions">${u ? `<a class="btn primary" href="${esc(u)}" target="_blank" rel="noopener" data-wopen="${i}">Open careers page</a>` : `<span class="small muted">No link</span>`}<button class="link-btn" data-wrm="${i}" aria-label="Remove ${esc(c.name)}">Remove</button></span></div>`; }).join("") || `<div class="empty">No companies on your watch list.</div>`}</div>
    <form id="form-watch" class="formgrid"><input class="input" id="w-name" placeholder="Company" aria-label="Company" required><input class="input" id="w-url" type="url" placeholder="Careers page link, https://" aria-label="Careers page link" required><button class="btn" type="submit">Add company</button></form>
    <div class="small muted">Tip: search for your kind of role on the company's careers page, then copy that page's address here. The link will open with your search already applied.</div>
  </div></div>`;
}
// ---- Settings: what to look for ----
const listText = (a) => (a || []).join(", ");
const textList = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
function vSearchSettings() {
  const c = J.cfg;
  if (!c) return "";
  const types = c.types || [], r = c.regions || {};
  const b = J.boards;
  if (!b && !J.boardsLoading) {
    J.boardsLoading = true;
    fetch("/api/boards", { cache: "no-store" }).then((x) => x.json()).then((x) => { J.boards = x; }).catch(() => { J.boards = []; }).then(() => { J.boardsLoading = false; safeRender(); });
  }
  return `${jobSearchCard()}
  <div class="card"><div class="card-h"><h2>AI recommendations</h2>${J.recs && J.recs.enabled ? `<span class="small muted">Model: ${esc(J.recs.model || "")}</span>` : ""}</div><div class="card-b"><div>${esc(recsLine())}</div>
    ${J.ind && J.ind.enabled ? `<div class="small muted">Industries: ${J.ind.running ? `labelling companies, ${(J.ind.done || 0).toLocaleString()} of ${(J.ind.doing || 0).toLocaleString()} done.` : `${(J.ind.labelled || 0).toLocaleString()} companies labelled${J.ind.waiting ? `, ${J.ind.waiting.toLocaleString()} waiting` : ""}.`} ${esc(J.ind.error || "")} These are AI estimates from each company's name and job titles, so some will be wrong.</div>` : ""}
    <div class="small muted">${J.recs && J.recs.enabled ? `Each match is compared with your resume and Fit profile and given a score. Those and the public job postings are sent to Anthropic using your own API key. Tokens used so far: ${((J.recs.tokensIn || 0) + (J.recs.tokensOut || 0)).toLocaleString()}.` : "When a key is added, each match is compared with your facts and the best ones are marked Recommended. Your facts and the public job postings would be sent to Anthropic using your own API key. Nothing is sent while this is off."}</div>
    ${J.recs && J.recs.enabled ? `<div class="actions"><button class="btn" data-recs${J.recs.running ? " disabled" : ""}>${J.recs.running ? "Scoring…" : "Score matches now"}</button></div>` : ""}</div></div>
  <div class="card"><div class="card-h"><h2>Job boards</h2></div><div class="card-b"><div>${esc(jobsScanLine())}</div>
    ${b && b.reading != null ? `<div class="small muted">Reading ${b.reading.toLocaleString()} companies' job boards across the US and Europe.${(b.missing || []).length ? ` No readable board found for these companies from your list: ${esc(b.missing.join(", "))}.` : ""}</div>` : ""}
    <div class="actions"><button class="btn" data-scan${J.scan && J.scan.running ? " disabled" : ""}>${J.scan && J.scan.running ? "Scanning…" : "Scan now"}</button></div></div></div>`;
}
function saveSearch(change) {
  const c = JSON.parse(JSON.stringify(J.cfg || { types: [], exclude: [], regions: {} }));
  c.types = c.types || []; c.regions = c.regions || {};
  change(c);
  J.cfg = c;
  S.db.doc("settings/search").set(c).then(() => { J.boards = J.boards; jobsReload(); }).catch(() => toast("That change was not saved. Try again in a moment."));
}

document.addEventListener("change", (e) => {
  if (e.target.dataset && "jsort" in e.target.dataset) { J.sort = e.target.value; jobsReload(); return; }
  if (e.target.dataset && e.target.dataset.jselect) { J[e.target.dataset.jselect] = e.target.value; if (e.target.dataset.jselect === "minpay" && e.target.value) J.paid = false; jobsReload(); return; }
  if (e.target.dataset && "jnot" in e.target.dataset) { J.not = e.target.value.split(",").map((w) => w.trim()).filter(Boolean).join(", "); jobsSaveNot(); jobsReload(); return; }
  const t = e.target, k = t.dataset && t.dataset.st;
  if (!k) return;
  const i = Number(t.dataset.i);
  saveSearch((c) => {
    if (k === "on") c.types[i].on = t.checked;
    else if (k === "name") c.types[i].name = t.value.trim();
    else if (k === "include" || k === "also" || k === "exclude") c.types[i][k] = textList(t.value);
    else if (k === "gexclude") c.exclude = textList(t.value);
    else if (k === "region") c.regions[t.dataset.k] = t.checked;
    else if (k === "hideind") { const set = new Set(c.hideIndustries || []); t.checked ? set.add(t.dataset.k) : set.delete(t.dataset.k); c.hideIndustries = [...set]; }
  });
});
document.addEventListener("input", (e) => {
  if (e.target.id !== "jobs-q") return;
  J.q = e.target.value;
  clearTimeout(J.timer);
  J.timer = setTimeout(jobsReload, 250);
});
document.addEventListener("click", (e) => {
  const el = (sel) => e.target.closest && e.target.closest(sel);
  let b;
  if ((b = el("[data-wopen]"))) { const i = Number(b.dataset.wopen); setTimeout(() => watchSave((list) => { if (list[i]) list[i].checked = today(); }), 50); return; }
  if ((b = el("[data-wrm]"))) { watchSave((list) => list.splice(Number(b.dataset.wrm), 1)); return; }
  if ((b = el("[data-jco]"))) { e.preventDefault(); J.company = b.dataset.jco; J.companyName = b.dataset.jconame; jobsReload(); scrollTo(0, 0); return; }
  if ((b = el("[data-jtab]"))) { J.tab = b.dataset.jtab; J.func = ""; J.sort = ""; J.loaded = false; MAPV.key = ""; render(); return; }
  if ((b = el("[data-mregion]"))) { MAPV.region = b.dataset.mregion; render(); return; }
  if ((b = el("[data-place]"))) { e.preventDefault(); J.place = b.dataset.place; J.region = ""; J.loaded = false; location.hash = "jobs"; scrollTo(0, 0); return; }
  if ((b = el("[data-jlevel]"))) {
    const set = new Set(J.level ? J.level.split(",") : []), v = b.dataset.jlevel;
    set.has(v) ? set.delete(v) : set.add(v);
    J.level = [...set].join(",");
    jobsReload(); jobsPaint(); return;
  }
  if (el("[data-jclear]")) {
    for (const k of ["region", "workplace", "func", "type", "company", "companyName", "place", "level", "size", "minrec", "minpay", "sub", "not", "industry", "titles"]) J[k] = "";
    J.fresh = false; J.paid = false; J.hidden = false; jobsSaveNot();
    jobsReload(); jobsPaint(); return;
  }
  if ((b = el("[data-jf]"))) {
    const k = b.dataset.jf, v = b.dataset.v;
    if (k === "fresh") J.fresh = !J.fresh; else if (k === "hidden") J.hidden = !J.hidden; else if (k === "paid") J.paid = !J.paid; else J[k] = J[k] === v ? "" : v;
    jobsReload(); jobsPaint(); return;
  }
  if (el("[data-jmore]")) { J.keepScroll = true; jobsLoad(true); return; }
  if ((b = el("[data-jtrack]")) || (b = el("[data-jdismiss]"))) {
    const track = b.hasAttribute("data-jtrack"), id = track ? b.dataset.jtrack : b.dataset.jdismiss;
    b.disabled = true;
    fetch("/api/jobs/" + (track ? "track" : "dismiss"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b.dataset.undo ? { id, undo: true } : { id }) })
      .then((r) => { if (!r.ok) throw 0; return r.json(); })
      .then((out) => {
        const row = J.rows.find((x) => x.id === id);
        if (track) { if (row) row.tracked = 1; toast("Added to your queue. It is in Approved on the Pipeline."); if (out && out.tailoring) toast("Added to your queue. Writing a tailored resume now."); else if (out && out.roleId && typeof rzOpen === "function" && rzMaster()) rzOpen({ roleId: out.roleId }, true); }
        else toast(b.dataset.undo ? "Restored. It will show in Jobs again." : "Hidden. You will not see this role again.");
        if (!track || J.tab === "matches") { J.rows = J.rows.filter((x) => x.id !== id); J.total = Math.max(0, J.total - 1); }
        if (J.counts && J.counts.matches && row && row.match) J.counts.matches--;
        jobsBadge(); jobsPaint();
      })
      .catch(() => { b.disabled = false; toast("That did not save. Try again."); });
    return;
  }
  if (el("[data-recs]")) {
    fetch("/api/recommend", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).then((r) => toast(r.ok ? "Scoring started." : "Recommendations are not turned on.")).catch(() => toast("Scoring could not start."));
    return;
  }
  if (el("[data-scan]")) {
    fetch("/api/scan", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).then(() => toast("Scan started. This takes a minute or two.")).catch(() => toast("The scan could not start."));
    return;
  }
  if (el("[data-st-add]")) { saveSearch((c) => c.types.push({ name: "New kind of role", on: true, include: [], also: [], exclude: [] })); if (typeof SR !== "undefined") SR.adv = ((J.cfg || {}).types || []).length - 1; render(); return; }
  if ((b = el("[data-st-rm]"))) { saveSearch((c) => c.types.splice(Number(b.dataset.stRm), 1)); render(); }
});

// Keep the role types and the scan status in step with the server.
window.claude.use("db").then((db) => {
  if (!db) return;
  db.doc("settings/search").onSnapshot((s) => { J.cfg = s.exists ? s.data() : null; if (typeof safeRender === "function") safeRender(); }, () => {});
  db.doc("settings/industries").onSnapshot((s) => { J.ind = s.exists ? s.data() : null; if (typeof safeRender === "function") safeRender(); }, () => {});
  db.doc("settings/watch").onSnapshot((s) => { J.watch = s.exists ? s.data() : null; if (typeof safeRender === "function") safeRender(); }, () => {});
  db.doc("settings/recs").onSnapshot((s) => {
    const was = J.recs && J.recs.running;
    J.recs = s.exists ? s.data() : null;
    if (was && J.recs && !J.recs.running) jobsReload();
    if (typeof safeRender === "function") safeRender();
  }, () => {});
  db.doc("settings/scan").onSnapshot((s) => {
    const was = J.scan && J.scan.running;
    J.scan = s.exists ? s.data() : null;
    if (was && J.scan && !J.scan.running) { J.boards = null; jobsReload(); }
    else if (!J.counts) fetch("/api/jobs?tab=matches&page=0", { cache: "no-store" }).then((r) => r.json()).then((o) => { J.counts = o.counts; jobsBadge(); }).catch(() => {});
    if (typeof safeRender === "function") safeRender();
  }, () => {});
});

// ---- Map: companies and roles by US state or European country ----
const MAPV = { region: "us", data: null, key: "", loading: false };
const placeName = (code) => (window.MAPS && MAPS.names[code]) || code;
function mapLoad() {
  const key = J.tab;
  MAPV.loading = true;
  fetch("/api/map?tab=" + encodeURIComponent(J.tab), { cache: "no-store" })
    .then((r) => { if (!r.ok) throw 0; return r.json(); })
    .then((o) => { MAPV.data = o.places; MAPV.error = false; })
    .catch(() => { MAPV.data = {}; MAPV.error = true; })
    .then(() => { MAPV.key = key; MAPV.loading = false; if (route().v === "map") render(); });
}
function vMap() {
  if (J.tab === "watch") J.tab = "sales";
  if (MAPV.key !== J.tab && !MAPV.loading) mapLoad();
  const us = MAPV.region === "us", m = us ? MAPS.us : MAPS.europe, data = MAPV.data || {};
  const inRegion = (code) => (us ? code === "US" || code.startsWith("US-") : !code.startsWith("US"));
  const rows = Object.entries(data).filter(([c]) => inRegion(c)).map(([code, v]) => ({ code, ...v })).sort((x, y) => y.roles - x.roles);
  const max = Math.max(1, ...rows.filter((r) => r.code !== "US" && r.code !== "EU").map((r) => r.roles));
  const by = Object.fromEntries(rows.map((r) => [r.code, r]));
  const fill = (code) => (by[code] ? `color-mix(in srgb, var(--map) ${Math.round(10 + 75 * Math.sqrt(by[code].roles / max))}%, var(--panel))` : "var(--hover)");
  const onMap = new Set(m.shapes.map((s) => s.id));
  const pos = Object.fromEntries(m.shapes.map((s) => [s.id, s]));
  // Label the busiest places, skipping any label that would sit on top of one already placed.
  const top = [];
  for (const r of rows) {
    if (!onMap.has(r.code) || top.length >= 14) continue;
    const p = pos[r.code];
    if (top.every((t) => Math.abs(pos[t.code].x - p.x) / m.w > 0.13 || Math.abs(pos[t.code].y - p.y) / m.h > (us ? 0.09 : 0.05))) top.push(r);
  }
  const totals = rows.reduce((a, r) => ({ roles: a.roles + r.roles, matches: a.matches + r.matches }), { roles: 0, matches: 0 });
  const head = `<div class="head"><h1>Map</h1><div class="head-actions"><div class="seg" role="group" aria-label="Region"><button data-mregion="us" aria-pressed="${us}">United States</button><button data-mregion="europe" aria-pressed="${!us}">Europe</button></div><div class="seg" role="group" aria-label="Which roles">${J_TABS.map(([v, l]) => `<button data-jtab="${v}" aria-pressed="${J.tab === v}">${l}</button>`).join("")}</div></div></div>`;
  if (!MAPV.data) return head + `<div class="card empty">Loading the map…</div>`;
  if (MAPV.error) return head + `<div class="card empty">The map can't be reached right now.</div>`;
  const list = rows.length
    ? rows.map((r) => `<a class="rowlink" href="#jobs" data-place="${esc(r.code)}"><div><div class="trunc"><b>${esc(placeName(r.code))}</b></div><div class="small muted num">${r.companies.toLocaleString()} compan${r.companies === 1 ? "y" : "ies"} · ${r.roles.toLocaleString()} role${r.roles === 1 ? "" : "s"}${r.recommended ? " · " + r.recommended.toLocaleString() + " recommended" : ""}</div></div><span class="muted">→</span></a>`).join("")
    : `<div class="empty">No roles here for this view yet.</div>`;
  return head + `<div class="mapwrap"><div class="card maplist"><div class="card-h"><h2>${us ? "States" : "Countries"}</h2><span class="small muted num">${totals.roles.toLocaleString()} roles</span></div><div class="rows">${list}</div></div>
  <div class="card mapbox"><div class="mapinner${us ? "" : " tall"}"><svg viewBox="0 0 ${m.w} ${m.h}" role="img" aria-label="Map of open roles by ${us ? "state" : "country"}">${m.shapes.map((s) => `<path d="${s.d}" data-place="${s.id}" style="fill:${fill(s.id)}"><title>${esc(s.name)}${by[s.id] ? ": " + by[s.id].companies.toLocaleString() + " companies, " + by[s.id].roles.toLocaleString() + " roles" : ": no roles"}</title></path>`).join("")}</svg>
  ${top.map((r) => `<a class="mpill" href="#jobs" data-place="${esc(r.code)}" style="left:${(pos[r.code].x / m.w * 100).toFixed(1)}%;top:${(pos[r.code].y / m.h * 100).toFixed(1)}%"><b>${esc(placeName(r.code))}</b><span class="num">${r.roles.toLocaleString()} roles</span></a>`).join("")}</div>
  <div class="small muted" style="padding:0 16px 14px">Darker means more open roles. Click a place to see its roles. A role open in several places counts in each.</div></div></div>`;
}

document.addEventListener("submit", (e) => {
  if (e.target.id !== "form-watch") return;
  e.preventDefault();
  const name = $("w-name").value.trim(), url = $("w-url").value.trim();
  if (!name) return;
  if (!safeUrl(url)) { toast("The link must start with https://"); return; }
  watchSave((list) => list.push({ name, url, checked: "" }));
  toast(name + " added to your watch list");
});
