// Job Search Tracker screens. Ported from reference/job-tracker.html.
const STAGES=["Needs review","Approved","Applied","Interviewing","Offer","Rejected","Withdrew"];
const SC={"Needs review":"--s-review","Approved":"--s-approved","Applied":"--s-applied","Interviewing":"--s-interview","Offer":"--s-offer","Rejected":"--warn","Withdrew":"--s-closed"};
const LEAD_STAGES=["Needs review","Contacted","Not a fit"];
const APPLIED=["Applied","Interviewing","Offer","Rejected"], ENDED=["Rejected","Withdrew"];
const wasApplied=r=>APPLIED.includes(r.status)||!!r.appliedOn;
const S={db:null,mcp:null,sample:null,roles:[],leads:[],cos:{},profile:null,gotRoles:false,gotLeads:false,failed:false,pending:false,down:false};
const ui={q:"",fresh:false,remote:false,due:false,mode:"board",msg:{},busy:{},confirmDel:null,gmail:""};
try{const m=localStorage.getItem("jst-mode");if(m==="list"||m==="board")ui.mode=m;else if(innerWidth<860)ui.mode="list"}catch(e){}
const $=id=>document.getElementById(id), view=$("view");
const esc=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const slug=s=>String(s||"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,80)||"x";
const safeUrl=u=>/^https:\/\//i.test(u||"")?u:"";
const iso=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
const today=()=>iso(new Date());
const plusDays=n=>{const d=new Date();d.setDate(d.getDate()+n);return iso(d)};
const fmt=d=>{if(!/^\d{4}-\d{2}-\d{2}/.test(d||""))return"";const p=d.slice(0,10).split("-").map(Number);return new Date(p[0],p[1]-1,p[2]).toLocaleDateString(undefined,{month:"short",day:"numeric"})};
const isDue=r=>r.followUpOn&&r.followUpOn<=today()&&["Applied","Interviewing"].includes(r.status);
const isRemote=r=>/remote/i.test(r.location||"");
const fullyRemote=r=>/remote/i.test(r.location||"")&&!/hybrid/i.test(r.location||"");
function cities(r){return String(r.location||"").split(/,|\/|;|\bor\b|\band\b/i).map(s=>s.trim()).filter(s=>s&&!/remote|hybrid|onsite|on-site|office|preferred|region|\bUS\b|\bUSA\b|united states|anywhere/i.test(s)&&!/^[A-Z]{2}$/.test(s)).map(s=>/^(nyc|new york city)$/i.test(s)?"New York":/^sf$/i.test(s)?"San Francisco":s)}
ui.loc="";try{ui.loc=localStorage.getItem("jst-loc")||""}catch(e){}
function locOk(r){const v=ui.loc;if(!v)return true;if(v==="remote")return fullyRemote(r);const c=(v==="chi"?"Chicago":v.slice(5)).toLowerCase(),has=cities(r).some(x=>x.toLowerCase()===c);return v==="chi"?(has||fullyRemote(r)):has}
function locOptions(){
  const set=new Set(["Chicago"]);S.roles.forEach(r=>cities(r).forEach(c=>set.add(c)));
  const h=`<option value="">Any location</option><option value="remote">Fully remote</option><option value="chi">Chicago or fully remote</option>`+[...set].sort((a,b)=>a.localeCompare(b)).map(c=>`<option value="city:${esc(c)}">${esc(c)}</option>`).join("");
  const el=$("f-loc");if(locOptions.h!==h){el.innerHTML=h;locOptions.h=h}
  el.value=ui.loc;if(el.value!==ui.loc){ui.loc="";el.value=""}
}
const cvar=s=>`--c:var(${SC[s]||"--s-closed"})`;
function toast(t){const el=$("toast");el.textContent=t;el.hidden=false;clearTimeout(toast.t);toast.t=setTimeout(()=>el.hidden=true,2800)}
function banner(t){const n=$("banner");n.textContent=t||"";n.hidden=!t}
function openDlg(d){try{d.showModal()}catch(e){d.setAttribute("open","")}}
function closeDlg(d){try{d.close()}catch(e){d.removeAttribute("open")}}

const chains={};
function put(path,data,create){
  if(!S.db){toast("Changes can't be saved in this view.");return Promise.resolve(false)}
  const run=()=>create?S.db.doc(path).set(data):S.db.doc(path).update(data);
  const p=(chains[path]||Promise.resolve()).then(run).then(()=>true).catch(e=>{toast(e&&e.code==="quota_exceeded"?"The tracker is full. Delete some roles first.":"That change was not saved. Try again in a moment.");return false});
  chains[path]=p;return p;
}
const logged=(r,text,patch)=>Object.assign({},patch,{activity:[{at:new Date().toISOString(),text}].concat(r.activity||[]).slice(0,40)});
const role=id=>S.roles.find(r=>r.id===id);

function route(){
  const h=location.hash.replace(/^#/,"");
  if(h.startsWith("co-"))return{v:"company",id:h.slice(3)};
  if(h.startsWith("role-"))return{v:"role",id:h.slice(5)};
  if(h.startsWith("resume-"))return{v:"resume",id:h.slice(7)};
  return{v:["pipeline","interviews","companies","leads","settings","jobs","map","analytics","resumes","fit","funded"].includes(h)?h:"dashboard"};
}
function stageSelect(r){return `<select class="stage" style="${cvar(r.status)}" data-role="${esc(r.id)}" data-f="status" aria-label="Stage">${STAGES.map(s=>`<option${s===r.status?" selected":""}>${s}</option>`).join("")}</select>`}
function flags(r){return (r.fresh?`<span class="tag" style="--c:var(--s-offer)">Fresh</span>`:"")+(isDue(r)?`<span class="tag" style="--c:var(--warn)">Follow-up due</span>`:"")}
function filtered(){
  const q=ui.q.trim().toLowerCase();
  return S.roles.filter(r=>(!ui.fresh||r.fresh)&&locOk(r)&&(!ui.due||isDue(r))&&(!q||[r.company,r.role,r.location,(r.contacts||[]).map(c=>c.name).join(" ")].join(" ").toLowerCase().includes(q)))
    .sort(roleCompare(D.psort));
}

function vPipeline(){
  const list=filtered();
  if(!S.roles.length)return `<div class="card empty">No roles yet. The weekday scan adds new matches here, or use New role.</div>`;
  if(!list.length)return `<div class="card empty">No roles match these filters.</div>`;
  if(ui.mode==="board")return `<div class="boardwrap"><div class="board">${STAGES.map(s=>{const rs=list.filter(r=>r.status===s);return `<div class="col" data-drop="${s}"><div class="col-h"><span class="badge" style="${cvar(s)}">${s}</span><span class="muted num">${rs.length}</span></div><div class="col-b">${rs.map(r=>`<a class="kcard" draggable="false" data-drag="${esc(r.id)}" href="#role-${esc(r.id)}"><span class="kco">${ava(r.company,slug(r.company))}<b>${esc(r.company)}</b></span><span>${esc(r.role)}</span><span class="small muted">${esc(r.location||"")}</span><span class="kmeta">${flags(r)}${r.appliedOn?`<span class="small muted">Applied ${fmt(r.appliedOn)}</span>`:""}</span></a>`).join("")}</div></div>`}).join("")}</div></div>`;
  return `<div class="card tablewrap"><table><thead><tr><th>Company</th><th>Role</th><th>Location</th><th>Contact</th><th>Applied</th><th>Follow up</th><th>Stage</th></tr></thead><tbody>${list.map(r=>{const c=(r.contacts||[])[0];return `<tr><td><a class="kco" href="#co-${slug(r.company)}">${ava(r.company,slug(r.company))}<b>${esc(r.company)}</b></a></td><td><a href="#role-${esc(r.id)}">${esc(r.role)}</a> ${flags(r)}</td><td class="muted">${esc(r.location||"")}</td><td>${c?esc(c.name):""}</td><td class="num">${fmt(r.appliedOn)}</td><td class="num">${fmt(r.followUpOn)}</td><td>${stageSelect(r)}</td></tr>`}).join("")}</tbody></table></div>`;
}
function contactRow(c,i,rid){
  const li=safeUrl(c.linkedin);
  return `<div class="contact"><div><div><b>${esc(c.name)}</b></div><div class="small muted">${esc(c.title||"")}${c.kind?" · "+esc(c.kind):""}</div>${c.email?`<div><span class="mono">${esc(c.email)}</span> <button class="link-btn" data-copy="${esc(c.email)}">Copy</button></div>`:""}${li?`<div class="small"><a href="${esc(li)}" target="_blank" rel="noopener">LinkedIn</a></div>`:""}</div>${rid?`<button class="link-btn" data-rmc="${i}" data-role="${esc(rid)}" aria-label="Remove ${esc(c.name)}">Remove</button>`:""}</div>`;
}
// Details on the role page: edited as a form and saved together with the Save button.
// What is typed is kept in RD until saved or discarded, so a redraw does not lose it.
const RD={};
const RD_SOURCES=["LinkedIn inbound","Recruiter outreach","Applied directly","Referral","Other"];
function rdNow(r){return{role:r.role||"",company:r.company||"",recruiter:r.recruiter||"",direction:roleDirection(r)||"",source:["scan","manual"].includes(r.source)?"":r.source||"",location:r.location||"",comp:r.comp||"",postingUrl:r.postingUrl||"",website:(S.cos[slug(r.company)]||{}).website||""}}
function rdChanged(r){const now=rdNow(r),d=RD[r.id]||{};return Object.keys(d).filter(k=>String(d[k]).trim()!==String(now[k]).trim())}
function roleDetails(r){
  const v=Object.assign(rdNow(r),RD[r.id]||{}),dirty=rdChanged(r).length>0;
  const f=(k,label,extra)=>`<label class="f">${label}<input class="input" data-rd="${k}" value="${esc(v[k])}" ${extra||""}></label>`;
  const sel=(k,label,opts)=>`<label class="f">${label}<select class="input" data-rd="${k}">${opts.map(([val,l])=>`<option value="${esc(val)}"${v[k]===val?" selected":""}>${esc(l)}</option>`).join("")}</select></label>`;
  const src=[["","Not set"]].concat(RD_SOURCES.concat(v.source&&!RD_SOURCES.includes(v.source)?[v.source]:[]).map(x=>[x,x]));
  return `<div class="rd" data-rdrole="${esc(r.id)}">
    ${f("role","Job title",'maxlength="160"')}
    ${f("company","Hiring company",'maxlength="120"')}
    <label class="f">Recruiting firm<input class="input" data-rd="recruiter" value="${esc(v.recruiter)}" maxlength="120" placeholder="Only if a recruiter is running the search"><span class="small muted">Leave empty when the company is hiring directly.</span></label>
    ${f("website","Hiring company website",'placeholder="company.com" autocomplete="off"')}
    ${sel("direction","How it started",[["","Not set"],["Inbound","Inbound: they came to me"],["Outbound","Outbound: I applied or reached out"]])}
    ${sel("source","Source",src)}
    ${f("location","Location")}
    ${f("comp","Compensation")}
    ${f("postingUrl","Posting link",'placeholder="https://"')}
    <div class="rd-foot"><button type="button" class="btn primary" data-rdsave="${esc(r.id)}"${dirty?"":" disabled"}>Save details</button>${dirty?`<button type="button" class="link-btn" data-rddrop="${esc(r.id)}">Discard changes</button><span class="small rd-note">Not saved yet</span>`:""}</div>
  </div>`;
}
function rdFoot(id){
  // Refresh only the buttons while typing, so the cursor stays where it is.
  const r=role(id),box=view.querySelector(".rd-foot");if(!r||!box)return;
  const dirty=rdChanged(r).length>0;
  box.innerHTML=`<button type="button" class="btn primary" data-rdsave="${esc(id)}"${dirty?"":" disabled"}>Save details</button>${dirty?`<button type="button" class="link-btn" data-rddrop="${esc(id)}">Discard changes</button><span class="small rd-note">Not saved yet</span>`:""}`;
}
function rdSave(id){
  const r=role(id);if(!r)return;
  const keys=rdChanged(r),d=RD[id]||{},val=k=>String(d[k]).replace(/\s+/g," ").trim();
  if(!keys.length)return;
  if(keys.includes("role")&&!val("role")){toast("A role needs a job title");return}
  if(keys.includes("company")&&!val("company")){toast("A role needs a hiring company");return}
  if(keys.includes("postingUrl")&&val("postingUrl")&&!safeUrl(val("postingUrl"))){toast("The posting link must start with https://");return}
  let site="";
  if(keys.includes("website")&&val("website")){site=siteUrl(val("website"));if(!site){toast("That website does not look right. Try company.com");return}}
  const patch={};
  keys.filter(k=>k!=="website").forEach(k=>{patch[k]=k==="direction"?(val(k)||"Not set"):val(k)});
  const company=patch.company||r.company,sl=slug(company);
  const jobs=[];
  if(Object.keys(patch).length)jobs.push(put("roles/"+id,patch));
  if(keys.includes("website")&&sl)jobs.push(put("companies/"+sl,{name:company,website:site},!S.cos[sl]));
  delete RD[id];
  Promise.all(jobs).then(ok=>{
    if(ok.includes(false))return;
    toast("Details saved");
    if((patch.company||keys.includes("website"))&&typeof roleSnapLoad==="function")roleSnapLoad(id);
    render();
  });
}
view.addEventListener("input",e=>{const t=e.target,box=t.dataset&&t.dataset.rd&&t.closest("[data-rdrole]");if(!box)return;const id=box.dataset.rdrole;(RD[id]=RD[id]||{})[t.dataset.rd]=t.value;rdFoot(id)});
view.addEventListener("change",e=>{const t=e.target,box=t.dataset&&t.dataset.rd&&t.closest("[data-rdrole]");if(!box)return;const id=box.dataset.rdrole;(RD[id]=RD[id]||{})[t.dataset.rd]=t.value;rdFoot(id)});
view.addEventListener("click",e=>{
  let b=e.target.closest("[data-rdsave]");if(b){rdSave(b.dataset.rdsave);return}
  b=e.target.closest("[data-rddrop]");if(b){delete RD[b.dataset.rddrop];render()}
});
view.addEventListener("keydown",e=>{const t=e.target;if(e.key==="Enter"&&t.tagName==="INPUT"&&t.dataset.rd){const box=t.closest("[data-rdrole]");if(box){e.preventDefault();rdSave(box.dataset.rdrole)}}});
// ---- AIApply: applications it sent, brought in by a sync through Claude ----
const isAiApply=r=>r&&(r.source==="AIApply"||/^aiapply:/.test(r.importId||""));
const aiSync=()=>((S.imports||{}).sources||{}).aiapply||null;
function aiAgo(at){const d=Math.floor((Date.now()-new Date(at).getTime())/864e5);return d<=0?"today":d===1?"yesterday":d+" days ago"}
// The cover letter sent with an application, folded away until asked for.
function roleLetter(r){
  if(!r.coverLetter)return"";
  return `<div class="card"><details class="letter"><summary><h2>Cover letter</h2><span class="small muted">Sent by ${esc(r.coverLetterFrom||"AIApply")}</span></summary><div class="card-b"><div class="letter-t">${esc(r.coverLetter)}</div><div class="btn-row"><button class="btn" data-copyletter="${esc(r.id)}">Copy</button></div></div></details></div>`;
}
// Companies that turned the user down, as one list to paste into AIApply's exclusions.
function aiExclude(){const seen=new Set();return S.roles.filter(r=>r.status==="Rejected"&&r.company&&!seen.has(r.company.toLowerCase())&&seen.add(r.company.toLowerCase())).map(r=>r.company).sort((a,b)=>a.localeCompare(b))}
function vAiApplySettings(){
  const sy=aiSync(),n=S.roles.filter(isAiApply).length,ex=aiExclude();
  if(!sy&&!n)return"";
  return `<div class="card" id="set-aiapply"><div class="card-h"><h2>AIApply</h2><span class="small muted">${n} role${n===1?"":"s"} from AIApply</span></div><div class="card-b">
    <div>${sy?`Last synced ${esc(aiAgo(sy.at))}: ${sy.added} added, ${sy.updated} updated, ${sy.skipped} already there or skipped.`:"Not synced yet."} To sync, open Claude in this project and say "sync AIApply". AIApply only shows its latest 20 applications, so sync every day it is running.</div>
    <h3 class="set-sub">Companies that turned you down</h3>
    <div class="small muted">Paste this list into AIApply's excluded companies so it stops applying to them. Harbor cannot change AIApply's settings for you.</div>
    ${ex.length?`<textarea class="input" id="ai-exclude" rows="${Math.min(8,Math.max(3,Math.ceil(ex.length/3)))}" readonly>${esc(ex.join("\n"))}</textarea><div class="btn-row"><button class="btn" data-copyexclude="">Copy ${ex.length} compan${ex.length===1?"y":"ies"}</button></div>`:`<div class="small muted">No rejected roles in the tracker.</div>`}
  </div></div>`;
}
function copyText(t,done){(navigator.clipboard&&navigator.clipboard.writeText?navigator.clipboard.writeText(t):Promise.reject()).then(()=>toast(done),()=>toast("Could not copy. Select the text and copy it by hand."))}
view.addEventListener("click",e=>{
  let b=e.target.closest("[data-copyexclude]");if(b){copyText(aiExclude().join("\n"),"Copied");return}
  b=e.target.closest("[data-copyletter]");if(b){const r=role(b.dataset.copyletter);if(r)copyText(r.coverLetter||"","Cover letter copied")}
});
function vRole(id){
  const r=role(id);
  if(!r)return `<div class="card empty">This role is no longer tracked. <a href="#pipeline">Back to pipeline</a></div>`;
  const o=r.outreach||{}, cs=r.contacts||[], withMail=cs.filter(c=>c.email), post=safeUrl(r.postingUrl), m=ui.msg[id], busy=ui.busy[id];
  const toSel=o.to||((withMail[0]||{}).email||"");
  return `<div class="crumbrow"><div class="crumb"><a href="#pipeline">Pipeline</a> / <a href="#co-${slug(r.company)}">${esc(r.company)}</a></div>${roleNav(r)}</div>
  <div class="head"><div class="rolehead">${ava(r.company,slug(r.company))}<div style="min-width:0"><h1>${esc(r.role)}</h1><div class="muted">${esc(r.company)}${r.recruiter?" · through "+esc(r.recruiter)+" (recruiting firm)":""}${r.location?" · "+esc(r.location):""} ${flags(r)}</div></div></div>
    <div class="head-actions">${rzButton({roleId:r.id})}${roleLinks(r)}${stageSelect(r)}</div></div>
  <div class="two">
    <div class="stack">
      ${roleSnapshot(r)}
      ${roleResumeCard(r)}
      ${applyKit(r)}
      ${roleLetter(r)}
      <div class="card"><div class="card-h"><h2>Interviews</h2><button class="btn" data-act="new-iv" data-role="${esc(id)}">Add interview</button></div><div>${S.ivs.filter(i=>i.roleId===id).sort(ivSort).map(i=>ivRow(i,false)).join("")||`<div class="empty">No interviews logged for this role yet.</div>`}</div></div>
      <div class="card"><div class="card-h"><h2>Notes</h2></div><div class="card-b"><textarea class="input" id="r-notes" rows="4" aria-label="Notes" data-role="${esc(id)}" data-f="notes" placeholder="Interview notes, referrals, anything to remember.">${esc(r.notes||"")}</textarea></div></div>
      <div class="card"><div class="card-h"><h2>Activity</h2></div><div class="card-b">${(r.activity||[]).length?`<div class="timeline">${r.activity.map(a=>`<div><span class="muted">${fmt(String(a.at))}</span><span>${esc(a.text)}</span></div>`).join("")}</div>`:`<div class="small muted">Found ${fmt(r.found)||"recently"}. Stage changes and drafts are logged here.</div>`}</div></div>
      ${roleOutreach(r)}
    </div>
    <div class="stack">
      <div class="card"><div class="card-h"><h2>Dates</h2></div><div class="card-b">${[["appliedOn","Applied on"],["outreachOn","Outreach sent"],["followUpOn","Follow up on"]].map(([f,l])=>`<label class="f">${l}<input class="input" type="date" id="d-${f}" value="${esc(r[f]||"")}" data-role="${esc(id)}" data-f="${f}"></label>`).join("")}</div></div>
      <div class="card"><div class="card-h"><h2>Details</h2></div><div class="card-b">
        <dl class="kv"><dt>Fit</dt><dd>${esc(r.fit||"Not set")}</dd><dt>Found</dt><dd>${fmt(r.found)||"Unknown"}${r.posted?" · posted "+fmt(r.posted):""}</dd>${r.gap?`<dt>Gap</dt><dd>${esc(r.gap)}</dd>`:""}</dl>
        ${roleDetails(r)}
      </div></div>
      <div class="card"><div class="card-h"><h2>Contacts</h2></div><div class="card-b"><div>${cs.map((c,i)=>contactRow(c,i,id)).join("")||`<div class="small muted">No contact yet.</div>`}</div>${contactFinder(r)}
        <div class="formgrid"><input class="input" id="c-name" placeholder="Name" aria-label="Contact name"><input class="input" id="c-title" placeholder="Title" aria-label="Contact title"><input class="input" id="c-email" type="email" placeholder="Email" aria-label="Contact email"><input class="input" id="c-li" type="url" placeholder="LinkedIn link" aria-label="Contact LinkedIn link"></div>
        <div class="actions"><button class="btn" data-act="add-contact" data-role="${esc(id)}">Add contact</button></div></div></div>
      <div class="actions"><button class="btn danger" data-act="del" data-role="${esc(id)}">${ui.confirmDel===id?"Confirm delete":"Delete role"}</button></div>
    </div>
  </div>`;
}
function vCompanies(){
  const m={};S.roles.forEach(x=>{const k=slug(x.company);(m[k]=m[k]||{name:x.company,n:0,a:0,l:0}).n++;if(APPLIED.includes(x.status))m[k].a++});
  S.leads.forEach(x=>{const k=slug(x.company);(m[k]=m[k]||{name:x.company,n:0,a:0,l:0}).l++});
  const ks=Object.keys(m).sort((a,b)=>m[a].name.localeCompare(m[b].name));
  return `<div class="head"><h1>Companies</h1></div>${ks.length?`<div class="grid">${ks.map(k=>`<a class="card cocard" href="#co-${k}"><div class="avatar">${esc(m[k].name.charAt(0).toUpperCase())}</div><div style="min-width:0"><div class="trunc"><b>${esc(m[k].name)}</b></div><div class="small muted">${m[k].n} role${m[k].n===1?"":"s"} · ${m[k].a} applied${m[k].l?" · funding lead":""}</div></div></a>`).join("")}</div>`:`<div class="card empty">Companies appear here once a role or funding lead is tracked.</div>`}`;
}
const LOGOS=new Set(["abnormal-ai","abridge","anduril","anthropic","applied-compute","applied-intuition","arena","baseten","bedrock-robotics","black-forest-labs","canva","chai-discovery","clay","clickhouse","cognition","cohere","cribl","crusoe","cyera","databricks","decagon","drivenets","elevenlabs","eliseai","etched","evenup","exa","factory","fal","figure","fireworks","flapping-airplanes","fluidstack","fractile","gamma","generalist","glean","grafana","granola","halter","handshake","harvey","helsing","higgsfield","isomorphic-labs","lambda","langchain","legora","lovable","matx","mercor","mistral","modal","n8n","notion","nscale","openai","openevidence","parallel","periodic-labs","perplexity","physical-intelligence","positron-ai","profound","ramp","reflection","render","replit","rippling","rogo","runway-ai","saronic","serval","shield-ai","sierra","simile","skild","skydio","stripe","suno","supabase","synthesia","temporal","thinking-machines-lab","together-ai","turbopuffer","upwind","vast-data","vercel","waymo","wayve","wonderful","zipline"]);
// A company website as typed ("acme.com", "www.acme.com/about") tidied to its https address. "" when it is not one.
function siteUrl(v){v=String(v||"").trim();if(!v)return"";if(!/^[a-z]+:\/\//i.test(v))v="https://"+v;v=v.replace(/^http:\/\//i,"https://");try{const u=new URL(v);return u.protocol==="https:"&&/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(u.hostname)?u.origin:""}catch(e){return""}}
// Remember a company's website, so its logo can be fetched from there. Used when a role is added by hand.
function saveCoSite(company,site){const sl=slug(company);if(!site||!sl||((S.cos[sl]||{}).website===site))return;put("companies/"+sl,{name:company,website:site},!S.cos[sl])}
function ava(name,sl){const l=esc(String(name||"?").charAt(0).toUpperCase());return `<div class="avatar logo"><img src="logos/${esc(sl)}.png?v=5${S.cos&&S.cos[sl]&&S.cos[sl].website?"-"+S.cos[sl].website.length:""}" alt="" loading="lazy" data-l="${l}"></div>`}
document.addEventListener("error",e=>{const t=e.target;if(t&&t.tagName==="IMG"&&t.dataset.l&&t.parentNode){const p=t.parentNode;p.classList.remove("logo");p.textContent=t.dataset.l}},true);
S.dir=[];ui.cf={q:"",view:"all",stage:"",region:"",day:""};
const STAGE_ORDER=["Seed","Series A","Series B","Series C","Series D","Series E or later","Public","Subsidiary","Unknown"];
function coAll(){
  const m={};
  S.dir.forEach(d=>{if(d&&d.name)m[slug(d.name)]=Object.assign({},d,{open:0,applied:0,roles:0,lead:false})});
  const get=n=>{const k=slug(n);return m[k]||(m[k]={name:n,homepage:"",stage:"Unknown",round:"",category:"",hq:"",region:"Unknown",scanDay:"",open:0,applied:0,roles:0,lead:false})};
  S.roles.forEach(r=>{const c=get(r.company);c.roles++;if(!ENDED.includes(r.status))c.open++;if(wasApplied(r))c.applied++});
  S.leads.forEach(l=>{get(l.company).lead=true});
  return Object.keys(m).map(k=>Object.assign(m[k],{slug:k})).sort((a,b)=>a.name.localeCompare(b.name));
}
function coList(){
  const f=ui.cf,q=f.q.trim().toLowerCase();
  return coAll().filter(c=>(f.view==="all"||(f.view==="open"&&c.open>0)||(f.view==="applied"&&c.applied>0)||(f.view==="none"&&c.roles===0)||(f.view==="lead"&&c.lead))&&(!f.stage||c.stage===f.stage)&&(!f.region||c.region===f.region)&&(!f.day||c.scanDay===f.day)&&(!q||(c.name+" "+(c.category||"")+" "+(c.hq||"")).toLowerCase().includes(q)));
}
function coGrid(){
  const L=coList();
  return `<div class="small muted num">${L.length} compan${L.length===1?"y":"ies"}</div>`+(L.length?`<div class="grid">${L.map(c=>{const u=safeUrl(c.homepage);return `<div class="card cocard2"><div class="co-top">${ava(c.name,c.slug)}<div style="min-width:0"><a class="co-name trunc" href="#co-${c.slug}">${esc(c.name)}</a><div class="small muted trunc">${esc(c.category||"Added from your pipeline")}</div></div></div><div class="kmeta">${c.stage&&c.stage!=="Unknown"?`<span class="tag" style="--c:var(--s-approved)">${esc(c.stage)}</span>`:`<span class="tag" style="--c:var(--s-closed)">Stage not confirmed</span>`}${c.open?`<span class="tag" style="--c:var(--s-review)">${c.open} open role${c.open===1?"":"s"}</span>`:""}${c.applied?`<span class="tag" style="--c:var(--s-applied)">Applied</span>`:""}${c.lead?`<span class="tag" style="--c:var(--s-interview)">Funding lead</span>`:""}</div><div class="small muted">${esc(c.hq||"Headquarters not confirmed")}</div><div class="co-foot">${u?`<a href="${esc(u)}" target="_blank" rel="noopener">Visit website</a>`:`<span class="muted">Website not confirmed</span>`}<a href="#co-${c.slug}">Open</a></div></div>`}).join("")}</div>`:`<div class="card empty">No companies match these filters.</div>`);
}
function vCompanies2(){
  const f=ui.cf,chip=(v,l)=>`<button class="chip" data-cview="${v}" aria-pressed="${f.view===v}">${l}</button>`,opt=(v,cur,l)=>`<option value="${esc(v)}"${v===cur?" selected":""}>${esc(l||v)}</option>`;
  return `<div class="head"><h1>Companies</h1></div>
  <div class="toolbar"><input class="input" type="search" id="co-q" value="${esc(f.q)}" placeholder="Search company, category or city" aria-label="Search companies">
  <select class="input" data-cf="stage" aria-label="Funding stage">${opt("",f.stage,"All funding stages")}${STAGE_ORDER.map(s=>opt(s,f.stage,s==="Unknown"?"Stage not confirmed":s)).join("")}</select>
  <select class="input" data-cf="region" aria-label="Headquarters">${opt("",f.region,"All locations")}${opt("US",f.region,"US headquarters")}${opt("International",f.region,"International headquarters")}</select>
  <select class="input" data-cf="day" aria-label="Scan day">${opt("",f.day,"Any scan day")}${["Monday","Tuesday","Wednesday","Thursday","Friday"].map(d=>opt(d,f.day,"Scanned "+d+"s")).join("")}</select></div>
  <div class="toolbar">${chip("all","All")}${chip("open","Open roles found")}${chip("applied","Applied")}${chip("none","No roles yet")}${chip("lead","Funding lead")}</div>
  <div id="co-grid" class="stack">${coGrid()}</div>`;
}
view.addEventListener("input",e=>{if(e.target.id==="co-q"){ui.cf.q=e.target.value;const g=$("co-grid");if(g)g.innerHTML=coGrid()}});
view.addEventListener("change",e=>{const k=e.target.dataset&&e.target.dataset.cf;if(k){ui.cf[k]=e.target.value;render()}});
view.addEventListener("click",e=>{const c=e.target.closest("[data-cview]");if(c){ui.cf.view=c.dataset.cview;render()}});
S.ivs=[];
const IV_ROUNDS=["Recruiter screen","Hiring manager","Panel","Presentation","Executive","Final","Reference check"], IV_STATUS=["To be scheduled","Scheduled","Completed","Cancelled"], IV_OUT=["Pending","Advanced","Rejected","Offer"];
const ivSort=(a,b)=>String(a.date||"9999").localeCompare(String(b.date||"9999"))||String(a.time||"").localeCompare(String(b.time||""));
const ivWaiting=i=>i.status==="To be scheduled";
const ivIsUp=i=>ivWaiting(i)||(i.status==="Scheduled"&&(!i.date||i.date>=today()));
function ivUpcoming(){return S.ivs.filter(ivIsUp).sort(ivSort)}
function ivTime(t){if(!/^\d{2}:\d{2}/.test(t||""))return"";const p=t.split(":").map(Number);return new Date(2000,0,1,p[0],p[1]).toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"})}
function ivRow(i,showRole){
  const r=role(i.roleId)||{}, late=i.status==="Scheduled"&&i.date&&i.date<today();
  const oc={Advanced:"--s-offer",Offer:"--s-offer",Rejected:"--warn",Pending:"--s-closed"}[i.outcome]||"--s-closed";
  const tags=(late?`<span class="tag" style="--c:var(--warn)">Update status</span>`:ivWaiting(i)?`<span class="tag" style="--c:var(--s-review)">To be scheduled</span>`:i.status==="Scheduled"?`<span class="tag" style="--c:var(--s-interview)">Scheduled</span>`:i.status==="Cancelled"?`<span class="tag" style="--c:var(--s-closed)">Cancelled</span>`:`<span class="tag" style="--c:var(${oc})">${esc(i.outcome==="Pending"||!i.outcome?"Awaiting outcome":i.outcome)}</span>`)+(i.status==="Completed"&&!i.thanks?`<span class="tag" style="--c:var(--warn)">Send thank-you</span>`:"");
  const sub=[i.round,i.format,i.with?"with "+i.with:""].filter(Boolean).join(" · ");
  return `<div class="ivrow"><div class="ivdate"><b>${fmt(i.date)||(ivWaiting(i)?"Waiting":"No date")}</b><span>${ivTime(i.time)}</span></div><div class="ivmain">${showRole?`<div class="kco"><span>${r.company?ava(r.company,slug(r.company)):""}</span><div class="trunc"><a href="#role-${esc(i.roleId)}"><b>${esc(r.company||"Removed role")}</b></a> · ${esc(r.role||"")}</div></div>`:""}<div class="${showRole?"small muted":""}">${esc(sub||"Interview")}</div>${i.notes?`<div class="small muted trunc">${esc(i.notes)}</div>`:""}</div><span class="kmeta">${showRole?dirTag(r):""}${tags}</span><button class="btn" data-act="edit-iv" data-iv="${esc(i.id)}">Edit</button></div>`;
}
function vIvList(){
  const dirOk=i=>!D.ivdir||roleDirection(role(i.roleId)||{})===D.ivdir;let up=ivUpcoming().filter(dirOk), past=S.ivs.filter(i=>!ivIsUp(i)&&dirOk(i)).sort((a,b)=>ivSort(b,a));if(D.ivsort==="company"){const byCo=(a,b)=>String((role(a.roleId)||{}).company||"").localeCompare(String((role(b.roleId)||{}).company||""))||ivSort(a,b);up=up.slice().sort(byCo);past=past.slice().sort(byCo)}
  return `<div class="card"><div class="card-h"><h2>Upcoming</h2><span class="muted num">${up.length}</span></div><div>${up.map(i=>ivRow(i,true)).join("")||`<div class="empty">No interviews scheduled. Add one when a recruiter books time.</div>`}</div></div>
  <div class="card"><div class="card-h"><h2>Past</h2><span class="muted num">${past.length}</span></div><div>${past.map(i=>ivRow(i,true)).join("")||`<div class="empty">Completed interviews and their debriefs will show here.</div>`}</div></div>`;
}
const IVP=["Recruiter screen","Hiring manager","Panel","Final","Offer","Rejected","Withdrew"], IVC={"Recruiter screen":"--s-review","Hiring manager":"--s-approved","Panel":"--s-interview","Final":"--s-applied","Offer":"--s-offer","Rejected":"--warn","Withdrew":"--s-closed"};
ui.ivMode="board";try{if(localStorage.getItem("jst-ivmode")==="list")ui.ivMode="list"}catch(e){}
function ivMap(rd){return !rd?null:/recruit|screen/i.test(rd)?"Recruiter screen":/hiring/i.test(rd)?"Hiring manager":/panel|presentation/i.test(rd)?"Panel":/final|exec|reference/i.test(rd)?"Final":null}
const ivPatch=rd=>{const m=ivMap(rd);return m?{ivStage:m}:{}};
function ivStageOf(r){
  if(r.status==="Offer"||r.status==="Rejected"||r.status==="Withdrew")return r.status;
  if(IVP.indexOf(r.ivStage)>-1&&IVP.indexOf(r.ivStage)<4)return r.ivStage;
  const mine=S.ivs.filter(i=>i.roleId===r.id&&i.status!=="Cancelled").sort(ivSort), last=mine[mine.length-1];
  return (last&&ivMap(last.round))||"Recruiter screen";
}
function ivRoles(){const has=new Set(S.ivs.map(i=>i.roleId));return S.roles.filter(r=>has.has(r.id)||r.status==="Interviewing"||r.status==="Offer")}
function ivCard(r){
  const mine=S.ivs.filter(i=>i.roleId===r.id), up=mine.filter(ivIsUp).sort(ivSort), next=up.filter(i=>!ivWaiting(i))[0]||up[0], wait=up.find(ivWaiting), done=mine.filter(i=>i.status==="Completed").length, owe=mine.some(i=>i.status==="Completed"&&!i.thanks), late=mine.some(i=>i.status==="Scheduled"&&i.date&&i.date<today());
  return `<a class="kcard" draggable="false" data-drag="${esc(r.id)}" href="#role-${esc(r.id)}"><span class="kco">${ava(r.company,slug(r.company))}<b>${esc(r.company)}</b></span><span>${esc(r.role)}</span><span class="small muted">${next&&ivWaiting(next)?"Waiting to be scheduled"+(next.round?" · "+esc(next.round):""):next?(next.date?"Next: "+fmt(next.date)+(next.time?" · "+ivTime(next.time):""):"Next: date not set")+(next.round?" · "+esc(next.round):""):"Nothing scheduled"}</span><span class="kmeta">${dirTag(r)}${wait?`<span class="tag" style="--c:var(--s-review)">To be scheduled</span>`:""}${done?`<span class="tag" style="--c:var(--s-closed)">${done} done</span>`:""}${owe?`<span class="tag" style="--c:var(--warn)">Send thank-you</span>`:""}${late?`<span class="tag" style="--c:var(--warn)">Update status</span>`:""}</span></a>`;
}
function vInterviews(){
  const head=`<div class="head"><h1>Interviews</h1><div class="head-actions"><div class="seg" role="group" aria-label="Layout"><button data-ivmode="board" aria-pressed="${ui.ivMode==="board"}">Pipeline</button><button data-ivmode="list" aria-pressed="${ui.ivMode==="list"}">List</button></div>${dirSeg()}${sortSelect("ivsort",IV_SORTS,D.ivsort)}<button class="btn primary" data-act="new-iv">Add interview</button></div></div>`;
  if(ui.ivMode==="list")return head+vIvList();
  const rs=ivRoles().filter(r=>!D.ivdir||roleDirection(r)===D.ivdir).sort(ivCompare(D.ivsort));
  if(!rs.length)return head+`<div class="card empty">No roles are in interviews yet. Add an interview, or drag a role to Interviewing on the Pipeline.</div>`;
  return head+`<div class="boardwrap"><div class="board">${IVP.map(c=>{const cr=rs.filter(r=>ivStageOf(r)===c);return `<div class="col" data-drop="${c}" data-iv="1"><div class="col-h"><span class="badge" style="--c:var(${IVC[c]})">${c}</span><span class="muted num">${cr.length}</span></div><div class="col-b">${cr.map(ivCard).join("")}</div></div>`}).join("")}</div></div><div class="small muted">Drag a role to its next round. Dropping it on a round with no interview yet opens the form to schedule one.</div>`;
}
function ivMove(r,col){
  if(!r||ivStageOf(r)===col)return;
  if(col==="Offer"){put("roles/"+r.id,logged(r,"Moved to Offer",{status:"Offer",ivStage:"Offer"}));return}
  if(col==="Rejected"||col==="Withdrew"){put("roles/"+r.id,logged(r,"Moved to "+col,{status:col}));return}
  const p={ivStage:col};if(r.status!=="Interviewing")p.status="Interviewing";
  put("roles/"+r.id,logged(r,"Interview stage: "+col,p));
  if(!S.ivs.some(i=>i.roleId===r.id&&i.status!=="Cancelled"&&ivMap(i.round)===col)){openIv(null,r.id);$("iv-round").value=col}
}
view.addEventListener("click",e=>{const b=e.target.closest("[data-ivmode]");if(b){ui.ivMode=b.dataset.ivmode;try{localStorage.setItem("jst-ivmode",ui.ivMode)}catch(x){}render()}});
let ivEdit=null, ivDelArmed=false;
$("iv-status").innerHTML=IV_STATUS.map(s=>`<option>${s}</option>`).join("");
$("iv-outcome").innerHTML=IV_OUT.map(s=>`<option>${s}</option>`).join("");
// ---- The interview form: a searchable role field, round buttons, and the rest folded away until needed ----
const IV_QUICK=["Recruiter screen","Hiring manager","Panel","Final"], IV_RANK={Interviewing:0,Applied:1,Approved:2,"Needs review":3,Offer:4,Rejected:5,Withdrew:6};
let ivPick={open:false,q:"",ended:false};
function ivRolePaint(keep){
  const box=$("iv-rolebox"), rid=$("iv-role").value, r=role(rid);
  if(!ivPick.open&&rid==="__new"){box.innerHTML=`<div class="iv-picked"><span class="gmp-plus">+</span><span class="gmp-main"><b>A new role</b><span>Fill in the company and title below. It is added to your tracker in Interviewing.</span></span><button type="button" class="link-btn" data-ivpick="open">Change</button></div>`;return}
  if(!ivPick.open&&r){box.innerHTML=`<div class="iv-picked">${ava(r.company,slug(r.company))}<span class="gmp-main"><b>${esc(r.company)}</b><span>${esc(r.role)}</span></span><span class="tag" style="${cvar(r.status)}">${esc(r.status==="Approved"?"In queue":r.status)}</span><button type="button" class="link-btn" data-ivpick="open">Change</button></div>`;return}
  const words=ivPick.q.toLowerCase().split(/\s+/).filter(Boolean), hit=x=>{const t=(x.company+" "+x.role+" "+(x.location||"")).toLowerCase();return words.every(w=>t.includes(w))};
  const live=x=>ivPick.ended||!ENDED.includes(x.status), rs=S.roles.filter(x=>live(x)&&hit(x)).sort((a,b)=>(IV_RANK[a.status]??9)-(IV_RANK[b.status]??9)||a.company.localeCompare(b.company)||a.role.localeCompare(b.role));
  const hidden=S.roles.filter(x=>!live(x)&&hit(x)).length;
  const row=x=>`<button type="button" class="gmp-row" data-ivpick="${esc(x.id)}">${ava(x.company,slug(x.company))}<span class="gmp-main"><b>${esc(x.company)}</b><span>${esc(x.role)}</span></span><span class="tag" style="${cvar(x.status)}">${esc(x.status==="Approved"?"In queue":x.status)}</span></button>`;
  const fresh=`<button type="button" class="gmp-row new" data-ivpick="__new"><span class="gmp-plus">+</span><span class="gmp-main"><b>A role that is not in my tracker yet</b><span>${words.length?"Add it with the interview":"For example a recruiter reached out and booked a call"}</span></span></button>`;
  const list=`${rs.slice(0,40).map(row).join("")}${rs.length>40?`<div class="small muted gmp-more">${rs.length-40} more. Type to narrow the list.</div>`:""}${!rs.length?`<div class="muted gmp-none">No role matches${words.length?` "${esc(ivPick.q)}"`:""}.</div>`:""}${fresh}${hidden&&!ivPick.ended?`<button type="button" class="link-btn gmp-more" data-ivpick="ended">Also show ${hidden} rejected or withdrawn role${hidden===1?"":"s"}</button>`:""}`;
  if(keep&&$("iv-picklist")){$("iv-picklist").innerHTML=list;return}
  box.innerHTML=`<input class="input" id="iv-q" type="search" placeholder="Search by company or title" autocomplete="off" value="${esc(ivPick.q)}"><div class="gmp-list iv-list" id="iv-picklist">${list}</div>`;
}
function ivRoundPaint(){
  const v=$("iv-round").value.trim(), other=!!v&&!IV_QUICK.includes(v)||$("iv-round").dataset.other==="1";
  $("iv-roundchips").innerHTML=IV_QUICK.map(x=>`<button type="button" class="chip" data-ivround="${esc(x)}" aria-pressed="${!other&&v===x}">${esc(x)}</button>`).join("")+`<button type="button" class="chip" data-ivround="" aria-pressed="${other}">Another round</button>`;
  $("iv-round").hidden=!other;
}
function ivWhenPaint(){const w=$("iv-wait").checked;$("iv-when").hidden=w}
$("form-iv").addEventListener("click",e=>{
  let b=e.target.closest("[data-ivpick]");
  if(b){const v=b.dataset.ivpick;
    if(v==="open"){ivPick={open:true,q:"",ended:false};ivRolePaint();$("iv-new").hidden=true;const q=$("iv-q");q&&q.focus();return}
    if(v==="ended"){ivPick.ended=true;ivRolePaint(true);return}
    $("iv-role").value=v;ivPick.open=false;ivRolePaint();$("iv-new").hidden=v!=="__new";
    if(v==="__new"){if(ivPick.q&&!$("iv-nco").value)$("iv-nco").value=ivPick.q.trim();($("iv-nco").value?$("iv-nrole"):$("iv-nco")).focus()}
    return}
  b=e.target.closest("[data-ivround]");
  if(b){const v=b.dataset.ivround;$("iv-round").dataset.other=v?"":"1";$("iv-round").value=v;ivRoundPaint();if(!v)$("iv-round").focus()}
});
$("form-iv").addEventListener("input",e=>{if(e.target.id==="iv-q"){ivPick.q=e.target.value;ivRolePaint(true)}});
$("form-iv").addEventListener("keydown",e=>{if(e.key==="Enter"&&e.target.id==="iv-q"){e.preventDefault();const f=$("iv-picklist").querySelector("[data-ivpick]");f&&f.click()}});
$("iv-wait").addEventListener("change",()=>{const w=$("iv-wait").checked;$("iv-status").value=w?"To be scheduled":$("iv-status").value==="To be scheduled"?"Scheduled":$("iv-status").value;ivWhenPaint()});
$("iv-status").addEventListener("change",()=>{$("iv-wait").checked=$("iv-status").value==="To be scheduled";ivWhenPaint()});
function openIv(id,roleId){
  const i=id?S.ivs.find(x=>x.id===id):null, g=(k,d)=>i&&i[k]!=null?i[k]:d;
  ivEdit=i?i.id:null;ivDelArmed=false;
  $("iv-title").textContent=i?"Edit interview":"Add interview";
  // Opened from a role or an existing interview, the role is already known. Otherwise the search comes first.
  $("iv-role").value=g("roleId",roleId||"");ivPick={open:!$("iv-role").value,q:"",ended:false};
  ["iv-nco","iv-nrole","iv-nloc","iv-nsite"].forEach(k=>{$(k).value=""});$("iv-new").hidden=true;
  $("iv-round").value=g("round","");$("iv-format").value=g("format","Video");$("iv-date").value=g("date","");$("iv-time").value=g("time","");
  $("iv-with").value=g("with","");$("iv-status").value=g("status","Scheduled");$("iv-outcome").value=g("outcome","Pending");
  $("iv-prep").value=g("prep","");$("iv-notes").value=g("notes","");$("iv-thanks").checked=!!g("thanks",false);
  $("iv-round").dataset.other="";$("iv-wait").checked=$("iv-status").value==="To be scheduled";
  // Folded parts open by themselves when they already hold something, or when the interview is over.
  $("iv-more").open=!!(i&&(i.with||i.prep||(i.format&&i.format!=="Video")));
  $("iv-after").open=!!(i&&(["Completed","Cancelled"].includes(i.status)||i.notes||i.thanks||(i.outcome&&i.outcome!=="Pending")||(i.status==="Scheduled"&&i.date&&i.date<today())));
  ivRolePaint();ivRoundPaint();ivWhenPaint();
  $("iv-del").hidden=!i;$("iv-del").textContent="Delete";openDlg($("dlg-iv"));
  if(ivPick.open){const q=$("iv-q");q&&q.focus()}
}
$("form-iv").addEventListener("submit",e=>{
  e.preventDefault();
  let rid=$("iv-role").value, r=role(rid);
  if(rid==="__new"){
    const co=$("iv-nco").value.trim(), ti=$("iv-nrole").value.trim(), src=$("iv-nsrc").value;
    if(!co||!ti){toast("Add the company and the role title.");return}
    const typed=$("iv-nsite").value.trim(), site=siteUrl(typed);
    if(typed&&!site){toast("That website does not look right. Try something like company.com");$("iv-nsite").focus();return}
    saveCoSite(co,site);
    rid=slug(co+"-"+ti);r=role(rid);
    if(!r){const body={company:co,role:ti,location:$("iv-nloc").value.trim(),postingUrl:"",status:"Interviewing",found:today(),contacts:[],notes:"",source:src,activity:[{at:new Date().toISOString(),text:src==="Applied directly"?"Applied directly, added when the interview was booked":"Added from "+src}]};put("roles/"+rid,body,true);r=Object.assign({id:rid},body)}
  }
  if(!r){toast("Choose which role this interview is for.");if(!ivPick.open){ivPick.open=true;ivRolePaint()}const q=$("iv-q");q&&q.focus();return}
  const isNew=!ivEdit, id=ivEdit||("iv-"+Date.now().toString(36));
  const d={roleId:rid,round:$("iv-round").value.trim(),format:$("iv-format").value,date:$("iv-date").value,time:$("iv-time").value,with:$("iv-with").value.trim(),status:$("iv-status").value,outcome:$("iv-outcome").value,prep:$("iv-prep").value,notes:$("iv-notes").value,thanks:$("iv-thanks").checked};
  put("interviews/"+id,d,isNew).then(ok=>{
    if(!ok)return;closeDlg($("dlg-iv"));toast("Interview saved");
    if(d.outcome==="Rejected"&&r.status!=="Rejected"){put("roles/"+r.id,logged(role(r.id)||r,"Rejected after "+(d.round||"an interview"),{status:"Rejected"}));toast("Interview saved. Role moved to Rejected");return}
    if(d.outcome==="Offer"&&r.status!=="Offer"){put("roles/"+r.id,logged(role(r.id)||r,"Offer after "+(d.round||"an interview"),{status:"Offer",ivStage:"Offer"}));toast("Interview saved. Role moved to Offer");return}
    if(isNew){const what="Interview added"+(d.round?": "+d.round:"")+(d.date?" on "+fmt(d.date):"");
      if(["Needs review","Approved","Applied"].includes(r.status))put("roles/"+r.id,logged(r,what+". Moved to Interviewing",Object.assign({status:"Interviewing"},ivPatch(d.round))));
      else put("roles/"+r.id,logged(r,what,ivPatch(d.round)))}
  });
});
$("iv-del").addEventListener("click",()=>{
  if(!ivEdit)return;
  if(!ivDelArmed){ivDelArmed=true;$("iv-del").textContent="Confirm delete";return}
  S.db.doc("interviews/"+ivEdit).delete().then(()=>{closeDlg($("dlg-iv"));toast("Interview deleted")}).catch(()=>toast("The interview was not deleted. Try again."));
});
document.addEventListener("click",e=>{const b=e.target.closest("[data-act]");if(!b)return;if(b.dataset.act==="new-iv")openIv(null,b.dataset.role);else if(b.dataset.act==="edit-iv")openIv(b.dataset.iv)});

/* Drag roles between stages with the pointer, so it works with a mouse, a trackpad and touch (press and hold on touch). */
(function(){
  let st=null, ghost=null, sup=false, timer=null;
  const colAt=(x,y)=>{const el=document.elementFromPoint(x,y);return el&&el.closest?el.closest("[data-drop]"):null};
  const clearOver=()=>document.querySelectorAll(".col.over").forEach(c=>c.classList.remove("over"));
  function begin(){
    st.on=true;S.down=true;
    const c=st.card, b=c.getBoundingClientRect();
    ghost=c.cloneNode(true);
    Object.assign(ghost.style,{position:"fixed",left:b.left+"px",top:b.top+"px",width:b.width+"px",margin:"0",pointerEvents:"none",zIndex:"30",opacity:".95",transform:"rotate(1.5deg)",boxShadow:"0 12px 28px rgba(0,0,0,.22)"});
    document.body.appendChild(ghost);c.style.opacity=".35";st.ox=st.x-b.left;st.oy=st.y-b.top;
  }
  function move(x,y){
    ghost.style.left=(x-st.ox)+"px";ghost.style.top=(y-st.oy)+"px";clearOver();
    const c=colAt(x,y);if(c)c.classList.add("over");
    const w=document.querySelector(".boardwrap");if(w){const b=w.getBoundingClientRect();if(x>b.right-48)w.scrollLeft+=16;else if(x<b.left+48)w.scrollLeft-=16}
  }
  function end(x,y,cancel){
    clearTimeout(timer);if(!st)return;const s=st;st=null;if(!s.on)return;
    const c=cancel?null:colAt(x,y);
    if(ghost){ghost.remove();ghost=null}s.card.style.opacity="";clearOver();
    sup=true;setTimeout(()=>{sup=false},400);S.down=false;
    if(c){if(c.dataset.iv)ivMove(role(s.id),c.dataset.drop);else moveStage(role(s.id),c.dataset.drop)}
    if(S.pending)safeRender();
  }
  view.addEventListener("pointerdown",e=>{
    const c=e.target.closest("[data-drag]");if(!c||e.button>0)return;
    st={card:c,id:c.dataset.drag,x:e.clientX,y:e.clientY,on:false,touch:e.pointerType==="touch",pid:e.pointerId};
    if(st.touch)timer=setTimeout(()=>{if(st&&!st.on){begin();move(st.x,st.y)}},280);
  });
  addEventListener("pointermove",e=>{
    if(!st||e.pointerId!==st.pid)return;
    const far=Math.hypot(e.clientX-st.x,e.clientY-st.y);
    if(!st.on){if(st.touch){if(far>10){clearTimeout(timer);st=null}return}if(far<6)return;begin()}
    move(e.clientX,e.clientY);
  });
  addEventListener("pointerup",e=>{if(st)end(e.clientX,e.clientY,false)});
  addEventListener("pointercancel",()=>{if(st)end(0,0,true)});
  document.addEventListener("touchmove",e=>{if(st&&st.on)e.preventDefault()},{passive:false});
  view.addEventListener("click",e=>{if(sup&&e.target.closest("[data-drag]")){e.preventDefault();e.stopPropagation()}},true);
  view.addEventListener("dragstart",e=>{if(e.target.closest&&e.target.closest("[data-drag]"))e.preventDefault()},true);
})();
function miniRole(r){return `<a class="rowlink" href="#role-${esc(r.id)}"><div><div class="trunc"><b>${esc(r.role)}</b></div><div class="small muted">${esc(r.location||"")}${r.appliedOn?" · applied "+fmt(r.appliedOn):""}</div></div><span>${flags(r)} <span class="badge" style="${cvar(r.status)}">${esc(r.status)}</span></span></a>`}
function vCompany(sl){
  const rs=S.roles.filter(x=>slug(x.company)===sl), ls=S.leads.filter(x=>slug(x.company)===sl), d=coAll().find(c=>c.slug===sl)||{}, name=d.name, home=safeUrl(d.homepage);
  if(!name)return `<div class="card empty">Nothing is tracked for this company. <a href="#companies">All companies</a></div>`;
  const ap=rs.filter(wasApplied), rest=rs.filter(x=>!wasApplied(x)), seen={}, cs=[];
  rs.forEach(x=>(x.contacts||[]).forEach(c=>{const k=c.email||c.name;if(!seen[k]){seen[k]=1;cs.push(c)}}));
  const co=S.cos[sl]||{};
  return `<div class="crumb"><a href="#companies">Companies</a></div>
  <div class="head"><div style="display:flex;gap:12px;align-items:center;min-width:0">${ava(name,sl)}<div><h1>${esc(name)}</h1><div class="muted">${rs.length} role${rs.length===1?"":"s"} tracked · ${ap.length} applied</div></div></div><div class="head-actions">${home?`<a class="btn" href="${esc(home)}" target="_blank" rel="noopener">Visit website</a>`:""}<button class="btn primary" data-new-role="${esc(name)}">New role here</button></div></div>
  <div class="two"><div class="stack">
    <div class="card"><div class="card-h"><h2>Applied</h2><span class="muted num">${ap.length}</span></div><div class="rows">${ap.map(miniRole).join("")||`<div class="empty">You have not applied to a role here yet.</div>`}</div></div>
    <div class="card"><div class="card-h"><h2>Not yet applied</h2><span class="muted num">${rest.length}</span></div><div class="rows">${rest.map(miniRole).join("")||`<div class="empty">No other roles tracked.</div>`}</div></div>
    ${ls.length?`<div class="card"><div class="card-h"><h2>Funding</h2></div><div class="card-b">${ls.map(l=>`<div><b>${esc(l.round||"")}</b><div class="small muted">${esc(l.contact||"")}</div></div>`).join("")}</div></div>`:""}
  </div><div class="stack">
    <div class="card"><div class="card-h"><h2>Company</h2>${d.factsAsOf?`<span class="small muted">As of ${fmt(d.factsAsOf)}</span>`:""}</div><div class="card-b"><dl class="kv"><dt>Sells</dt><dd>${esc(d.category||"Not recorded")}</dd><dt>Stage</dt><dd>${esc(d.stage&&d.stage!=="Unknown"?d.stage:"Not confirmed")}</dd>${d.round?`<dt>Last round</dt><dd>${esc(d.round)}</dd>`:""}<dt>Based in</dt><dd>${esc(d.hq||"Not confirmed")}</dd>${d.scanDay?`<dt>Scanned</dt><dd>${esc(d.scanDay)}s</dd>`:""}</dl></div></div>
    <div class="card"><div class="card-h"><h2>Contacts</h2></div><div class="card-b"><div>${cs.map(c=>contactRow(c)).join("")||`<div class="small muted">No contact recorded yet.</div>`}</div></div></div>
    <div class="card"><div class="card-h"><h2>Website</h2></div><div class="card-b"><input class="input" type="url" id="co-site" aria-label="Company website" data-cosite="${esc(sl)}" data-coname="${esc(name)}" value="${esc(co.website||home||"")}" placeholder="https://"><div class="small muted">Used to find this company's logo. Saved when you click out of the box.</div></div></div>
    <div class="card"><div class="card-h"><h2>Company notes</h2></div><div class="card-b"><textarea class="input" id="co-notes" rows="5" aria-label="Company notes" data-co="${esc(sl)}" data-coname="${esc(name)}" placeholder="People you know there, what you have heard, comp bands.">${esc(co.notes||"")}</textarea></div></div>
  </div></div>`;
}
function vLeads(){
  const L=S.leads.slice().sort((a,b)=>String(b.found||"").localeCompare(String(a.found||"")));
  return `<div class="head"><h1>Funding leads</h1><div class="head-actions"><button class="btn primary" data-act="new-lead">New lead</button></div></div>
  ${!S.gotLeads?`<div class="card empty">Loading funding leads…</div>`:L.length?`<div class="card tablewrap"><table><thead><tr><th>Found</th><th>Company</th><th>Round</th><th>Who to contact</th><th>Status</th><th></th></tr></thead><tbody>${L.map(l=>{const u=safeUrl(l.sourceUrl);return `<tr><td class="num">${fmt(l.found)}</td><td><a href="#co-${slug(l.company)}"><b>${esc(l.company)}</b></a></td><td>${esc(l.round||"")}${u?` · <a href="${esc(u)}" target="_blank" rel="noopener">source</a>`:""}</td><td>${esc(l.contact||"")}</td><td><select class="input" data-lead="${esc(l.id)}" aria-label="Status for ${esc(l.company)}">${LEAD_STAGES.map(s=>`<option${s===l.status?" selected":""}>${s}</option>`).join("")}</select></td><td><button class="link-btn" data-new-role="${esc(l.company)}">Track a role</button></td></tr>`}).join("")}</tbody></table></div>`:`<div class="card empty">No funding leads yet. The weekday scan adds AI companies that raised a Series A, B or C in the last week.</div>`}`;
}
function vSettings(){
  const p=S.profile||{};
  return `<div class="head"><h1>Settings</h1></div>
  `+vFitSettings()+vResumeSettings()+`<div class="card"><div class="card-h"><h2>Extra facts</h2><span class="small muted">Optional</span></div><div class="card-b"><div>The AI already works from your saved resume and LinkedIn profile. Use this box for anything true about you that is on neither: numbers you would share in a conversation, why you are looking, what you want next.</div><textarea class="input" id="s-facts" rows="8" aria-label="Extra facts" placeholder="For example: open to relocating to New York. Closed a $2M deal with a Fortune 50 bank that is not on my resume.">${esc(p.facts||"")}</textarea><div class="small muted">Saved when you click out of the box. Resumes, outreach and fit scores use only your resume, your LinkedIn profile and what is written here. Nothing is ever invented.</div></div></div>
  `+vGmailSettings()+vZoomSettings()+vAiApplySettings()+`
  <div class="card"><div class="card-h"><h2>Data</h2></div><div class="card-b"><div class="num">${S.roles.length} roles are stored in this tracker, in its own private database.</div></div></div>`+vSearchSettings();
}

function render(){
  S.pending=false;
  const r=route(), navKey=r.v==="company"||r.v==="companies"||r.v==="leads"?"pipeline":r.v==="role"?"pipeline":r.v==="resume"?"resumes":r.v==="fit"?"settings":r.v;
  document.querySelectorAll("[data-nav]").forEach(a=>a.getAttribute("data-nav")===navKey?a.setAttribute("aria-current","page"):a.removeAttribute("aria-current"));
  $("ptools").hidden=r.v!=="pipeline";if(r.v==="pipeline"&&S.gotRoles)locOptions();
  $("backbar").hidden=!(hist.length||r.v==="role"||r.v==="company"||r.v==="resume"||r.v==="fit");
  $("m-board").setAttribute("aria-pressed",ui.mode==="board");$("m-list").setAttribute("aria-pressed",ui.mode==="list");
  $("n-roles").textContent=S.gotRoles?S.roles.length:"";$("n-ivs").textContent=S.gotRoles?ivUpcoming().length:"";
  if($("n-funded")){const wk=new Date(Date.now()-7*86400000).toISOString();$("n-funded").textContent=Object.values(S.funding||{}).filter(d=>d.state==="new"&&String(d.at)>wk&&["Series A","Series B"].includes(d.round)).length||""}
  if($("n-resumes"))$("n-resumes").textContent=Object.keys(S.resumes||{}).filter(k=>k!=="master"&&!/^base-/.test(k)).length||"";
  if(S.failed){view.innerHTML=`<div class="card empty">The tracker's database can't be reached. Make sure the app is running, then reload this page.</div>`;return}
  if(!S.gotRoles){view.innerHTML=`<div class="card empty">Loading your workspace…</div>`;return}
  view.innerHTML=r.v==="dashboard"?vTracker():r.v==="pipeline"?vPipeline():r.v==="role"?vRole(r.id):r.v==="companies"?vCompanies2():r.v==="company"?vCompany(r.id):r.v==="leads"?vLeads():r.v==="interviews"?vInterviews():r.v==="jobs"?vJobs():r.v==="map"?vMap():r.v==="analytics"?vAnalytics():r.v==="resume"?vResume(r.id):r.v==="resumes"?vResumes():r.v==="fit"?vFit():r.v==="funded"?vFunded():vSettings();
}
function safeRender(){const a=document.activeElement;if(S.down||(a&&view.contains(a)&&(a.tagName==="TEXTAREA"||a.tagName==="INPUT"||a.tagName==="SELECT"||a.isContentEditable))){S.pending=true;return}render()}
addEventListener("pointerdown",()=>{S.down=true},true);
addEventListener("pointerup",()=>setTimeout(()=>{S.down=false;if(S.pending)safeRender()},60),true);
addEventListener("pointercancel",()=>{S.down=false},true);
view.addEventListener("focusout",()=>setTimeout(()=>{if(S.pending)safeRender()},80));

function setMsg(id,text,err,url){ui.msg[id]={text,err:!!err,url:safeUrl(url)};safeRender()}
function fieldVals(){const g=i=>($(i)||{}).value||"";return{to:g("o-to"),subject:g("o-subject").trim(),body:g("o-body").trim(),linkedin:g("o-li").trim()}}
function copy(t,what){if(!t){toast("Nothing to copy yet.");return}(navigator.clipboard?navigator.clipboard.writeText(t):Promise.reject()).then(()=>toast(what+" copied")).catch(()=>toast("Copy is blocked here. Select the text and copy it."))}

ui.gen={};
const EMAIL_KINDS=["Cold outreach","Follow-up, no reply yet","Thank-you after an interview","Check-in after an interview","Reply to a recruiter","Referral or intro request","Custom, use my instructions"];
const EMAIL_GUIDE={
  "Cold outreach":"Say why this role and why now, name one or two facts that match the role, be honest about the gap if one is listed, and ask for a short call.",
  "Follow-up, no reply yet":"This follows an earlier note that got no reply. Do not repeat the first email. Add one new, specific reason to talk, stay friendly and brief, and make it easy to say yes or to point to the right person.",
  "Thank-you after an interview":"Thank them for the conversation, refer to something specific from the debrief notes if any are given, restate interest in one line, and do not re-pitch the resume. Do not ask for a call.",
  "Check-in after an interview":"Politely ask where the process stands after the interview, restate interest in one line, and offer anything else they need.",
  "Reply to a recruiter":"Reply to a recruiter who reached out about this role. Confirm interest, give two facts that show fit, and offer to talk this week.",
  "Referral or intro request":"Ask the recipient for a short conversation or an introduction to the hiring manager for this role. Give one line on why the role fits and keep the ask small.",
  "Custom, use my instructions":"Follow MY INSTRUCTIONS for the purpose and content of the email."};
function genInfo(r){
  const s=ui.gen[r.id]||{}, kind=EMAIL_GUIDE[s.kind]?s.kind:EMAIL_KINDS[0], extra=(s.prompt||"").trim();
  const mine=S.ivs.filter(i=>i.roleId===r.id).sort(ivSort), lastDone=mine.filter(i=>i.status==="Completed").pop(), next=mine.filter(ivIsUp)[0];
  const ctx=[r.appliedOn?"Applied on "+r.appliedOn:"Not applied yet",r.outreachOn?"Earlier outreach sent "+r.outreachOn:"",lastDone?`Last interview: ${lastDone.round||"round not named"}${lastDone.date?" on "+lastDone.date:""}${lastDone.with?" with "+lastDone.with:""}. Debrief notes: ${(lastDone.notes||"none").slice(0,800)}`:"",next?`Next interview: ${next.round||""} ${next.date||""}`:"",(r.outreach&&r.outreach.body&&/follow/i.test(kind))?"Earlier email text: "+r.outreach.body.slice(0,800):""].filter(Boolean).join(". ");
  return{kind,extra,guide:EMAIL_GUIDE[kind]+(extra?" MY INSTRUCTIONS (they override the type guidance, but never the facts rule): "+extra.slice(0,1000):""),context:ctx||"none"};
}
const genSync=e=>{const t=e.target;if(t.id!=="o-kind"&&t.id!=="o-prompt")return;const r=route();if(r.v!=="role")return;const s=ui.gen[r.id]||(ui.gen[r.id]={});if(t.id==="o-kind")s.kind=t.value;else s.prompt=t.value};
view.addEventListener("input",genSync);view.addEventListener("change",genSync);
async function generate(r,only){
  const s=ui.gen[r.id]||{}, to=fieldVals().to;
  ui.busy[r.id]="gen"+(only||"");delete ui.msg[r.id];render();
  try{
    const res=await fetch("/api/roles/outreach",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:r.id,kind:s.kind||EMAIL_KINDS[0],instructions:s.prompt||"",to,only:only||""})});
    const o=await res.json().catch(()=>({}));
    ui.msg[r.id]=res.ok?{text:only?"Draft written. Check every fact and rewrite it in your own words.":"Drafts written. Check every fact and rewrite them in your own words."}:{text:{no_key:"AI is not switched on yet. Set the Anthropic API key first.",no_facts:"Save your resume in Settings first. Drafts are written only from your resume, LinkedIn profile and extra facts.",no_instructions:"Type your instructions first."}[o.code]||o.message||"No usable draft came back. Try again, or write the note yourself.",err:true};
  }catch(e){ui.msg[r.id]={text:"The draft was interrupted. Try again.",err:true}}
  delete ui.busy[r.id];render();
}
async function gmailDraft(r){
  const v=fieldVals();
  if(!v.to){setMsg(r.id,"Add a contact with an email address first.",true);return}
  if(!v.body){setMsg(r.id,"Write the email before creating a draft.",true);return}
  ui.busy[r.id]="gmail";render();
  await put("roles/"+r.id,{outreach:{to:v.to,subject:v.subject,body:v.body,linkedin:v.linkedin}});
  try{
    const res=await S.mcp.callTool("Gmail","create_draft",{to:[v.to],subject:v.subject||(r.role+" at "+r.company),body:v.body});
    const p=res&&res.payload, url=p&&typeof p==="object"?p.viewUrl:"";
    const cur=role(r.id)||r;
    await put("roles/"+r.id,logged(cur,"Gmail draft created for "+v.to,{}));
    ui.msg[r.id]={text:"Draft saved in Gmail. Review it there and send it yourself.",url:safeUrl(url)};
  }catch(e){
    const code=e&&e.code, t={
      needs_reauth:"Gmail needs to be reconnected. Reconnect it in claude.ai Settings, Connectors.",
      server_not_connected:"Gmail is not connected to your Claude account. Add it in claude.ai Settings, Connectors.",
      selection_required:"You have more than one Gmail connection. Choose one when Claude asks, then try again.",
      not_in_manifest:"Gmail is not allowed for this tracker. Allow it in the tracker's Permissions menu.",
      approval_required:"Claude needs your approval to create the draft. Click again and allow it.",
      blocked_by_policy:"Your organization blocks creating Gmail drafts from here.",
      not_granted:"Gmail access was not granted in this view.",capability_disabled:"Gmail is not available in this view."}[code];
    if(t)ui.msg[r.id]={text:t,err:true};
    else if(code==="tool_error")ui.msg[r.id]={text:"Gmail refused the draft. Check the recipient address and try again.",err:true};
    else ui.msg[r.id]={text:"Gmail did not confirm. The draft may or may not exist, so check your Gmail drafts before trying again.",err:true};
  }
  delete ui.busy[r.id];render();
}

document.addEventListener("click",e=>{
  const nr=e.target.closest("[data-new-role]");
  if(nr){e.preventDefault();$("form-role").reset();linkNote("");NEWJOB=null;$("a-company").value=nr.getAttribute("data-new-role")||"";openDlg($("dlg-role"));return}
  const cl=e.target.closest("[data-close]");if(cl){closeDlg(cl.closest("dialog"));return}
  const cp=e.target.closest("[data-copy]");if(cp){copy(cp.dataset.copy,"Address");return}
  const rm=e.target.closest("[data-rmc]");
  if(rm){const r=role(rm.dataset.role);if(r){const cs=(r.contacts||[]).slice();cs.splice(Number(rm.dataset.rmc),1);put("roles/"+r.id,{contacts:cs})}return}
  const b=e.target.closest("[data-act]");if(!b)return;
  const a=b.dataset.act, r=b.dataset.role?role(b.dataset.role):null;
  if(a==="new-lead"){$("form-lead").reset();openDlg($("dlg-lead"))}
  else if(a==="gmail-check"){ui.gmail="Checking…";render();S.mcp.listTools("Gmail").then(x=>{const s=(x.servers||[])[0];ui.gmail=!s?"Gmail is not connected to your Claude account.":s.authStatus==="needs_reauth"?"Gmail needs to be reconnected.":s.authStatus==="connected"?"Gmail is connected.":"Gmail is set up. Claude asks for your approval the first time you create a draft."}).catch(()=>{ui.gmail="Gmail could not be checked right now."}).then(render)}
  else if(!r)return;
  else if(a==="gen")generate(r,b.dataset.only||"");
  else if(a==="gmail")gmailDraft(r);
  else if(a==="copy-email"){const v=fieldVals();copy(v.body,"Email")}
  else if(a==="copy-li")copy(fieldVals().linkedin,"LinkedIn note");
  else if(a==="copy-msg")copy((($("o-msg")||{}).value||"").trim(),"LinkedIn message");
  else if(a==="copy-subject")copy(fieldVals().subject,"Subject");
  else if(a==="copy-addr")copy(b.dataset.v||"","Email address");
  else if(a==="sent"){const p={outreachOn:today()};if(!r.followUpOn)p.followUpOn=plusDays(7);put("roles/"+r.id,logged(r,"Outreach sent",p));toast("Marked sent. Follow-up set for "+fmt(p.followUpOn||r.followUpOn))}
  else if(a==="add-contact"){const n=$("c-name").value.trim();if(!n){toast("Add the contact's name.");return}const c={name:n,title:$("c-title").value.trim(),email:$("c-email").value.trim(),linkedin:$("c-li").value.trim(),kind:"Added by you"};put("roles/"+r.id,{contacts:(r.contacts||[]).concat([c])});["c-name","c-title","c-email","c-li"].forEach(i=>$(i).value="")}
  else if(a==="del"){if(ui.confirmDel!==r.id){ui.confirmDel=r.id;render();return}ui.confirmDel=null;S.db.doc("roles/"+r.id).delete().then(()=>{toast("Role deleted");location.hash="pipeline"}).catch(()=>toast("The role was not deleted. Try again."))}
});
function moveStage(r,st){if(!r||r.status===st)return;const p={status:st};if(st==="Applied"&&!r.appliedOn)p.appliedOn=today();put("roles/"+r.id,logged(r,"Moved to "+st,p))}
view.addEventListener("change",e=>{
  const t=e.target;
  if(t.dataset.lead){put("leads/"+t.dataset.lead,{status:t.value});return}
  if(t.dataset.cosite){const sl=t.dataset.cosite,v=t.value.trim();if(v&&!safeUrl(v)){toast("The website must start with https://");return}put("companies/"+sl,{name:t.dataset.coname,website:v},!S.cos[sl]);toast(v?"Website saved. The logo will update shortly.":"Website cleared");return}
  if(t.dataset.co){const sl=t.dataset.co;put("companies/"+sl,{name:t.dataset.coname,notes:t.value},!S.cos[sl]);return}
  if(t.id==="s-facts"){put("settings/profile",{facts:t.value},!S.profile);return}
  if(!t.dataset.role||!t.dataset.f)return;
  const r=role(t.dataset.role), f=t.dataset.f;if(!r)return;
  if(f==="status")moveStage(r,t.value);
  else if(f.startsWith("outreach."))put("roles/"+r.id,{outreach:{[f.slice(9)]:t.value}});
  else put("roles/"+r.id,{[f]:t.value});
});
view.addEventListener("dragstart",e=>{const c=e.target.closest("[data-drag]");if(c&&e.dataTransfer){e.dataTransfer.setData("text/plain",c.dataset.drag);e.dataTransfer.effectAllowed="move"}});
view.addEventListener("dragover",e=>{const c=e.target.closest("[data-drop]");if(c){e.preventDefault();c.classList.add("over")}});
view.addEventListener("dragleave",e=>{const c=e.target.closest("[data-drop]");if(c&&!c.contains(e.relatedTarget))c.classList.remove("over")});
view.addEventListener("drop",e=>{const c=e.target.closest("[data-drop]");if(!c)return;e.preventDefault();c.classList.remove("over");S.down=false;moveStage(role(e.dataTransfer.getData("text/plain")),c.dataset.drop)});
view.addEventListener("dragend",()=>{S.down=false;if(S.pending)safeRender()});
$("q").addEventListener("input",e=>{ui.q=e.target.value;render()});
$("f-loc").addEventListener("change",e=>{ui.loc=e.target.value;try{localStorage.setItem("jst-loc",ui.loc)}catch(x){}render()});
[["f-fresh","fresh"],["f-due","due"]].forEach(([id,k])=>$(id).addEventListener("click",()=>{ui[k]=!ui[k];$(id).setAttribute("aria-pressed",ui[k]);render()}));
[["m-board","board"],["m-list","list"]].forEach(([id,m])=>$(id).addEventListener("click",()=>{ui.mode=m;try{localStorage.setItem("jst-mode",m)}catch(e){}render()}));
$("a-status").innerHTML=STAGES.map(s=>`<option>${s}</option>`).join("");
// Paste a job link: the server reads the posting and the form is filled in. Nothing is saved until Save role.
let NEWJOB=null;
function linkNote(text,cls){const m=$("a-linkmsg");m.textContent=text||"Paste the posting's address and the details are filled in for you.";m.className="small "+(cls||"muted")}
function readLink(){
  const url=$("a-link").value.trim(), b=$("a-read");if(!/^https?:\/\//i.test(url)){linkNote("Paste the full address, starting with https://","bad");return}
  b.disabled=true;b.textContent="Reading…";linkNote("Reading the posting…");NEWJOB=null;
  fetch("/api/roles/from-link",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({url})}).then(r=>r.json()).then(d=>{
    if($("a-link").value.trim()!==url)return;
    const set=(id,v)=>{if(v)$(id).value=v};set("a-company",d.company);set("a-role",d.role);set("a-location",d.location);set("a-comp",d.comp);set("a-url",d.postingUrl||url);
    if(d.ok){$("a-status").value="Approved";NEWJOB={id:d.jobId||"",company:d.company,role:d.role,posted:d.posted||""};linkNote((d.how==="ai"?"Read from the page by AI. ":"Read from the posting. ")+"Check it, then press Save role.","good");const sv=$("form-role").querySelector("[type=submit]");sv&&sv.focus()}
    else linkNote(d.message||"That page could not be read. Type the company and role.","bad");
  }).catch(()=>linkNote("That page could not be read just now. Type the company and role.","bad")).finally(()=>{b.disabled=false;b.textContent="Read link"});
}
// A company already in the tracker brings its website with it.
$("a-company").addEventListener("change",()=>{const c=S.cos[slug($("a-company").value)];if(c&&c.website&&!$("a-site").value)$("a-site").value=c.website.replace(/^https:\/\//,"")});
$("a-read").addEventListener("click",readLink);
$("a-link").addEventListener("paste",()=>setTimeout(readLink,0));
$("a-link").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();readLink()}});
$("form-role").addEventListener("submit",e=>{
  e.preventDefault();
  const company=$("a-company").value.trim(), title=$("a-role").value.trim();if(!company||!title)return;
  const id=slug(company+"-"+title);
  if(role(id)){toast("That role is already tracked.");return}
  const typed=$("a-site").value.trim(), site=siteUrl(typed);
  if(typed&&!site){toast("That website does not look right. Try something like company.com");$("a-site").focus();return}
  saveCoSite(company,site);
  const st=$("a-status").value, nj=NEWJOB&&NEWJOB.company===company&&NEWJOB.role===title?NEWJOB:null, done=()=>{closeDlg($("dlg-role"));toast("Role saved");location.hash="role-"+id};
  // A role the daily scan already holds goes in the same way as "Add to queue", so its resume and contacts start too.
  if(nj&&nj.id&&st==="Approved"){fetch("/api/jobs/track",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:nj.id})}).then(r=>r.json()).then(d=>{if(d&&d.roleId){closeDlg($("dlg-role"));toast("Added to your queue");location.hash="role-"+d.roleId}else toast("That could not be added just now.")}).catch(()=>toast("That could not be added just now."));return}
  put("roles/"+id,{company,role:title,location:$("a-location").value.trim(),comp:$("a-comp").value.trim(),postingUrl:$("a-url").value.trim(),status:st,found:today(),posted:nj?nj.posted:"",appliedOn:st==="Applied"?today():"",contacts:[],notes:"",source:"manual",...(nj&&nj.id?{jobId:nj.id}:{}),activity:[{at:new Date().toISOString(),text:nj?"Added by you from a job link":"Added by you"}]},true)
    .then(ok=>{if(!ok)return;closeDlg($("dlg-role"));location.hash="role-"+id;
      if(st!=="Approved"){toast("Role saved");return}
      fetch("/api/roles/queued",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id})}).then(r=>r.json()).then(d=>toast(d&&d.tailoring?"Role saved. Writing your tailored resume…":"Role saved")).catch(()=>toast("Role saved"))});
});
$("form-lead").addEventListener("submit",e=>{
  e.preventDefault();
  const company=$("l-company").value.trim();if(!company)return;
  const id=slug(company);
  if(S.leads.some(l=>l.id===id)){toast("That company is already a lead.");return}
  put("leads/"+id,{company,round:$("l-round").value.trim(),sourceUrl:$("l-url").value.trim(),contact:$("l-contact").value.trim(),status:"Needs review",found:today()},true).then(ok=>{if(ok){closeDlg($("dlg-lead"));toast("Lead saved")}});
});
const hist=[];let curHash=location.hash, goingBack=false;
addEventListener("hashchange",()=>{const roleStep=curHash.startsWith("#role-")&&location.hash.startsWith("#role-");if(!goingBack&&!roleStep&&curHash!==location.hash){hist.push(curHash);if(hist.length>50)hist.shift()}goingBack=false;curHash=location.hash;ui.confirmDel=null;render();scrollTo(0,0)});
$("back").addEventListener("click",()=>{
  const r=route(), t=(()=>{if(r.v==="role")while(hist.length&&hist[hist.length-1].startsWith("#role-"))hist.pop();return hist.length?hist.pop():""})()||(r.v==="role"?"#pipeline":r.v==="company"?"#companies":"#dashboard"), want=t||"#dashboard";
  if(want===location.hash||(want==="#dashboard"&&!location.hash)){render();return}
  goingBack=true;location.hash=want;
});

