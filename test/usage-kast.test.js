import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db.js";
import { photoCabinet, photoSection } from "../src/recognize.js";

test("foto's van de kast en van een vak tellen mee in het verbruik van Claude", async () => {
  const dir = mkdtempSync(join(tmpdir(), "verbruik-"));
  const DB = openDb(`file:${join(dir, "t.db")}`);
  for (const f of readdirSync("migrations").sort()) await DB.client.executeMultiple(readFileSync(`migrations/${f}`, "utf8"));
  let stop = "end_turn";
  const server = createServer((req, res) => {
    req.resume();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "claude-opus-5-6", stop_reason: stop, usage: { input_tokens: 2000, output_tokens: 300 }, content: [{ type: "text", text: '{"rows":[2],"records":[]}' }] }));
  });
  await new Promise((ok) => server.listen(0, ok));
  const at = `http://127.0.0.1:${server.address().port}`;
  const env = { DB, ANTHROPIC_API_KEY: "x", ANTHROPIC_BASE_URL: at, DISCOGS_API: at, DISCOGS_KEY: "k", DISCOGS_SECRET: "s" };
  const scan = (read = photoCabinet, ...at) => read(env, { id: "u" }, ...at, { image: `/9j/${"A".repeat(200)}` });
  const used = () => DB.prepare("SELECT model, calls, input_tokens AS i, output_tokens AS o FROM claude_usage").all().then((r) => r.results.map((x) => ({ ...x })));
  try {
    await DB.prepare("INSERT INTO users (id, name, created_at) VALUES ('u', 'U', 1)").run();
    await DB.prepare("INSERT INTO sections VALUES ('v', 'u', '', 0)").run();
    await scan();
    await scan(photoSection, "v");
    stop = "max_tokens";
    await assert.rejects(scan(photoSection, "v"), { status: 502 });
    assert.deepEqual(await used(), [{ model: "claude-opus-5-6", calls: 3, i: 6000, o: 900 }]);
  } finally {
    server.close();
    DB.client.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
