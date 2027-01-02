import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startApp } from "../scripts/demo.js";
import { judge } from "../public/match.js";

let app;
before(async () => { app = await startApp({ port: 8797, mockPort: 8798, pageSize: 5 }); });
after(() => app?.stop());

function browser() {
  const jar = new Map();
  const go = async (method, path, body, origin = app.url) => {
    const res = await fetch(new URL(path, app.url), {
      method, redirect: "manual",
      headers: { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), ...(method !== "GET" && { Origin: origin, "Content-Type": "application/json" }) },
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    });
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(";")[0].split("="); v ? jar.set(k, v) : jar.delete(k); }
    return res;
  };
  const api = async (method, path, body) => { const r = await go(method, `/api/${path}`, body); return { status: r.status, ...(await r.json()) }; };
  return {
    go, api,
    signup: (email) => api("POST", "signup", { email, password: "lang genoeg wachtwoord", name: "Test" }),
    startOauth: async () => {
      const token = new URL((await go("GET", "/auth/discogs")).headers.get("location")).searchParams.get("oauth_token");
      return `/auth/discogs/callback?oauth_token=${token}&oauth_verifier=ok`;
    },
    sync: async () => { let s = {}, n = 0; do { s = await api("POST", "sync", { run: s.run }); assert.equal(s.status, 200, s.message); n++; } while (!s.done); return n; },
    items: async () => (await api("GET", "items")).items,
  };
}