function start(){
  render();
  const timer=setTimeout(()=>banner(S.gotRoles?"This data may be out of date.":"Your roles can't be reached yet. Still trying."),10000);
  const dead=()=>{clearTimeout(timer);banner("");S.failed=true;render()};
  S.db.collection("roles").onSnapshot(s=>{S.roles=s.docs.map(d=>Object.assign({},d.data(),{id:d.id})).filter(r=>r.company&&r.role);S.roles.forEach(r=>{if(r.status==="Closed")r.status="Withdrew";if(!STAGES.includes(r.status))r.status="Needs review"});S.gotRoles=true;if(!s.metadata.fromCache){clearTimeout(timer);banner("")}safeRender()},dead);
  S.db.collection("leads").onSnapshot(s=>{S.leads=s.docs.map(d=>Object.assign({},d.data(),{id:d.id})).filter(l=>l.company);S.gotLeads=true;safeRender()},()=>{S.gotLeads=true;safeRender()});
  S.db.collection("companies").onSnapshot(s=>{S.cos={};s.docs.forEach(d=>{S.cos[d.id]=d.data()});safeRender()},()=>{});
  S.db.doc("settings/profile").onSnapshot(s=>{S.profile=s.exists?s.data():null;safeRender()},()=>{});
  S.db.doc("settings/directory").onSnapshot(s=>{const v=s.exists?s.data():null;S.dir=v&&Array.isArray(v.companies)?v.companies:[];safeRender()},()=>{});
  S.db.collection("resumes").onSnapshot(s=>{S.resumes={};s.docs.forEach(d=>{S.resumes[d.id]=d.data()});safeRender();if(route().v==="jobs"){const el=document.getElementById("jobs-detail");if(el)el.innerHTML=jobDetail()}},()=>{});
  S.db.doc("settings/resume-ai").onSnapshot(s=>{S.resumeAI=s.exists?s.data():null;safeRender()},()=>{});
  S.db.doc("settings/fit").onSnapshot(s=>{S.fit=s.exists?s.data():null;safeRender()},()=>{});
  S.db.collection("funding").onSnapshot(s=>{S.funding={};s.docs.forEach(d=>{S.funding[d.id]=d.data()});safeRender()},()=>{});
  S.db.doc("settings/funding").onSnapshot(s=>{S.fundingStatus=s.exists?s.data():null;safeRender()},()=>{});
  S.db.doc("settings/zoominfo").onSnapshot(s=>{S.zoominfo=s.exists?s.data():null;safeRender()},()=>{});
  S.db.doc("settings/imports").onSnapshot(s=>{S.imports=s.exists?s.data():null;safeRender()},()=>{});
  S.db.doc("settings/contacts").onSnapshot(s=>{S.contacts=s.exists?s.data():null;safeRender()},()=>{});
  S.db.doc("settings/apply").onSnapshot(s=>{S.apply=s.exists?s.data():null;safeRender()},()=>{});
  S.db.doc("settings/gmail").onSnapshot(s=>{S.gmail=s.exists?s.data():null;safeRender()},()=>{});
  S.db.collection("inbox").onSnapshot(s=>{S.inbox={};s.docs.forEach(d=>{S.inbox[d.id]=d.data()});safeRender()},()=>{});
  S.db.collection("interviews").onSnapshot(s=>{S.ivs=s.docs.map(d=>Object.assign({},d.data(),{id:d.id})).filter(i=>i.roleId);safeRender()},()=>{});
}
const use=n=>(window.claude&&window.claude.use?window.claude.use(n):Promise.resolve(null)).catch(()=>null);
use("db").then(d=>{S.db=d;if(!d){S.failed=true;render();return}start()});
use("mcp").then(m=>{S.mcp=m;if(S.gotRoles)safeRender()});

