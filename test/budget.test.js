import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db.js";
import { identify, photosLeft } from "../src/identify.js";
import { photoSection, shelfPhotosLeft } from "../src/recognize.js";
import { BUDGET, month } from "../src/usage.js";

test("Claude kost per gebruiker nooit meer dan het budget van een maand", async () => {
  const dir = mkdtempSync(join(tmpdir(), "budget-"));
  const DB = openDb(`file:${join(dir, "t.db")}`);
  for (const f of readdirSync("migrations").sort()) await DB.client.executeMultiple(readFileSync(`migrations/${f}`, "utf8"));
  // Elke foto kost het allerduurste: de grootste foto en het langste antwoord.
  let status = 200, hang = false, dollars = 0, calls = 0;
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const c of req) text += c;
    if (req.method !== "POST") return res.end("{}");
    const body = JSON.parse(text);
    calls++;
    assert.equal(body.fallbacks, undefined); // een tweede model zou buiten het budget vallen
    if (hang) return res.destroy();
    res.writeHead(status, { "Content-Type": "application/json" });
    if (status !== 200) return res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "x" } }));
    dollars += (6000 * 4 + body.max_tokens * 20) / 1e6;
    res.end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: body.model, stop_reason: "end_turn", usage: { input_tokens: 6000, output_tokens: body.max_tokens }, content: [{ type: "text", text: '{"guesses":[],"records":[]}' }] }));
  });
  await new Promise((ok) => server.listen(0, ok));
  const at = `http://127.0.0.1:${server.address().port}`;
  const env = { DB, ANTHROPIC_API_KEY: "x", ANTHROPIC_BASE_URL: at, DISCOGS_API: at, DISCOGS_KEY: "k", DISCOGS_SECRET: "s" };
  const body = { image: `/9j/${"A".repeat(200)}` };
  const shelf = (id) => photoSection(env, { id }, `v-${id}`, body);
  const search = (id) => identify(env, { id }, body);
  const spent = async (id) => (await DB.prepare("SELECT count FROM attempts WHERE key = ?").bind(`claude:${id}:${month()}`).first())?.count ?? 0;
  try {
    for (const id of ["a", "b", "c"]) {
      await DB.prepare("INSERT INTO users (id, name, created_at) VALUES (?, 'U', 1)").bind(id).run();
      await DB.prepare("INSERT INTO sections VALUES (?, ?, '', 0)").bind(`v-${id}`, id).run();
    }
    // Veel foto's tegelijk, door elkaar: samen nooit boven het budget.
    const done = await Promise.allSettled([...Array(12)].flatMap(() => [shelf("a"), search("a")]));
    assert.ok(done.some((d) => d.status === "fulfilled"));
    for (const d of done) if (d.reason) assert.equal(d.reason.status, 429);
    assert.ok(dollars <= BUDGET / 1e4, `${dollars} dollar uitgegeven`);
    assert.ok((await spent("a")) <= BUDGET);
    const before = calls;
    await assert.rejects(shelf("a"), { status: 429 });
    assert.equal(calls, before);
    assert.equal(await shelfPhotosLeft(env, { id: "a" }), 0);

    // Een ander heeft een eigen budget. Een foutmelding van Claude kost niets en wordt niet herhaald.
    assert.ok((await photosLeft(env, { id: "b" })) > 0);
    status = 500;
    const from = calls;
    await assert.rejects(search("b"), { status: 502 });
    assert.deepEqual([await spent("b"), calls - from], [0, 1]);
    // Valt de verbinding weg, dan kan het geld gekost hebben en telt het mee.
    hang = true;
    await assert.rejects(search("c"), { status: 502 });
    assert.ok((await spent("c")) > 0);
  } finally {
    server.close();
    DB.client.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
