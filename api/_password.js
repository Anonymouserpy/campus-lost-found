import crypto from "crypto";

// Stored format: scrypt$<salt hex>$<derived key hex>
const SCHEME = "scrypt";
const KEYLEN = 64;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const key = crypto.scryptSync(password, salt, KEYLEN).toString("hex");
  return `${SCHEME}$${salt}$${key}`;
}

export function isHashed(stored) {
  return typeof stored === "string" && stored.startsWith(`${SCHEME}$`);
}

// Accepts both the new scrypt hashes and the legacy plain-text rows so existing
// admins can still sign in; callers re-hash plain-text matches on success.
export function verifyPassword(password, stored) {
  if (!stored) return false;
  if (!isHashed(stored)) return stored === password;

  const [, salt, key] = stored.split("$");
  if (!salt || !key) return false;

  const expected = Buffer.from(key, "hex");
  const actual = crypto.scryptSync(password, salt, expected.length || KEYLEN);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}
