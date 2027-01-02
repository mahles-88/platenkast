import { HttpError, json } from "./http.js";
import { client, toItem } from "./discogs.js";
import { record } from "./prices.js";
import { log } from "./admin.js";
import { keepPlaces, listSections, movePlace } from "./sections.js";

const COLUMNS = ["artist", "title", "year", "format", "label", "catno", "genres", "styles", "thumb", "cover", "master_id"];
const nameOf = (i) => `${i.artist} - ${i.title}`;
const syncRun = (user) => (user.sync_state ? JSON.parse(user.sync_state).run : null);

export function releaseId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, "release", "Ongeldig releasenummer.");
  return id;
}

async function findItem(env, user, id) {
  const item = await env.DB.prepare("SELECT * FROM items WHERE id = ? AND user_id = ?").bind(id, user.id).first();
  if (!item) throw new HttpError(404, "item", "Deze plaat staat niet meer in je kast.");
  return item;
}

export async function listItems(env, user) {
  const { results } = await env.DB.prepare(
    `SELECT i.id, i.list, i.release_id, i.on_discogs, i.rating, i.added_at, ${COLUMNS.map((c) => "i." + c).join(", ")},
            n.body AS note, a.max_price AS alert, COALESCE(p.plays, 0) AS plays, p.last_played, pl.section_id
     FROM items i
     LEFT JOIN placements pl ON pl.item_id = i.id
     LEFT JOIN notes n ON n.user_id = i.user_id AND n.release_id = i.release_id
     LEFT JOIN alerts a ON a.user_id = i.user_id AND a.release_id = i.release_id AND i.list = 'wants'
     LEFT JOIN (SELECT release_id, COUNT(*) AS plays, MAX(played_at) AS last_played FROM plays WHERE user_id = ?1 GROUP BY release_id) p
       ON p.release_id = i.release_id
     WHERE i.user_id = ?1 ORDER BY i.added_at DESC`,
  )
    .bind(user.id)
    .all();
  return results.map((r) => ({ ...r, genres: JSON.parse(r.genres), styles: JSON.parse(r.styles) }));
}

function checkRating(value) {
  if (!Number.isInteger(value) || value < 0 || value > 5) throw new HttpError(400, "rating", "Een rating is een heel getal van 0 tot en met 5.");
  return value;
}

export async function addItem(env, user, body) {
  const id = releaseId(body.release_id);
  const list = body.list === "wants" ? "wants" : "collection";
  const api = await client(env, user);
  if (list === "wants") {
    const has = await env.DB.prepare("SELECT 1 FROM items WHERE user_id = ? AND release_id = ? AND list = 'wants'").bind(user.id, id).first();
    if (has) throw new HttpError(409, "exists", "Deze plaat staat al op je wantlist.");
  }
  const found = await api.release(id);
  const item = toItem(found);

  let instance = null;
  if (user.discogs_id) {
    if (list === "wants") await api.addToWants(id);
    else instance = (await api.addToCollection(id)).instance_id;
  }
  const row = { id: crypto.randomUUID(), ...item, genres: JSON.stringify(item.genres), styles: JSON.stringify(item.styles) };
  await env.DB.prepare(
    `INSERT INTO items (id, user_id, list, release_id, instance_id, folder_id, on_discogs, sync_run, added_at, ${COLUMNS})
     VALUES (${Array(9 + COLUMNS.length).fill("?")})`,
  )
    .bind(row.id, user.id, list, id, instance, instance ? 1 : null, user.discogs_id ? 1 : 0, syncRun(user), Date.now(), ...COLUMNS.map((c) => row[c]))
    .run();

  if (list === "wants") await record(env, id, found);
  // Gekocht: van de wantlist af.
  if (list === "collection") {
    const want = await env.DB.prepare("SELECT * FROM items WHERE user_id = ? AND release_id = ? AND list = 'wants'").bind(user.id, id).first();
    if (want) await drop(env, user, want);
  }
  await log(env, user.id, list === "wants" ? "want" : "add", nameOf(item));
  return json({ id: row.id }, 201);
}

