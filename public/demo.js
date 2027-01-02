// Eigen abstracte hoezen en een voorbeeldkast die volledig in de browser draait.
const COLORS = [["#d03a0c", "#f6c9a8"], ["#19a7b8", "#f4efe2"], ["#e2a13a", "#5b1d4a"], ["#c02a62", "#f7b9c4"], ["#7a4a16", "#f2cf7a"], ["#1d4f93", "#f0c53b"], ["#1c1c1c", "#d9d9d9"], ["#2f7a55", "#f3d9b1"]];

export function artwork(i) {
  const [a, b] = COLORS[(i * 3) % COLORS.length];
  const art = [
    `<circle cx="50" cy="52" r="${22 + (i % 4) * 5}" fill="${b}"/><circle cx="50" cy="52" r="${9 + (i % 3) * 3}" fill="${a}"/>`,
    `<path d="M0 ${64 - (i % 4) * 8}Q50 ${20 + (i % 5) * 9} 100 60V100H0z" fill="${b}"/>`,
    [0, 1, 2, 3, 4, 5].map((n) => `<path d="M${n * 18} 100L50 ${18 + (i % 3) * 8}L${n * 18 + 9} 100z" fill="${b}"/>`).join(""),
    [0, 1, 2, 3].map((n) => `<circle cx="${50 + n * 6}" cy="${50 - n * 5}" r="${40 - n * 10}" fill="${n % 2 ? a : b}"/>`).join(""),
  ][i % 4];
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none"><rect width="100" height="100" fill="${a}"/>${art}</svg>`)}`;
}

// Verzonnen artiesten en titels.
const RECORDS = `Noordzijde|Laatste Pont|1979|Electronic|Ambient|Kade
De Koperen Vogels|Straatlicht|1983|Rock|New Wave|Kade
Mira Tolland|Between Two Rivers|1971|Jazz|Modal|Halfsteen
Glasfabriek|Nachtploeg|1996|Electronic|Techno|Loods 6
Ottoline|Paper Moon Hotel|1968|Jazz|Vocal|Halfsteen
Sam Vermeer Trio|Zeven Trappen|1964|Jazz|Hard Bop|Halfsteen
Zilt|Eb En Vloed|2004|Electronic|Ambient|Loods 6
Luna Park Orkest|Zondag In Juli|1977|Funk / Soul|Disco|Zonnesteek
The Velvet Tulips|Backyard Weather|1972|Rock|Folk Rock|Polder
Kwik|Warm Metaal|1998|Electronic|Techno|Loods 6
Amara Lindhout|Honey & Salt|1975|Funk / Soul|Soul|Zonnesteek
Dijkdoorbraak|Hoogwater|1981|Rock|Post-Punk|Polder
Orkest Mokum|Regen Op Zink|1986|Reggae|Dub|Kade
Pascal Winter|Slow Machines|2011|Electronic|Deep House|Loods 6
Blauwe Maandag|Vroege Trein|1993|Electronic|Trip Hop|Kade
The Longshore|Gull Songs|1970|Rock|Folk Rock|Polder
Nour & De Stad|Onder De Brug|2018|Funk / Soul|Soul|Zonnesteek
Kees Barend Kwartet|Blue Canal|1961|Jazz|Hard Bop|Halfsteen
Sterrenwacht|Perihelium|1978|Electronic|Ambient|Kade
Wilde Haver|Tegenwind|1984|Rock|New Wave|Polder
Studio Oost|Versie Twee|1982|Reggae|Dub|Loods 6
Ida Falk|North Room|2015|Jazz|Modal|Halfsteen
Dansorkest Delta|Middernacht|1980|Funk / Soul|Disco|Zonnesteek
Betonvogel|Kruispunt|2001|Electronic|Deep House|Loods 6`;

// Verzonnen vraagprijzen: nu, 30 dagen en een jaar geleden.
const ASKS = [[18.5, 21, 15], [32, 29.5, 41], [24, 24, null]];
const ask = (id) => ASKS[(id + 2) % 3];

const TRACKS = ["Aankomst", "Tussen De Rails", "Zout", "Lichtval", "De Lange Bocht", "Stilstand", "Thuis"];

