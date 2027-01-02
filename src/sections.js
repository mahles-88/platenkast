import { HttpError, json } from "./http.js";

const MAX = 200;
const SIDE = 12; // rijen, en vakken per rij
const BAYS = 100;

/* De kast is alleen een vorm: [4, 4, 2] zijn drie rijen. Het eerste vak op volgorde staat linksboven. */
export const cabinetOf = (user) => (user.cabinet ? JSON.parse(user.cabinet) : []);
const sizeOf = (rows) => rows.reduce((n, r) => n + r, 0);
const spotName = (rows, n) => {
  for (const [r, size] of rows.entries()) {
    if (n < size) return size > 1 ? `Rij ${r + 1}, vak ${n + 1}` : `Plank ${r + 1}`;
    n -= size;
  }
  return `Los vak ${n + 1}`;
};

const rawSections = async (env, user) => (await env.DB.prepare("SELECT id, name FROM sections WHERE user_id = ? ORDER BY position, id").bind(user.id).all()).results;

/** `fixed`: dit vak is een plek in de kast en verdwijnt alleen als de kast van vorm verandert. */
export async function listSections(env, user) {
  const rows = cabinetOf(user);
  return (await rawSections(env, user)).map((s, n) => ({ id: s.id, name: s.name || spotName(rows, n), fixed: n < sizeOf(rows) }));
}

/** Nieuwe vorm voor de kast. Elk vak houdt zijn plek; platen in een vak dat vervalt, blijven bij elkaar in een los vak. */
export async function saveCabinet(env, user, body) {
  const { rows } = body;
  const whole = (n) => Number.isInteger(n) && n >= 1 && n <= SIDE;
  if (!Array.isArray(rows) || rows.length > SIDE || !rows.every(whole) || sizeOf(rows) > BAYS) throw new HttpError(400, "cabinet", `Een kast heeft hooguit ${SIDE} rijen en ${BAYS} vakken.`);
  const old = cabinetOf(user);
  const all = await rawSections(env, user);
  const filled = new Set((await env.DB.prepare("SELECT DISTINCT section_id FROM placements WHERE user_id = ?").bind(user.id).all()).results.map((r) => r.section_id));
  const loose = all.slice(sizeOf(old));
  const spots = new Map();
  let n = 0;
  for (const [r, size] of old.entries()) for (let c = 0; c < size && n < all.length; c++) spots.set(`${r}-${c}`, { ...all[n], spot: spotName(old, n++) });
  const fresh = [];
  const next = rows.flatMap((size, r) => Array.from({ length: size }, (_, c) => {
    const here = spots.get(`${r}-${c}`);
    spots.delete(`${r}-${c}`);
    if (here) return here;
    // Een eerste kast neemt de vakken over die iemand al had gemaakt.
    if (!old.length && loose.length) return loose.shift();
    const made = { id: crypto.randomUUID(), name: "" };
    fresh.push(made);
    return made;
  }));
  const over = [...spots.values()].filter((s) => s.name || filled.has(s.id)).map((s) => ({ ...s, name: s.name || s.spot }));
  const keep = [...next, ...over, ...loose].map(({ id, name }) => ({ id, name }));
  const kept = new Set(keep.map((s) => s.id));
  if (keep.length > MAX) throw new HttpError(400, "full", `Je kunt hooguit ${MAX} vakken maken.`);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sections WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))").bind(user.id, JSON.stringify(all.filter((s) => !kept.has(s.id)).map((s) => s.id))),
    env.DB.prepare("INSERT INTO sections (id, user_id, name, position) SELECT value ->> 'id', ?1, '', 0 FROM json_each(?2)").bind(user.id, JSON.stringify(fresh)),
    env.DB.prepare("UPDATE sections SET position = o.key, name = o.value ->> 'name' FROM json_each(?2) o WHERE sections.id = o.value ->> 'id' AND sections.user_id = ?1").bind(user.id, JSON.stringify(keep)),
    env.DB.prepare("UPDATE users SET cabinet = ? WHERE id = ?").bind(rows.length ? JSON.stringify(rows) : null, user.id),
  ]);
  return json({ rows });
}

async function checkName(env, user, value, self = null) {
  const name = String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!name) throw new HttpError(400, "name", "Geef het vak een naam.");
  const all = await listSections(env, user);
  if (all.some((s) => s.id !== self && s.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, "exists", `Je hebt al een vak ‘${name}’.`);
  if (!self && all.length >= MAX) throw new HttpError(400, "full", `Je kunt hooguit ${MAX} vakken maken.`);
  return name;
}

export async function checkSection(env, user, id) {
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

/** Haalt alleen het vak weg; de platen blijven in de collectie. Een plek in de kast blijft staan, maar leeg en zonder naam. */
export async function removeSection(env, user, id) {
  await checkSection(env, user, id);
  const fixed = (await listSections(env, user)).find((s) => s.id === id).fixed;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM placements WHERE section_id = ?").bind(id),
    env.DB.prepare(fixed ? "UPDATE sections SET name = '' WHERE id = ?" : "DELETE FROM sections WHERE id = ?").bind(id),
  ]);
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