export async function rateItem(env, user, itemId, body) {
  const rating = checkRating(body.rating);
  const item = await findItem(env, user, itemId);
  if (item.list !== "collection") throw new HttpError(400, "rating", "Je kunt alleen platen in je collectie raten.");
  if (item.on_discogs) await (await client(env, user)).rate(item, rating);
  await env.DB.prepare("UPDATE items SET rating = ? WHERE id = ?").bind(rating, item.id).run();
  await log(env, user.id, rating ? `rate${rating}` : "unrate", nameOf(item));
  return json({ rating });
}

async function drop(env, user, item) {
  if (item.on_discogs) {
    const api = await client(env, user);
    await (item.list === "wants" ? api.removeFromWants(item.release_id) : api.removeFromCollection(item));
  }
  await env.DB.prepare("DELETE FROM items WHERE id = ?").bind(item.id).run();
  if (item.list === "wants") await env.DB.prepare("DELETE FROM alerts WHERE user_id = ? AND release_id = ?").bind(user.id, item.release_id).run();
}

export async function removeItem(env, user, itemId) {
  const item = await findItem(env, user, itemId);
  await drop(env, user, item);
  await env.DB.prepare("DELETE FROM placements WHERE item_id = ?").bind(item.id).run();
  await log(env, user.id, item.list === "wants" ? "unwant" : "remove", nameOf(item));
  return json({ ok: true });
}

const titleOf = async (env, user, id) => {
  const item = await env.DB.prepare("SELECT artist, title FROM items WHERE user_id = ? AND release_id = ? LIMIT 1").bind(user.id, releaseId(id)).first();
  return item && nameOf(item);
};

export async function saveNote(env, user, id, body) {
  const text = String(body.note ?? "").trim().slice(0, 5000);
  await (text
    ? env.DB.prepare("INSERT INTO notes VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET body = excluded.body").bind(user.id, releaseId(id), text)
    : env.DB.prepare("DELETE FROM notes WHERE user_id = ? AND release_id = ?").bind(user.id, releaseId(id))
  ).run();
  return json({ note: text || null });
}

export async function addPlay(env, user, id) {
  await env.DB.prepare("INSERT INTO plays VALUES (?, ?, ?, ?)").bind(crypto.randomUUID(), user.id, releaseId(id), Date.now()).run();
  await log(env, user.id, "play", await titleOf(env, user, id));
  return json({ ok: true }, 201);
}

export async function listPlays(env, user) {
  const { results } = await env.DB.prepare("SELECT release_id, played_at FROM plays WHERE user_id = ? ORDER BY played_at DESC LIMIT 200").bind(user.id).all();
  return json({ plays: results });
}

export async function undoPlay(env, user, id) {
  await env.DB.prepare(
    "DELETE FROM plays WHERE id = (SELECT id FROM plays WHERE user_id = ? AND release_id = ? ORDER BY played_at DESC LIMIT 1)",
  )
    .bind(user.id, releaseId(id))
    .run();
  await log(env, user.id, "unplay", await titleOf(env, user, id));
  return json({ ok: true });
}

/** Eén treffer van Discogs, zoals de zoeklijst hem toont. */
export const toResult = (r) => ({
  release_id: r.id, master_id: r.master_id || null, title: r.title.replace(/ \(\d+\)(?= - )/g, ""), year: r.year, country: r.country, format: [...new Set(r.format)].join(", "),
  label: r.label?.[0], catno: r.catno, thumb: r.thumb || r.cover_image,
});

export async function search(env, user, params) {
  const q = (params.get("q") ?? "").trim().slice(0, 200);
  if (!q) return json({ results: [], pages: 0 });
  const digits = q.replace(/[\s-]/g, "");
  const page = Math.max(1, Number.parseInt(params.get("page"), 10) || 1);
  const discogs = await client(env, user);
  const scanned = /^\d{8,14}$/.test(digits);
  let data = await discogs.search({ ...(scanned ? { barcode: digits } : { q }), page });
  // Een Amerikaanse code telt 12 cijfers, maar scanners lezen er ook wel 13 met een nul vooraan.
  const twin = /^0\d{12}$/.test(digits) ? digits.slice(1) : /^\d{12}$/.test(digits) ? `0${digits}` : null;
  if (twin && !data.results?.length) data = await discogs.search({ barcode: twin, page });
  return json({
    pages: data.pagination?.pages ?? 1,
    results: (data.results ?? []).map(toResult),
  });
}

