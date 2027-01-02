import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { openDb } from "../src/db.js";
import { checkAlerts, removeAlert, seeAlert, setAlert } from "../src/alerts.js";
import { dailyPrices, refreshPrices } from "../src/prices.js";
import { listItems, removeItem } from "../src/library.js";

async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "alarm-"));
  const DB = openDb(`file:${join(dir, "t.db")}`);
  for (const f of readdirSync("migrations").sort()) await DB.client.executeMultiple(readFileSync(`migrations/${f}`, "utf8"));
  const shop = { status: 200, price: 30, asked: [] };
  const server = createServer((req, res) => {
    shop.asked.push(Number(/releases\/(\d+)/.exec(req.url)[1]));
    res.writeHead(shop.status, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ lowest_price: shop.price, num_for_sale: shop.price === null ? 0 : 3 }));
  });
  await new Promise((ok) => server.listen(0, ok));
  t.after(() => { server.close(); DB.client.close(); rmSync(dir, { recursive: true, force: true }); });
  const env = { DB, CRON_SECRET: "x", DISCOGS_KEY: "k", DISCOGS_SECRET: "s", DISCOGS_API: `http://127.0.0.1:${server.address().port}` };
  const user = { id: "u" };
  for (const id of ["u", "v"]) await DB.prepare("INSERT INTO users (id, name, created_at) VALUES (?, 'U', 1)").bind(id).run();
  const want = (id, who = "u") => DB.prepare("INSERT INTO items (id, user_id, list, release_id, artist, title, added_at) VALUES (?, ?, 'wants', ?, 'A', 'T', 1)").bind(`${who}${id}`, who, id).run();
  // Doet alsof de laatste meting lang geleden was.
  const later = async () => { await DB.prepare("UPDATE alerts SET checked_at = 1").run(); await DB.prepare("UPDATE prices SET day = date(day, '-1 day')").run(); };
  const check = async (who = user) => (await (await checkAlerts(env, who)).json()).alerts;
  const cron = async () => (await (await dailyPrices(env, new Request("http://x/api/cron", { headers: { Authorization: "Bearer x" } }))).json()).measured;
  return { env, DB, shop, user, want, later, check, cron };
}

test("een alarm meldt één keer, en pas weer na een hogere prijs, uitverkocht of een nieuwe grens", async (t) => {
  const { env, shop, user, want, later, check, cron } = await setup(t);
  await want(1);
  await setAlert(env, user, "1", { max: 20 });
  assert.deepEqual(await check(), []);
  assert.equal((await listItems(env, user))[0].alert, 20);

  shop.price = 20; // precies de grens telt mee
  await later();
  assert.equal(await cron(), 1);
  assert.deepEqual(await check(), [{ release_id: 1, max: 20, price: 20 }]);
  await seeAlert(env, user, "1");
  assert.deepEqual(await check(), []);

  // Dagen later nog steeds goedkoop, of zelfs goedkoper: geen nieuwe melding. Dezelfde grens opslaan ook niet.
  for (const price of [20, 12]) { shop.price = price; await later(); await cron(); assert.deepEqual(await check(), []); }
  await setAlert(env, user, "1", { max: 20 });
  assert.deepEqual(await check(), []);
  // Uitverkocht en daarna weer te koop is een ander exemplaar: opnieuw melden, ook weer één keer.
  shop.price = null;
  await later(); await cron();
  assert.deepEqual(await check(), []);
  shop.price = 12;
  await later(); await cron();
  assert.equal((await check())[0].price, 12);
  await seeAlert(env, user, "1");
  await later(); await cron();
  assert.deepEqual(await check(), []);

  shop.price = 20.01;
  await later(); await cron();
  shop.price = 19;
  await later(); await cron();
  assert.equal((await check())[0].price, 19);
  await seeAlert(env, user, "1");

  await setAlert(env, user, "1", { max: 19.5 });
  assert.deepEqual(await check(), [{ release_id: 1, max: 19.5, price: 19 }]);
  await removeAlert(env, user, "1");
  assert.deepEqual(await check(), []);
});

test("een melding toont alleen een verse prijs", async (t) => {
  const { env, shop, user, want, later, check } = await setup(t);
  await want(1);
  shop.price = 10;
  await setAlert(env, user, "1", { max: 15 });
  assert.equal((await check())[0].price, 10);
  const calls = shop.asked.length;
  await check();
  assert.equal(shop.asked.length, calls, "binnen tien minuten geen nieuw verzoek");

  await later();
  shop.price = 11;
  assert.equal((await check())[0].price, 11);
  for (const status of [429, 500]) {
    await later();
    shop.status = status;
    assert.deepEqual(await check(), [{ release_id: 1, max: 15, price: null }]);
  }
  // Uitverkocht of duurder geworden: de melding vervalt.
  shop.status = 200;
  shop.price = null;
  assert.deepEqual(await check(), []);
  await later();
  shop.price = 14;
  assert.equal((await check())[0].price, 14);
  await later();
  shop.price = 16;
  assert.deepEqual(await check(), []);

  // Een storing bij het instellen: het alarm staat aan en meldt zich zodra Discogs weer antwoordt.
  shop.status = 500;
  await setAlert(env, user, "1", { max: 17 });
  assert.deepEqual(await check(), []);
  shop.status = 200;
  assert.equal((await check())[0].price, 16);
});

test("alarmen zijn van één gebruiker en horen bij de wantlist", async (t) => {
  const { env, DB, shop, user, want, check, later, cron } = await setup(t);
  const other = { id: "v" };
  await want(1); await want(1, "v");
  for (const max of [0, -1, NaN, "20", 1e9, undefined, null]) await assert.rejects(setAlert(env, user, "1", { max }), { status: 400 });
  await assert.rejects(setAlert(env, user, "2", { max: 5 }), { status: 404 });
  shop.price = 10;
  await setAlert(env, user, "1", { max: 15 });
  await setAlert(env, other, "1", { max: 12 });
  await seeAlert(env, other, "1");
  assert.equal((await check()).length, 1);
  assert.equal((await check(other)).length, 0);

  await removeItem(env, user, "u1");
  const left = async () => (await DB.prepare("SELECT user_id FROM alerts").all()).results.map((r) => r.user_id);
  assert.deepEqual(await left(), ["v"]);
  await DB.prepare("DELETE FROM items").run();
  await later(); await cron();
  assert.deepEqual(await left(), []);
});

test("platen met een alarm gaan voor, zonder de rest te verdringen", async (t) => {
  const { env, DB, shop, user, want, cron } = await setup(t);
  for (let i = 1; i <= 70; i++) await want(i);
  for (let i = 21; i <= 70; i++) await DB.prepare("INSERT INTO alerts (user_id, release_id, max_price) VALUES ('u', ?, 5)").bind(i).run();
  await refreshPrices(env, user);
  assert.equal(shop.asked.length, 8);
  assert.ok(shop.asked.every((id) => id > 20));
  await DB.prepare("DELETE FROM prices").run();
  // De platen zonder alarm zijn het langst niet gemeten.
  for (let i = 21; i <= 70; i++) await DB.prepare("INSERT INTO prices VALUES (?, '2026-12-01', 9, 1)").bind(i).run();
  await DB.prepare("UPDATE prices SET day = strftime('%Y-%m-%d', 'now', '-3 days')").run();
  shop.asked = [];
  assert.equal(await cron(), 50);
  assert.ok(shop.asked.slice(0, 40).every((id) => id > 20));
  assert.ok(shop.asked.slice(40).every((id) => id <= 20));
});
