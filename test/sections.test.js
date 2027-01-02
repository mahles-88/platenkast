import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startApp } from "../scripts/demo.js";
import { createDemo } from "../public/demo.js";
import { matchRecords, parseRecord } from "../src/recognize.js";

let app;
before(async () => { app = await startApp({ port: 8791, mockPort: 8792, pageSize: 5 }); });
after(() => app?.stop());

function browser() {
  const jar = new Map();
  const go = async (method, path, body) => {
    const res = await fetch(new URL(path, app.url), {
      method, redirect: "manual",
      headers: { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), ...(method !== "GET" && { Origin: app.url, "Content-Type": "application/json" }) },
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    });
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(";")[0].split("="); v ? jar.set(k, v) : jar.delete(k); }
    return res;
  };
  const api = async (method, path, body) => { const r = await go(method, `/api/${path}`, body); return { status: r.status, ...(await r.json()) }; };
  return {
    go, api,
    signup: (email) => api("POST", "signup", { email, password: "lang genoeg wachtwoord", name: "Test" }),
    link: async () => {
      const token = new URL((await go("GET", "/auth/discogs")).headers.get("location")).searchParams.get("oauth_token");
      await go("GET", `/auth/discogs/callback?oauth_token=${token}&oauth_verifier=ok`);
    },
    sync: async () => { let s = {}; do { s = await api("POST", "sync", { run: s.run }); assert.equal(s.status, 200, s.message); } while (!s.done); },
    copies: async (release) => (await api("GET", "items")).items.filter((i) => i.release_id === release && i.list === "collection"),
  };
}

test("vakken maken, ordenen, vullen en verwijderen", async () => {
  const b = browser();
  await b.signup("vak@b.nl");
  const jazz = (await b.api("POST", "sections", { name: "  Jazz " })).id;
  const living = (await b.api("POST", "sections", { name: "Woonkamer, vak 3" })).id;
  assert.equal((await b.api("POST", "sections", { name: "jazz" })).status, 409);
  assert.equal((await b.api("POST", "sections", { name: " " })).status, 400);
  const names = async () => (await b.api("GET", "items")).sections.map((s) => s.name);
  assert.deepEqual(await names(), ["Jazz", "Woonkamer, vak 3"]);
  await b.api("PUT", "sections", { ids: [living, jazz] });
  assert.equal((await b.api("PUT", `sections/${jazz}`, { name: "=Jazz" })).status, 200);
  assert.deepEqual(await names(), ["Woonkamer, vak 3", "=Jazz"]);

  for (const id of [1003, 1012, 1018]) await b.api("POST", "items", { release_id: id });
  await b.api("POST", "items", { release_id: 1001, list: "wants" });
  const all = (await b.api("GET", "items")).items;
  // Meerdere tegelijk; een plaat op de wantlist staat niet in de kast.
  assert.equal((await b.api("PUT", "placements", { section: jazz, items: all.map((i) => i.id) })).placed, 3);
  assert.equal((await b.api("PUT", "placements", { section: living, items: [all[1].id] })).placed, 1);
  assert.match(await (await b.go("GET", "/api/export")).text(), /"'=Jazz"/);

  // Een ander kan niet bij deze vakken en platen.
  const other = browser();
  await other.signup("vak2@b.nl");
  const theirs = (await other.api("POST", "sections", { name: "Jazz" })).id;
  assert.equal((await other.api("DELETE", `sections/${jazz}`)).status, 404);
  assert.equal((await other.api("PUT", `sections/${jazz}`, { name: "x" })).status, 404);
  assert.equal((await other.api("PUT", "placements", { section: jazz, items: [] })).status, 404);
  assert.equal((await other.api("PUT", "placements", { section: theirs, items: all.map((i) => i.id) })).placed, 0);
  assert.equal((await other.api("PUT", "placements", { section: null, items: all.map((i) => i.id) })).placed, 0);
  await other.api("PUT", "sections", { ids: [jazz, living] });
  assert.deepEqual(await names(), ["Woonkamer, vak 3", "=Jazz"]);

  await b.api("DELETE", `sections/${jazz}`);
  const left = (await b.api("GET", "items")).items;
  assert.equal(left.length, 4);
  assert.equal(left.filter((i) => i.section_id).length, 1);
  assert.equal((await b.api("DELETE", "account")).status, 200);
});