export async function release(env, user, id) {
  const r = await (await client(env, user)).release(releaseId(id));
  await record(env, r.id, r);
  return json({
    ...toItem(r),
    country: r.country,
    released: r.released_formatted || r.released,
    tracklist: (r.tracklist ?? []).map((t) => ({ type: t.type_, position: t.position, title: t.title, duration: t.duration })),
    videos: (r.videos ?? []).flatMap((v) => {
      const id = /(?:[?&]v=|youtu\.be\/)([\w-]{11})(?![\w-])/.exec(v.uri ?? "")?.[1];
      return id ? [{ id, title: v.title ?? "Video" }] : [];
    }),
    community: { average: r.community?.rating?.average ?? 0, count: r.community?.rating?.count ?? 0 },
    lowest_price: r.lowest_price ?? null,
    for_sale: r.num_for_sale ?? 0,
    url: `https://www.discogs.com/release/${r.id}`,
  });
}

/**
 * Haalt per aanroep één pagina op. De server houdt de positie bij; de browser
 * roept door tot `done`. Pas na de laatste pagina verdwijnt wat niet meer op Discogs staat.
 */
export async function sync(env, user, body) {
  let state;
  if (body.run) {
    state = user.sync_state && JSON.parse(user.sync_state);
    if (state?.run !== body.run) throw new HttpError(409, "sync_replaced", "Er loopt al een nieuwere synchronisatie.");
  } else {
    state = { run: crypto.randomUUID(), list: "collection", page: 1 };
    await env.DB.prepare("UPDATE users SET sync_state = ? WHERE id = ?").bind(JSON.stringify(state), user.id).run();
  }
  const { run, list, page } = state;
  const data = await (await client(env, user)).page(list, page);
  const rows = (list === "collection" ? data.releases : data.wants) ?? [];
  if (!Array.isArray(data.releases ?? data.wants)) throw new HttpError(502, "discogs_error", "Discogs gaf een onverwacht antwoord. Er is niets gewijzigd.");

  const payload = rows.map((r) => ({
    ...toItem({ ...r.basic_information, id: r.basic_information.id ?? r.id }),
    id: crypto.randomUUID(),
    instance_id: list === "collection" ? r.instance_id : null,
    folder_id: list === "collection" ? r.folder_id : null,
    rating: list === "collection" ? (r.rating ?? 0) : 0,
    added_at: Date.parse(r.date_added) || Date.now(),
  }));
  const target = list === "collection" ? "(user_id, instance_id) WHERE instance_id IS NOT NULL" : "(user_id, release_id) WHERE list = 'wants'";
  const cols = ["id", "release_id", "instance_id", "folder_id", "rating", "added_at", ...COLUMNS];
  // Eén query per pagina scheelt honderd losse inserts over het netwerk.
  const statements = [
    env.DB.prepare(
      `INSERT INTO items (user_id, list, on_discogs, sync_run, fresh, ${cols})
       SELECT ?1, ?2, 1, ?3, ?2 = 'collection', ${cols.map((c) => `value ->> '${c}'`)} FROM json_each(?4) WHERE true
       ON CONFLICT ${target} DO UPDATE SET on_discogs = 1, sync_run = excluded.sync_run, folder_id = excluded.folder_id,
         rating = excluded.rating, added_at = excluded.added_at, ${COLUMNS.map((c) => `${c} = excluded.${c}`)}`,
    ).bind(user.id, list, run, JSON.stringify(payload)),
  ];

  const pages = Math.max(1, data.pagination?.pages ?? 1);
  let next = null;
  if (page < pages) next = { run, list, page: page + 1 };
  else {
    statements.push(
      env.DB.prepare("DELETE FROM items WHERE user_id = ? AND list = ? AND on_discogs = 1 AND sync_run IS NOT ?").bind(user.id, list, run),
    );
    if (list === "collection") {
      statements.push(...keepPlaces(env, user));
      next = { run, list: "wants", page: 1 };
    } else
      statements.push(
        env.DB.prepare("DELETE FROM alerts WHERE user_id = ?1 AND release_id NOT IN (SELECT release_id FROM items WHERE user_id = ?1 AND list = 'wants')").bind(user.id),
      );
  }
  statements.push(
    env.DB.prepare("UPDATE users SET sync_state = ?1, synced_at = COALESCE(?2, synced_at) WHERE id = ?3 AND sync_state ->> 'run' = ?4").bind(
      next && JSON.stringify(next), next ? null : Date.now(), user.id, run,
    ),
  );
  await env.DB.batch(statements);
  if (!next) {
    await log(env, user.id, "sync");
    // Lukt de waarde niet, dan is het synchroniseren zelf wel gelukt.
    await value(env, user).catch((e) => console.error("value", e.message));
  }
  return json({ run, done: !next, list, page, pages });
}

