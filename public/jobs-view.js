// The Jobs screen layout: filter pills across the top, a list of roles on the
// left, and the selected role's details on the right. Loaded after jobs.js,
// which holds the data loading, the filters' state (J) and the click handlers.
const JD = { cache: {}, loading: "" }; // full posting text per job id
const isNarrow = () => window.matchMedia("(max-width: 860px)").matches;

function jobDaysAgo(d) {
  if (!d) return "";
  const p = d.split("-").map(Number), days = Math.round((new Date(new Date().toDateString()) - new Date(p[0], p[1] - 1, p[2])) / 86400000);
  return days <= 0 ? "Posted today" : days === 1 ? "Posted yesterday" : days < 31 ? `Posted ${days} days ago` : "Posted " + fmt(d);
}
const jobAva = (j) => ava(j.company, j.slug);

function jobRow(j) {
  const good = j.rec != null && j.rec >= 75;
  const line2 = [j.location, j.workplace].filter(Boolean).join(" · ");
  const line3 = [j.comp, jobDaysAgo(j.posted)].filter(Boolean).join(" · ");
  return `<button class="jrow${J.sel === j.id ? " sel" : ""}" data-jrow="${esc(j.id)}">${jobAva(j)}<span class="jrow-main"><b>${esc(j.title)}</b><span>${esc(j.company)}</span>${line2 ? `<span class="muted">${esc(line2)}</span>` : ""}<span class="muted">${esc(line3)}</span>${typeof hxFlag === "function" ? hxFlag(j) : ""}</span><span class="jrow-flag">${j.tracked ? `<span class="tag">Queued</span>` : good ? `<span class="tag rec">Recommended</span>` : j.rec != null ? `<span class="tag">Fit ${j.rec}</span>` : j.match ? `<span class="tag hit">Match</span>` : ""}</span></button>`;
}

function jobBlocks(blocks) {
  let html = "", inList = false;
  for (const b of blocks) {
    if (b.t === "li") {
      if (!inList) { html += "<ul>"; inList = true; }
      html += `<li>${esc(b.x)}</li>`;
      continue;
    }
    if (inList) { html += "</ul>"; inList = false; }
    html += b.t === "h" ? `<h3>${esc(b.x)}</h3>` : `<p>${esc(b.x)}</p>`;
  }
  return html + (inList ? "</ul>" : "");
}

