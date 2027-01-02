import { HttpError, json } from "./http.js";

const MAX = 200;

export async function listSections(env, user) {
  return (await env.DB.prepare("SELECT id, name FROM sections WHERE user_id = ? ORDER BY position, id").bind(user.id).all()).results;
}

async function checkName(env, user, value, self = null) {
  const name = String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!name) throw new HttpError(400, "name", "Geef het vak een naam.");
  const all = await listSections(env, user);
  if (all.some((s) => s.id !== self && s.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, "exists", `Je hebt al een vak ‘${name}’.`);
  if (!self && all.length >= MAX) throw new HttpError(400, "full", `Je kunt hooguit ${MAX} vakken maken.`);
  return name;
}

async function checkSection(env, user, id) {
  const found = await env.DB.prepare("SELECT 1 FROM sections WHERE id = ? AND user_id = ?").bind(id, user.id).first();
  if (!found) throw new HttpError(404, "section", "Dit vak bestaat niet meer.");
}

function checkIds(value) {
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) throw new HttpError(400, "ids", "Ongeldige lijst.");
  return JSON.stringify(value);
}

export async function addSection(env, user, body) {
  const name = await checkName(env, user, body.name);
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO sections SELECT ?1, ?2, ?3, COALESCE(MAX(position), -1) + 1 FROM sections WHERE user_id = ?2").bind(id, user.id, name).run();
  return json({ id, name }, 201);
}

export async function renameSection(env, user, id, body) {
  await checkSection(env, user, id);
  const name = await checkName(env, user, body.name, id);
  await env.DB.prepare("UPDATE sections SET name = ? WHERE id = ?").bind(name, id).run();
  return json({ name });
}

export async function orderSections(env, user, body) {
  await env.DB.prepare("UPDATE sections SET position = o.key FROM json_each(?1) o WHERE sections.id = o.value AND sections.user_id = ?2")
    .bind(checkIds(body.ids), user.id)
    .run();
  return json({ ok: true });
}

/** Haalt alleen het vak weg; de platen blijven in de collectie. */
export async function removeSection(env, user, id) {
  await checkSection(env, user, id);
  await env.DB.batch([env.DB.prepare("DELETE FROM placements WHERE section_id = ?").bind(id), env.DB.prepare("DELETE FROM sections WHERE id = ?").bind(id)]);
  return json({ ok: true });
}

/** Zet platen samen in een vak, of haalt ze eruit als `section` leeg is. */
export async function placeItems(env, user, body) {
  const ids = checkIds(body.items);
  if (!body.section) {
    const { changes } = await env.DB.prepare("DELETE FROM placements WHERE user_id = ? AND item_id IN (SELECT value FROM json_each(?))").bind(user.id, ids).run();
    return json({ placed: changes });
  }
  await checkSection(env, user, body.section);
  const { changes } = await env.DB.prepare(
    `INSERT INTO placements (item_id, user_id, release_id, section_id)
     SELECT id, user_id, release_id, ?1 FROM items WHERE user_id = ?2 AND list = 'collection' AND id IN (SELECT value FROM json_each(?3))
     ON CONFLICT (item_id) DO UPDATE SET section_id = excluded.section_id`,
  )
    .bind(body.section, user.id, ids)
    .run();
  return json({ placed: changes });
}

/**
 * Na een sync: plekken van verdwenen exemplaren gaan naar nieuwe exemplaren van dezelfde
 * release, één op één. Een exemplaar dat er al stond blijft waar het stond.
 */
export const keepPlaces = (env, user) => [
  env.DB.prepare(
    `UPDATE placements SET item_id = pair.new FROM (
       SELECT lost.item_id AS old, back.id AS new FROM
         (SELECT item_id, release_id, ROW_NUMBER() OVER (PARTITION BY release_id ORDER BY rowid) AS n FROM placements
          WHERE user_id = ?1 AND item_id NOT IN (SELECT id FROM items WHERE user_id = ?1)) lost
         JOIN (SELECT id, release_id, ROW_NUMBER() OVER (PARTITION BY release_id ORDER BY instance_id) AS n FROM items
          WHERE user_id = ?1 AND list = 'collection' AND fresh = 1 AND id NOT IN (SELECT item_id FROM placements WHERE user_id = ?1)) back
         ON back.release_id = lost.release_id AND back.n = lost.n
     ) pair WHERE placements.item_id = pair.old`,
  ).bind(user.id),
  env.DB.prepare("UPDATE items SET fresh = 0 WHERE user_id = ? AND fresh = 1").bind(user.id),
];

/** Bij het samenvoegen van twee rijen voor dezelfde plaat verhuist de plek mee, tenzij de ander er al een heeft. */
export const movePlace = (env, from, to) => [
  env.DB.prepare("UPDATE OR IGNORE placements SET item_id = ? WHERE item_id = ?").bind(to, from),
  env.DB.prepare("DELETE FROM placements WHERE item_id = ?").bind(from),
];
