import { HttpError, json } from "./http.js";
import { client } from "./discogs.js";
import { measure } from "./prices.js";
import { releaseId } from "./library.js";

const FRESH = 10 * 60_000; // zo oud mag een prijs in een melding hooguit zijn
const RECHECK = 6 * 60 * 60_000;
const ON_WANTLIST = "EXISTS (SELECT 1 FROM items i WHERE i.user_id = a.user_id AND i.release_id = a.release_id AND i.list = 'wants')";

/** Zet een alarm aan of wijzigt de grens, en kijkt meteen wat de plaat nu kost. */
export async function setAlert(env, user, id, body) {
  const release = releaseId(id);
  const max = Math.round(body.max * 100) / 100;
  if (typeof body.max !== "number" || !(max > 0 && max <= 100_000)) throw new HttpError(400, "alert", "Vul een bedrag in, bijvoorbeeld 17,50.");
  // Opnieuw dezelfde grens opslaan is geen wijziging en geeft dus geen nieuwe melding.
  const { changes } = await env.DB.prepare(
    `INSERT INTO alerts (user_id, release_id, max_price)
     SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM items WHERE user_id = ?1 AND release_id = ?2 AND list = 'wants')
     ON CONFLICT DO UPDATE SET max_price = excluded.max_price, checked_at = NULL,
       hit_at = CASE WHEN max_price = excluded.max_price THEN hit_at END,
       seen_at = CASE WHEN max_price = excluded.max_price THEN seen_at END`,
  )
    .bind(user.id, release, max)
    .run();
  if (!changes) throw new HttpError(404, "item", "Deze plaat staat niet meer op je wantlist.");
  // Lukt meten nu niet, dan staat het alarm toch aan en volgt de prijs later.
  await recheck(env, user, [release]);
  return json({ alert: max });
}

export async function removeAlert(env, user, id) {
  await env.DB.prepare("DELETE FROM alerts WHERE user_id = ? AND release_id = ?").bind(user.id, releaseId(id)).run();
  return json({ ok: true });
}

export async function seeAlert(env, user, id) {
  await env.DB.prepare("UPDATE alerts SET seen_at = ? WHERE user_id = ? AND release_id = ? AND hit_at IS NOT NULL").bind(Date.now(), user.id, releaseId(id)).run();
  return json({ ok: true });
}

async function recheck(env, user, releases) {
  try {
    const api = await client(env, user);
    const done = await Promise.allSettled(releases.map((release_id) => measure(env, api, [{ release_id }])));
    for (const d of done) if (d.reason) console.error("alerts", d.reason.code ?? d.reason.message);
  } catch (e) {
    console.error("alerts", e.code ?? e.message);
  }
}

/**
 * De openstaande meldingen. Haalt de prijs daarvan eerst opnieuw op bij Discogs; lukt dat niet,
 * dan blijft `price` leeg en mag de app geen bedrag tonen. Meet meteen andere alarmen die aan de beurt zijn.
 */
export async function checkAlerts(env, user) {
  const now = Date.now();
  const { results: due } = await env.DB.prepare(
    `SELECT a.release_id FROM alerts a WHERE a.user_id = ?1 AND ${ON_WANTLIST}
       AND (a.checked_at IS NULL OR a.checked_at < ?2 OR (a.hit_at IS NOT NULL AND a.seen_at IS NULL AND a.checked_at < ?3))
     ORDER BY (a.hit_at IS NOT NULL AND a.seen_at IS NULL) DESC, a.checked_at LIMIT 8`,
  )
    .bind(user.id, now - RECHECK, now - FRESH)
    .all();
  if (due.length) await recheck(env, user, due.map((d) => d.release_id));
  // Is de plaat uitverkocht, dan wacht de melding tot er weer een te koop staat.
  const { results } = await env.DB.prepare(
    `SELECT a.release_id, a.max_price AS max, CASE WHEN a.checked_at >= ?2 THEN p.lowest END AS price
     FROM alerts a JOIN prices p ON p.release_id = a.release_id AND p.day = (SELECT MAX(day) FROM prices WHERE release_id = a.release_id)
     WHERE a.user_id = ?1 AND a.hit_at IS NOT NULL AND a.seen_at IS NULL AND p.lowest IS NOT NULL AND ${ON_WANTLIST}
     ORDER BY a.hit_at DESC`,
  )
    .bind(user.id, now - FRESH)
    .all();
  return json({ alerts: results });
}
