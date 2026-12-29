import { timingSafeEqual } from "node:crypto";

const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const randomToken = () =>
  [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function sha256(text) {
  const d = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const ITERATIONS = 600_000;
async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `${ITERATIONS}$${b64(salt)}$${b64(await derive(password, salt, ITERATIONS))}`;
}

// Rekent ook zonder bestaand account, zodat de responstijd niets verraadt.
export async function checkPassword(password, stored) {
  const [iter, salt, hash] = (stored ?? `${ITERATIONS}$${b64(new Uint8Array(16))}$${b64(new Uint8Array(32))}`).split("$");
  const got = await derive(password, unb64(salt), Number(iter));
  return timingSafeEqual(new Uint8Array(got), unb64(hash)) && Boolean(stored);
}

const aesKey = (env) => crypto.subtle.importKey("raw", unb64(env.TOKEN_KEY), "AES-GCM", false, ["encrypt", "decrypt"]);

export async function encrypt(env, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(env), enc.encode(JSON.stringify(value)));
  return `${b64(iv)}.${b64(data)}`;
}

export async function decrypt(env, value) {
  const [iv, data] = value.split(".").map(unb64);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, await aesKey(env), data)));
}
