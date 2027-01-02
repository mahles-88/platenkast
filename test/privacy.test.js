import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import app from "../src/index.js";
import { openDb } from "../src/db.js";
import { clientFor } from "../src/discogs.js";

test("tellers met IP- en e-mailadres verdwijnen", async () => {
  const dir = mkdtempSync(join(tmpdir(), "privacy-"));
  const DB = openDb(`file:${join(dir, "t.db")}`);
  try {
    for (const f of readdirSync("migrations").sort()) await DB.client.executeMultiple(readFileSync(`migrations/${f}`, "utf8"));
    const env = { DB, CRON_SECRET: "x", DISCOGS_KEY: "k", DISCOGS_SECRET: "s" };
    const call = (method, path, body, headers = {}) =>
      app.fetch(new Request(`https://x.nl/api/${path}`, { method, headers: { Origin: "https://x.nl", "x-real-ip": "203.0.113.9", ...headers }, body: body && JSON.stringify(body) }), env);
    const keys = async () => (await DB.prepare("SELECT key FROM attempts ORDER BY key").all()).results.map((r) => r.key);
    const put = (key, reset) => DB.prepare("INSERT INTO attempts VALUES (?, 3, ?)").bind(key, reset).run();
    const later = Date.now() + 864e5;
    const password = "lang genoeg wachtwoord";

    // Verlopen tellers gaan weg, lopende blijven: de limiet zelf verandert niet.
    await put("login:198.51.100.7:oud@b.nl", 1);
    await put("login:198.51.100.7", later);
    assert.equal((await call("GET", "cron", null, { Authorization: "Bearer x" })).status, 200);
    assert.deepEqual(await keys(), ["login:198.51.100.7"]);
    await put("oauth:198.51.100.8", 1);
    const made = await call("POST", "signup", { email: "a@b.nl", password });
    assert.equal(made.status, 201);
    assert.deepEqual(await keys(), ["login:198.51.100.7", "signup:203.0.113.9"]);

    // Account weg: alles met dit nummer of e-mailadres ook, maar niets van een ander.
    const Cookie = made.headers.getSetCookie()[0].split(";")[0];
    const { id } = await DB.prepare("SELECT id FROM users").first();
    await call("POST", "login", { email: "a@b.nl", password: "fout wachtwoord" });
    await call("POST", "login", { email: "aa@b.nl", password: "fout wachtwoord" });
    await put(`photo:${id}:2027-01`, later);
    await put(`claude:${id}:2027-01`, later);
    await put(`admin:${id}`, later);
    await put("photo:ander:2027-01", later);
    assert.equal((await call("DELETE", "account", {}, { Cookie })).status, 200);
    assert.deepEqual(await keys(), ["login:198.51.100.7", "login:203.0.113.9", "login:203.0.113.9:aa@b.nl", "photo:ander:2027-01", "signup:203.0.113.9"]);
  } finally {
    DB.client.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("het logboek noemt geen Discogs-gebruikersnaam", async (t) => {
  const server = createServer((_, res) => { res.writeHead(500); res.end(); });
  await new Promise((ok) => server.listen(0, ok));
  const lines = [];
  t.mock.method(console, "error", (...args) => lines.push(args.join(" ")));
  try {
    const api = clientFor({ DISCOGS_API: `http://127.0.0.1:${server.address().port}`, DISCOGS_KEY: "k", DISCOGS_SECRET: "s" }, null, "geheime naam");
    await assert.rejects(api.value());
    await assert.rejects(api.addToWants(5));
    assert.deepEqual(lines, ["discogs GET /users/-/collection/value 500", "discogs PUT /users/-/wants/5 500"]);
  } finally {
    server.close();
  }
});