// The AI fit card: the score, why, the gap, any deal-breaker, and the five parts behind the number.
const FIT_PARTS = [["level", "Level"], ["domain", "Kind of role"], ["location", "Location"], ["pay", "Pay"], ["company", "Company"]];
function jobFit(j) {
  let d = {};
  try { d = j.rec_detail ? JSON.parse(j.rec_detail) : {}; } catch (e) {}
  const good = j.rec >= 75, parts = d.parts || {}, has = FIT_PARTS.some(([k]) => parts[k] != null);
  return `<div class="jd-fit${good ? " good" : ""}${d.dealbreaker ? " stop" : ""}"><div><b>AI fit ${j.rec}</b>${good ? ` <span class="tag rec">Recommended</span>` : ""}${j.rec_deep === 1 ? ` <span class="tag" title="The stronger model read the full posting">Read in depth</span>` : ""}</div>
    ${d.dealbreaker ? `<div class="small"><b>Deal-breaker:</b> ${esc(d.dealbreaker)}</div>` : ""}
    ${j.rec_reason ? `<div class="small"><b>Why:</b> ${esc(j.rec_reason)}</div>` : ""}
    ${d.gap ? `<div class="small"><b>Gap:</b> ${esc(d.gap)}</div>` : ""}
    ${has ? `<div class="fitparts">${FIT_PARTS.filter(([k]) => parts[k] != null).map(([k, l]) => `<div><span>${l}</span><span class="fitbar"><i style="width:${parts[k]}%" class="${parts[k] >= 75 ? "hi" : parts[k] >= 50 ? "mid" : "lo"}"></i></span><b class="num">${parts[k]}</b></div>`).join("")}</div>` : ""}
    ${(S.fit || {}).done ? "" : `<div class="small muted">Scores get sharper once you do the <a href="#fit">fit profile</a>.</div>`}</div>`;
}
function jobDetail() {
  const j = J.rows.find((x) => x.id === J.sel);
  if (!j) return `<div class="jd-empty muted">${J.loaded && J.rows.length ? "Choose a role on the left to see its details." : ""}</div>`;
  const u = safeUrl(j.url), good = j.rec != null && j.rec >= 75, d = JD.cache[j.id];
  if (!d && JD.loading !== j.id) jobDetailLoad(j.id);
  return `<button class="btn jd-back" data-jback>${"‹"} All roles</button>
    <div class="jd-top"><div class="jd-co">${jobAva(j)}<div style="min-width:0"><a href="#jobs" data-jco="${esc(j.slug)}" data-jconame="${esc(j.company)}" class="jd-coname" title="Show only this company's roles">${esc(j.company)}</a><div class="small muted">${[j.industry && j.industry !== "Other" ? j.industry : "", j.size ? Number(j.size).toLocaleString() + " open role" + (j.size === 1 ? "" : "s") : ""].filter(Boolean).map(esc).join(" · ")}</div></div></div>
      <div class="actions">${J.hidden ? `<button class="btn" data-jdismiss="${esc(j.id)}" data-undo="1">Restore</button>` : j.tracked ? `<span class="tag">In your queue</span>` : `<button class="btn" data-jdismiss="${esc(j.id)}" title="Hide this role for good">Not for me</button><button class="btn" data-jtrack="${esc(j.id)}">Add to queue</button>`}${u ? `<a class="btn primary" href="${esc(u)}" target="_blank" rel="noopener">Apply ↗</a>` : ""}</div></div>
    <h2 class="jd-title">${esc(j.title)}</h2>
    <div class="small muted">${[j.func && j.func !== "Other" ? j.func : "", jobDaysAgo(j.posted)].filter(Boolean).map(esc).join(" · ")}</div>
    <div class="kmeta jd-tags">${j.location ? `<span class="pilltag">${PIN}${esc(j.location)}</span>` : ""}<span class="pilltag">${esc(j.comp || "No salary listed")}</span>${j.workplace ? `<span class="pilltag">${esc(j.workplace)}</span>` : ""}${j.level ? `<span class="pilltag">${esc(j.level === "Head" ? "Head of" : j.level === "Individual" ? "Individual role" : j.level + " level")}</span>` : ""}</div>
    ${typeof hxNote === "function" ? hxNote(j) : ""}
    ${j.rec != null ? jobFit(j) : j.match ? `<div class="jd-fit"><div><b>Matches your search</b></div><div class="small">Role type: ${esc(j.match)}</div></div>` : ""}
    <div class="jd-about"><div class="jd-about-h"><h3>About the job</h3></div>
      ${!d ? `<p class="muted">Loading the posting…</p>` : d.blocks.length ? jobBlocks(d.blocks) : `<p class="muted">The full posting could not be loaded here. Use Apply to read it on the company's site.</p>`}</div>`;
}
function jobDetailLoad(id) {
  JD.loading = id;
  fetch("/api/jobs/detail?id=" + encodeURIComponent(id), { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : { blocks: [] }))
    .catch(() => ({ blocks: [] }))
    .then((o) => {
      JD.cache[id] = { blocks: Array.isArray(o.blocks) ? o.blocks : [] };
      if (JD.loading === id) JD.loading = "";
      const el = document.getElementById("jobs-detail");
      if (el && J.sel === id) el.innerHTML = jobDetail();
    });
}

// ---- The filter panel: an accordion of filter groups, like a sales-research tool ----
const F_KEYS = ["titles", "level", "sub", "func", "type", "minpay", "minrec", "not", "company", "industry", "size", "region", "place", "workplace"];
const fList = (k) => (J[k] ? String(J[k]).split(k === "level" ? "," : "|").filter(Boolean) : []);
const fCount = () => F_KEYS.filter((k) => J[k]).length + (J.fresh ? 1 : 0) + (J.paid ? 1 : 0) + (J.hidden ? 1 : 0);
// The panel starts open only on a wide screen, where it has its own column.
J.panel = innerWidth >= 1500;
try { if (localStorage.getItem("jst-panel") === "0") J.panel = false; } catch (e) {}
J.open = J.open || { level: true };
J.find = "";

