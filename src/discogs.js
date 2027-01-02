import { HttpError } from "./http.js";
import { decrypt } from "./security.js";

const USER_AGENT = "Platenkast/0.1";

// Discogs accepteert OAuth 1.0a met PLAINTEXT-handtekening over HTTPS.
function oauthHeader(env, { token, secret = "", ...extra } = {}) {
  const params = {
    oauth_consumer_key: env.DISCOGS_KEY,
    oauth_nonce: crypto.randomUUID(),
    oauth_signature: `${env.DISCOGS_SECRET}&${secret}`,
    oauth_signature_method: "PLAINTEXT",
    oauth_timestamp: Math.floor(Date.now() / 1000),
    ...(token && { oauth_token: token }),
    ...extra,
  };
  return "OAuth " + Object.entries(params).map(([k, v]) => `${k}="${encodeURIComponent(v)}"`).join(", ");
}

async function send(env, method, path, authorization, body) {
  if (!env.DISCOGS_KEY || !env.DISCOGS_SECRET)
    throw new HttpError(503, "not_configured", "De Discogs-sleutels zijn nog niet ingesteld op deze server.");
  let res;
  try {
    res = await fetch(env.DISCOGS_API + path, {
      method,
      headers: {
        Authorization: authorization,
        "User-Agent": USER_AGENT,
        ...(body && { "Content-Type": "application/json" }),
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new HttpError(502, "discogs_down", "Discogs is niet bereikbaar. Probeer het zo nog eens.");
  }
  if (res.ok) return res;
  if (res.status === 429) throw new HttpError(429, "rate_limit", "Discogs staat 60 verzoeken per minuut toe. Wacht een minuut.");
  if (res.status === 401) throw new HttpError(409, "relink", "Discogs weigert de toegang. Koppel je account opnieuw.");
  if (res.status === 404) throw new HttpError(404, "not_found", "Discogs kent deze plaat niet (meer).");
  // Zonder gebruikersnaam: die hoort niet in het logboek.
  console.error("discogs", method, path.split("?")[0].replace(/^\/users\/[^/]*/, "/users/-"), res.status);
  throw new HttpError(502, "discogs_error", `Discogs gaf een fout (${res.status}). Er is niets gewijzigd.`);
}

export async function requestToken(env, callback) {
  const res = await send(env, "GET", "/oauth/request_token", oauthHeader(env, { oauth_callback: callback }));
  const p = new URLSearchParams(await res.text());
  return { token: p.get("oauth_token"), secret: p.get("oauth_token_secret") };
}

export async function accessToken(env, { token, secret, verifier }) {
  const res = await send(env, "POST", "/oauth/access_token", oauthHeader(env, { token, secret, oauth_verifier: verifier }));
  const p = new URLSearchParams(await res.text());
  return { token: p.get("oauth_token"), secret: p.get("oauth_token_secret") };
}

/** Client namens een gebruiker, of namens de app zelf als er geen koppeling is. */
export async function client(env, user) {
  const creds = user?.discogs_token ? await decrypt(env, user.discogs_token) : null;
  return clientFor(env, creds, user?.discogs_username);
}

export function clientFor(env, creds, username) {
  const call = async (method, path, body) => {
    const auth = creds ? oauthHeader(env, creds) : `Discogs key=${env.DISCOGS_KEY}, secret=${env.DISCOGS_SECRET}`;
    const res = await send(env, method, path, auth, body);
    return res.status === 204 ? null : res.json();
  };
  const me = `/users/${encodeURIComponent(username ?? "")}`;
  // Verwijderen dat al gebeurd is, telt als gelukt.
  const remove = (path) =>
    call("DELETE", path).catch((e) => {
      if (e.status !== 404) throw e;
    });
  const instance = (i) => `${me}/collection/folders/${i.folder_id}/releases/${i.release_id}/instances/${i.instance_id}`;

  return {
    identity: () => call("GET", "/oauth/identity"),
    search: (params) => call("GET", `/database/search?${new URLSearchParams({ type: "release", per_page: 30, ...params })}`),
    release: (id) => call("GET", `/releases/${id}?curr_abbr=EUR`),
    value: () => call("GET", `${me}/collection/value`),
    page: (list, page) =>
      call(
        "GET",
        list === "collection"
          ? `${me}/collection/folders/0/releases?per_page=100&page=${page}&sort=added&sort_order=desc`
          : `${me}/wants?per_page=100&page=${page}`,
      ),
    addToCollection: (id) => call("POST", `${me}/collection/folders/1/releases/${id}`),
    rate: (item, rating) => call("POST", instance(item), { rating }),
    removeFromCollection: (item) => remove(instance(item)),
    addToWants: (id) => call("PUT", `${me}/wants/${id}`),
    removeFromWants: (id) => remove(`${me}/wants/${id}`),
  };
}

// Discogs nummert dubbele artiestennamen: "Air (4)" wordt "Air".
const cleanName = (s) => s.replace(/ \(\d+\)$/, "");
const artistNames = (list = []) =>
  list
    .map((a, i) => {
      const join = a.join?.trim();
      const sep = i === list.length - 1 ? "" : !join || join === "," ? ", " : ` ${join} `;
      return cleanName(a.anv || a.name) + sep;
    })
    .join("") || "Onbekend";

/** Zet `basic_information` of een volledige release om naar onze kolommen. */
export function toItem(r) {
  const f = r.formats?.[0];
  return {
    release_id: r.id,
    artist: artistNames(r.artists),
    title: r.title,
    year: r.year || null,
    format: f ? [f.name, ...(f.descriptions ?? [])].join(", ") : null,
    label: r.labels?.[0] ? cleanName(r.labels[0].name) : null,
    catno: r.labels?.[0]?.catno ?? null,
    genres: r.genres ?? [],
    styles: r.styles ?? [],
    thumb: r.thumb || null,
    cover: r.cover_image || r.images?.[0]?.uri || null,
    master_id: r.master_id || null,
  };
}