test("synchroniseren laat de indeling staan, ook bij twee exemplaren", async () => {
  const b = browser();
  const { state, put } = app.mock;
  await b.signup("sync@b.nl");
  const first = (await b.api("POST", "sections", { name: "Een" })).id;
  const second = (await b.api("POST", "sections", { name: "Twee" })).id;
  const place = (section, ...list) => b.api("PUT", "placements", { section, items: list.map((i) => i.id) });
  const where = async (release) => (await b.copies(release)).map((i) => i.section_id).sort();
  const both = [first, second].sort();
  put(1003);
  await b.link();
  await b.sync();
  const [x, y] = await b.copies(1003);
  await place(first, x);
  await place(second, y);
  await b.sync();
  assert.deepEqual(Object.fromEntries((await b.copies(1003)).map((i) => [i.id, i.section_id])), { [x.id]: first, [y.id]: second });

  // Van Discogs gehaald en in een latere ronde opnieuw toegevoegd: nieuwe exemplaren, oude plekken.
  state.collection = state.collection.filter((c) => c.id !== 1003);
  await b.sync();
  assert.equal((await b.copies(1003)).length, 0);
  put(1003);
  put(1003);
  await b.sync();
  assert.deepEqual(await where(1003), both);

  // Ook binnen één ronde, en als een eerdere ronde halverwege afbrak.
  state.collection = state.collection.filter((c) => c.id !== 1003);
  put(1003);
  put(1003);
  await b.api("POST", "sync");
  await b.sync();
  assert.deepEqual(await where(1003), both);

  // Een exemplaar zonder vak neemt de plek van een verdwenen exemplaar niet over.
  const [p, q] = await b.copies(1003);
  await place(null, p);
  const gone = state.collection.findIndex((c) => c.id === 1003);
  state.collection.splice(gone, 1);
  await b.sync();
  const [rest] = await b.copies(1003);
  assert.equal(rest.section_id, rest.id === q.id ? q.section_id : null);

  // Ontkoppelen, opnieuw koppelen en samenvoegen: de plekken verhuizen mee.
  put(1003);
  await b.sync();
  const [r, s] = await b.copies(1003);
  await place(first, r);
  await place(second, s);
  await b.api("DELETE", "discogs");
  assert.deepEqual(await where(1003), both);
  await b.link();
  await b.sync();
  while ((await b.api("POST", "push")).left);
  assert.deepEqual(await where(1003), both);

  // Zelf verwijderd en opnieuw gekocht: dan begint de plaat zonder vak.
  await b.api("DELETE", `items/${(await b.copies(1003))[0].id}`);
  put(1003);
  await b.sync();
  assert.equal((await where(1003)).filter(Boolean).length, 1);
  await b.api("DELETE", "account");
});

test("de voorbeeldkast kent dezelfde vakken", async () => {
  const demo = createDemo();
  const before = await demo("GET", "items");
  assert.ok(before.sections.length > 1);
  assert.ok(before.items.some((i) => i.section_id) && before.items.some((i) => i.list === "collection" && !i.section_id));
  const { id } = await demo("POST", "sections", { name: "Zolder" });
  await assert.rejects(demo("POST", "sections", { name: "zolder" }), /al een vak/);
  await demo("PUT", "placements", { section: id, items: before.items.map((i) => i.id) });
  await demo("PUT", `sections/${id}`, { name: "Kelder" });
  await demo("PUT", "sections", { ids: [id, ...before.sections.map((s) => s.id)] });
  let now = await demo("GET", "items");
  assert.equal(now.sections[0].name, "Kelder");
  assert.equal(now.items.filter((i) => i.section_id === id).length, now.items.filter((i) => i.list === "collection").length);
  await demo("DELETE", `sections/${id}`);
  now = await demo("GET", "items");
  assert.equal(now.items.length, before.items.length);
  assert.ok(now.items.every((i) => !i.section_id));
});

