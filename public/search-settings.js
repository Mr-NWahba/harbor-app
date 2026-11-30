// "Job search" in Settings: the kinds of role the daily scan looks for, where, and what to skip.
// Loaded after jobs.js (uses J, saveSearch, listText) and before app.js.
const SR = { key: "", prev: null, loading: false, adv: -1, text: "", sug: null, busy: false, last: null };
const SR_ABOUT = {
  "Regional sales leadership": "VP, Head of, Director and regional leaders in sales, revenue and go-to-market.",
  "General manager": "General managers, country managers, managing directors and heads of a region.",
  "Senior individual seller": "Senior sellers with no team: strategic, enterprise and named account executives.",
  "Partnerships leadership": "Leaders of partnerships, alliances, channel and ecosystem teams.",
};
const SR_REGIONS = [["us", "United States"], ["europe", "Europe"], ["remote", "Remote, anywhere"], ["other", "Rest of world"]];
const srPost = (path, body) => fetch("/api/search/" + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) }).then((r) => r.json().catch(() => ({})).then((j) => ({ status: r.status, ...j })));
// A plain sentence for a role type: its saved one, a known default, or one built from its rules.
function srAbout(t) {
  if (t.about) return t.about;
  if (SR_ABOUT[t.name]) return SR_ABOUT[t.name];
  const inc = (t.include || []).slice(0, 5).join(", ");
  return inc ? `Titles that mention ${inc}${(t.also || []).length ? ", at " + t.also.slice(0, 4).join(", ") + " level" : ""}.` : "No title words set yet. Open Advanced to add some.";
}
// Ask the server what the current setup catches. Only asks again when the setup has changed.
function srLoad() {
  const c = J.cfg;
  if (!c) return;
  const key = JSON.stringify([c.types, c.exclude, c.regions]);
  if (key === SR.key || SR.loading) return;
  SR.loading = true;
  srPost("preview", { cfg: c }).catch(() => ({ status: 0 })).then((o) => {
    SR.loading = false; SR.key = key;
    if (o.status === 200) {
      // Tell the user what their last change did.
      if (SR.last != null && o.total !== SR.last) { const d = o.total - SR.last; toast(`Search updated. ${o.total.toLocaleString()} roles match now, ${Math.abs(d).toLocaleString()} ${d > 0 ? "more" : "fewer"} than before.`); }
      SR.last = o.total; SR.prev = o;
    }
    if (location.hash === "#settings") safeRender();
  });
}
// An industry is Wanted (Fit profile), Avoided (hidden everywhere), or left alone.
function srIndustryState(name) {
  if (((J.cfg || {}).hideIndustries || []).includes(name)) return "avoid";
  return (((S.fit || {}).answers || {}).industries || {})[name] === "want" ? "want" : "";
}
function srSetIndustry(name, state) {
  saveSearch((c) => { const set = new Set(c.hideIndustries || []); state === "avoid" ? set.add(name) : set.delete(name); c.hideIndustries = [...set]; });
  const cur = Object.assign({}, ((S.fit || {}).answers || {}).industries || {});
  cur[name] = state;
  S.fit = Object.assign({}, S.fit || {}, { answers: Object.assign({}, (S.fit || {}).answers || {}, { industries: cur }) });
  S.db.doc("settings/fit").update({ answers: { industries: { [name]: state } } }).catch(() => {});
}
function jobSearchCard() {
  const c = J.cfg;
  if (!c) return "";
  srLoad();
  const types = c.types || [], r = c.regions || {}, p = SR.prev, per = (i) => (p && p.types && p.types[i]) || null;
  const names = [...new Set(Object.keys((J.ind && J.ind.by) || {}).concat(typeof FIT_INDUSTRIES !== "undefined" ? FIT_INDUSTRIES : []))].filter((n) => n !== "Other").sort();
  const card = (t, i) => {
    const x = per(i), open = SR.adv === i;
    return `<div class="sr-type${t.on ? "" : " off"}"><div class="sr-type-h"><button type="button" class="rz-toggle sr-switch" data-srtoggle="${i}" aria-pressed="${!!t.on}" aria-label="${t.on ? "Stop" : "Start"} looking for ${esc(t.name || "this kind of role")}"><i></i></button>
        <div class="sr-type-main"><b>${esc(t.name || "Unnamed")}</b><div class="small muted">${esc(srAbout(t))}</div>
          ${x ? `<div class="sr-count"><span class="num">${x.count.toLocaleString()}</span> open role${x.count === 1 ? "" : "s"} ${t.on ? "match" : "would match"}${x.examples.length ? `<span class="muted"> · for example ${x.examples.map((e) => esc(e.title) + " at " + esc(e.company)).join(", ")}</span>` : ""}</div>` : `<div class="small muted">Counting…</div>`}</div>
        <div class="sr-type-acts"><button type="button" class="link-btn" data-sradv="${i}">${open ? "Close" : "Advanced"}</button></div></div>
      ${open ? `<div class="sr-adv"><label class="f">Name<input class="input" data-st="name" data-i="${i}" value="${esc(t.name || "")}"></label>
        <label class="f">A title must include one of these words<input class="input" data-st="include" data-i="${i}" value="${esc(listText(t.include))}"></label>
        <div class="formgrid"><label class="f">And also one of these (optional)<input class="input" data-st="also" data-i="${i}" value="${esc(listText(t.also))}"></label><label class="f">Skip titles with these words<input class="input" data-st="exclude" data-i="${i}" value="${esc(listText(t.exclude))}"></label></div>
        <div class="actions" style="justify-content:space-between"><span class="small muted">Separate words with commas. Saved when you click out of a box.</span><button type="button" class="link-btn sr-rm" data-srrm="${i}">${SR.rm === i ? "Click again to remove" : "Remove this kind of role"}</button></div></div>` : ""}</div>`;
  };
  const s = SR.sug;
  return `<div class="card"><div class="card-h"><h2>Job search</h2><span class="small muted">${p ? p.total.toLocaleString() + " open roles match right now" : "What the daily scan looks for"}</span></div><div class="card-b sr">
    <div class="sr-sec"><h3>Roles I'm looking for</h3><div class="small muted">Switch a kind of role on or off. The count shows what each one catches today.</div>
      ${types.map(card).join("") || `<div class="muted">No kinds of role yet. Add one below.</div>`}</div>
    <div class="sr-sec"><h3>Add a kind of role</h3><div class="small muted">Describe it in plain words and the app works out the title rules for you.</div>
      <div class="rz-add"><input class="input" id="sr-text" value="${esc(SR.text)}" placeholder="For example: Chief of Staff roles, or VP Customer Success"><button type="button" class="btn" data-srsuggest${SR.busy ? " disabled" : ""}>${SR.busy ? "Working it out…" : "Suggest"}</button></div>
      ${SR.err ? `<div class="rz-note warn">${esc(SR.err)}</div>` : ""}
      ${s ? `<div class="rz-sug"><span class="eyebrow">Suggested</span><div><b>${esc(s.type.name)}</b><div class="small">${esc(s.type.about)}</div></div>
        <div class="sr-count"><span class="num">${(((s.preview.types || []).slice(-1)[0] || {}).count || 0).toLocaleString()}</span> open roles would match${(((s.preview.types || []).slice(-1)[0] || {}).examples || []).length ? `<span class="muted"> · for example ${s.preview.types.slice(-1)[0].examples.map((e) => esc(e.title) + " at " + esc(e.company)).join(", ")}</span>` : ""}</div>
        <div class="small muted">Adding it brings ${s.preview.added.toLocaleString()} new role${s.preview.added === 1 ? "" : "s"} into your matches. Title words: ${esc(listText(s.type.include))}${s.type.also.length ? ". Level words: " + esc(listText(s.type.also)) : ""}${s.type.exclude.length ? ". Skips: " + esc(listText(s.type.exclude)) : ""}.</div>
        <div class="actions"><button type="button" class="btn primary" data-sradd>Add this</button><button type="button" class="btn" data-srdrop>Discard</button></div></div>` : ""}
      <div><button type="button" class="link-btn" data-st-add>Or set one up by hand</button></div></div>
    <div class="sr-sec"><h3>Where</h3><div class="rz-chips">${SR_REGIONS.map(([k, l]) => `<button type="button" class="chip" data-srregion="${k}" aria-pressed="${!!r[k]}">${l}</button>`).join("")}</div><div class="small muted">Roles outside these places are not collected at all. Turning one on takes effect at the next daily scan.</div></div>
    ${names.length ? `<div class="sr-sec"><h3>Industries</h3><div class="rz-chips">${names.map((n) => { const st = srIndustryState(n); return `<button type="button" class="chip fit-ind ${st}" data-srind="${esc(n)}">${st === "want" ? "✓ " : st === "avoid" ? "✕ " : ""}${esc(n)}</button>`; }).join("")}</div>
      <div class="fit-legend"><span class="chip fit-ind want">✓ Want</span><span class="chip fit-ind avoid">✕ Avoid</span><span class="small muted">Click once for Want, twice for Avoid, a third time to clear. Avoided industries are hidden everywhere in Jobs and on the Map. Wanted ones score higher. These are the same choices as in your Fit profile.</span></div></div>` : ""}
    <div class="sr-sec"><h3>Never show titles with these words</h3><div class="rz-chips">${(c.exclude || []).map((w) => `<button type="button" class="chip" data-srword="${esc(w)}" aria-pressed="true" title="Click to remove">${esc(w)} ✕</button>`).join("") || `<span class="small muted">None yet.</span>`}</div>
      <div class="rz-add"><input class="input" id="sr-word" placeholder="Type a word and press Enter"><button type="button" class="btn" data-srwordadd>Add</button></div></div>
  </div></div>`;
}
function srSuggest() {
  const el = document.getElementById("sr-text");
  SR.text = el ? el.value.trim() : SR.text;
  if (!SR.text) { SR.err = "Describe the kind of role first."; return render(); }
  SR.busy = true; SR.err = ""; SR.sug = null; render();
  srPost("suggest", { text: SR.text }).catch(() => ({ status: 0 })).then((o) => {
    SR.busy = false;
    if (o.status === 200 && o.type) SR.sug = { type: o.type, preview: o.preview || { types: [], added: 0 } };
    else SR.err = o.code === "no_key" ? "AI is not switched on yet. Set the Anthropic API key first, or set one up by hand." : "That did not work. Try again, or set one up by hand.";
    render();
  });
}
function srAddWord() {
  const el = document.getElementById("sr-word"), add = (el ? el.value : "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!add.length) return;
  saveSearch((c) => { c.exclude = [...new Set((c.exclude || []).concat(add))]; });
  render();
  const again = document.getElementById("sr-word");
  if (again) again.focus();
}
document.addEventListener("input", (e) => { if (e.target.id === "sr-text") SR.text = e.target.value; });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  if (e.target.id === "sr-text") { e.preventDefault(); srSuggest(); }
  if (e.target.id === "sr-word") { e.preventDefault(); srAddWord(); }
});
document.addEventListener("click", (e) => {
  if (location.hash !== "#settings") return;
  const t = (sel) => e.target.closest && e.target.closest(sel);
  let b;
  if ((b = t("[data-srtoggle]"))) { const i = Number(b.dataset.srtoggle); saveSearch((c) => { c.types[i].on = !c.types[i].on; }); return render(); }
  if ((b = t("[data-sradv]"))) { const i = Number(b.dataset.sradv); SR.adv = SR.adv === i ? -1 : i; SR.rm = -1; return render(); }
  if ((b = t("[data-srrm]"))) { const i = Number(b.dataset.srrm); if (SR.rm !== i) { SR.rm = i; return render(); } SR.rm = -1; SR.adv = -1; saveSearch((c) => c.types.splice(i, 1)); return render(); }
  if (t("[data-srsuggest]")) return srSuggest();
  if (t("[data-srdrop]")) { SR.sug = null; return render(); }
  if (t("[data-sradd]") && SR.sug) { const type = SR.sug.type; saveSearch((c) => c.types.push(type)); SR.sug = null; SR.text = ""; return render(); }
  if ((b = t("[data-srregion]"))) { const k = b.dataset.srregion; saveSearch((c) => { c.regions[k] = !c.regions[k]; }); return render(); }
  if ((b = t("[data-srind]"))) { const n = b.dataset.srind, st = srIndustryState(n); srSetIndustry(n, st === "want" ? "avoid" : st === "avoid" ? "" : "want"); return render(); }
  if ((b = t("[data-srword]"))) { const w = b.dataset.srword; saveSearch((c) => { c.exclude = (c.exclude || []).filter((x) => x !== w); }); return render(); }
  if (t("[data-srwordadd]")) return srAddWord();
});