/** Vraagt de waarde op bij Discogs, dat die alleen aan de eigenaar geeft, en bewaart haar. */
export async function value(env, user) {
  const v = await (await client(env, user)).value();
  await env.DB.prepare("UPDATE users SET value_min = ?, value_median = ?, value_max = ?, value_at = ? WHERE id = ? AND discogs_id IS NOT NULL")
    .bind(v.minimum, v.median, v.maximum, Date.now(), user.id)
    .run();
  return v;
}

/** Zet platen die alleen hier staan ook op Discogs, in porties van tien. */
export async function push(env, user) {
  const { results } = await env.DB.prepare("SELECT * FROM items WHERE user_id = ? AND on_discogs = 0 ORDER BY added_at LIMIT 10").bind(user.id).all();
  const api = await client(env, user);
  for (const item of results) {
    const twin = await env.DB.prepare("SELECT * FROM items WHERE user_id = ? AND release_id = ? AND list = ? AND on_discogs = 1 ORDER BY id IN (SELECT item_id FROM placements) LIMIT 1")
      .bind(user.id, item.release_id, item.list)
      .first();
    if (twin) {
      if (item.rating && !twin.rating) {
        await api.rate(twin, item.rating);
        await env.DB.prepare("UPDATE items SET rating = ? WHERE id = ?").bind(item.rating, twin.id).run();
      }
      await env.DB.batch([...movePlace(env, item.id, twin.id), env.DB.prepare("DELETE FROM items WHERE id = ?").bind(item.id)]);
      continue;
    }
    let instance = null;
    if (item.list === "wants") await api.addToWants(item.release_id);
    else instance = (await api.addToCollection(item.release_id)).instance_id;
    // Eerst vastleggen, dan raten: een fout bij het raten levert zo geen dubbele plaat op.
    await env.DB.prepare("UPDATE items SET on_discogs = 1, instance_id = ?, folder_id = ?, sync_run = ? WHERE id = ?")
      .bind(instance, instance ? 1 : null, syncRun(user), item.id)
      .run();
    if (instance && item.rating) await api.rate({ ...item, instance_id: instance, folder_id: 1 }, item.rating);
  }
  const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM items WHERE user_id = ? AND on_discogs = 0").bind(user.id).first();
  return json({ left: left.n });
}

export async function exportCsv(env, user) {
  const cols = ["list", "artist", "title", "year", "format", "label", "catno", "rating", "plays", "note", "release_id", "section"];
  // Een apostrof voorkomt dat Excel een titel als formule uitvoert.
  const cell = (v) => {
    const s = String(v ?? "");
    return `"${(/^[=+\-@\t\r]/.test(s) ? "'" + s : s).replaceAll('"', '""')}"`;
  };
  const names = new Map((await listSections(env, user)).map((s) => [s.id, s.name]));
  const rows = (await listItems(env, user)).map((i) => ({ ...i, section: names.get(i.section_id) })).map((i) => cols.map((c) => cell(i[c])).join(","));
  return new Response("\ufeff" + [cols.join(","), ...rows].join("\r\n"), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="platenkast.csv"', "Cache-Control": "no-store" },
  });
}
