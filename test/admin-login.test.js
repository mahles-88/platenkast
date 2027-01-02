import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db.js";
import { hashPassword, checkPassword } from "../src/security.js";
import { adminHash, inventPassword } from "../public/adminhash.js";

const SITE = "https://platenkast.test";
const PASSWORD = "een lang beheerwachtwoord";
const dir = mkdtempSync(join(tmpdir(), "platenkast-beheer-"));
const env = { TOKEN_KEY: Buffer.alloc(32, 7).toString("base64") };
let app;

before(async () => {
  process.env.TURSO_DATABASE_URL = `file:${join(dir, "test.db")}`;
  await import("../scripts/migrate.js");
  app = (await import("../src/index.js")).default;
  env.DB = openDb(process.env.TURSO_DATABASE_URL);
  env.ADMIN_PASSWORD_HASH = await hashPassword(PASSWORD);
});
after(() => { env.DB.client.close(); rmSync(dir, { recursive: true, force: true }); });

let address = 0;
function browser(ip = `10.0.0.${++address}`) {
  const jar = new Map();
  const go = async (method, path, body, { origin = SITE, use = env, from = ip } = {}) => {
    const res = await app.fetch(new Request(`${SITE}/api/${path}`, {
      method,
      headers: { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), "x-real-ip": from, ...(method !== "GET" && { Origin: origin, "Content-Type": "application/json" }) },
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    }), use);
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(";")[0].split("="); v ? jar.set(k, v) : jar.delete(k); }
    return { status: res.status, cookies: res.headers.getSetCookie(), ...(await res.json()) };
  };
  return { jar, go, login: (password = PASSWORD, options) => go("POST", "admin/login", { password }, options) };
}
const clearAttempts = () => env.DB.prepare("DELETE FROM attempts").run();

test("beheer opent met het beheerwachtwoord, zonder account", async () => {
  const b = browser();
  assert.equal((await b.go("GET", "admin/session")).access, null);
  for (const at of ["users", "events", "", "claim"]) assert.equal((await b.go("GET", `admin/${at}`)).status, 401);
  const r = await b.login();
  assert.equal(r.status, 200);
  assert.equal(r.cookies.length, 2);
  for (const c of r.cookies) assert.match(c, /; Path=\/api\/admin; HttpOnly; SameSite=Strict; Max-Age=\d+; Secure$/);
  assert.match(r.cookies[0], /^beheer=[0-9a-f]{64};.*Max-Age=28800;/);
  const session = await b.go("GET", "admin/session");
  assert.equal(session.access, "password");
  assert.ok(Math.abs(session.until - Date.now() - 8 * 36e5) < 60_000);
  for (const at of ["users", "events"]) assert.equal((await b.go("GET", `admin/${at}`)).status, 200);
  // In de database staan geen bruikbare cookies.
  const { results } = await env.DB.prepare("SELECT id FROM admin_tokens").all();
  assert.ok(results.every(({ id }) => ![...b.jar.values()].includes(id)));
});

test("de beheersessie en de gewone sessie staan los van elkaar", async () => {
  const b = browser();
  await b.login();
  assert.equal((await b.go("GET", "me")).user, null);
  assert.equal((await b.go("GET", "items")).status, 401);
  assert.equal((await b.go("POST", "admin/claim", { code: "x" })).status, 404);

  await b.go("POST", "signup", { email: "a@b.nl", password: PASSWORD, name: "A" });
  await b.go("POST", "admin/logout");
  assert.equal((await b.go("GET", "me")).user.name, "A");
  assert.equal((await b.go("GET", "admin/users")).status, 401);

  await b.login();
  await b.go("POST", "logout");
  assert.equal((await b.go("GET", "me")).user, null);
  assert.equal((await b.go("GET", "admin/users")).status, 200);
});

test("de oude toegang is weg: een account met is_admin of de oude code opent niets", async () => {
  const b = browser();
  const use = { ...env, ADMIN_CODE_HASH: createHash("sha256").update("oude-code").digest("hex") };
  await b.go("POST", "signup", { email: "oud@b.nl", password: PASSWORD, name: "Oud" });
  assert.equal((await b.go("POST", "admin/claim", { code: "oude-code" }, { use })).status, 401);
  assert.equal((await env.DB.prepare("SELECT is_admin FROM users WHERE email = 'oud@b.nl'").first()).is_admin, 0);
  await env.DB.prepare("UPDATE users SET is_admin = 1 WHERE email = 'oud@b.nl'").run();
  for (const at of ["users", "events", "logins", ""]) assert.equal((await b.go("GET", `admin/${at}`, null, { use })).status, 401);
  assert.deepEqual((({ access, until }) => ({ access, until }))(await b.go("GET", "admin/session", null, { use })), { access: null, until: null });
  assert.ok(!("admin" in (await b.go("GET", "me")).user));
  // Hetzelfde account komt er met het beheerwachtwoord wel in, ook daar doet de oude code niets.
  await b.login();
  assert.equal((await b.go("GET", "admin/users")).status, 200);
  assert.equal((await b.go("POST", "admin/claim", { code: "oude-code" }, { use })).status, 404);
});

test("cookies van een ander soort openen beheer niet", async () => {
  const b = browser();
  await b.login();
  const own = b.jar.get("beheer"), device = b.jar.get("beheer_toestel");
  await b.go("POST", "signup", { email: "c@d.nl", password: PASSWORD, name: "C" });
  for (const token of [device, b.jar.get("sid"), "", "x", own.slice(1)]) {
    const thief = browser();
    thief.jar.set("beheer", token);
    assert.equal((await thief.go("GET", "admin/users")).status, 401);
  }
  const other = browser();
  other.jar.set("sid", own);
  assert.equal((await other.go("GET", "me")).user, null);
  // Na uitloggen is het cookie ook voor een kopie waardeloos.
  await b.go("POST", "admin/logout");
  b.jar.delete("sid");
  b.jar.set("beheer", own);
  assert.equal((await b.go("GET", "admin/users")).status, 401);
});