test("de vorm van de kast wijzigen laat elk vak op zijn plek", async () => {
  const b = browser();
  await b.signup("kast@b.nl");
  const get = () => b.api("GET", "items");
  const put = (rows) => b.api("PUT", "cabinet", { rows });
  await b.api("POST", "sections", { name: "Jazz" });
  for (const rows of [[0], [13], [1.5], "4", Array(13).fill(1), Array(12).fill(12)]) assert.equal((await put(rows)).status, 400);
  await put([2, 2]);
  let { sections, cabinet } = await get();
  assert.deepEqual(cabinet, [2, 2]);
  assert.deepEqual(sections.map((s) => s.name), ["Jazz", "Rij 1, vak 2", "Rij 2, vak 1", "Rij 2, vak 2"]);
  const spot = sections[2].id;
  const { id } = await b.api("POST", "items", { release_id: 1003 });
  await b.api("PUT", "placements", { section: spot, items: [id] });

  // Breder en hoger: het gevulde vak blijft links op de tweede rij.
  await put([3, 3, 1]);
  ({ sections } = await get());
  assert.equal(sections[3].id, spot);
  assert.deepEqual([sections[3].name, sections[6].name], ["Rij 2, vak 1", "Plank 3"]);
  // Vervalt het, dan blijven naam en platen over als los vak; lege vakken zonder naam verdwijnen.
  await put([2]);
  let now = await get();
  assert.deepEqual(now.sections.map((s) => [s.name, s.fixed]), [["Jazz", true], ["Rij 1, vak 2", true], ["Rij 2, vak 1", false]]);
  assert.equal(now.items[0].section_id, spot);
  // Een plek in de kast verwijderen maakt haar leeg; een los vak verdwijnt echt.
  await b.api("DELETE", `sections/${now.sections[0].id}`);
  await b.api("DELETE", `sections/${spot}`);
  now = await get();
  assert.deepEqual(now.sections.map((s) => s.name), ["Rij 1, vak 1", "Rij 1, vak 2"]);
  assert.equal(now.items.length, 1);
  await put([]);
  now = await get();
  assert.deepEqual([now.cabinet, now.sections], [[], []]);
  await b.api("DELETE", "account");
});

test("foto's van de kast en van een vak", async () => {
  const b = browser();
  const { state } = app.mock;
  const image = "/9j/" + "A".repeat(200);
  await b.signup("kastfoto@b.nl");
  assert.equal((await b.api("POST", "cabinet", { image: "x" })).status, 400);
  state.reply = { rows: [4, 0, 4] };
  const seen = await b.api("POST", "cabinet", { image });
  assert.deepEqual([seen.rows, seen.left], [[4, 4], 14]);
  assert.deepEqual((await b.api("GET", "items")).cabinet, []); // pas na goedkeuring
  await b.api("PUT", "cabinet", { rows: seen.rows });
  for (const id of [1003, 1003, 1012]) await b.api("POST", "items", { release_id: id });
  const { sections, items } = await b.api("GET", "items");
  const nina = items.find((i) => i.release_id === 1012).id;
  await b.api("PUT", "placements", { section: sections[0].id, items: [nina] });
  const read = (artist, title, certain = true) => `${certain ? "" : "? "}${artist}|${title}|`; // zoals Claude ze geeft
  state.reply = { records: [read("Miles Davis", "Kind of Blue"), read("NINA SIMONE", "Pastel Blues"), read("Sun Ra", "Lanquidity")] };
  const hit = await b.api("POST", `sections/${sections[0].id}/photo`, { image });
  assert.equal(hit.sure.length, 1);
  assert.deepEqual([hit.already, hit.doubt, hit.missing.map((m) => m.text)], [[nina], [], ["Sun Ra, Lanquidity"]]);

  // Toevoegen: het nummer op de rug wijst één persing aan, anders kiest de gebruiker.
  const find = (q) => b.api("GET", `find?${new URLSearchParams(q)}`);
  const exact = await find({ artist: "Velvet Underground", title: "Loaded", catno: "DEMO-119" });
  assert.deepEqual([exact.exact, exact.results.map((r) => r.release_id)], [true, [1020]]);
  const open = await find({ artist: "", title: "Loaded", catno: "" });
  assert.deepEqual([open.exact, open.results[0].release_id], [false, 1020]);
  assert.equal((await find({ artist: "", title: "Loaded", catno: "DEMO 101" })).exact, false); // nummer van een andere plaat
  assert.deepEqual((await find({ artist: "", title: "" })).results, []);

  // Andermans vak bestaat niet, en een storing kost geen foto.
  const other = browser();
  await other.signup("kastfoto2@b.nl");
  assert.equal((await other.api("POST", `sections/${sections[0].id}/photo`, { image })).status, 404);
  state.stop = "max_tokens";
  assert.equal((await b.api("POST", `sections/${sections[0].id}/photo`, { image })).status, 502);
  delete state.stop;
  const { user } = await b.api("GET", "me");
  assert.deepEqual([user.shelf_left, user.photos_left], [14, 10]);
  delete state.reply;
  await b.api("DELETE", "account");
  await other.api("DELETE", "account");
});

