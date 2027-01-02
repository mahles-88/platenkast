import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

test("migraties zijn veilig om live te zetten", () => {
  const files = readdirSync("migrations").sort();
  const numbers = files.map((f) => f.match(/^(\d{4})_[a-z_]+\.sql$/)?.[1]);
  assert.ok(numbers.every(Boolean), "elke migratie heet 0001_naam.sql");
  assert.equal(new Set(numbers).size, files.length, "twee migraties hebben hetzelfde nummer");
  for (const f of files) {
    const sql = readFileSync(`migrations/${f}`, "utf8").replace(/--.*$/gm, "");
    assert.doesNotMatch(sql, /\b(DROP|RENAME|TRUNCATE)\b|\bDELETE\s+FROM\b/i, `${f} verwijdert of hernoemt iets; de vorige versie moet blijven werken`);
  }
});