function jobsPanel() {
  const esc2 = esc, n = fCount();
  const check = (key, v, label, count) => `<label class="fcheck"><input type="checkbox" data-fmulti="${key}" data-v="${esc2(v)}"${fList(key).includes(v) ? " checked" : ""}> <span>${esc2(label)}</span>${count != null ? `<span class="fnum num">${Number(count).toLocaleString()}</span>` : ""}</label>`;
  const radio = (key, v, label) => `<label class="fcheck"><input type="checkbox" data-fone="${key}" data-v="${esc2(v)}"${J[key] === v ? " checked" : ""}> <span>${esc2(label)}</span></label>`;
  const tag = (key, v, label) => `<button class="ftag" data-ftag="${key}" data-v="${esc2(v)}" title="Remove this filter">${esc2(label)} <span aria-hidden="true">✕</span></button>`;
  const tags = (key, labelOf = (v) => v) => fList(key).map((v) => tag(key, v, labelOf(v))).join("");
  const sizeName = Object.fromEntries(J_SIZES), levelName = Object.fromEntries(J_LEVELS), regionName = Object.fromEntries(J_REGIONS);
  const types = ((J.cfg && J.cfg.types) || []).filter((t) => t.on && t.name);
  const hiddenInd = (J.cfg && J.cfg.hideIndustries) || [];
  const indList = Object.entries((J.ind && J.ind.by) || {}).filter(([name]) => !hiddenInd.includes(name)).sort((a, b) => b[1] - a[1]);
  const funcs = Object.entries(J.facets || {});
  const names = Object.entries((window.MAPS && MAPS.names) || {}).filter(([c]) => c !== "US" && c !== "EU").sort((a, b) => a[1].localeCompare(b[1]));
  const places = { us: [["US", "Remote or not stated"]].concat(names.filter(([c]) => c.startsWith("US-"))), eu: [["EU", "Remote or not stated"]].concat(names.filter(([c]) => !c.startsWith("US"))) };
  // One accordion row: a heading with the applied values as removable tags, and a body.
  const row = (id, label, applied, body, words) => {
    const open = !!J.open[id];
    return `<div class="frow${open ? " open" : ""}" data-frow-wrap data-words="${esc2((label + " " + (words || "")).toLowerCase())}"><button class="frow-h" data-frow="${id}" aria-expanded="${open}"><span>${label}</span><span class="frow-mark" aria-hidden="true">${open ? "−" : "+"}</span></button>${applied ? `<div class="ftags">${applied}</div>` : ""}${open ? `<div class="frow-b">${body}</div>` : ""}</div>`;
  };
  const saved = (J.saved && J.saved.list) || [];
  return `<div class="fpanel-h"><div class="fpanel-t"><b>Filters</b>${n ? `<span class="pill-n">${n}</span>` : ""}${n ? `<button class="link-btn" data-jclear>Clear all</button>` : ""}</div><button class="ficon" data-fpanel aria-label="Hide filters" title="Hide filters">‹</button></div>
  <input class="input ffind" type="search" id="f-find" value="${esc2(J.find)}" placeholder="Search filters" aria-label="Search filters">
  <div class="fsaved">${saved.map((s, i) => `<span class="fsave"><button class="chip" data-fload="${i}" title="Apply this saved search">${esc2(s.name)}</button><button class="fx" data-fdel="${i}" aria-label="Delete saved search ${esc2(s.name)}">✕</button></span>`).join("")}${n ? (J.saving ? `<form id="form-fsave" class="fsaveform"><input class="input" id="f-savename" placeholder="Name this search" aria-label="Name this search" maxlength="40" required><button class="btn" type="submit">Save</button></form>` : `<button class="link-btn" data-fsave>Save this search</button>`) : ""}</div>
  <div class="fsect">Role</div>
  ${row("titles", "Job title", tags("titles"), `<input class="input" data-jtitles value="${esc2(fList("titles").join(", "))}" placeholder="VP Partnerships, Head of Alliances" aria-label="Job titles"><span class="small muted">Separate titles with commas. A role shows if it matches any of them.</span>`, "title role name")}
  ${row("level", "Seniority", tags("level", (v) => levelName[v] || v), J_LEVELS.map(([v, l]) => `<label class="fcheck"><input type="checkbox" data-jlevel="${v}"${fList("level").includes(v) ? " checked" : ""}> <span>${l}</span></label>`).join(""), "management level vp director head manager c-level individual experience")}
  ${J.tab === "sales" ? row("sub", "Category", J.sub ? tag("sub", J.sub, J.sub) : "", radio("sub", "Sales", "Sales") + radio("sub", "Partnerships", "Partnerships"), "sales partnerships function department") : row("func", "Category", tags("func"), funcs.map(([f, c]) => check("func", f, f, c)).join("") || `<span class="small muted">No categories yet.</span>`, "function department " + funcs.map(([f]) => f).join(" "))}
  ${types.length ? row("type", "Your role types", tags("type"), types.map((t) => check("type", t.name, t.name)).join(""), "role types match " + types.map((t) => t.name).join(" ")) : ""}
  ${row("pay", "Pay", (J.paid ? tag("paid", "1", "Shows pay") : "") + (J.minpay ? tag("minpay", J.minpay, Number(J.minpay) / 1000 + "K or more") : ""), `<label class="fcheck"><input type="checkbox" data-jf="paid" data-v="1"${J.paid ? " checked" : ""}> <span>Only roles that show pay</span></label><select class="input jselect" data-jselect="minpay" aria-label="Minimum pay"><option value="">Any amount</option>${[150, 200, 250, 300, 400].map((k) => `<option value="${k * 1000}"${J.minpay === String(k * 1000) ? " selected" : ""}>${k}K or more</option>`).join("")}</select>`, "salary compensation pay")}
  ${J.recs && J.recs.enabled ? row("minrec", "AI fit score", J.minrec ? tag("minrec", J.minrec, J.minrec + " or higher") : "", [["60", "60 or higher"], ["75", "75 or higher, recommended"], ["85", "85 or higher"]].map(([v, l]) => radio("minrec", v, l)).join(""), "ai fit score recommended match") : ""}
  ${row("posted", "Posted", J.fresh ? tag("fresh", "1", "New this week") : "", `<label class="fcheck"><input type="checkbox" data-jf="fresh" data-v="1"${J.fresh ? " checked" : ""}> <span>New this week</span></label>`, "date new recent")}
  ${row("hidden", "Roles I hid", J.hidden ? tag("hidden", "1", "Showing hidden roles") : "", `<label class="fcheck"><input type="checkbox" data-jf="hidden" data-v="1"${J.hidden ? " checked" : ""}> <span>Show only roles I marked "Not for me"</span></label><span class="small muted">Use Restore on a role to bring it back.</span>`, "hidden not for me dismissed restore")}
  ${row("not", "Hide titles containing", fList("not").length || J.not ? J.not.split(",").map((w) => w.trim()).filter(Boolean).map((w) => tag("not", w, w)).join("") : "", `<input class="input" data-jnot value="${esc2(J.not)}" placeholder="federal, SMB, contract" aria-label="Hide titles containing"><span class="small muted">Separate words with commas. Remembered on this device.</span>`, "exclude hide words")}
  <div class="fsect">Company</div>
  ${row("company", "Company name", J.company ? tag("company", J.company, J.companyName || J.company) : "", `<span class="small muted">Click a company's name on any role to see only its openings. Or type the name in the search box above the list.</span>`, "company name employer")}
  ${indList.length ? row("industry", "Industry", tags("industry"), `<div class="fscroll">${indList.map(([name, c]) => check("industry", name, name, c)).join("")}</div>${hiddenInd.length ? `<span class="small muted">Hidden in Settings: ${esc2(hiddenInd.join(", "))}.</span>` : ""}`, "industry sector " + indList.map(([i]) => i).join(" ")) : ""}
  ${row("size", "Company size", J.size ? tag("size", J.size, sizeName[J.size] || J.size) : "", J_SIZES.map(([v, l]) => radio("size", v, l)).join("") + `<span class="small muted">Size is judged by how many roles the company has open.</span>`, "size employees small large open roles")}
  ${row("loc", "Location", tags("region", (v) => regionName[v] || v) + (J.place ? tag("place", J.place, placeName(J.place)) : ""), J_REGIONS.map(([v, l]) => check("region", v, l)).join("") + `<select class="input jselect" data-jselect="place" aria-label="State or country"><option value="">Any state or country</option><optgroup label="United States">${places.us.map(([c, nm]) => `<option value="${c}"${J.place === c ? " selected" : ""}>${esc2(nm)}</option>`).join("")}</optgroup><optgroup label="Europe">${places.eu.map(([c, nm]) => `<option value="${c}"${J.place === c ? " selected" : ""}>${esc2(nm)}</option>`).join("")}</optgroup></select>`, "location state country city remote united states europe")}
  ${row("workplace", "Workplace", tags("workplace"), ["Remote", "Hybrid", "Onsite"].map((v) => check("workplace", v, v)).join(""), "remote hybrid onsite office")}`;
}

// The search box and one-click shortcuts above the list.
function jobsQuick() {
  const n = fCount(), card = (attrs, on, title, sub) => `<button class="qcard" ${attrs} aria-pressed="${on}"><b>${title}</b><span>${sub}</span></button>`;
  return `${J.panel ? "" : `<button class="btn" data-fpanel>Filters${n ? ` <span class="pill-n">${n}</span>` : ""}</button>`}
    ${J.recs && J.recs.enabled ? card(`data-fone="minrec" data-v="75"`, J.minrec === "75", "Recommended for me", "AI fit 75 or higher") : ""}
    ${card(`data-jf="fresh" data-v="1"`, J.fresh, "New this week", "Posted in the last 7 days")}
    ${card(`data-fmulti="workplace" data-v="Remote"`, fList("workplace").includes("Remote"), "Remote", "Work from anywhere")}
    ${card(`data-jf="paid" data-v="1"`, J.paid, "Shows pay", "Salary is listed")}`;
}

function jobsBody() {
  // Keep a role selected on a wide screen. On a phone the list shows first.
  if (!J.rows.some((x) => x.id === J.sel)) J.sel = !isNarrow() && J.rows[0] ? J.rows[0].id : "";
  let list;
  if (J.error) list = `<div class="empty">The jobs list can't be reached right now.</div>`;
  else if (!J.loaded) list = `<div class="empty">Loading roles…</div>`;
  else if (!J.rows.length) list = `<div class="empty">${J.counts && !J.counts.open ? "No roles collected yet. Use Scan now to read your companies' job boards." : J.tab === "matches" ? "No new matches. Adjust what to look for in Settings, or check Sales roles." : "No roles match these filters."}</div>`;
  else list = J.rows.map(jobRow).join("") + (J.rows.length < J.total ? `<div class="actions" style="justify-content:center;padding:12px"><button class="btn" data-jmore>Show more</button></div>` : "");
  const sorts = [["", J.tab === "matches" ? "Best fit" : "Newest"], J.tab === "matches" ? ["new", "Newest"] : ["fit", "Best fit"], ["company", "Company A to Z"], ["small", "Smallest companies"], ["big", "Largest companies"], ["pay", "Highest pay"]];
  return `<div class="jsplit card${J.sel ? " has-sel" : ""}"><div class="jlistcol"><div class="jlist-h"><span class="num">${J.loaded && !J.error ? `Found ${J.total.toLocaleString()} role${J.total === 1 ? "" : "s"}` : ""}</span><select class="jsort" data-jsort aria-label="Sort by">${sorts.map(([v, l]) => `<option value="${v}"${J.sort === v ? " selected" : ""}>${l}</option>`).join("")}</select></div><div class="jrows" id="jobs-rows">${list}</div></div><div class="jdetail" id="jobs-detail">${jobDetail()}</div></div>`;
}
// Redraw the filter panel, the shortcuts and the list after a change.
function jobsPaint() {
  const bar = document.getElementById("jobs-bar"), quick = document.getElementById("jobs-quick"), body = document.getElementById("jobs-body");
  const rows = document.getElementById("jobs-rows"), top = rows ? rows.scrollTop : 0, ptop = bar ? bar.scrollTop : 0;
  const typing = document.activeElement && bar && bar.contains(document.activeElement) && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName) && document.activeElement.type !== "checkbox";
  // Leave the panel alone while the user is typing in it.
  if (bar && !typing) { bar.innerHTML = jobsPanel(); bar.scrollTop = ptop; jobsFindApply(); }
  if (quick) quick.innerHTML = jobsQuick();
  if (body) body.innerHTML = jobsBody();
  const wrap = document.querySelector(".jwrap");
  if (wrap) wrap.classList.toggle("panel-open", !!J.panel);
  const again = document.getElementById("jobs-rows");
  if (again && J.keepScroll) again.scrollTop = top;
  J.keepScroll = false;
}
// "Search filters": show only the filter groups whose name or values match.
function jobsFindApply() {
  const q = (J.find || "").trim().toLowerCase();
  document.querySelectorAll("#jobs-bar [data-frow-wrap]").forEach((el) => { el.hidden = !!q && !el.dataset.words.includes(q); });
  document.querySelectorAll("#jobs-bar .fsect").forEach((el) => { el.hidden = !!q; });
}

