/**
 * Zoekt fragmenten van 30 seconden via de openbare zoekdienst van Apple.
 * Dit gebeurt in de browser: Apple weert zoekopdrachten vanaf servers.
 * Zonder `media=music`: daarmee stuurt Apple een iPhone door naar de Muziek-app en mislukt het verzoek.
 * Bij twijfel liever geen fragment dan een verkeerd fragment.
 */
const API = "https://itunes.apple.com";
const cache = new Map();

export function plain(text) {
  return ` ${text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/^the /, "")} `;
}

// Alleen toevoegingen die niets aan de opname veranderen. Een remix of liveversie blijft dus een andere track.
const EXTRA = /\s*[([][^)\]]*\b(remaster(ed)?|feat\.?|ft\.?|featuring|bonus|deluxe|expanded|anniversary|edition|mono|stereo|album version|original mix)\b[^)\]]*[)\]]|\s+-\s+[^-]*\b(remaster(ed)?|album version|original mix|ep|single)\b.*$/gi;
const core = (text) => plain(text.replace(EXTRA, ""));

const sameArtist = (a, b) => {
  const [x, y] = [plain(a), plain(b)];
  return x.includes(y) || y.includes(x) || (/^ various/.test(x) && /^ various/.test(y));
};

async function ask(path) {
  const res = await fetch(`${API}/${path}`, { signal: AbortSignal.timeout(8000), referrerPolicy: "no-referrer" });
  if (!res.ok) throw new Error(`Apple ${res.status}`);
  return (await res.json()).results ?? [];
}

const safe = (url, host) => {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (u.hostname === host || u.hostname.endsWith(`.${host}`)) ? u.href : null;
  } catch {
    return null;
  }
};

async function search({ artist, title, tracks }) {
  const albums = await ask(`search?${new URLSearchParams({ term: `${artist} ${title}`, entity: "album", country: "NL", limit: 25 })}`);
  const album = albums.find((a) => sameArtist(a.artistName ?? "", artist) && core(a.collectionName ?? "") === core(title));
  const songs = album
    ? await ask(`lookup?id=${Number(album.collectionId)}&entity=song&country=NL`)
    : (await ask(`search?${new URLSearchParams({ term: artist, entity: "song", attribute: "artistTerm", country: "NL", limit: 200 })}`)).filter((s) => sameArtist(s.artistName ?? "", artist));

  const byTitle = new Map();
  for (const s of songs) {
    const url = safe(s.previewUrl, "itunes.apple.com");
    if (s.wrapperType === "track" && url && !byTitle.has(core(s.trackName))) byTitle.set(core(s.trackName), { url, link: safe(s.trackViewUrl, "apple.com") });
  }
  const found = tracks.map((t) => byTitle.get(core(t)) ?? null);
  return { found, link: safe(album?.collectionViewUrl, "apple.com") ?? found.find(Boolean)?.link ?? null };
}

/** Geeft per track `{ url }` of null, in dezelfde volgorde. */
export function findPreviews(record) {
  if (!cache.has(record.id)) {
    const job = search(record);
    job.catch(() => cache.delete(record.id));
    cache.set(record.id, job);
  }
  return cache.get(record.id);
}
