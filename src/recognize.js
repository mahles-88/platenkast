import { json } from "./http.js";
import { limit } from "./auth.js";
import { log } from "./admin.js";
import { client } from "./discogs.js";
import { listItems, toResult } from "./library.js";
import { checkPhoto, readPhoto, TOTAL } from "./identify.js";
import { month, roomFor } from "./usage.js";
import { checkSection } from "./sections.js";

/* De kast indelen met foto's: één van de hele kast voor de vorm, en daarna één per vak voor de platen. */
export const SHELF_PER_MONTH = 40; // eigen tegoed, los van zoeken met een foto
const MAX_TOKENS = 6000; // zo'n 2000 voor 100 platen, de rest voor het denken dat meetelt; bepaalt wat één foto hoogstens kost
const USUAL = 600; // een foto van een vol vak kost naar schatting zo'n 6 dollarcent, zie usage.js
const DAY = 24 * 60;
const keyOf = (user) => `shelf:${user.id}:${month()}`;

export async function shelfPhotosLeft(env, user) {
  const row = await env.DB.prepare("SELECT count FROM attempts WHERE key = ?").bind(keyOf(user)).first();
  return Math.min(Math.max(0, SHELF_PER_MONTH - (row?.count ?? 0)), await roomFor(env, user, MAX_TOKENS, USUAL));
}

const shape = (properties) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const text = { type: "string" };
const list = (items) => ({ type: "array", items });
const format = (properties) => ({ type: "json_schema", schema: shape(properties) });

const CABINET = `Dit is een foto van een platenkast of een ander meubel waar platen in staan.
Beschrijf alleen de vorm: geef per rij, van boven naar beneden, het aantal open vakken naast elkaar waar platen in passen. Een doorlopende plank is één vak.
Een kast van vier bij vier is dus [4, 4, 4, 4]. Tel ook lege vakken mee, en vakken die deels buiten beeld vallen. Tel deuren, lades en losse spullen niet mee.
Staan er meer kasten tegen elkaar, tel ze dan als één geheel. Staat er geen kast op de foto, geef dan een lege lijst.`;

const RECORDS = `Op deze foto staan platen uit één vak van een platenkast: de ruggen naast elkaar, of hoezen die naast elkaar liggen.
Geef elke plaat die je kunt lezen of aan het ontwerp herkent, van links naar rechts. Tekst op ruggen staat meestal gedraaid. Geef elke plaat één keer.
Schrijf artiest en titel zoals ze op Discogs staan. Laat een veld leeg als je het niet kunt lezen, en verzin niets.
Schrijf elke plaat als één regel: artiest|titel|catalogusnummer. Vul het nummer alleen in als je het echt kunt lezen; de twee strepen blijven altijd staan.
Zet een ? vooraan de regel als je een deel hebt moeten raden. Sla ruggen over waarop niets te lezen is.`;

/** Telt één foto van het tegoed af en geeft die terug als het lezen mislukt. */
async function counted(env, user, body, prompt, schema, options) {
  const image = checkPhoto(env, body);
  const key = keyOf(user);
  await limit(env, key, SHELF_PER_MONTH, 32 * DAY, `Je hebt je ${SHELF_PER_MONTH} foto's voor het indelen van deze maand gebruikt. Zelf platen in een vak zetten kan altijd.`);
  try {
    await limit(env, "photo:all", TOTAL, DAY, "Foto's lezen zit voor vandaag vol. Zelf platen in een vak zetten kan wel.");
    return await readPhoto(env, user, image, prompt, schema, options);
  } catch (e) {
    await env.DB.prepare("UPDATE attempts SET count = count - 1 WHERE key = ?").bind(key).run();
    throw e;
  }
}

/** Stelt een vorm voor; opslaan gebeurt pas als de gebruiker die goedkeurt. */
export async function photoCabinet(env, user, body) {
  const { rows } = await counted(env, user, body, CABINET, format({ rows: list({ type: "integer" }) }));
  const clean = rows.filter((n) => n >= 1).slice(0, 12).map((n) => Math.min(n, 12));
  while (clean.reduce((n, r) => n + r, 0) > 100) clean.pop();
  await log(env, user.id, "shelf");
  return json({ rows: clean, left: await shelfPhotosLeft(env, user) });
}

/** Eén regel per plaat in plaats van losse velden: dat halveert ongeveer het antwoord, en dus de kosten. */
export function parseRecord(line) {
  const [artist = "", title = "", ...catno] = line.trim().replace(/^\?\s*/, "").split("|").map((s) => s.trim());
  return { artist, title, catno: catno.join(" ").trim(), certain: !/^\s*\?/.test(line) };
}

/** Zoekt de platen van een foto op in de eigen collectie. Plaatst nog niets. */
export async function photoSection(env, user, id, body) {
  await checkSection(env, user, id);
  const { records } = await counted(env, user, body, RECORDS, format({ records: list(text) }), { max_tokens: MAX_TOKENS, timeout: 50_000 });
  const mine = (await listItems(env, user)).filter((i) => i.list === "collection");
  await log(env, user.id, "shelf");
  return json({ ...matchRecords(records.slice(0, 150).map(parseRecord), mine, id), left: await shelfPhotosLeft(env, user) });
}