function vJobs() {
  const tabs = `<div class="seg" role="group" aria-label="Which roles">${J_TABS.concat([J_WATCH]).map(([v, l]) => `<button data-jtab="${v}" aria-pressed="${J.tab === v}">${l}${v === "matches" && J.counts && J.counts.matches ? ` <span class="num">${J.counts.matches.toLocaleString()}</span>` : ""}</button>`).join("")}</div>`;
  if (J.tab === "watch") return `<div class="head"><h1>Jobs</h1><div class="head-actions">${tabs}</div></div>` + vWatch();
  if (!J.loaded && !J.loading) jobsLoad(false);
  const running = J.scan && J.scan.running;
  return `<div class="head"><h1>Jobs</h1><div class="head-actions">${tabs}<button class="btn" data-scan${running ? " disabled" : ""}>${running ? "Scanning…" : "Scan now"}</button></div></div>
  <div class="jwrap${J.panel ? " panel-open" : ""}"><div class="fback" data-fpanel></div><aside class="fpanel card" id="jobs-bar" aria-label="Filters">${jobsPanel()}</aside>
    <div class="jmaincol"><div class="jtopbar"><input class="input jsearch" type="search" id="jobs-q" value="${esc(J.q)}" placeholder="Search title, company or city" aria-label="Search jobs"><div class="qcards" id="jobs-quick">${jobsQuick()}</div></div>
    <div id="jobs-body">${jobsBody()}</div></div></div>
  <div class="small muted">${esc(jobsScanLine())} ${esc(recsLine())}</div>`;
}

