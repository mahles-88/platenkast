import Anthropic from "@anthropic-ai/sdk";
import { HttpError, json } from "./http.js";
import { log } from "./admin.js";
import { limit } from "./auth.js";
import { client } from "./discogs.js";
import { toResult } from "./library.js";
import { countClaude, MODEL, month, reserve, roomFor } from "./usage.js";

export const PER_MONTH = 10; // foto's per gebruiker per kalendermaand
export const TOTAL = 400; // per dag voor alle accounts samen, als rem op de kosten
const DAY = 24 * 60;

const MAX_TOKENS = 4000; // antwoord plus het denken, dat bij dit model niet uit kan en meetelt; bepaalt wat één foto hoogstens kost
const USUAL = 200; // een foto kost meestal zo'n 2 dollarcent, zie usage.js
const keyOf = (user) => `photo:${user.id}:${month()}`;

export async function photosLeft(env, user) {
  const row = await env.DB.prepare("SELECT count FROM attempts WHERE key = ?").bind(keyOf(user)).first();
  return Math.min(Math.max(0, PER_MONTH - (row?.count ?? 0)), await roomFor(env, user, MAX_TOKENS, USUAL));
}

const text = { type: "string" };
const FORMAT = {
  type: "json_schema",
  schema: {
    type: "object",
    properties: {
      guesses: {
        type: "array",
        items: { type: "object", properties: { artist: text, title: text, catno: text, barcode: text }, required: ["artist", "title", "catno", "barcode"], additionalProperties: false },
      },
    },
    required: ["guesses"],
    additionalProperties: false,
  },
};

const PROMPT = `Dit is een foto van een muziekuitgave: een platenhoes, een label, een cd of de rug van een hoes.
Bepaal welke uitgave het is, zodat die op Discogs te vinden is. Gebruik leesbare tekst en, als je de hoes herkent, het ontwerp.
Geef maximaal drie mogelijkheden, de waarschijnlijkste eerst. Geef er één als je zeker bent.
Schrijf artiest en titel zoals ze op Discogs staan. Vul catalogusnummer en barcode alleen in als je ze op de foto kunt lezen; laat ze anders leeg.
Staat er geen muziekuitgave op de foto, of is er niets te herkennen, geef dan een lege lijst.`;

/**
 * Laat Claude een foto lezen en geeft het antwoord in de vorm van `format`. Eén poging, zonder herhaling of
 * reservemodel: elke extra poging kan ook geld kosten en zou buiten het budget van de gebruiker vallen.
 */
export async function readPhoto(env, user, image, prompt, format, { max_tokens = MAX_TOKENS, timeout = 25_000 } = {}) {
  const claude = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, baseURL: env.ANTHROPIC_BASE_URL || undefined, timeout, maxRetries: 0 });
  const settle = await reserve(env, user, max_tokens);
  let res;
  try {
    res = await claude.messages.create({
      model: MODEL,
      max_tokens,
      output_config: { effort: "low", format },
      messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } }, { type: "text", text: prompt }] }],
    });
  } catch (e) {
    console.error("identify", e.status, e.type ?? e.name);
    // Een foutmelding van Claude kost niets. Kwam er geen antwoord, dan kan het wel geld kosten en blijft het bedrag staan.
    if (e.status) await settle();
    if (e instanceof Anthropic.BadRequestError) throw new HttpError(400, "photo", "Deze foto kan niet worden gelezen. Maak een nieuwe.");
    if (e instanceof Anthropic.RateLimitError) throw new HttpError(503, "busy", "De herkenning is druk. Probeer het over een minuut opnieuw.");
    throw new HttpError(502, "identify_down", "De herkenning werkt nu niet. Zoek op artiest of titel.");
  }
  await settle(res.usage);
  await countClaude(env, res); // ook een mislukte herkenning kost geld
  if (res.stop_reason !== "end_turn") {
    console.error("identify", res.stop_reason);
    throw new HttpError(502, "identify_failed", "De foto is niet herkend. Probeer het opnieuw of zoek op artiest of titel.");
  }
  return JSON.parse(res.content.findLast((b) => b.type === "text").text);
}

export function checkPhoto(env, body) {
  if (!env.ANTHROPIC_API_KEY) throw new HttpError(503, "not_configured", "Zoeken met een foto is nog niet ingesteld op deze server.");
  const image = String(body.image ?? "");
  if (image.length > 3_000_000 || !/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(image)) throw new HttpError(400, "photo", "Deze foto kan niet worden gelezen. Maak een nieuwe.");
  return image;
}

async function look(env, user, image) {
  const { guesses } = await readPhoto(env, user, image, PROMPT, FORMAT);
  return guesses.slice(0, 3).map((g) => Object.fromEntries(Object.entries(g).map(([k, v]) => [k, v.trim().slice(0, 150)])));
}

/** Leest een foto van een hoes en zoekt de mogelijke uitgaven op Discogs. De foto wordt niet bewaard. */
export async function identify(env, user, body) {
  const image = checkPhoto(env, body);
  const key = keyOf(user);
  await limit(env, key, PER_MONTH, 32 * DAY, `Je hebt je ${PER_MONTH} foto's voor deze maand gebruikt. Op de 1e kun je weer verder; zoek tot dan op artiest of titel.`);
  let guesses;
  try {
    await limit(env, "photo:all", TOTAL, DAY, "Zoeken met een foto zit voor vandaag vol. Zoek op artiest of titel.");
    guesses = await look(env, user, image);
  } catch (e) {
    // Een storing kost de gebruiker geen foto.
    await env.DB.prepare("UPDATE attempts SET count = count - 1 WHERE key = ?").bind(key).run();
    throw e;
  }
  const discogs = await client(env, user);
  const found = new Map();
  const find = async (params, max) => {
    const { results = [] } = await discogs.search({ ...params, per_page: max });
    for (const r of results) if (!found.has(r.id)) found.set(r.id, toResult(r));
    return results.length;
  };
  // Wat letterlijk op de hoes staat wijst de persing aan; daarna alles met deze artiest en titel.
  const [first] = guesses;
  const barcode = first?.barcode.replace(/\D/g, "") ?? "";
  if (/^\d{8,14}$/.test(barcode)) await find({ barcode }, 5);
  if (first?.catno && first.artist) await find({ catno: first.catno, artist: first.artist }, 5);
  for (const g of guesses) {
    const q = `${g.artist} ${g.title}`.trim();
    if (q) await find({ q }, guesses.length > 1 ? 8 : 20);
  }
  await log(env, user.id, "photo", first ? `${first.artist} - ${first.title}` : null);
  return json({ q: first ? `${first.artist} ${first.title}`.trim() : "", results: [...found.values()], left: await photosLeft(env, user) });
}