const normal = (s) =>
  String(s ?? "").replace(/ \(\d+\)$/, "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/&/g, " and ").replace(/['’`´]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/^the /, "");

function shingles(s) {
  const t = normal(s);
  const pairs = new Map();
  for (let i = 0; i < t.length - 1; i++) pairs.set(t.slice(i, i + 2), (pairs.get(t.slice(i, i + 2)) ?? 0) + 1);
  return { t, pairs, size: Math.max(0, t.length - 1), words: new Set(t.split(" ")) };
}

/** Hoeveel twee teksten op elkaar lijken, 0 tot 1. Verdraagt leesfouten en weggelaten ondertitels. */
function alike(a, b) {
  if (!a.t || !b.t) return 0;
  if (a.t === b.t) return 1;
  let same = 0;
  for (const [p, n] of a.pairs) same += Math.min(n, b.pairs.get(p) ?? 0);
  const dice = a.size + b.size ? (2 * same) / (a.size + b.size) : 0;
  const [few, many] = a.words.size <= b.words.size ? [a, b] : [b, a];
  const inside = few.t.length >= 6 && [...few.words].every((w) => many.words.has(w));
  return Math.max(dice, inside ? 0.88 : 0);
}

const SURE = 0.82;
const MAYBE = 0.62;
const CLEAR = 0.06; // zoveel beter dan de volgende, anders vragen we het

/**
 * Koppelt wat op de foto staat aan platen uit de collectie. `sure` mag er zo in, `already` stond er al,
 * bij `doubt` kiest de gebruiker, en `missing` staat niet in de collectie. Elk exemplaar telt één keer.
 */
export function matchRecords(records, collection, section) {
  const copies = Map.groupBy(collection, (i) => i.release_id);
  const known = [...copies].map(([id, [i]]) => ({ id, artist: shingles(i.artist), title: shingles(i.title), whole: shingles(`${i.artist} ${i.title}`), catno: normal(i.catno).replaceAll(" ", "") }));
  const reads = records.filter((r) => r.artist.trim() || r.title.trim()).map((r) => {
    const artist = shingles(r.artist);
    const title = shingles(r.title);
    const whole = shingles(`${r.artist} ${r.title}`);
    const catno = normal(r.catno).replaceAll(" ", "");
    const ranked = known.map((k) => {
      const t = alike(title, k.title);
      let score = !title.t ? 0.75 * alike(artist, k.artist) : !artist.t ? 0.93 * t : t < 0.35 ? 0 : Math.max(0.45 * alike(artist, k.artist) + 0.55 * t, alike(whole, k.whole) * 0.95);
      if (catno.length >= 4 && /\d/.test(catno) && catno === k.catno) score = Math.max(score, 0.5 + score / 2) + 0.1;
      return { id: k.id, score };
    }).filter((x) => x.score >= MAYBE).sort((a, b) => b.score - a.score);
    const read = Object.fromEntries(["artist", "title", "catno"].map((k) => [k, r[k].trim().slice(0, 150)]));
    return { read: { text: [read.artist, read.title].filter(Boolean).join(", "), ...read }, certain: r.certain, ranked };
  });
  reads.sort((a, b) => (b.ranked[0]?.score ?? 0) - (a.ranked[0]?.score ?? 0));

  const used = new Set();
  // Eerst het exemplaar dat hier al staat, dan een dat nog nergens staat.
  const rank = (i) => (i.section_id === section ? 0 : i.section_id ? 2 : 1);
  const copyOf = (id) => copies.get(id).filter((i) => !used.has(i.id)).sort((a, b) => rank(a) - rank(b))[0];
  const out = { sure: [], already: [], doubt: [], missing: [] };
  const open = [];
  for (const r of reads) {
    const [first, second] = r.ranked;
    if (!first) out.missing.push(r.read);
    else if (r.certain && first.score >= SURE && first.score - (second?.score ?? 0) >= CLEAR) {
      const item = copyOf(first.id);
      if (!item) continue; // dezelfde plaat twee keer gelezen
      used.add(item.id);
      (item.section_id === section ? out.already : out.sure).push(item.id);
    } else open.push(r);
  }
  for (const r of open) {
    const options = r.ranked.map((x) => copyOf(x.id)).filter(Boolean).slice(0, 3).map((i) => i.id);
    if (options.length) out.doubt.push({ ...r.read, options });
    else out.missing.push(r.read);
  }
  return out;
}

/**
 * Zoekt een gelezen plaat op bij Discogs. `exact` als het nummer op de rug precies één persing aanwijst;
 * anders kiest de gebruiker, want aan artiest en titel zie je niet welke persing het is.
 */
export async function findRecord(env, user, params) {
  const [artist, title, catno] = ["artist", "title", "catno"].map((k) => (params.get(k) ?? "").trim().slice(0, 150));
  const q = `${artist} ${title}`.trim();
  if (!q) return json({ results: [], exact: false });
  const discogs = await client(env, user);
  const plain = (s) => normal(s).replaceAll(" ", "");
  const number = plain(catno);
  const wanted = shingles(q);
  let pressings = [];
  if (number.length >= 4 && /\d/.test(number)) {
    const { results = [] } = await discogs.search({ catno, ...(artist && { artist }), per_page: 6 });
    pressings = results.map(toResult).filter((r) => plain(r.catno) === number && alike(wanted, shingles(r.title.replace(" - ", " "))) >= MAYBE);
  }
  if (pressings.length === 1) return json({ results: pressings, exact: true });
  const { results = [] } = await discogs.search({ q, per_page: 6 });
  const all = new Map([...pressings, ...results.map(toResult)].map((r) => [r.release_id, r]));
  return json({ results: [...all.values()].slice(0, 6), exact: false });
}
