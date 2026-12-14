// The contact platform: where the app looks up the people to reach for a role.
// It is a choice, not a fixture. ZoomInfo and Apollo are built in, and the app works with neither:
// contacts are then added by hand and through the LinkedIn search links.
//
// Which one is used: the one named in Settings (settings/contacts.provider) or in CONTACTS_PROVIDER,
// when its keys are set. Otherwise the first one whose keys are set. Otherwise none.
// To add another platform, write a module that returns { id, name, configured(), find(roleId) },
// where find adds people to the role's contacts and returns { added, found } or { code, message },
// and list it where createContacts is called in index.js.
const one = (s, max) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, max);

// The job-title words that mark the person a role would report to. The user sets these to suit their field.
export const leaderWords = (store) => { const w = ((store.get("settings", "contacts") || {}).leader || []).map((x) => one(x, 60).toLowerCase()).filter(Boolean).slice(0, 8); return w.length ? w : ["sales", "revenue", "chief revenue officer"]; };

export function createContacts({ store, providers = [], onDoc = () => {} }) {
  const doc = () => store.get("settings", "contacts") || {};
  function current() {
    const live = providers.filter((p) => p.configured());
    const want = String(doc().provider || process.env.CONTACTS_PROVIDER || "").toLowerCase();
    return want === "none" ? null : live.find((p) => p.id === want) || live[0] || null;
  }
  // What the Settings card and the Contacts card show. Rewritten whenever something changes.
  function status() {
    const p = current(), own = p ? store.get("settings", p.id) || {} : {}, d = doc();
    // The switch for looking people up when a role is queued used to live on the ZoomInfo settings.
    const auto = d.auto != null ? d.auto !== false : (store.get("settings", "zoominfo") || {}).auto !== false;
    const out = store.set("settings", "contacts", { ...d, auto, active: p ? p.id : "", name: p ? p.name : "", configured: !!p, perRole: own.perRole || 3, used: own.used || 0, lastRun: own.lastRun || "", error: own.error || "", options: providers.map((x) => ({ id: x.id, name: x.name, configured: x.configured() })), leaderShown: leaderWords(store) });
    onDoc("settings", "contacts", out);
    return out;
  }
  status();
  return {
    status,
    current,
    configured: () => !!current(),
    async find(roleId) {
      const p = current();
      if (!p) return { code: "not_set_up" };
      const out = await p.find(roleId);
      status();
      return { ...out, name: p.name };
    },
    // A role was just queued: look its people up in the background, unless that is switched off.
    auto(roleId) {
      const p = current();
      if (!p || status().auto === false) return false;
      p.find(roleId).catch(() => {}).then(() => status());
      return true;
    },
    // Choose the platform, switch the automatic lookup, or set the hiring-leader title words.
    set(patch) {
      const d = doc(), next = { ...d };
      if (patch && typeof patch.provider === "string" && (patch.provider === "none" || patch.provider === "" || providers.some((p) => p.id === patch.provider))) next.provider = patch.provider;
      if (patch && typeof patch.auto === "boolean") next.auto = patch.auto;
      if (patch && Array.isArray(patch.leader)) next.leader = patch.leader.map((x) => one(x, 60)).filter(Boolean).slice(0, 8);
      store.set("settings", "contacts", next);
      return status();
    },
  };
}
