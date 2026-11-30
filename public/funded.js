// "Recently funded": companies that have just raised money, with what they have open.
// Loaded before app.js and uses its helpers (S, esc, fmt, toast, render, ava, slug, ...) when called.
const FD = { rounds: ["Series A", "Series B"], region: "", hiring: false, state: "new", roles: null, loading: false, busy: "", at: 0 };
try { const s = JSON.parse(localStorage.getItem("jst-funded") || "null"); if (s) Object.assign(FD, { rounds: s.rounds || FD.rounds, region: s.region || "", hiring: !!s.hiring }); } catch (e) {}
const fdKeep = () => { try { localStorage.setItem("jst-funded", JSON.stringify({ rounds: FD.rounds, region: FD.region, hiring: FD.hiring })); } catch (e) {} };
const fdPost = (path, body) => fetch("/api/funding/" + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) }).then((r) => r.json().catch(() => ({})).then((j) => ({ status: r.status, ...j })));
const FD_ROUNDS = [["Series A", "Series A"], ["Series B", "Series B"], ["Seed", "Seed"], ["Series C", "Series C and later"], ["Not stated", "Round not stated"]];
const fdRoundKey = (r) => (r === "Pre-seed" ? "Seed" : r === "Series D or later" || r === "Other" ? "Series C" : r || "Not stated");
function fdLoadRoles() {
  if (FD.loading || Date.now() - FD.at < 60000) return;
  FD.loading = true;
  fetch("/api/funding/roles", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})).then((o) => { FD.loading = false; FD.at = Date.now(); FD.roles = o || {}; if (location.hash === "#funded") safeRender(); });
}
function vFunded() {
  fdLoadRoles();
  const st = S.fundingStatus || {}, all = Object.entries(S.funding || {}).map(([id, d]) => ({ id, ...d }));
  const hiddenInd = new Set((typeof J !== "undefined" && J.cfg && J.cfg.hideIndustries) || []);
  const rows = all.filter((d) => (FD.state === "hidden" ? d.state === "hidden" : FD.state === "saved" ? d.state === "saved" : d.state !== "hidden"))
    .filter((d) => !FD.rounds.length || FD.rounds.includes(fdRoundKey(d.round)))
    .filter((d) => !FD.region || d.region === FD.region || (!d.region && FD.region !== "other"))
    .filter((d) => !FD.hiring || (((FD.roles || {})[d.slug] || {}).matches || []).length)
    .sort((a, b) => String(b.date || b.at).localeCompare(String(a.date || a.at)));
  const li = (d, words) => "https://www.linkedin.com/search/results/people/?keywords=" + encodeURIComponent(d.company + " " + words);
  const row = (d) => {
    const r = (FD.roles || {})[d.slug], m = (r && r.matches) || [];
    const hire = !r ? "" : m.length ? `<a class="fd-hire yes" href="#jobs" data-jco="${esc(d.slug)}" data-jconame="${esc(d.company)}">${m.length} open role${m.length === 1 ? "" : "s"} match your search: ${m.slice(0, 2).map((x) => esc(x.title)).join(", ")}${m.length > 2 ? "…" : ""}</a>` : r.board ? `<span class="fd-hire">No matching role posted yet. ${r.open ? r.open + " other open role" + (r.open === 1 ? "" : "s") + "." : ""} A good time to reach out early.</span>` : `<span class="fd-hire muted">No readable job board found for this company yet.</span>`;
    return `<div class="fd-row${d.state === "saved" ? " saved" : ""}"><div class="fd-main"><div class="fd-top">${ava(d.company, d.slug)}<div style="min-width:0"><div class="fd-name">${esc(d.company)}</div><div class="small muted">${[d.country, d.industry ? d.industry + " (as filed)" : "", d.legal ? "filed with the SEC as " + d.legal : "", d.date ? ((d.sources || []).every((x) => x.kind === "Filing") ? "first sale " : "announced ") + fmt(d.date) : ""].filter(Boolean).map(esc).join(" · ")}</div></div>
        <div class="fd-tags"><span class="tag" style="--c:var(--s-offer)">${esc(d.round === "Not stated" ? "Round not stated" : d.round)}</span>${d.amount ? `<span class="fd-amt num">${esc(d.amount)}</span>` : d.amountBand ? `<span class="fd-amt num" title="ZoomInfo's range for this round. Get round details fetches the exact figure.">${esc(d.amountBand)}</span>` : ""}</div></div>
      ${d.what ? `<div class="fd-what">${esc(d.what)}${d.whatFrom === "website" && safeUrl(d.website) ? ` <a class="small muted" href="${esc(safeUrl(d.website))}" target="_blank" rel="noopener" title="Written by AI from this website's own text">from their website ↗</a>` : ""}</div>` : ""}
      ${d.revenue || d.employees ? `<div class="small"><span class="muted">ZoomInfo estimate:</span> ${[d.revenue ? "about " + esc(d.revenue) + " a year in revenue" : "", d.employees ? Number(d.employees).toLocaleString() + " employee" + (d.employees === 1 ? "" : "s") : ""].filter(Boolean).join(" · ")}</div>` : ""}
      ${(d.investors || []).length ? `<div class="small muted">Investors: ${d.investors.map(esc).join(", ")}</div>` : ""}
      ${hire}
      <div class="small muted">Source: ${(d.sources || []).map((s) => (safeUrl(s.url) ? `<a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener" title="${esc(s.title || "")}">${esc(s.name)}${s.kind === "Press release" ? ", press release" : s.kind === "Filing" ? " filing" : ""} ↗</a>` : esc(s.name + (s.title ? ": " + s.title : "")))).join(" · ")}</div></div>
      <div class="fd-acts">${d.zoomId && !d.detailed ? `<button class="btn" data-fdact="details" data-id="${esc(d.id)}"${FD.busy === d.id ? " disabled" : ""} title="Uses one ZoomInfo credit">${FD.busy === d.id ? "Fetching…" : "Get round details"}</button>` : ""}
        <a class="btn" href="${esc(li(d, "founder OR CEO"))}" target="_blank" rel="noopener">Founders ↗</a><a class="btn" href="${esc(li(d, "CRO OR VP Sales OR Head of Sales"))}" target="_blank" rel="noopener">Sales leaders ↗</a>
        ${d.state === "hidden" ? `<button class="link-btn" data-fdact="new" data-id="${esc(d.id)}">Restore</button>` : `<button class="btn" data-fdact="${d.state === "saved" ? "new" : "save"}" data-id="${esc(d.id)}">${d.state === "saved" ? "★ Saved" : "☆ Save"}</button><button class="link-btn" data-fdact="hide" data-id="${esc(d.id)}">Hide</button>`}</div></div>`;
  };
  const chip = (attr, label, on) => `<button type="button" class="chip" ${attr} aria-pressed="${!!on}">${label}</button>`;
  return `<div class="head"><div><h1>Recently funded</h1><div class="muted">Companies that just raised money, read from SEC filings, their own announcements and funding news${st.lastRun ? " · checked " + fmt(String(st.lastRun)) : ""}</div></div>
    <div class="head-actions"><button class="btn" data-fd="refresh"${st.running ? " disabled" : ""}>${st.running ? "Checking…" : "↻ Check now"}</button></div></div>
    ${st.error ? `<div class="rz-note warn">${esc(st.error)}</div>` : ""}
    <div class="toolbar">${FD_ROUNDS.map(([k, l]) => chip(`data-fdround="${k}"`, l, FD.rounds.includes(k))).join("")}</div>
    <div class="toolbar">${chip('data-fdregion=""', "Everywhere", !FD.region)}${chip('data-fdregion="us"', "United States", FD.region === "us")}${chip('data-fdregion="europe"', "Europe", FD.region === "europe")}<span class="fd-sep"></span>${chip("data-fdhiring", "Hiring for my roles", FD.hiring)}${chip('data-fdstate="saved"', "Saved", FD.state === "saved")}${chip('data-fdstate="hidden"', "Hidden", FD.state === "hidden")}</div>
    <div class="small muted">${rows.length} compan${rows.length === 1 ? "y" : "ies"} shown of ${all.filter((d) => d.state !== "hidden").length}. Every figure comes from the linked source. Rounds with no series named are shown as "Round not stated".${(st.failed || []).length ? " Could not read on the last check: " + st.failed.map(esc).join(", ") + "." : ""}</div>
    <div class="card fd-list">${rows.length ? rows.map(row).join("") : `<div class="empty">${all.length ? "Nothing matches these filters. Try adding a round or choosing Everywhere." : st.running ? "Reading the latest announcements now. This takes a minute." : st.lastRun ? "No funding rounds found yet. New ones appear here as they are announced." : "The first check has not run yet. Click Check now."}</div>`}</div>`;
}
document.addEventListener("click", (e) => {
  if (location.hash !== "#funded") return;
  const t = (sel) => e.target.closest && e.target.closest(sel);
  let b;
  if (t('[data-fd="refresh"]')) return void fdPost("refresh").then(() => toast("Checking for new funding rounds. This takes a minute."));
  if ((b = t("[data-fdround]"))) { const k = b.dataset.fdround; FD.rounds = FD.rounds.includes(k) ? FD.rounds.filter((x) => x !== k) : FD.rounds.concat(k); fdKeep(); return render(); }
  if ((b = t("[data-fdregion]"))) { FD.region = b.dataset.fdregion; fdKeep(); return render(); }
  if (t("[data-fdhiring]")) { FD.hiring = !FD.hiring; fdKeep(); return render(); }
  if ((b = t("[data-fdstate]"))) { FD.state = FD.state === b.dataset.fdstate ? "new" : b.dataset.fdstate; return render(); }
  if ((b = t("[data-fdact]"))) {
    const id = b.dataset.id, act = b.dataset.fdact;
    if (act === "details") { FD.busy = id; render(); }
    return void fdPost("act", { id, action: act }).catch(() => ({ status: 0 })).then((o) => { FD.busy = ""; if (o.status !== 200) toast("That did not work. Try again."); else if (o.problem) toast(o.problem); else if (act === "details") toast("Round details added."); render(); });
  }
});
