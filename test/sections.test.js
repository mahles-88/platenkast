import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startApp } from "../scripts/demo.js";
import { createDemo } from "../public/demo.js";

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
