import { HttpError, json, cookie, setCookie } from "./http.js";
import { randomToken, sha256, checkPassword } from "./security.js";
import { limit, ipOf, pruneAttempts } from "./auth.js";

/* De beheerlogin: één wachtwoord, los van de accounts van verzamelaars. De hash staat in ADMIN_PASSWORD_HASH. */
const SESSION_SECONDS = 60 * 60 * 8;
const DEVICE_SECONDS = 60 * 60 * 24 * 180;
const KEEP_LOGINS = 90 * 864e5;
// De browser stuurt deze cookies alleen mee naar de beheerroutes, nooit vanaf een andere site.
const ONLY_ADMIN = { path: "/api/admin", sameSite: "Strict" };

/** De ingestelde hash, of null als hij ontbreekt, onleesbaar of te zwak is. Zonder hash komt niemand binnen. */
function passwordHash(env) {
  const value = env.ADMIN_PASSWORD_HASH?.trim() ?? "";
  const [, iterations] = value.match(/^(\d{6,7})\$[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=$/) ?? [];
  return Number(iterations) >= 600_000 ? value : null;
}

/** Het cookie als het geldig is, niet verlopen en gemaakt met het huidige wachtwoord. */
async function valid(request, env, name, kind) {
  const hash = passwordHash(env);
  const token = cookie(request, name);
  if (!hash || !token) return null;
  const row = await env.DB.prepare("SELECT id FROM admin_tokens WHERE id = ? AND kind = ? AND password = ? AND expires_at > ?")
    .bind(await sha256(token), kind, await sha256(hash), Date.now())
    .first();
  return row && row.id;
}

export const adminSession = (request, env) => valid(request, env, "beheer", "session");

/** IPv6-aansluitingen krijgen een heel blok adressen; dat telt als één adres. */
function addressOf(request) {
  const ip = ipOf(request);
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head, tail] = ip.split("::");
  const left = head.split(":").filter(Boolean);
  const right = (tail ?? "").split(":").filter(Boolean);
  const all = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return all.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, "")).join(":");
}

export async function adminLogin(request, env, body) {
  // Een bekend toestel heeft een eigen teller. Zo kan een buitenstaander die de gezamenlijke teller vol houdt de eigenaar niet buitensluiten.
  const device = await valid(request, env, "beheer_toestel", "device");
  if (device) await limit(env, `beheer:toestel:${device}`, 10, 15);
  else {
    await limit(env, `beheer:adres:${addressOf(request)}`, 10, 15);
    await limit(env, "beheer:totaal", 50, 15);
  }

  const hash = passwordHash(env);
  if (!hash) console.error("ADMIN_PASSWORD_HASH ontbreekt of is ongeldig: de beheerlogin is dicht.");
  const password = typeof body.password === "string" && body.password.length <= 200 ? body.password : "";
  if (!(await checkPassword(password, hash)) || !password) throw new HttpError(401, "admin_login", "Inloggen lukt niet. Controleer het wachtwoord.");

  const now = Date.now();
  const version = await sha256(hash);
  const session = randomToken();
  const known = device ? null : randomToken();
  const add = async (token, kind, seconds) => env.DB.prepare("INSERT INTO admin_tokens VALUES (?, ?, ?, ?)").bind(await sha256(token), kind, version, now + seconds * 1000);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM admin_tokens WHERE expires_at < ? OR password <> ? OR id = ?").bind(now, version, await sha256(cookie(request, "beheer") ?? "")),
    pruneAttempts(env),
    env.DB.prepare("DELETE FROM admin_logins WHERE created_at < ?").bind(now - KEEP_LOGINS),
    env.DB.prepare("INSERT INTO admin_logins (created_at) VALUES (?)").bind(now),
    await add(session, "session", SESSION_SECONDS),
    ...(known ? [await add(known, "device", DEVICE_SECONDS)] : []),
  ]);
  const headers = new Headers({ "Set-Cookie": setCookie(request, "beheer", session, SESSION_SECONDS, ONLY_ADMIN) });
  if (known) headers.append("Set-Cookie", setCookie(request, "beheer_toestel", known, DEVICE_SECONDS, ONLY_ADMIN));
  return json({ ok: true }, 200, headers);
}

/** De laatste geslaagde logins, zodat de eigenaar het ziet als er een vreemde tussen zit. */
export async function adminLogins(env) {
  const { results } = await env.DB.prepare("SELECT created_at FROM admin_logins WHERE created_at >= ? ORDER BY id DESC LIMIT 10").bind(Date.now() - KEEP_LOGINS).all();
  return json({ logins: results.map((r) => r.created_at) });
}

export async function adminLogout(request, env) {
  const token = cookie(request, "beheer");
  if (token) await env.DB.prepare("DELETE FROM admin_tokens WHERE id = ? AND kind = 'session'").bind(await sha256(token)).run();
  return json({ ok: true }, 200, { "Set-Cookie": setCookie(request, "beheer", "", 0, ONLY_ADMIN) });
}