test("account, lokale collectie, koppelen, synchroniseren en gelijk houden", async () => {
  const b = browser();
  assert.equal((await b.api("GET", "items")).status, 401);
  assert.equal((await b.api("POST", "signup", { email: "a@b.nl", password: "kort" })).status, 400);
  assert.equal((await b.signup("a@b.nl")).status, 201);
  assert.equal((await browser().signup("A@b.nl")).status, 409);
  assert.equal((await b.go("POST", "/api/items", { release_id: 1001 }, "https://kwaad.example")).status, 403);

  // Zonder Discogs: twee platen alleen lokaal, waarvan 1002 ook al op Discogs staat zonder rating.
  assert.equal((await b.api("GET", "search?q=loaded")).results[0].release_id, 1020);
  assert.equal((await b.api("GET", "search?q=8712345100020")).results[0].release_id, 1003);
  for (const [id, rating] of [[1020, 4], [1002, 3]]) {
    const { id: item } = await b.api("POST", "items", { release_id: id });
    assert.equal((await b.api("PUT", `items/${item}/rating`, { rating })).status, 200);
    assert.equal((await b.api("PUT", `items/${item}/rating`, { rating: 6 })).status, 400);
  }
  assert.deepEqual((await b.api("GET", "releases/1020")).videos, [{ id: "abcdefghijk", title: "Demovideo" }]);
  await b.api("PUT", "releases/1020/note", { note: "=1+1" });
  await b.api("POST", "releases/1020/plays");
  assert.equal((await b.api("GET", "plays")).plays[0].release_id, 1020);

  // Een ander kan niet bij deze platen.
  const other = browser();
  await other.signup("c@d.nl");
  const [mine] = await b.items();
  assert.equal((await other.api("DELETE", `items/${mine.id}`)).status, 404);
  assert.deepEqual(await other.items(), []);

  // Koppelen werkt alleen in de browser waar het begon, en maar één keer.
  const cb = await b.startOauth();
  assert.match((await other.go("GET", cb)).headers.get("location"), /melding\/expired/);
  assert.match((await b.go("GET", cb)).headers.get("location"), /#\/$/);
  assert.match((await b.go("GET", cb)).headers.get("location"), /melding\/expired/);
  assert.match((await other.go("GET", await other.startOauth())).headers.get("location"), /melding\/taken/);

  assert.equal(await b.sync(), 4); // 12 platen in 3 pagina's, plus 1 pagina wantlist
  let items = await b.items();
  assert.equal(items.filter((i) => i.on_discogs && i.list === "collection").length, 12);
  assert.equal(items.filter((i) => i.list === "wants").length, 2);
  assert.equal(items.find((i) => i.release_id === 1005).artist, "Air");

  assert.equal((await b.api("POST", "push")).left, 0);
  items = await b.items();
  assert.equal(items.filter((i) => i.release_id === 1002).length, 1);
  assert.equal(items.find((i) => i.release_id === 1002).rating, 3);
  assert.equal(app.mock.state.collection.length, 13);
  assert.equal(app.mock.state.collection.find((c) => c.id === 1020).rating, 4);
  assert.equal(app.mock.state.collection.find((c) => c.id === 1002).rating, 3);

  // Kopen vanaf de wantlist, raten en verwijderen komen op Discogs terecht.
  const { id: bought } = await b.api("POST", "items", { release_id: 1017 });
  assert.deepEqual(app.mock.state.wants, [1010]);
  await b.api("PUT", `items/${bought}/rating`, { rating: 5 });
  assert.equal(app.mock.state.collection.find((c) => c.id === 1017).rating, 5);
  await b.api("DELETE", `items/${bought}`);
  assert.ok(!app.mock.state.collection.some((c) => c.id === 1017));

  // Wijzigingen op Discogs komen hierheen; notitie en draaibeurt blijven.
  app.mock.state.collection.find((c) => c.id === 1001).rating = 1;
  app.mock.state.collection.splice(app.mock.state.collection.findIndex((c) => c.id === 1003), 1);
  await b.sync();
  items = await b.items();
  assert.equal(items.find((i) => i.release_id === 1001).rating, 1);
  assert.ok(!items.some((i) => i.release_id === 1003));
  const kept = items.find((i) => i.release_id === 1020);
  assert.deepEqual([kept.note, kept.plays], ["=1+1", 1]);
  assert.match(await (await b.go("GET", "/api/export")).text(), /"'=1\+1"/);

  // Een storing halverwege gooit niets weg, en een mislukte rating blijft ongewijzigd.
  const before = items.length;
  const run = (await b.api("POST", "sync")).run;
  app.mock.state.rateLimit = true;
  assert.equal((await b.api("POST", "sync", { run })).error, "rate_limit");
  assert.equal((await b.api("PUT", `items/${kept.id}/rating`, { rating: 1 })).status, 429);
  app.mock.state.rateLimit = false;
  assert.equal((await b.items()).length, before);
  assert.equal((await b.items()).find((i) => i.id === kept.id).rating, 4);
  app.mock.state.revoked = true;
  assert.equal((await b.api("POST", "sync", { run })).error, "relink");
  app.mock.state.revoked = false;

  // Inloggen met Discogs opent hetzelfde account.
  const again = browser();
  await again.go("GET", await again.startOauth());
  assert.equal((await again.api("GET", "me")).user.email, "a@b.nl");

  // Account weg, Discogs-collectie blijft.
  await again.api("DELETE", "account");
  assert.equal((await b.api("GET", "me")).user, null);
  assert.equal(app.mock.state.collection.length, 12);
});

test("alleen met Discogs: account ontstaat vanzelf", async () => {
  const b = browser();
  await b.go("GET", await b.startOauth());
  assert.equal((await b.api("GET", "me")).user.discogs, "demo_digger");
  assert.equal((await b.api("DELETE", "discogs")).error, "only_login");
  await b.sync();
  await b.api("POST", "admin/claim", { code: "demo-code" });
  const [me] = (await b.api("GET", "admin/users")).users.filter((u) => u.discogs);
  assert.deepEqual([me.value_min, me.value_median, me.value_max], ["€181.40", "€312.75", "€540.00"]);
  await b.api("DELETE", "account"); // de beheerlink is daarna weer vrij
});

test("inlogpogingen zijn begrensd", async () => {
  const b = browser();
  await b.signup("e@f.nl");
  await b.api("POST", "logout");
  for (let i = 0; i < 9; i++) assert.equal((await b.api("POST", "login", { email: "e@f.nl", password: "fout" })).status, 401);
  assert.equal((await b.api("POST", "login", { email: "e@f.nl", password: "lang genoeg wachtwoord" })).status, 200);
  assert.equal((await b.api("POST", "login", { email: "e@f.nl", password: "fout" })).status, 429);
});

test("zoeken met een foto", async () => {
  const b = browser();
  await b.signup("foto@b.nl");
  assert.equal((await b.api("GET", "me")).user.photo, true);
  assert.equal((await b.api("POST", "identify", { image: "geen foto" })).status, 400);
  const { title, catno } = (await b.api("GET", "search?q=loaded")).results[0];
  const [artist, name] = title.split(" - ");
  const image = "/9j/" + "A".repeat(200);

  app.mock.state.guesses = [{ artist, title: name, catno, barcode: "" }];
  const hit = await b.api("POST", "identify", { image });
  assert.equal(hit.results[0].release_id, 1020);
  assert.equal(new Set(hit.results.map((r) => r.release_id)).size, hit.results.length);
  assert.equal(app.mock.state.vision.messages[0].content[0].source.data, image);

  app.mock.state.guesses = [];
  assert.deepEqual((await b.api("POST", "identify", { image })).results, []);
  app.mock.state.stop = "max_tokens";
  assert.equal((await b.api("POST", "identify", { image })).status, 502);
  delete app.mock.state.stop;
  // Tien per maand; de mislukte van hierboven telt niet mee.
  assert.equal((await b.api("GET", "me")).user.photos_left, 8);
  for (let left = 7; left >= 0; left--) assert.equal((await b.api("POST", "identify", { image })).left, left);
  assert.equal((await b.api("POST", "identify", { image })).status, 429);
  assert.equal((await b.api("GET", "me")).user.photos_left, 0);
  const other = browser();
  await other.signup("foto2@b.nl");
  assert.equal((await other.api("POST", "identify", { image })).left, 9);
});

test("beheer is alleen voor de beheerder", async () => {
  const boss = browser();
  const guest = browser();
  assert.equal((await guest.api("GET", "admin/users")).status, 401);
  await boss.signup("baas@b.nl");
  await guest.signup("gast@b.nl");
  for (const b of [boss, guest]) for (const area of ["users", "events"]) assert.equal((await b.api("GET", `admin/${area}`)).status, 404);
  assert.equal((await boss.api("POST", "admin/claim", { code: "fout" })).status, 403);
  assert.equal((await boss.api("POST", "admin/claim", { code: "demo-code" })).status, 200);
  assert.equal((await guest.api("POST", "admin/claim", { code: "demo-code" })).status, 403);
  assert.equal((await boss.api("GET", "me")).user.admin, true);
  assert.equal((await guest.api("GET", "me")).user.admin, false);
  assert.equal((await guest.api("GET", "admin/users")).status, 404);

  const { id } = await guest.api("POST", "items", { release_id: 1020 });
  await guest.api("PUT", `items/${id}/rating`, { rating: 4 });
  await guest.api("PUT", "releases/1020/note", { note: "geheime notitie" });
  await guest.api("POST", "releases/1020/plays");
  await guest.api("DELETE", `items/${id}`);
  const list = await boss.api("GET", "admin/users");
  assert.ok(!/password|token|notitie/.test(JSON.stringify(list)));
  const u = list.users.find((x) => x.email === "gast@b.nl");
  assert.equal(u.plays, 1);
  assert.ok(u.last_seen);
  const mine = await boss.api("GET", `admin/events?user=${u.id}`);
  assert.deepEqual(mine.events.map((e) => e.type), ["remove", "play", "rate4", "add", "signup"]);
  assert.match(mine.events[1].subject, /Loaded/);
  assert.ok(!JSON.stringify(mine).includes("notitie"));

  // Bladeren geeft elke activiteit precies één keer.
  for (let i = 0; i < 60; i++) await guest.api("POST", "releases/1020/plays");
  const first = await boss.api("GET", `admin/events?user=${u.id}`);
  const rest = await boss.api("GET", `admin/events?user=${u.id}&before=${first.next}`);
  assert.equal(new Set([...first.events, ...rest.events].map((e) => e.id)).size, 65);
  assert.equal(rest.next, null);

  await guest.api("DELETE", "account");
  assert.deepEqual((await boss.api("GET", `admin/events?user=${u.id}`)).events, []);
});

test("winkelcheck: barcode, andere persing en master-nummer", async () => {
  const b = browser();
  await b.signup("winkel@b.nl");
  await b.api("POST", "items", { release_id: 1011 });
  const [mine] = await b.items();
  assert.equal(mine.master_id, 5011);
  const check = async (q) => judge((await b.api("GET", `search?q=${q}`)).results, await b.items(), true)?.title;
  assert.equal(await check("8712345100100"), "Deze heb je al");
  assert.equal(await check("712345678904"), "Je hebt een andere persing");
  assert.equal(await check("0712345678904"), "Je hebt een andere persing"); // met de nul die een scanner ervoor zet
  assert.equal(await check("8712345200022"), "Deze heb je nog niet");
  assert.equal(await check("4006381333931"), undefined); // onbekend op Discogs: geen oordeel
  await b.api("POST", "items", { release_id: 1003 });
  assert.equal(await check("8712345200022"), "Lijkt op een plaat die je hebt");

  // Ook platen die via synchroniseren binnenkomen krijgen het nummer.
  await b.go("GET", await b.startOauth());
  await b.sync();
  assert.ok((await b.items()).filter((i) => i.on_discogs).every((i) => i.master_id > 5000));
  await b.api("DELETE", "account");
});
