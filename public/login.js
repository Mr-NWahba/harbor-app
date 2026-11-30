// Sign-in page behavior.
(function () {
  const $ = (id) => document.getElementById(id);
  const say = (t) => { $("msg").textContent = t; $("msg").hidden = !t; };
  const wait = (s) => (s >= 90 ? Math.ceil(s / 60) + " minutes" : s + " seconds");

  fetch("/api/session", { cache: "no-store" })
    .then((r) => r.json())
    .then((s) => {
      if (s.signedIn) return location.reload();
      $("code-row").hidden = !s.code;
      $("code").required = !!s.code;
    })
    .catch(() => say("The app can't be reached right now."));

  $("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    say("");
    $("go").disabled = true;
    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: $("password").value, code: $("code").value }),
      });
      if (res.ok) return location.reload();
      const out = await res.json().catch(() => ({}));
      if (out.code === "locked") say("Too many wrong tries. Try again in " + wait(out.retryAfter) + ".");
      else say($("code-row").hidden ? "That password is not right." : "The password or the code is not right.");
      $("code").value = "";
    } catch (err) {
      say("The app can't be reached right now.");
    }
    $("go").disabled = false;
  });
})();
