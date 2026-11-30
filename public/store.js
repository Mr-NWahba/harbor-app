// Connects the screens to the local database.
// The screens were written against the data service Claude provides to
// artifacts (window.claude.use("db")). This file offers the same interface,
// backed by this app's own server, so the screens work unchanged.
// "mcp" (Gmail) and "sample" (draft writing) are not connected yet. They
// arrive in build steps 2 and 3.
(function () {
  "use strict";
  const cache = {}; // collection -> Map(id -> data)
  const listeners = [];
  let loaded = false;

  const clone = (v) => JSON.parse(JSON.stringify(v));
  const col = (c) => cache[c] || (cache[c] = new Map());
  const snapCol = (c) => ({
    docs: [...col(c)].map(([id, data]) => ({ id, data: () => clone(data) })),
    metadata: { fromCache: false },
  });
  const snapDoc = (c, id) => {
    const d = col(c).get(id);
    return { id, exists: d !== undefined, data: () => (d === undefined ? undefined : clone(d)), metadata: { fromCache: false } };
  };
  const notify = (l) => {
    try {
      l.cb(l.id === undefined ? snapCol(l.c) : snapDoc(l.c, l.id));
    } catch (e) {
      console.error(e);
    }
  };
  const fire = (c, id) => listeners.forEach((l) => l.c === c && (l.id === undefined || l.id === id) && notify(l));

  // Record a change and tell the screens, unless nothing actually changed.
  function apply(c, id, data) {
    const m = col(c), had = m.get(id);
    if (data === null) {
      if (had === undefined) return;
      m.delete(id);
    } else {
      if (had !== undefined && JSON.stringify(had) === JSON.stringify(data)) return;
      m.set(id, data);
    }
    fire(c, id);
  }

  // If the sign-in has ended, reloading shows the sign-in page.
  function signedOut() {
    location.reload();
    return new Promise(() => {});
  }

  async function load() {
    const res = await fetch("/api/all", { cache: "no-store" });
    if (res.status === 401) return signedOut();
    if (!res.ok) throw new Error("load failed");
    const all = await res.json();
    for (const c of Object.keys(all)) cache[c] = new Map(Object.entries(all[c]));
    loaded = true;
    listeners.forEach(notify);
  }

  async function send(method, path, body) {
    let res;
    try {
      res = await fetch("/api/docs/" + path, {
        method,
        headers: body === undefined ? {} : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      throw { code: "unreachable" };
    }
    const out = await res.json().catch(() => null);
    if (res.status === 401) signedOut();
    if (!res.ok) throw { code: (out && out.code) || "failed" };
    return out;
  }

  const split = (path) => {
    const i = path.indexOf("/");
    return [path.slice(0, i), path.slice(i + 1)];
  };

  const db = {
    collection(c) {
      return {
        onSnapshot(cb, err) {
          const l = { c, cb, err };
          listeners.push(l);
          if (loaded) notify(l);
        },
      };
    },
    doc(path) {
      const [c, id] = split(path);
      return {
        onSnapshot(cb, err) {
          const l = { c, id, cb, err };
          listeners.push(l);
          if (loaded) notify(l);
        },
        set: (data) => send("PUT", path, data).then((d) => apply(c, id, d)),
        update: (data) => send("PATCH", path, data).then((d) => apply(c, id, d)),
        delete: () => send("DELETE", path).then(() => apply(c, id, null)),
      };
    },
  };

  // Load everything once, then listen for changes so other open tabs stay in step.
  let tries = 0;
  function start() {
    load().then(listen, () => {
      if (++tries < 3) return setTimeout(start, 1000);
      listeners.forEach((l) => l.err && l.err(new Error("unreachable")));
    });
  }
  let build = "", stale = false;
  function listen() {
    const es = new EventSource("/api/events");
    let dropped = false;
    es.onmessage = (e) => {
      const m = JSON.parse(e.data);
      apply(m.collection, m.id, m.data);
    };
    // The app was updated while this tab was open: reload it, so it never keeps running the older code.
    // It waits while something is being typed, a dialog is open or resume edits are unsaved.
    es.addEventListener("build", (e) => {
      if (!build) { build = e.data; return; }
      if (e.data === build || stale) return;
      stale = true;
      const busy = () => { const a = document.activeElement, typing = a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable); return typing || !!document.querySelector("dialog[open]") || (typeof RZ !== "undefined" && RZ.dirty); };
      const bar = document.createElement("button");
      bar.type = "button"; bar.textContent = "The app was updated. Click to load the new version.";
      bar.style.cssText = "position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:9999;padding:10px 16px;border-radius:999px;border:0;background:#1b1a17;color:#fffdf7;font:inherit;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.25)";
      bar.onclick = () => location.reload();
      document.body.appendChild(bar);
      const go = () => (busy() ? setTimeout(go, 3000) : location.reload());
      go();
    });
    es.onerror = () => {
      dropped = true;
      fetch("/api/session", { cache: "no-store" })
        .then((r) => r.json())
        .then((x) => x.auth && !x.signedIn && signedOut())
        .catch(() => {});
    };
    // After a dropped connection comes back, reload so nothing is missed.
    es.onopen = () => {
      if (dropped) {
        dropped = false;
        load().catch(() => {});
      }
    };
  }
  start();

  // Show "Sign out" when the app has a password set.
  fetch("/api/session", { cache: "no-store" })
    .then((r) => r.json())
    .then((x) => {
      const link = document.getElementById("signout");
      if (!x.auth || !link) return;
      link.hidden = false;
      link.addEventListener("click", (e) => {
        e.preventDefault();
        fetch("/api/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).then(signedOut, signedOut);
      });
    })
    .catch(() => {});

  window.claude = { use: (name) => Promise.resolve(name === "db" ? db : null) };
})();