const fSet = (key, list) => { J[key] = list.join(key === "level" ? "," : "|"); };
document.addEventListener("click", (e) => {
  const el = (sel) => e.target.closest && e.target.closest(sel);
  let b;
  // Choosing a role, and going back on a phone.
  if ((b = el("[data-jrow]"))) {
    J.sel = b.dataset.jrow;
    document.querySelectorAll(".jrow.sel").forEach((x) => x.classList.remove("sel"));
    b.classList.add("sel");
    const d = document.getElementById("jobs-detail"), split = document.querySelector(".jsplit");
    if (d) { d.innerHTML = jobDetail(); d.scrollTop = 0; }
    if (split) split.classList.add("has-sel");
    if (isNarrow() && split) split.scrollIntoView({ block: "start" });
    return;
  }
  if (el("[data-jback]")) { J.sel = ""; const split = document.querySelector(".jsplit"); if (split) split.classList.remove("has-sel"); return; }
  // The filter panel.
  if (el("[data-fpanel]")) { J.panel = !J.panel; try { localStorage.setItem("jst-panel", J.panel ? "1" : "0"); } catch (x) {} jobsPaint(); return; }
  if ((b = el("[data-frow]"))) { J.open[b.dataset.frow] = !J.open[b.dataset.frow]; jobsPaint(); return; }
  if ((b = el("[data-fmulti]"))) {
    const key = b.dataset.fmulti, set = new Set(fList(key)), v = b.dataset.v;
    set.has(v) ? set.delete(v) : set.add(v);
    fSet(key, [...set]); jobsReload(); jobsPaint(); return;
  }
  if ((b = el("[data-fone]"))) { const key = b.dataset.fone; J[key] = J[key] === b.dataset.v ? "" : b.dataset.v; jobsReload(); jobsPaint(); return; }
  if ((b = el("[data-ftag]"))) {
    const key = b.dataset.ftag, v = b.dataset.v;
    if (key === "fresh" || key === "paid" || key === "hidden") J[key] = false;
    else if (key === "not") { J.not = J.not.split(",").map((w) => w.trim()).filter((w) => w && w !== v).join(", "); jobsSaveNot(); }
    else if (["titles", "level", "func", "type", "industry", "region", "workplace"].includes(key)) fSet(key, fList(key).filter((x) => x !== v));
    else { J[key] = ""; if (key === "company") J.companyName = ""; }
    jobsReload(); jobsPaint(); return;
  }
  // Saved searches.
  if (el("[data-fsave]")) { J.saving = true; jobsPaint(); const i = document.getElementById("f-savename"); if (i) i.focus(); return; }
  if ((b = el("[data-fload]"))) {
    const s = ((J.saved && J.saved.list) || [])[Number(b.dataset.fload)];
    if (!s) return;
    for (const k of F_KEYS) J[k] = "";
    J.companyName = ""; J.fresh = false; J.paid = false;
    Object.assign(J, s.f || {});
    J.tab = ["sales", "matches", "all"].includes(s.tab) ? s.tab : J.tab;
    J.loaded = false; render(); toast("Applied: " + s.name); return;
  }
  if ((b = el("[data-fdel]"))) {
    const list = ((J.saved && J.saved.list) || []).slice();
    list.splice(Number(b.dataset.fdel), 1);
    J.saved = { list };
    S.db.doc("settings/searches").set(J.saved).catch(() => toast("That change was not saved."));
    jobsPaint();
  }
});
document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.dataset && "jtitles" in t.dataset) { J.titles = t.value.split(",").map((x) => x.trim()).filter(Boolean).join("|"); jobsReload(); jobsPaint(); }
});
document.addEventListener("input", (e) => {
  if (e.target.id === "f-find") { J.find = e.target.value; jobsFindApply(); }
});
document.addEventListener("submit", (e) => {
  if (e.target.id !== "form-fsave") return;
  e.preventDefault();
  const name = document.getElementById("f-savename").value.trim();
  if (!name) return;
  const f = {};
  for (const k of F_KEYS.concat(["companyName"])) if (J[k]) f[k] = J[k];
  if (J.fresh) f.fresh = true;
  if (J.paid) f.paid = true;
  const list = ((J.saved && J.saved.list) || []).filter((s) => s.name !== name).concat([{ name, tab: J.tab, f }]).slice(-12);
  J.saved = { list }; J.saving = false;
  S.db.doc("settings/searches").set(J.saved).then(() => toast("Saved: " + name)).catch(() => toast("That search was not saved."));
  if (document.activeElement) document.activeElement.blur();
  jobsPaint();
});
window.claude.use("db").then((db) => {
  if (db) db.doc("settings/searches").onSnapshot((s) => { J.saved = s.exists ? s.data() : null; if (typeof safeRender === "function") safeRender(); }, () => {});
});
