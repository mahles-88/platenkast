/* Maakt in de browser de hash van het beheerwachtwoord. Het wachtwoord zelf verlaat het toestel niet.
   Zelfde vorm als hashPassword in src/security.js: rondes$zout$hash. */
const ITERATIONS = 600_000;
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));

export async function adminHash(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const hash = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS }, key, 256);
  return [ITERATIONS, b64(salt), b64(hash)].join("$");
}

// 32 tekens zonder i, l, o en u, dus elke byte geeft er zonder voorkeur precies één.
const SIGNS = "0123456789abcdefghjkmnpqrstvwxyz";
/** 25 willekeurige tekens in groepjes van vijf. */
export const inventPassword = () => [...crypto.getRandomValues(new Uint8Array(25))].map((b, i) => (i && i % 5 === 0 ? "-" : "") + SIGNS[b % 32]).join("");
