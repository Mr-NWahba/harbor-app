// Sets or changes the sign-in password, and sets up the authenticator code.
//   npm run set-password                    password plus authenticator code
//   npm run set-password -- --password-only password only
//   npm run set-password -- --off           turn sign-in off (this computer only)
// Run this yourself in Terminal. What you type is not shown and is never saved
// in readable form. Everyone is signed out afterwards.
import { createInterface } from "node:readline";
import { openStore } from "../server/store.js";
import { hashPassword, newTotpSecret, totpCode, totpStep, base32Decode, MIN_PASSWORD } from "../server/auth.js";

const args = process.argv.slice(2);

function ask(question, { hidden = false } = {}) {
  return new Promise((done) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      // Print the question once, then swallow what is typed.
      rl._writeToOutput = (s) => {
        if (s.includes(question)) process.stdout.write(question);
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      done(answer);
    });
  });
}

const store = openStore();
try {
  if (args.includes("--off")) {
    for (const k of ["password", "totp_secret", "totp_last"]) store.authDelete(k);
    store.sessionsClear();
    console.log("Sign-in is now off. The app will only start on this computer.");
  } else {
    console.log(`Choose a password of at least ${MIN_PASSWORD} characters. A few random words work well.`);
    console.log("Do not reuse a password from work or from any other account.\n");
    const p1 = await ask("New password: ", { hidden: true });
    if (p1.length < MIN_PASSWORD) throw new Error(`That is shorter than ${MIN_PASSWORD} characters. Nothing was changed.`);
    const p2 = await ask("Type it again: ", { hidden: true });
    if (p1 !== p2) throw new Error("Those did not match. Nothing was changed.");

    let secret = null;
    if (!args.includes("--password-only")) {
      secret = newTotpSecret();
      console.log("\nNow set up the six-digit code.");
      console.log("1. Open an authenticator app on your phone (for example Google Authenticator or the Passwords app on iPhone).");
      console.log('2. Add an account and choose "enter a setup key".');
      console.log("3. Name it anything you like, and type this key:\n");
      console.log("     " + secret.match(/.{1,4}/g).join(" ") + "\n");
      console.log("   (Type of key: time based. Spaces do not matter.)\n");
      const code = (await ask("4. Type the 6-digit code the app shows now: ")).replace(/\D/g, "");
      const now = totpStep();
      const ok = [now - 1, now, now + 1].some((s) => totpCode(base32Decode(secret), s) === code);
      if (!ok) throw new Error("That code did not match. Nothing was changed. Run this again to retry.");
    }

    store.authSet("password", hashPassword(p1));
    if (secret) store.authSet("totp_secret", secret);
    else store.authDelete("totp_secret");
    store.authDelete("totp_last");
    store.sessionsClear();
    console.log("\nSaved. Sign-in is on" + (secret ? ", with the authenticator code." : ", password only."));
    console.log("If the app is running, it uses the new sign-in right away.");
  }
} catch (e) {
  console.error("\n" + e.message);
  process.exitCode = 1;
} finally {
  store.close();
}