test("sessies verlopen, en een nieuw wachtwoord sluit alles af", async () => {
  const b = browser();
  await b.login();
  const next = { ...env, ADMIN_PASSWORD_HASH: await hashPassword("een heel ander wachtwoord") };
  assert.equal((await b.go("GET", "admin/users", null, { use: next })).status, 401);
  assert.equal((await b.login(PASSWORD, { use: next })).status, 401);
  assert.equal((await b.go("GET", "admin/users", null, { use: { ...env, ADMIN_PASSWORD_HASH: undefined } })).status, 401);
  assert.equal((await b.go("GET", "admin/users")).status, 200);
  await env.DB.prepare("UPDATE admin_tokens SET expires_at = ?").bind(Date.now() - 1).run();
  assert.equal((await b.go("GET", "admin/users")).status, 401);
});

test("elke mislukte poging krijgt hetzelfde antwoord, en zonder goede hash is beheer dicht", async () => {
  await clearAttempts();
  const weak = env.ADMIN_PASSWORD_HASH.replace("600000", "100000");
  const answers = [];
  for (const password of ["fout", "", null, { length: 1 }, [PASSWORD], "x".repeat(5000), ` ${PASSWORD}`]) answers.push(await browser().login(password));
  const errors = console.error;
  console.error = () => {};
  for (const hash of [undefined, "", "onzin", "$$", weak]) for (const password of [PASSWORD, ""]) answers.push(await browser().login(password, { use: { ...env, ADMIN_PASSWORD_HASH: hash } }));
  console.error = errors;
  for (const a of answers) assert.deepEqual(a, { status: 401, cookies: [], error: "admin_login", message: "Inloggen lukt niet. Controleer het wachtwoord." });
});

test("andere sites kunnen niet in- of uitloggen bij beheer", async () => {
  const b = browser();
  await b.login();
  for (const at of ["login", "logout"]) assert.equal((await b.go("POST", `admin/${at}`, { password: PASSWORD }, { origin: "https://elders.test" })).status, 403);
  assert.equal((await b.go("GET", "admin/users")).status, 200);
});

test("pogingen zijn begrensd per adres en in totaal, maar een bekend toestel komt er altijd in", async () => {
  await clearAttempts();
  const owner = browser();
  await owner.login();
  const guess = browser("2001:db8:1:2::1");
  for (let i = 0; i < 10; i++) assert.equal((await guess.login("fout")).status, 401);
  // Ook met het goede wachtwoord, en vanaf een ander adres in hetzelfde IPv6-blok.
  assert.equal((await guess.login()).status, 429);
  assert.equal((await guess.login("fout", { from: "2001:db8:1:2:ffff::9" })).status, 429);
  // Geblokkeerde pogingen tellen niet mee in het totaal.
  assert.equal((await env.DB.prepare("SELECT count FROM attempts WHERE key = 'beheer:totaal'").first()).count, 11);

  await env.DB.prepare("UPDATE attempts SET count = 50 WHERE key = 'beheer:totaal'").run();
  assert.equal((await browser().login()).status, 429);
  await owner.go("POST", "admin/logout");
  assert.equal((await owner.login()).status, 200);
  // Een verzonnen toestel helpt niet, en een bekend toestel mag ook niet eindeloos raden.
  const fake = browser();
  fake.jar.set("beheer_toestel", "a".repeat(64));
  assert.equal((await fake.login()).status, 429);
  for (let i = 0; i < 9; i++) assert.equal((await owner.login("fout")).status, 401);
  assert.equal((await owner.login()).status, 429);
  // De blokkade gaat vanzelf voorbij.
  await env.DB.prepare("UPDATE attempts SET reset_at = ?").bind(Date.now() - 1).run();
  assert.equal((await browser().login()).status, 200);
});

test("beheer toont wanneer er is ingelogd, zonder IP-adres en hooguit 90 dagen", async () => {
  await clearAttempts();
  await env.DB.prepare("DELETE FROM admin_logins").run();
  await env.DB.prepare("INSERT INTO admin_logins (created_at) VALUES (?)").bind(Date.now() - 91 * 864e5).run();
  const b = browser();
  assert.equal((await b.go("GET", "admin/logins")).status, 401);
  await b.login("fout");
  const start = Date.now();
  await b.login();
  await b.go("POST", "admin/logout");
  await b.login();
  const { logins } = await b.go("GET", "admin/logins");
  assert.equal(logins.length, 2); // mislukte en te oude logins staan er niet bij
  assert.ok(logins[0] >= logins[1] && logins[1] >= start);
  const { results } = await env.DB.prepare("SELECT * FROM admin_logins").all();
  assert.deepEqual(results.map((r) => Object.keys(r)), [["id", "created_at"], ["id", "created_at"]]);

  await b.go("POST", "admin/logout");
  await b.go("POST", "signup", { email: "l@m.nl", password: PASSWORD, name: "L" });
  assert.equal((await b.go("GET", "admin/logins")).status, 401);
});

test("de hash uit de browser past bij de controle op de server", async () => {
  const password = inventPassword();
  assert.match(password, /^([0-9a-z]{5}-){4}[0-9a-z]{5}$/);
  const hash = await adminHash(password);
  assert.ok(await checkPassword(password, hash));
  assert.ok(!hash.includes(password));
  assert.equal((await browser().login(password, { use: { ...env, ADMIN_PASSWORD_HASH: `${hash}\n` } })).status, 200);
});
