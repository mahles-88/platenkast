import { test } from "node:test";
import assert from "node:assert/strict";
import { findPreviews } from "../public/previews.js";

const song = (trackName, artistName = "Air", n = trackName) => ({ wrapperType: "track", trackName, artistName, previewUrl: `https://audio-ssl.itunes.apple.com/${encodeURIComponent(n)}.m4a`, trackViewUrl: "https://music.apple.com/x" });
const names = (r) => r.found.map((f) => f && decodeURIComponent(f.url.split("/").pop()));

function apple(t, answers) {
  t.mock.method(globalThis, "fetch", async (url) => {
    const u = new URL(url);
    assert.equal(u.searchParams.has("media"), false, "Apple stuurt iPhones met media=music door naar de Muziek-app");
    return Response.json({ results: answers[u.pathname === "/lookup" ? "lookup" : u.searchParams.get("entity")] ?? [] });
  });
}

test("kiest het juiste album en laat remixen en verkeerde links weg", async (t) => {
  apple(t, {
    album: [
      { artistName: "Airto", collectionName: "Moon Safari", collectionId: 1 },
      { artistName: "Air", collectionName: "Moon Safari (Remastered)", collectionId: 2, collectionViewUrl: "https://music.apple.com/album" },
    ],
    lookup: [{ wrapperType: "collection" }, song("La Femme d’Argent"), song("Sexy Boy (2014 Remaster)", "Air", "boy"), song("Kelly Watch the Stars (Remix)"), { ...song("Remember"), previewUrl: "https://kwaad.example/x.m4a" }],
  });
  const r = await findPreviews({ id: 1, artist: "Air", title: "Moon Safari", tracks: ["La Femme D'Argent", "Sexy Boy", "Kelly Watch The Stars", "Remember", ""] });
  assert.deepEqual(names(r), ["La Femme d’Argent.m4a", "boy.m4a", null, null, null]);
  assert.equal(r.link, "https://music.apple.com/album");
});

test("zonder album telt alleen dezelfde artiest", async (t) => {
  apple(t, { song: [song("Alien", "Iemand Anders"), song("Alien", "Larry Heard", "goed")] });
  assert.deepEqual(names(await findPreviews({ id: 2, artist: "Larry Heard", title: "Alien EP", tracks: ["Alien"] })), ["goed.m4a"]);
});

test("na een storing bij Apple mag het opnieuw", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("", { status: 403 }));
  await assert.rejects(findPreviews({ id: 3, artist: "A", title: "B", tracks: [] }));
  t.mock.restoreAll();
  apple(t, {});
  assert.deepEqual((await findPreviews({ id: 3, artist: "A", title: "B", tracks: ["C"] })).found, [null]);
});
