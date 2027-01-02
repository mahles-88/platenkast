import { HttpError, json, cookie, setCookie } from "./http.js";
import { randomToken, sha256, hashPassword, checkPassword, encrypt } from "./security.js";
import { log, prune } from "./admin.js";
import { requestToken, accessToken, clientFor } from "./discogs.js";

const SESSION_SECONDS = 60 * 60 * 24 * 30;

export async function currentUser(request, env) {
  const sid = cookie(request, "sid");
  if (!sid) return null;
  return env.DB.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ?")
    .bind(await sha256(sid), Date.now())
    .first();
}

async function startSession(request, env, userId) {
  const sid = randomToken();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(Date.now()),
    prune(env),
    pruneAttempts(env),
    env.DB.prepare("INSERT INTO sessions VALUES (?, ?, ?)").bind(await sha256(sid), userId, Date.now() + SESSION_SECONDS * 1000),
  ]);
  return setCookie(request, "sid", sid, SESSION_SECONDS);
}

/** Tellers bevatten IP- en e-mailadressen. Verlopen tellers doen niets meer en gaan weg, bij elke login en elke dag. */
export const pruneAttempts = (env) => env.DB.prepare("DELETE FROM attempts WHERE reset_at < ?").bind(Date.now());

/** Alle tellers van één gebruiker, voor het verwijderen van een account: op nummer, en inlogpogingen op e-mailadres. */
export const forgetAttempts = (env, user) =>
  env.DB.prepare("DELETE FROM attempts WHERE instr(key, ?1) > 0 OR (key LIKE 'login:%' AND substr(key, -length(?2)) = ?2)").bind(user.id, user.email && `:${user.email}`);

export async function limit(env, key, max, minutes, message = `Te veel pogingen. Probeer het over ${minutes} minuten opnieuw.`) {
  const now = Date.now();
  const row = await env.DB.prepare(
    `INSERT INTO attempts VALUES (?1, 1, ?2) ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN reset_at < ?3 THEN 1 ELSE count + 1 END,
       reset_at = CASE WHEN reset_at < ?3 THEN ?2 ELSE reset_at END
     RETURNING count`,
  )
    .bind(key, now + minutes * 60_000, now)
    .first();
  if (row.count > max) throw new HttpError(429, "too_many", message);
}

function credentials(body) {
  const email = String(body.email ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new HttpError(400, "email", "Vul een geldig e-mailadres in.");
  if (password.length > 200) throw new HttpError(400, "password", "Je wachtwoord mag maximaal 200 tekens zijn.");
  return { email, password };
}

export const ipOf = (request) => request.headers.get("x-real-ip") ?? "local";

export async function signup(request, env, body) {
  await limit(env, `signup:${ipOf(request)}`, 20, 60);
  const { email, password } = credentials(body);
  if (password.length < 10) throw new HttpError(400, "password", "Kies een wachtwoord van minstens 10 tekens.");
  const name = String(body.name ?? "").trim().slice(0, 60) || email.split("@")[0];
  const id = crypto.randomUUID();
  const res = await env.DB.prepare(
    "INSERT INTO users (id, email, password, name, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(email) DO NOTHING",
  )
    .bind(id, email, await hashPassword(password), name, Date.now())
    .run();
  if (!res.changes) throw new HttpError(409, "exists", "Er bestaat al een account met dit e-mailadres. Log in.");
  await log(env, id, "signup");
  return json({ ok: true }, 201, { "Set-Cookie": await startSession(request, env, id) });
}

export async function login(request, env, body) {
  const { email, password } = credentials(body);
  await limit(env, `login:${ipOf(request)}`, 60, 15);
  await limit(env, `login:${ipOf(request)}:${email}`, 10, 15);
  const user = await env.DB.prepare("SELECT id, password FROM users WHERE email = ?").bind(email).first();
  if (!(await checkPassword(password, user?.password))) throw new HttpError(401, "login", "E-mailadres of wachtwoord klopt niet.");
  await log(env, user.id, "login");
  return json({ ok: true }, 200, { "Set-Cookie": await startSession(request, env, user.id) });
}

export async function logout(request, env) {
  const sid = cookie(request, "sid");
  if (sid) await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(await sha256(sid)).run();
  return json({ ok: true }, 200, { "Set-Cookie": setCookie(request, "sid", "", 0) });
}

function back(request, hash, cookies = []) {
  const headers = new Headers({ Location: `${new URL(request.url).origin}/${hash}`, "Cache-Control": "no-store" });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers });
}

