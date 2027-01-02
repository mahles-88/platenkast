/**
 * Winkelcheck: heb je deze plaat al, of een andere persing ervan?
 * Discogs geeft persingen van één album hetzelfde master_id. Ontbreekt dat aan
 * een van beide kanten, dan vergelijken we artiest en titel; dat heet "lijkt op".
 */
export function normal(text) {
  return text
    .replace(/ \(\d+\)(?= - |$)/g, "") // Discogs nummert dubbele artiestennamen
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’`´]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/^the /, "");
}

const nameOf = (x) => normal(x.artist ? `${x.artist} - ${x.title}` : x.title);

/** Hoe hoort zoekresultaat `r` bij een plaat uit de kast: "same", "pressing", "alike" of null. */
export function relation(r, item) {
  if (r.release_id === item.release_id) return "same";
  if (r.master_id && item.master_id) return r.master_id === item.master_id ? "pressing" : null;
  const name = nameOf(r);
  return name && name === nameOf(item) ? "alike" : null;
}

const KINDS = ["same", "pressing", "alike"];

/** De sterkste overeenkomst van een of meer resultaten met een lijst: { kind, items }. */
export function best(results, list) {
  const found = { same: new Set(), pressing: new Set(), alike: new Set() };
  for (const r of results) for (const item of list) found[relation(r, item)]?.add(item);
  const kind = KINDS.find((k) => found[k].size) ?? null;
  return { kind, items: kind ? [...found[kind]] : [], all: [...new Set(KINDS.flatMap((k) => [...found[k]]))] };
}

const platen = (n) => `${n} ${n === 1 ? "plaat" : "platen"}`;

/**
 * Het oordeel boven de resultaten. Na een barcode gaat het over de plaat in je hand;
 * na zoeken op tekst over alles wat gevonden is.
 */
export function judge(results, items, scanned) {
  if (!results.length) return null;
  const own = best(results, items.filter((i) => i.list === "collection"));
  const want = best(results, items.filter((i) => i.list === "wants"));
  const say = (tone, title, text, show = []) => ({ tone, title, text, show });

  if (!scanned) {
    if (own.all.length) {
      const one = own.all.length === 1 && results.every((r) => ["same", "pressing"].includes(relation(r, own.all[0])));
      const text = one ? "Hieronder zie je welke persing je hebt." : own.kind === "alike" ? "Artiest en titel zijn gelijk. Of het hetzelfde album is, weten we niet zeker." : "";
      return say(own.kind === "alike" ? "near" : "yes", one ? "Dit album heb je al" : `Gevonden in je kast: ${platen(own.all.length)}`, text, own.all);
    }
    if (want.all.length) return say("want", `Op je wantlist: ${platen(want.all.length)}`, "Niet in je kast.");
    return say("no", "Niet in je kast", "Geen van deze resultaten staat in je kast of op je wantlist.");
  }

  const shared = results.length > 1 ? `Deze barcode staat op ${results.length} persingen. Vergelijk het catalogusnummer als je wilt weten welke dit is.` : "";
  if (own.kind === "same") return say("yes", "Deze heb je al", shared, own.items);
  const other = { pressing: "Je hebt al een andere persing.", alike: "Hij lijkt op een plaat die je al hebt." }[own.kind];
  if (want.kind === "same") return say("want", "Staat op je wantlist", [other ?? "Je hebt hem nog niet.", shared].filter(Boolean).join(" "), own.items);
  if (own.kind === "pressing") return say("near", "Je hebt een andere persing", "Hetzelfde album, maar niet deze uitgave.", own.items);
  if (own.kind === "alike") return say("near", "Lijkt op een plaat die je hebt", "Artiest en titel zijn gelijk. Of het hetzelfde album is, weten we niet zeker.", own.items);
  if (want.kind === "pressing") return say("want", "Andere persing op je wantlist", "Je hebt dit album nog niet.");
  if (want.kind === "alike") return say("want", "Lijkt op een plaat op je wantlist", "Artiest en titel zijn gelijk. Of het hetzelfde album is, weten we niet zeker.");
  return say("no", "Deze heb je nog niet", "Hij staat ook niet op je wantlist.");
}
