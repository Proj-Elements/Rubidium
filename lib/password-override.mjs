import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const bindingPattern = /^env-scrypt-v1:([a-f0-9]{64}):([a-f0-9]{64})$/;
const resetGuidance = "Cannot verify the stored password override. Restore the original RUBIDIUM_PASSWORD and session signing key for the alpha upgrade, or run node scripts/password-reset.mjs locally with the intended configuration and restart.";

function bindingDigest(password, salt) {
  return scryptSync(password, `rubidium:env-password-binding:v1:${salt}`, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

function environmentBinding(password) {
  const salt = randomBytes(32).toString("hex");
  return `env-scrypt-v1:${salt}:${bindingDigest(password, salt).toString("hex")}`;
}

export function createPasswordOverride(password, environmentPassword) {
  const salt = randomBytes(32).toString("hex");
  return { source: environmentPassword ? environmentBinding(environmentPassword) : "setup", salt, hash: scryptSync(password, salt, 32).toString("hex") };
}

export function resolvePasswordOverride(raw, environmentPassword, legacySource) {
  if (raw === null) return { credential: null };
  let stored;
  try { stored = JSON.parse(raw); }
  catch { throw new Error(resetGuidance); }
  if (typeof stored?.source !== "string" || typeof stored.salt !== "string" || !stored.salt || typeof stored.hash !== "string" || !/^[a-f0-9]{64}$/.test(stored.hash)) throw new Error(resetGuidance);
  if (stored.source === "setup") return { credential: environmentPassword ? null : stored };
  if (!environmentPassword) throw new Error(resetGuidance);
  const binding = bindingPattern.exec(stored.source);
  if (binding) {
    const matches = timingSafeEqual(bindingDigest(environmentPassword, binding[1]), Buffer.from(binding[2], "hex"));
    return { credential: matches ? stored : null };
  }
  if (stored.source !== legacySource) throw new Error(resetGuidance);
  const credential = { ...stored, source: environmentBinding(environmentPassword) };
  return { credential, upgrade: JSON.stringify(credential) };
}
