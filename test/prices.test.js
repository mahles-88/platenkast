import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/db.js";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { dailyPrices, listPrices, record, refreshPrices } from "../src/prices.js";

test("prijsverloop over 30 dagen en een jaar", async () => {
  const dir = mkdtempSync(join(tmpdir(), "prijzen-"));
  const DB = openDb(`file:${join(dir, "t.db")}`);
  for (const f of readdirSync("migrations").sort()) await DB.client.executeMultiple(readFileSync(`migrations/${f}`, "utf8"));
  let status = 200;
  const server = createServer((_, res) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify({ lowest_price: 22, num_for_sale: 3 })); });
  await new Promise((ok) => server.listen(0, ok));
  const env = { DB, CRON_SECRET: "x", DISCOGS_KEY: "k", DISCOGS_SECRET: "s", DISCOGS_API: `http://127.0.0.1:${server.address().port}` };
  const user = { id: "u" };
  const day = (n) => new Date(Date.now() - n * 864e5).toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
  const put = (id, n, price) => DB.prepare("INSERT INTO prices VALUES (?, ?, ?, 1)").bind(id, day(n), price).run();
  const get = async () => Object.fromEntries((await (await listPrices(env, user)).json()).prices.map((p) => [p.release_id, p]));
  try {
    await DB.prepare("INSERT INTO users (id, name, created_at) VALUES ('u', 'U', 1)").run();
    for (let i = 1; i <= 12; i++) await DB.prepare("INSERT INTO items (id, user_id, list, release_id, artist, title, added_at) VALUES (?, 'u', 'wants', ?, 'A', 'T', 1)").bind(`i${i}`, i).run();
    await put(1, 370, 11); await put(1, 33, 25); await put(1, 29, 99); // 29 dagen is te kort geleden
    await put(2, 60, 5); // te oud voor een maand, te jong voor een jaar
    await put(77, 1, 5); // staat op geen enkele wantlist
    await put(3, 500, 5); // te oud om te bewaren

    await record(env, 78, { lowest_price: 1, num_for_sale: 1 });
    assert.equal((await DB.prepare("SELECT COUNT(*) AS n FROM prices WHERE release_id = 78").first()).n, 0);
    assert.equal((await (await refreshPrices(env, user)).json()).done, false);
    assert.equal((await (await refreshPrices(env, user)).json()).done, true);
    const p = await get();
    assert.equal(Object.keys(p).length, 12);
    assert.deepEqual([p[1].lowest, p[1].month, p[1].year], [22, 25, 11]);
    assert.deepEqual([p[2].month, p[2].year], [null, null]);

    const cron = (auth) => dailyPrices(env, new Request("http://x/api/cron", { headers: { Authorization: auth } }));
    await assert.rejects(cron("Bearer fout"), { status: 404 });
    await assert.rejects(dailyPrices({ ...env, CRON_SECRET: undefined }, new Request("http://x", { headers: { Authorization: "Bearer undefined" } })), { status: 404 });
    assert.equal((await (await cron("Bearer x")).json()).measured, 0);
    assert.equal((await DB.prepare("SELECT COUNT(*) AS n FROM prices WHERE release_id = 77 OR day < ?").bind(day(430)).first()).n, 0);

    // Een storing of limiet bij Discogs bewaart niets en gooit niets weg.
    await DB.prepare("DELETE FROM prices WHERE day = ?").bind(day(0)).run();
    status = 429;
    assert.equal((await (await cron("Bearer x")).json()).measured, 0);
    status = 404;
    assert.equal((await (await cron("Bearer x")).json()).measured, 12);
    assert.equal((await get())[1].lowest, null);
  } finally {
    server.close();
    DB.client.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("alle rondes van een dag samen meten elke wantlist één keer", async () => {
  // Gratis mag elke taak één keer per dag, op een willekeurig moment binnen het uur. Twee uur ertussen
  // houdt twee rondes nooit binnen dezelfde minuut van Discogs, en alles valt op dezelfde Nederlandse dag.
  const crons = JSON.parse(readFileSync("vercel.json", "utf8")).crons.filter((c) => c.path === "/api/cron");
  const hours = crons.map((c) => Number(c.schedule.match(/^\d+ (\d+) \* \* \*$/)[1]));
  hours.slice(1).forEach((h, i) => assert.ok(h - hours[i] >= 2, `rondes om ${hours[i]} en ${h} uur zitten te dicht op elkaar`));
  assert.ok(hours[0] >= 0 && hours.at(-1) < 22);

  const dir = mkdtempSync(join(tmpdir(), "rondes-"));
  const DB = openDb(`file:${join(dir, "t.db")}`);
  for (const f of readdirSync("migrations").sort()) await DB.client.executeMultiple(readFileSync(`migrations/${f}`, "utf8"));
  const asked = [];
  const server = createServer((req, res) => { asked.push(req.url); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ lowest_price: 9, num_for_sale: 1 })); });
  await new Promise((ok) => server.listen(0, ok));
  const env = { DB, CRON_SECRET: "x", DISCOGS_KEY: "k", DISCOGS_SECRET: "s", DISCOGS_API: `http://127.0.0.1:${server.address().port}` };
  try {
    await DB.prepare("INSERT INTO users (id, name, created_at) VALUES ('u', 'U', 1)").run();
    await DB.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 301)
      INSERT INTO items (id, user_id, list, release_id, artist, title, added_at) SELECT 'i' || i, 'u', 'wants', i, 'A', 'T', 1 FROM n`).run();
    const measured = [];
    for (const _ of crons) measured.push((await (await dailyPrices(env, new Request("http://x/api/cron", { headers: { Authorization: "Bearer x" } }))).json()).measured);
    assert.deepEqual(measured, [50, 50, 50, 50, 50, 50, 1, 0]);
    assert.equal(new Set(asked).size, 301);
    assert.equal(asked.length, 301);
  } finally {
    server.close();
    DB.client.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