export function createDemo() {
  const DAY = 864e5;
  const catalog = RECORDS.split("\n").map((line, i) => {
    const [artist, title, year, genre, style, label] = line.split("|");
    return { release_id: i + 1, artist, title, year: Number(year), format: i % 7 === 3 ? "CD, Album" : "Vinyl, LP, Album", label, catno: `${label.slice(0, 2).toUpperCase()} ${String(100 + i)}`, genres: [genre], styles: [style], cover: artwork(i), thumb: artwork(i), master_id: i + 1, barcode: `20000000${String(i + 1).padStart(4, "0")}` };
  });
  // Latere persingen: van een plaat in de kast, en van een die er niet in staat.
  for (const [of, year] of [[4, 2016], [23, 2003]]) catalog.push({ ...catalog[of - 1], release_id: catalog.length + 1, year, format: "Vinyl, LP, Album, Reissue", catno: `${catalog[of - 1].catno} R`, barcode: `20000000${String(catalog.length + 1).padStart(4, "0")}` });
  const plays = [[3, 1], [7, 1], [3, 4], [14, 6], [1, 9], [3, 15]].map(([release_id, ago]) => ({ release_id, played_at: Date.now() - ago * DAY }));
  let next = 100;
  let items = catalog.slice(0, 21).map((r, i) => ({ ...r, id: `d${i}`, list: i < 18 ? "collection" : "wants", on_discogs: 0, rating: i < 18 ? [5, 3, 5, 4, 0, 4][i % 6] : 0, added_at: Date.now() - i * 9 * DAY, note: i === 2 ? "Gevonden op Koningsdag, hoes heeft een vouw." : null }));
  // Eén alarm is al afgegaan, zodat je ziet hoe een melding eruitziet.
  items[18].alert = 20;

  // Een kast van twee bij twee; het laatste vak is leeg en de laatste platen liggen nog los.
  let cabinet = [2, 2];
  let sections = [{ id: "s1", name: "Rock en reggae" }, { id: "s2", name: "Elektronisch en soul" }, { id: "s3", name: "Jazz" }, { id: "s4", name: "" }];
  const size = () => cabinet.reduce((n, r) => n + r, 0);
  const named = () => {
    const spots = cabinet.flatMap((n, r) => Array.from({ length: n }, (_, c) => (n > 1 ? `Rij ${r + 1}, vak ${c + 1}` : `Plank ${r + 1}`)));
    return sections.map((s, n) => ({ id: s.id, name: s.name || spots[n] || `Los vak ${n + 1 - spots.length}`, fixed: n < spots.length }));
  };
  // Zelfde regels als saveCabinet in src/sections.js.
  const reshape = (rows) => {
    const all = named();
    const loose = sections.slice(size());
    const spots = new Map();
    let n = 0;
    cabinet.forEach((length, r) => { for (let c = 0; c < length && n < sections.length; c++, n++) spots.set(`${r}-${c}`, sections[n]); });
    const filled = rows.flatMap((length, r) => Array.from({ length }, (_, c) => {
      const here = spots.get(`${r}-${c}`);
      spots.delete(`${r}-${c}`);
      return here ?? (!cabinet.length && loose.shift()) ?? null;
    })).map((s) => s || { id: `s${next++}`, name: "" });
    const over = [...spots.values()].filter((s) => s.name || items.some((i) => i.section_id === s.id)).map((s) => ({ id: s.id, name: all.find((x) => x.id === s.id).name }));
    sections = [...filled, ...over, ...loose];
    cabinet = rows;
  };
  const home = { Rock: "s1", Reggae: "s1", Electronic: "s2", "Funk / Soul": "s2", Jazz: "s3" };
  for (const i of items) i.section_id = i.list === "collection" && Number(i.id.slice(1)) < 15 ? home[i.genres[0]] : null;
  const sectionName = (value, self) => {
    const name = value.replace(/\s+/g, " ").trim();
    if (!name) throw new Error("Geef het vak een naam.");
    if (named().some((s) => s.id !== self && s.name.toLowerCase() === name.toLowerCase())) throw new Error(`Je hebt al een vak ‘${name}’.`);
    return name;
  };

  const withPlays = (i) => {
    const mine = plays.filter((p) => p.release_id === i.release_id);
    return { ...i, plays: mine.length, last_played: mine.length ? Math.max(...mine.map((p) => p.played_at)) : null };
  };

  return async (method, path, body = {}) => {
    const url = new URL(path, "http://demo/");
    const [, area, id, action] = url.pathname.split("/");
    const at = `${method} ${area}${action ? "/" + action : ""}`;
    const release = catalog.find((r) => r.release_id === Number(id ?? body.release_id));
    if (at === "GET items") return { items: items.map(withPlays).sort((a, b) => b.added_at - a.added_at), sections: named(), cabinet };
    if (at === "PUT cabinet") {
      reshape(body.rows);
      return { rows: cabinet };
    }
    if (at === "POST sections") {
      const made = { id: `s${next++}`, name: sectionName(body.name) };
      sections.push(made);
      return made;
    }
    if (at === "PUT sections" && id) sections.find((s) => s.id === id).name = sectionName(body.name, id);
    else if (at === "PUT sections") sections.sort((a, b) => body.ids.indexOf(a.id) - body.ids.indexOf(b.id));
    if (at === "DELETE sections") {
      if (named().find((s) => s.id === id).fixed) sections.find((s) => s.id === id).name = "";
      else sections = sections.filter((s) => s.id !== id);
      for (const i of items) if (i.section_id === id) i.section_id = null;
    }
    if (at === "PUT placements") {
      const moved = items.filter((i) => i.list === "collection" && body.items.includes(i.id));
      for (const i of moved) i.section_id = body.section || null;
      return { placed: moved.length };
    }
    if (at === "GET prices") return { prices: items.filter((i) => i.list === "wants").map((i) => { const [lowest, month, year] = ask(i.release_id); return { release_id: i.release_id, lowest, for_sale: 9, month, year, since: "2026-06-01" }; }) };
    if (at === "POST alerts") return { alerts: items.filter((i) => i.alert >= ask(i.release_id)[0] && !i.seen).map((i) => ({ release_id: i.release_id, max: i.alert, price: ask(i.release_id)[0] })) };
    if (area === "alerts") {
      const want = items.find((i) => i.list === "wants" && i.release_id === Number(id));
      if (action) want.seen = true;
      else {
        if (want.alert !== body.max) want.seen = false;
        want.alert = body.max ?? null;
      }
    }
    if (at === "POST prices") return { done: true };
    if (at === "GET plays") return { plays: [...plays].sort((a, b) => b.played_at - a.played_at) };
    if (at === "GET search") {
      const words = (url.searchParams.get("q") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const code = words.join("").replace(/-/g, "");
      const hits = /^\d{8,14}$/.test(code) ? catalog.filter((r) => r.barcode === code) : catalog.filter((r) => words.every((w) => `${r.artist} ${r.title} ${r.label} ${r.catno} ${r.styles}`.toLowerCase().includes(w)));
      return { pages: 1, results: hits.map((r) => ({ ...r, title: `${r.artist} - ${r.title}`, artist: undefined, country: "Nederland" })) };
    }
    if (at === "GET releases")
      return { ...release, videos: [], country: "Nederland", released: String(release.year), community: { average: 4.2, count: 87 }, lowest_price: ask(release.release_id)[0], for_sale: 9, tracklist: TRACKS.map((title, i) => ({ type: "track", position: i < 4 ? `A${i + 1}` : `B${i - 3}`, title, duration: `${3 + (i % 4)}:${10 + i * 6}` })) };
    if (at === "POST items") {
      if (body.list === "collection") items = items.filter((i) => !(i.list === "wants" && i.release_id === release.release_id));
      items.push({ ...release, id: `d${next++}`, list: body.list, on_discogs: 0, rating: 0, added_at: Date.now(), note: null });
    }
    if (at === "DELETE items") items = items.filter((i) => i.id !== id);
    if (at === "PUT items/rating") items.find((i) => i.id === id).rating = body.rating;
    if (at === "PUT releases/note") {
      const note = body.note.trim() || null;
      for (const i of items) if (i.release_id === release.release_id) i.note = note;
      return { note };
    }
    if (at === "POST releases/plays") plays.push({ release_id: release.release_id, played_at: Date.now() });
    if (at === "DELETE releases/plays") plays.splice(plays.findLastIndex((p) => p.release_id === release.release_id), 1);
    return {};
  };
}
