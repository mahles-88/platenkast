import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { judge, normal, relation } from "../public/match.js";

const own = (x) => ({ list: "collection", release_id: 1, master_id: 10, artist: "Sigur Rós", title: "( )", ...x });
const hit = (x) => ({ release_id: 2, master_id: 10, title: "Sigur Rós - ( )", ...x });

test("namen vergelijken zonder accenten, leestekens en nummering", () => {
  assert.equal(normal("The Beatles"), normal("Beatles"));
  assert.equal(normal("Air (4) - Moon Safari"), normal("Air* - Moon Safari"));
  assert.equal(normal("Björk & Trio - It’s Oh So Quiet"), normal("Bjork And Trio - Its Oh So Quiet"));
  assert.notEqual(normal("Alien"), normal("Alien (Remixes)"));
  assert.notEqual(normal("Kraftwerk - Kraftwerk 2"), normal("Kraftwerk - Kraftwerk"));
  assert.notEqual(normal("坂本龍一"), "");
});

test("het master-nummer gaat voor de naam", () => {
  assert.equal(relation(hit({ release_id: 1 }), own()), "same");
  assert.equal(relation(hit({ title: "Heel anders" }), own()), "pressing");
  assert.equal(relation(hit({ master_id: null }), own()), "alike");
  // Twee albums met dezelfde naam, zoals Weezer: geen match.
  assert.equal(relation(hit({ master_id: 11 }), own()), null);
  assert.equal(relation(hit({ master_id: null, title: "Sigur Rós - Ágætis Byrjun" }), own()), null);
});

test("oordeel na een barcode", () => {
  const say = (results, items) => judge(results, items, true);
  assert.equal(say([], [own()]), null);
  assert.equal(say([hit()], []).tone, "no");
  assert.equal(say([hit()], [own({ list: "wants", release_id: 2 })]).title, "Staat op je wantlist");
  assert.equal(say([hit()], [own({ list: "wants" })]).title, "Andere persing op je wantlist");
  // Je hebt een latere persing en zoekt precies deze.
  const both = say([hit()], [own(), own({ list: "wants", release_id: 2 })]);
  assert.match(`${both.title}. ${both.text}`, /^Staat op je wantlist\. Je hebt al een andere persing/);
  const shared = say([hit({ release_id: 1 }), hit()], [own()]);
  assert.match(`${shared.title}. ${shared.text}`, /^Deze heb je al\. Deze barcode staat op 2 persingen/);
});

test("oordeel na zoeken op tekst", () => {
  const say = (results, items) => judge(results, items, false);
  assert.equal(say([hit(), hit({ release_id: 3 })], [own()]).title, "Dit album heb je al");
  const other = hit({ release_id: 4, master_id: 20, title: "Sigur Rós - Takk" });
  assert.equal(say([hit(), other], [own()]).title, "Gevonden in je kast: 1 plaat");
  assert.equal(say([other], [own()]).title, "Niet in je kast");
  assert.equal(say([hit({ master_id: null })], [own()]).tone, "near");
});

test("de scanner is compleet en de beveiliging blijft smal", async () => {
  const dir = new URL("../public/vendor/barcode-detector-3.2.6/", import.meta.url);
  const { ZXING_WASM_SHA256 } = await import(new URL("ponyfill.js", dir));
  assert.equal(createHash("sha256").update(readFileSync(new URL("zxing_reader.wasm", dir))).digest("hex"), ZXING_WASM_SHA256);
  const csp = readFileSync(new URL("../vercel.json", import.meta.url), "utf8").match(/script-src ([^;]+);/)[1];
  assert.equal(csp, "'self' 'wasm-unsafe-eval'");
});