test("een regel van Claude wordt artiest, titel en nummer", () => {
  assert.deepEqual(parseRecord("Miles Davis|Kind Of Blue|CL 1355"), { artist: "Miles Davis", title: "Kind Of Blue", catno: "CL 1355", certain: true });
  assert.deepEqual(parseRecord(" ? Sun Ra | Lanquidity |"), { artist: "Sun Ra", title: "Lanquidity", catno: "", certain: false });
  assert.deepEqual(parseRecord("? & The Mysterians|96 Tears|C-2004").title, "96 Tears");
  assert.deepEqual(parseRecord("Loaded"), { artist: "Loaded", title: "", catno: "", certain: true });
});

test("ruggen vergelijken met de eigen collectie", () => {
  const plaat = (id, artist, title, catno = "", extra = {}) => ({ id, release_id: extra.release ?? id, artist, title, catno, section_id: null, ...extra });
  const read = (artist, title, catno = "", certain = true) => ({ artist, title, catno, certain });
  const kast = [
    plaat("a", "The Beatles", "Abbey Road", "PCS 7088"), plaat("b", "The Beatles", "Abbey Road", "SO-383"),
    plaat("c", "Björk", "Début"), plaat("d", "Sade", "Diamond Life"), plaat("e", "Miles Davis", "Kind Of Blue"),
    plaat("f", "Boards Of Canada", "Music Has The Right To Children"), plaat("g1", "Air (4)", "Moon Safari", "", { release: "g", section_id: "x" }), plaat("g2", "Air (4)", "Moon Safari", "", { release: "g" }),
  ];
  const go = (...records) => matchRecords(records, kast, "s");
  // Twee persingen: alleen het nummer op de rug beslist.
  assert.deepEqual(go(read("Beatles", "Abbey Road")).doubt[0].options.sort(), ["a", "b"]);
  assert.deepEqual(go(read("Beatles", "Abbey Road", "SO 383")).sure, ["b"]);
  // Accenten, leesfouten en een vergeten artiest.
  assert.deepEqual(go(read("BJORK", "DEBUT"), read("Boards of Canda", "Music Has the Right to Childen"), read("", "Diamond Life")).sure.sort(), ["c", "d", "f"]);
  // Zelfde artiest, ander album: niet in de kast.
  assert.deepEqual(go(read("Miles Davis", "Sketches Of Spain")).missing.map((m) => m.text), ["Miles Davis, Sketches Of Spain"]);
  // Geraden of alleen de artiest gelezen: vragen.
  assert.deepEqual(go(read("Sade", "Diamond Life", "", false)).doubt[0].options, ["d"]);
  assert.deepEqual(go(read("Miles Davis", "")).doubt[0].options, ["e"]);
  // Exemplaren: eerst wat nog nergens staat, nooit meer dan je er hebt.
  assert.deepEqual(go(read("Air", "Moon Safari")).sure, ["g2"]);
  const three = go(read("Air", "Moon Safari"), read("Air", "Moon Safari"), read("Air", "Moon Safari"));
  assert.deepEqual([three.sure, three.doubt, three.missing], [["g2", "g1"], [], []]);
  assert.deepEqual(matchRecords([read("Air", "Moon Safari")], kast, "x").already, ["g1"]);
});