/** Start bij Discogs. Ingelogd betekent koppelen, uitgelogd betekent inloggen of account maken. */
export async function discogsStart(request, env) {
  try {
    await limit(env, `oauth:${ipOf(request)}`, 30, 15);
    const user = await currentUser(request, env);
    const { token, secret } = await requestToken(env, `${new URL(request.url).origin}/auth/discogs/callback`);
    const browser = randomToken();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM oauth_requests WHERE expires_at < ?").bind(Date.now()),
      env.DB.prepare("INSERT INTO oauth_requests VALUES (?, ?, ?, ?, ?)").bind(
        token, await encrypt(env, secret), await sha256(browser), user?.id ?? null, Date.now() + 15 * 60_000,
      ),
    ]);
    const headers = new Headers({
      Location: `${env.DISCOGS_WEB}/oauth/authorize?oauth_token=${encodeURIComponent(token)}`,
      "Set-Cookie": setCookie(request, "oauth", browser, 900),
      "Cache-Control": "no-store",
    });
    return new Response(null, { status: 302, headers });
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return back(request, `#/melding/${e.code}`);
  }
}

export async function discogsCallback(request, env, decrypt) {
  const url = new URL(request.url);
  const clear = setCookie(request, "oauth", "", 0);
  const fail = (code) => back(request, `#/melding/${code}`, [clear]);

  const token = url.searchParams.get("oauth_token");
  const verifier = url.searchParams.get("oauth_verifier");
  if (!token || !verifier) return fail("denied");

  // Eenmalig, en alleen in de browser waar de flow begon.
  const browser = await sha256(cookie(request, "oauth") ?? "");
  const pending = await env.DB.prepare("DELETE FROM oauth_requests WHERE token = ? AND browser = ? AND expires_at > ? RETURNING *")
    .bind(token, browser, Date.now())
    .first();
  if (!pending) return fail("expired");

  const user = await currentUser(request, env);
  if (pending.user_id && pending.user_id !== user?.id) return fail("expired");

  try {
    const creds = await accessToken(env, { token, secret: await decrypt(env, pending.secret), verifier });
    const who = await clientFor(env, creds).identity();
    const stored = await encrypt(env, creds);
    const owner = await env.DB.prepare("SELECT id FROM users WHERE discogs_id = ?").bind(who.id).first();

    if (pending.user_id) {
      if (owner && owner.id !== user.id) return fail("taken");
      if (user.discogs_id && user.discogs_id !== who.id) return fail("other");
      await env.DB.prepare("UPDATE users SET discogs_id = ?, discogs_username = ?, discogs_token = ? WHERE id = ?")
        .bind(who.id, who.username, stored, user.id)
        .run();
      await log(env, user.id, "link", who.username);
      return back(request, "#/", [clear]);
    }

    const id = owner?.id ?? crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO users (id, name, discogs_id, discogs_username, discogs_token, created_at) VALUES (?1, ?2, ?3, ?2, ?4, ?5)
       ON CONFLICT(id) DO UPDATE SET discogs_username = ?2, discogs_token = ?4`,
    )
      .bind(id, who.username, who.id, stored, Date.now())
      .run();
    await log(env, id, owner ? "login" : "signup");
    return back(request, "#/", [clear, await startSession(request, env, id)]);
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return fail(e.code);
  }
}
