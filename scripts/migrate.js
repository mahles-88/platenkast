// Voert nieuwe bestanden uit migrations/ één keer uit, op volgorde.
import { readdirSync, readFileSync } from "node:fs";
import { openDb } from "../src/db.js";

// Alleen de echte site en de testomgeving hebben een database.
const hasDb = process.env.VERCEL_ENV === "production" || process.env.VERCEL_GIT_COMMIT_REF === "testing";
const url = process.env.TURSO_DATABASE_URL;
if (process.argv.includes("--deploy") && !hasDb) {
  console.log("Geen productie of testomgeving: migraties overgeslagen.");
} else if (!url) {
  console.warn("TURSO_DATABASE_URL ontbreekt: migraties overgeslagen.");
} else {
  const { client } = openDb(url, process.env.TURSO_AUTH_TOKEN);
  const dir = new URL("../migrations/", import.meta.url);
  await client.execute("CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY)");
  const done = new Set((await client.execute("SELECT name FROM migrations")).rows.map((r) => r.name));
  for (const name of readdirSync(dir).sort()) {
    if (done.has(name)) continue;
    const sql = readFileSync(new URL(name, dir), "utf8").replace(/--.*$/gm, "");
    const statements = sql.split(";").map((s) => s.trim()).filter(Boolean);
    await client.batch([...statements, { sql: "INSERT INTO migrations VALUES (?)", args: [name] }], "write");
    console.log("Uitgevoerd:", name);
  }
  client.close();
}
