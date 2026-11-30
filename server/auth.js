// Sign-in. One user, one password, and optionally a six-digit code from an
// authenticator app. Uses only Node's built-in cryptography.
//  - The password is never stored. Only a scrambled form (scrypt) is kept.
//  - A signed-in browser holds a random token. Only its fingerprint is stored.
//  - Repeated wrong attempts lock sign-in for a growing wait, up to 15 minutes.
import { scryptSync, randomBytes, timingSafeEqual, createHmac, createHash } from "node:crypto";

const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const SESSION_DAYS = 30;
export const MIN_PASSWORD = 12;
const FREE_TRIES = 5;
const MAX_LOCK_MS = 15 * 60 * 1000;

export function hashPassword(password) {
  const salt = randomBytes(16);
  const key = scryptSync(password.normalize("NFKC"), salt, 32, SCRYPT);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

export function verifyPassword(password, stored) {
  const [kind, salt, key] = String(stored || "").split("$");
  if (kind !== "scrypt" || !salt || !key) return false;
  const want = Buffer.from(key, "base64");
  const got = scryptSync(String(password).normalize("NFKC"), Buffer.from(salt, "base64"), want.length, SCRYPT);
  return timingSafeEqual(got, want);
}

// Authenticator apps use base32 text for the shared key.
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32Encode(buf) {
  let bits = "", out = "";
  for (const b of buf) bits += b.toString(2).padStart(8, "0");
  for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, "0"), 2)];
  return out;
}
export function base32Decode(text) {
  let bits = "";
  for (const ch of String(text).toUpperCase().replace(/[^A-Z2-7]/g, "")) bits += B32.indexOf(ch).toString(2).padStart(5, "0");
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

// The standard time-based code (RFC 6238): 6 digits, new every 30 seconds.
export const totpStep = (now = Date.now()) => Math.floor(now / 30000);
export function totpCode(secret, step) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", secret).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1e6).padStart(6, "0");
}
export const newTotpSecret = () => base32Encode(randomBytes(20));

const sameText = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};
const fingerprint = (token) => createHash("sha256").update(token).digest("hex");

export function createAuth(store) {
  let fails = 0, lockedUntil = 0;

  return {
    configured: () => !!store.authGet("password"),
    codeRequired: () => !!store.authGet("totp_secret"),

    // Returns { ok: true, token, maxAge } or { ok: false, reason, retryAfter }.
    login(password, code, now = Date.now()) {
      if (now < lockedUntil) return { ok: false, reason: "locked", retryAfter: Math.ceil((lockedUntil - now) / 1000) };
      let good = typeof password === "string" && verifyPassword(password, store.authGet("password"));
      const secret = store.authGet("totp_secret");
      if (secret) {
        // Accept the current code or the one just before or after, and never the same code twice.
        const last = Number(store.authGet("totp_last") || 0);
        const clean = String(code || "").replace(/\D/g, "");
        let hit = 0;
        for (const s of [totpStep(now) - 1, totpStep(now), totpStep(now) + 1]) {
          if (s > last && sameText(totpCode(base32Decode(secret), s), clean)) hit = s;
        }
        if (good && hit) store.authSet("totp_last", hit);
        good = good && !!hit;
      }
      if (!good) {
        fails++;
        if (fails >= FREE_TRIES) lockedUntil = now + Math.min(MAX_LOCK_MS, 30000 * 2 ** (fails - FREE_TRIES));
        return { ok: false, reason: "invalid", retryAfter: now < lockedUntil ? Math.ceil((lockedUntil - now) / 1000) : 0 };
      }
      fails = 0;
      lockedUntil = 0;
      store.sessionsPrune(now);
      const token = randomBytes(32).toString("base64url");
      const maxAge = SESSION_DAYS * 24 * 60 * 60;
      store.sessionAdd(fingerprint(token), now + maxAge * 1000);
      return { ok: true, token, maxAge };
    },

    check: (token, now = Date.now()) => !!token && store.sessionValid(fingerprint(token), now),
    logout: (token) => token && store.sessionDelete(fingerprint(token)),
  };
}
