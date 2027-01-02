import { HttpError, json } from "./http.js";
import { sha256 } from "./security.js";
import { limit } from "./auth.js";
import { adminLogin, adminLogins, adminLogout, adminSession } from "./admin-login.js";

const KEEP = 90 * 864e5;
const PAGE = 50;

/** Legt een activiteit vast. Mislukt dat, dan gaat de actie van de gebruiker gewoon door. */
export async function log(env, userId, type, subject = null) {
  try {
    await env.DB.prepare("INSERT INTO events (user_id, type, subject, created_at) VALUES (?, ?, ?, ?)").bind(userId, type, subject?.slice(0, 300), Date.now()).run();
  } catch (e) {
    console.error("log", type, e.message);
  }
}

export const prune = (env) => env.DB.prepare("DELETE FROM events WHERE created_at < ?").bind(Date.now() - KEEP);

/** Houdt bij wanneer iemand er voor het laatst was, hooguit eens per tien minuten. */
export async function seen(env, user) {
  const now = Date.now();
  if (now - (user.last_seen ?? 0) > 10 * 60_000) await env.DB.prepare("UPDATE users SET last_seen = ? WHERE id = ?").bind(now, user.id).run();
}

/** De eerste die de code uit ADMIN_CODE_HASH invult wordt beheerder; daarna werkt de code niet meer. */
async function claim(env, user, body) {
  if (user.is_admin) return json({ ok: true });
  await limit(env, `admin:${user.id}`, 5, 60);
  const right = env.ADMIN_CODE_HASH && (await sha256(String(body.code ?? ""))) === env.ADMIN_CODE_HASH;
  const res = right && (await env.DB.prepare("UPDATE users SET is_admin = 1 WHERE id = ? AND NOT EXISTS (SELECT 1 FROM users WHERE is_admin = 1)").bind(user.id).run());
  if (!res?.changes) throw new HttpError(403, "admin_code", "Deze beheerlink werkt niet (meer).");
  return json({ ok: true });
}

async function users(env) {
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.name, u.email, u.discogs_username AS discogs, u.created_at, u.last_seen, u.synced_at, u.is_admin, u.value_min, u.value_median, u.value_max, u.value_at,
       (SELECT COUNT(*) FROM items i WHERE i.user_id = u.id AND i.list = 'collection') AS collection,
       (SELECT COUNT(*) FROM items i WHERE i.user_id = u.id AND i.list = 'wants') AS wants,
       (SELECT COUNT(*) FROM plays p WHERE p.user_id = u.id) AS plays,
       (SELECT COUNT(*) FROM events e WHERE e.user_id = u.id AND e.type = 'photo') AS photos
     FROM users u ORDER BY COALESCE(u.last_seen, u.created_at) DESC`,
  ).all();
  return json({ users: results });
}

async function events(env, params) {
  await prune(env).run();
  const [at, id] = (params.get("before") ?? "").split("-").map(Number);
  const who = params.get("user");
  const { results } = await env.DB.prepare(
    `SELECT e.id, e.user_id, e.type, e.subject, e.created_at, u.name FROM events e JOIN users u ON u.id = e.user_id
     WHERE (?1 IS NULL OR e.user_id = ?1) AND (?2 IS NULL OR (e.created_at, e.id) < (?2, ?3))
     ORDER BY e.created_at DESC, e.id DESC LIMIT ${PAGE + 1}`,
  )
    .bind(who, at || null, id || 0)
    .all();
  const list = results.slice(0, PAGE);
  const last = list.at(-1);
  return json({ events: list, next: results.length > PAGE ? `${last.created_at}-${last.id}` : null });
}

/** Beheer gaat open met de beheerlogin, of (zolang die weg nog bestaat) met een account dat beheerder is. */
export async function admin(env, request, user, area, params, body) {
  const at = `${request.method} ${area ?? ""}`;
  if (at === "POST login") return adminLogin(request, env, body);
  if (at === "POST logout") return adminLogout(request, env);
  const own = await adminSession(request, env);
  if (at === "GET session") return json({ access: own ? "password" : user?.is_admin ? "account" : null, until: own?.expires_at ?? null });
  if (!own && !user) throw new HttpError(401, "admin_session", "Log eerst in bij beheer.");
  if (at === "POST claim" && user) return claim(env, user, body);
  // Voor ieder ander bestaat de beheerpagina niet.
  if (!own && !user.is_admin) throw new HttpError(404, "route", "Niet gevonden.");
  if (at === "GET users") return users(env);
  if (at === "GET logins") return adminLogins(env);
  if (at === "GET events") return events(env, params);
  throw new HttpError(404, "route", "Niet gevonden.");
}
