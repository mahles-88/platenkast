import { HttpError, json } from "./http.js";
import { client } from "./discogs.js";
import { pruneAttempts } from "./auth.js";

const DAY = 864e5;
const KEEP = 430; // dagen: een jaar plus speling
const dayOf = (t) => new Date(t).toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
const ago = (n) => dayOf(Date.now() - n * DAY);

/**
 * Bewaart de prijs van vandaag, als de plaat bij iemand op de wantlist staat, en werkt de alarmen bij:
 * op of onder de grens gaat een alarm af, erboven of uitverkocht staat het weer scherp.
 */
export async function record(env, releaseId, { lowest_price, num_for_sale } = {}) {
  const lowest = num_for_sale ? (lowest_price ?? null) : null;
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO prices (release_id, day, lowest, for_sale) SELECT ?1, ?2, ?3, ?4
       WHERE EXISTS (SELECT 1 FROM items WHERE release_id = ?1 AND list = 'wants')
       ON CONFLICT DO UPDATE SET lowest = excluded.lowest, for_sale = excluded.for_sale`,
    ).bind(releaseId, ago(0), lowest, num_for_sale ?? 0),
    env.DB.prepare(
      `UPDATE alerts SET checked_at = ?2,
         hit_at = CASE WHEN ?4 OR max_price < ?3 THEN NULL WHEN max_price >= ?3 THEN COALESCE(hit_at, ?2) ELSE hit_at END,
         seen_at = CASE WHEN ?4 OR max_price < ?3 THEN NULL ELSE seen_at END
       WHERE release_id = ?1`,
    ).bind(releaseId, Date.now(), lowest === null ? null : Math.round(lowest * 100) / 100, num_for_sale ? 0 : 1),
  ]);
}

export async function measure(env, api, releases) {
  for (const { release_id } of releases) {
    const r = await api.release(release_id).catch((e) => {
      if (e.status === 404) return {}; // bestaat niet meer: telt als niet te koop
      throw e;
    });
    await record(env, release_id, r);
  }
}

/** De prijs nu, en de laatste meting van minstens 30 dagen en minstens een jaar geleden. */
export async function listPrices(env, user) {
  const then = (from, to) => `(SELECT lowest FROM prices WHERE release_id = i.release_id AND day BETWEEN '${ago(from)}' AND '${ago(to)}' ORDER BY day DESC LIMIT 1)`;
  const { results } = await env.DB.prepare(
    `SELECT i.release_id, n.day, n.lowest, n.for_sale, ${then(45, 30)} AS month, ${then(410, 365)} AS year,
       (SELECT MIN(day) FROM prices WHERE release_id = i.release_id) AS since
     FROM items i JOIN prices n ON n.release_id = i.release_id AND n.day = (SELECT MAX(day) FROM prices WHERE release_id = i.release_id)
     WHERE i.user_id = ? AND i.list = 'wants'`,
  )
    .bind(user.id)
    .all();
  return json({ prices: results });
}

/** Meet een handvol platen van deze wantlist die vandaag nog niet aan de beurt waren. */
export async function refreshPrices(env, user) {
  const { results } = await env.DB.prepare(
    `SELECT i.release_id FROM items i WHERE i.user_id = ? AND i.list = 'wants'
       AND NOT EXISTS (SELECT 1 FROM prices p WHERE p.release_id = i.release_id AND p.day = ?)
     ORDER BY EXISTS (SELECT 1 FROM alerts a WHERE a.user_id = i.user_id AND a.release_id = i.release_id) DESC,
       (SELECT MAX(day) FROM prices p WHERE p.release_id = i.release_id) LIMIT 9`,
  )
    .bind(user.id, ago(0))
    .all();
  if (results.length) await measure(env, await client(env, user), results.slice(0, 8));
  return json({ done: results.length < 9 });
}

/**
 * Eén ronde, binnen de limiet van Discogs; wat vandaag al is gemeten wordt overgeslagen. Draait meerdere keren per
 * dag, de tijden staan in vercel.json. Platen met een alarm gaan voor, maar nemen hooguit 40 van de 50 plekken,
 * zodat het prijsverloop van de rest doorloopt. Daarna gaat voor wat het langst geleden is gemeten.
 */
export async function dailyPrices(env, request) {
  if (!env.CRON_SECRET || request.headers.get("Authorization") !== `Bearer ${env.CRON_SECRET}`) throw new HttpError(404, "route", "Niet gevonden.");
  await pruneAttempts(env).run();
  await env.DB.prepare("DELETE FROM prices WHERE day < ? OR NOT EXISTS (SELECT 1 FROM items i WHERE i.release_id = prices.release_id AND i.list = 'wants')").bind(ago(KEEP)).run();
  await env.DB.prepare("DELETE FROM alerts WHERE NOT EXISTS (SELECT 1 FROM items i WHERE i.user_id = alerts.user_id AND i.release_id = alerts.release_id AND i.list = 'wants')").run();
  const { results } = await env.DB.prepare(
    `SELECT release_id FROM (
       SELECT release_id, alarm, last, ROW_NUMBER() OVER (PARTITION BY alarm ORDER BY last) AS n FROM (
         SELECT release_id, EXISTS (SELECT 1 FROM alerts a WHERE a.release_id = w.release_id) AS alarm,
           (SELECT MAX(day) FROM prices p WHERE p.release_id = w.release_id) AS last
         FROM (SELECT DISTINCT release_id FROM items WHERE list = 'wants') w)
       WHERE last IS NOT ?)
     ORDER BY (alarm AND n <= 40) DESC, last LIMIT 50`,
  )
    .bind(ago(0))
    .all();
  const api = await client(env, null);
  const stop = Date.now() + 45_000;
  let measured = 0;
  for (const r of results) {
    if (Date.now() > stop) break;
    try {
      await measure(env, api, [r]);
    } catch (e) {
      console.error("prices", e.code ?? e.message);
      break;
    }
    measured++;
  }
  return json({ measured });
}
