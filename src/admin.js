import { HttpError, json } from "./http.js";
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

async function users(env) {
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.name, u.email, u.discogs_username AS discogs, u.created_at, u.last_seen, u.synced_at, u.value_min, u.value_median, u.value_max, u.value_at,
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

/** Beheer gaat alleen open met de beheerlogin. Welk account er verder is ingelogd, maakt niets uit. */
export async function admin(env, request, area, params, body) {
  const at = `${request.method} ${area ?? ""}`;
  if (at === "POST login") return adminLogin(request, env, body);
  if (at === "POST logout") return adminLogout(request, env);
  const own = await adminSession(request, env);
  if (at === "GET session") return json({ access: own ? "password" : null, until: own?.expires_at ?? null });
  if (!own) throw new HttpError(401, "admin_session", "Log eerst in bij beheer.");
  if (at === "GET users") return users(env);
  if (at === "GET logins") return adminLogins(env);
  if (at === "GET events") return events(env, params);
  throw new HttpError(404, "route", "Niet gevonden.");
}
