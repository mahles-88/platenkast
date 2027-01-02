// Browsertests van alle functies. Gebruik: npm run qa [groep ...]   of   npm run qa -- --live
// Zonder --live draait alles tegen de demo met een nagebootste Discogs. De nummers staan in qa/QA.md.
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { startApp } from "../scripts/demo.js";
import { checkPassword } from "../src/security.js";

// Uit het project als het daar staat (GitHub), anders de algemene installatie.
const load = (from) => { try { return createRequire(from)("playwright"); } catch { return null; } };
const { chromium, devices } = load(import.meta.url) ?? load("/usr/lib/");
const LIVE = "https://platenkast.mahles.nl";
const live = process.argv.includes("--live");
const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const shots = process.env.QA_SHOTS ?? mkdtempSync(join(tmpdir(), "platenkast-qa-"));
mkdirSync(shots, { recursive: true });

const PHONE = { ...devices["iPhone 14"], defaultBrowserType: undefined };
const DESK = { viewport: { width: 1280, height: 850 } };
const results = [];
const need = (ok, text) => { if (!ok) throw new Error(text); };
// Een plaatje van 1 pixel en één seconde stilte
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const wav = Buffer.alloc(8044, 128);
wav.write("RIFF", 0); wav.writeUInt32LE(8036, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write("data", 36); wav.writeUInt32LE(8000, 40);

/** Alles wat een groep nodig heeft: pagina's openen, de API aanroepen en onderdelen afvinken. */
function kit(browser, app) {
  const t = { app, page: null };
  t.open = async (options = DESK, path = "/") => {
    const p = await (await browser.newContext(options)).newPage();
    p.setDefaultTimeout(8000);
    p.on("pageerror", (e) => results.push(["X1", false, `fout in de pagina: ${e.message}`]));
    p.on("console", (m) => m.type() === "error" && /Content Security Policy|Refused to/.test(m.text()) && results.push(["X1", false, m.text().slice(0, 200)]));
    await p.goto(app.url + path);
    return (t.page = p);
  };
  t.call = (p, method, path, data) => p.evaluate(async ([m, u, d]) => {
    const r = await fetch(`/api/${u}`, { method: m, headers: { "Content-Type": "application/json" }, body: m === "GET" ? undefined : JSON.stringify(d ?? {}) });
    return { status: r.status, ...(await r.json().catch(() => ({}))) };
  }, [method, path, data]);
  t.user = async (options, path, releases = []) => {
    const p = await t.open(options);
    const r = await t.call(p, "POST", "signup", { email: `${randomBytes(5).toString("hex")}@example.com`, password: "lang genoeg wachtwoord", name: "Test" });
    need(r.status === 201, `account maken gaf ${r.status}`);
    for (const [release_id, list] of releases) await t.call(p, "POST", "items", { release_id, list });
    await p.goto(app.url + path);
    await p.reload();
    return p;
  };
  t.discogs = async (options) => {
    const p = await t.open(options);
    await p.click("text=Inloggen met Discogs");
    await p.click("text=Toestaan");
    await p.waitForSelector(".caption .open");
    return p;
  };
  t.landed = (p) => p.waitForFunction(() => document.querySelector("dialog")?.open && !document.querySelector(".flyer"));
  t.close = async (p) => { await p.click(".close"); await p.waitForFunction(() => !document.querySelector("dialog").open); };
  t.check = async (id, fn) => {
    try {
      results.push([id, true, (await fn()) ?? ""]);
    } catch (e) {
      const file = join(shots, `${id}.png`);
      await t.page?.screenshot({ path: file, timeout: 4000 }).catch(() => {});
      results.push([id, false, `${e.message.split("\n")[0]} (beeld: ${file})`]);
    }
  };
  return t;
}

const groups = {
  async account(t) {
    let p = await t.open(PHONE);
    const mail = "nieuw@example.com", pass = "lang genoeg wachtwoord";
    await t.check("A1", async () => {
      await p.tap("text=Nog geen account?");
      await p.fill("[name=name]", "Nieuw"); await p.fill("[name=email]", mail); await p.fill("[name=password]", pass);
      await p.tap("button:has-text('Account maken')");
      await p.waitForSelector("nav");
    });
    await t.check("A2", async () => {
      await p.goto(`${t.app.url}/#/account`);
      await p.tap("text=Uitloggen");
      await p.waitForSelector(".door");
      await p.fill("[name=email]", mail); await p.fill("[name=password]", "helemaal verkeerd");
      await p.tap("button:has-text('Inloggen')");
      await p.waitForFunction(() => document.querySelector(".error")?.textContent);
      await p.fill("[name=password]", pass);
      await p.tap("button:has-text('Inloggen')");
      await p.waitForSelector("nav");
    });
    await t.check("A6", async () => {
      await p.goto(`${t.app.url}/#/account`);
      await p.waitForSelector("text=binnen twee dagen gewist");
      await p.waitForSelector("text=op bij Apple");
    });
    await t.check("A5", async () => {
      await p.goto(`${t.app.url}/#/account`);
      p.on("dialog", (d) => d.accept());
      await p.tap("text=Account verwijderen");
      await p.waitForSelector(".door");
      const r = await t.call(p, "POST", "login", { email: mail, password: pass });
      need(r.status === 401, `inloggen na verwijderen gaf ${r.status}`);
    });
    await t.check("A3", async () => {
      p = await t.discogs(DESK);
      const { items } = await t.call(p, "GET", "items");
      need(items.filter((i) => i.list === "collection").length === 12 && items.filter((i) => i.list === "wants").length === 2, `${items.length} platen na koppelen`);
    });
    await t.check("A4", async () => {
      const r = await p.evaluate(async () => { const r = await fetch("/api/export"); return [r.headers.get("content-type"), (await r.text()).trim().split("\n").length]; });
      need(r[0].includes("csv") && r[1] === 15, `export: ${r}`);
    });
  },

  async kast(t) {
    const p = await t.open(PHONE, "/#/voorbeeld");
    await p.waitForSelector(".caption .open");
    await p.waitForTimeout(600);
    const lift = () => p.evaluate(() => Math.max(...[...document.querySelectorAll(".shelf-box")].map((e) => Number(e.style.getPropertyValue("--lift")) || 0)));
    const isOpen = () => p.evaluate(() => document.querySelector("dialog").open);
    const box = await p.locator(".shelf").boundingBox(), y = box.y + box.height / 2, mid = p.viewportSize().width / 2;
    const cdp = await p.context().newCDPSession(p);
    await t.check("K1", async () => {
      const at = () => p.evaluate(() => document.querySelector(".shelf").scrollLeft);
      const before = await at();
      const touch = (type, x) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
      await touch("touchStart", mid + 150);
      for (let i = 1; i <= 14; i++) { await touch("touchMove", mid + 150 - i * 21); await p.waitForTimeout(16); }
      await touch("touchEnd");
      await p.waitForTimeout(1000);
      need(Math.abs((await at()) - before) > 100, "vegen verschuift de kast niet");
      need(!(await isOpen()), "vegen opende een plaat");
    });
    await t.check("K2", async () => {
      await p.touchscreen.tap(mid + 75, y);
      await p.waitForTimeout(2300);
      need((await lift()) > 0.95 && !(await isOpen()), "eerste tik draait de plaat niet");
      await p.touchscreen.tap(mid, y);
      await p.waitForSelector(".tracks li");
    });
    await t.check("P8", async () => { const odd = (await p.innerText("dialog")).match(/undefined|null|NaN|\[object/); need(!odd, `er staat "${odd}" in de geopende plaat`); });
    await t.check("K3", async () => { await t.landed(p); await t.close(p); need((await p.locator(".flyer").count()) === 0, "losse hoes blijft staan"); });
    const d = await t.open(DESK, "/#/voorbeeld");
    await d.waitForSelector(".caption .open");
    await t.check("K4", async () => {
      const b = await d.locator(".shelf").boundingBox();
      await d.waitForTimeout(800);
      await d.mouse.move(700, b.y + b.height / 2);
      await d.waitForFunction(() => [...document.querySelectorAll(".shelf-box")].some((e) => Number(e.style.getPropertyValue("--lift")) > 0.95));
    });
    await t.check("K5", async () => {
      await d.click("text=Raster");
      const all = await d.locator(".crate > li").count();
      await d.fill("[type=search]", await d.locator(".crate strong").first().textContent());
      await d.waitForFunction((n) => document.querySelectorAll(".crate > li").length < n, all);
      need((await d.locator(".crate > li").count()) > 0, "zoeken vindt niets");
    });
  },

  async platen(t) {
    const p = await t.user(PHONE, "/#/", [[1001], [1002]]);
    await p.tap("text=Raster");
    await p.locator(".crate button").first().tap();
    await p.waitForSelector(".tracks li");
    await t.landed(p);
    const first = async () => (await t.call(p, "GET", "items")).items;
    await t.check("P1", async () => { await p.locator(".rate label").nth(3).tap(); await p.waitForTimeout(400); need((await first()).some((i) => i.rating === 4), "rating niet bewaard"); });
    await t.check("P2", async () => {
      await p.tap("text=Ik draai deze nu"); await p.waitForSelector(".plays:has-text('1 keer gedraaid')");
      await p.tap("text=Ongedaan maken"); await p.waitForSelector(".plays:has-text('Nog niet gedraaid')");
      await p.tap("text=Ik draai deze nu"); await p.waitForSelector(".plays:has-text('1 keer gedraaid')");
    });
    await t.check("P3", async () => { await p.fill("textarea", "Gekocht op de markt"); await p.locator("textarea").blur(); await p.waitForSelector("text=Notitie bewaard"); need((await first()).some((i) => i.note === "Gekocht op de markt"), "notitie niet bewaard"); });
    await t.check("P6", async () => {
      const kept = async (text) => { for (let i = 0; i < 20; i++) { if ((await first()).some((x) => x.note === text)) return true; await p.waitForTimeout(100); } return false; };
      await p.context().setOffline(true);
      await p.fill("textarea", "Zonder bereik"); await p.locator("textarea").blur(); await p.waitForSelector("#toast:has-text('Geen verbinding')");
      await t.close(p); await p.locator(".crate button").first().tap(); await p.waitForSelector("dialog textarea"); await t.landed(p);
      need((await p.inputValue("textarea")) === "Zonder bereik", "getypte notitie is weg na heropenen");
      await p.context().setOffline(false);
      need(await kept("Zonder bereik"), "notitie niet alsnog bewaard");
    });
    await t.check("P7", async () => {
      const pass = "lang genoeg wachtwoord", [a, b] = ["a", "b"].map((n) => `${n}${randomBytes(5).toString("hex")}@example.com`);
      const q = await t.open(PHONE);
      const notes = async () => (await t.call(q, "GET", "items")).items.map((i) => i.note ?? "");
      const login = async (email) => { await q.fill("[name=email]", email); await q.fill("[name=password]", pass); await q.tap("button:has-text('Inloggen')"); await q.waitForSelector("nav"); };
      for (const email of [b, a]) { await t.call(q, "POST", "signup", { email, password: pass, name: "Test" }); await t.call(q, "POST", "items", { release_id: 1001 }); }
      await q.goto(`${t.app.url}/#/`); await q.reload();
      await q.tap("text=Raster"); await q.locator(".crate button").first().tap(); await q.waitForSelector(".tracks li"); await t.landed(q);
      // De sessie verloopt terwijl A typt; B logt in op hetzelfde tabblad.
      await q.context().clearCookies();
      await q.fill("textarea", "Van A"); await q.locator("textarea").blur();
      await q.waitForSelector(".door"); await login(b);
      await q.evaluate(() => { dispatchEvent(new Event("online")); document.querySelector("dialog textarea")?.dispatchEvent(new Event("change")); });
      await q.waitForTimeout(500);
      need(!(await notes()).join(""), "notitie van A staat bij B");
      await q.tap("text=Raster"); await q.locator(".crate button").first().tap(); await q.waitForSelector("dialog textarea"); await t.landed(q);
      need((await q.inputValue("dialog textarea")) === "", "B ziet de notitie van A");
      await t.close(q);
      // Logt A weer in, dan wordt zijn notitie alsnog bewaard.
      await q.context().clearCookies();
      await q.evaluate(() => { location.hash = "#/wantlist"; }); await t.call(q, "GET", "items");
      await q.evaluate(() => document.querySelector("nav a[href='#/']")?.click());
      await q.locator(".crate button, .caption .open").first().tap(); await q.waitForSelector(".door"); await login(a);
      for (let i = 0; i < 20 && !(await notes()).includes("Van A"); i++) await q.waitForTimeout(100);
      need((await notes()).includes("Van A"), "notitie van A is verloren");
    });
    await t.check("P5", async () => { await t.close(p); await p.tap("nav >> text=Cijfers"); await p.waitForSelector("text=Je hebt 2 platen"); await p.waitForSelector("text=Draaigeschiedenis"); });
    await t.check("P4", async () => {
      await p.tap("nav >> text=Collectie");
      p.on("dialog", (x) => x.accept());
      await p.locator(".crate button, .caption .open").first().tap();
      await p.waitForSelector(".tracks li"); await t.landed(p);
      await p.tap("text=Uit collectie verwijderen");
      await p.waitForFunction(() => !document.querySelector("dialog").open);
      need((await first()).length === 1, "plaat niet verwijderd");
    });
  },

  async zoeken(t) {
    const p = await t.user(PHONE, "/#/toevoegen");
    await t.check("Z1", async () => {
      await p.fill("[type=search]", "loaded"); await p.keyboard.press("Enter");
      await p.waitForSelector(".results li");
      await p.locator(".results >> text=Wantlist").first().tap(); await p.waitForSelector("text=Op je wantlist");
      await p.locator(".results li").first().locator("text=Toevoegen").tap(); await p.waitForSelector("text=In je collectie");
    });
    const photo = async () => { const [f] = await Promise.all([p.waitForEvent("filechooser"), p.tap("text=Maak een foto")]); await f.setFiles({ name: "hoes.png", mimeType: "image/png", buffer: PIXEL }); };
    await t.check("Z2", async () => {
      t.app.mock.state.guesses = [{ artist: "Miles Davis", title: "Kind Of Blue", catno: "", barcode: "" }];
      await p.reload(); await p.waitForSelector("text=Maak een foto");
      await photo();
      await p.waitForSelector(".results li:has-text('Kind Of Blue')");
      await p.waitForSelector(".snap strong:has-text('9')");
    });
    await t.check("Z3", async () => {
      for (let i = 0; i < 9; i++) await t.call(p, "POST", "identify", { image: "/9j/AAAA" });
      const r = await t.call(p, "POST", "identify", { image: "/9j/AAAA" });
      need(r.status === 429, `elfde scan gaf ${r.status}`);
    });
  },

  // De camera is hier een getekende barcode; de scanner leest hem echt.
  async winkel(t) {
    const p = await t.user(PHONE, "/#/toevoegen", [[1011]]);
    const scan = async (code) => {
      await p.goto(`${t.app.url}/#/toevoegen`);
      await p.reload();
      await p.evaluate((digits) => {
        const L = "0001101 0011001 0010011 0111101 0100011 0110001 0101111 0111011 0110111 0001011".split(" ");
        const inv = (s) => [...s].map((c) => 1 - c).join("");
        const G = L.map((s) => [...inv(s)].reverse().join("")), R = L.map(inv);
        const order = "LLLLLL LLGLGG LLGGLG LLGGGL LGLLGG LGGLLG LGGGLL LGLGLG LGLGGL LGGLGL".split(" ")[digits[0]];
        const bits = `101${[...order].map((k, i) => (k === "L" ? L : G)[digits[i + 1]]).join("")}01010${[...digits.slice(7)].map((d) => R[d]).join("")}101`;
        const c = Object.assign(document.createElement("canvas"), { width: 720, height: 1280 }), pen = c.getContext("2d");
        const paint = () => { pen.fillStyle = "#ddd"; pen.fillRect(0, 0, 720, 1280); pen.fillStyle = "#222"; [...bits].forEach((b, i) => b === "1" && pen.fillRect(170 + i * 4, 540, 4, 200)); };
        setInterval(paint, 60);
        navigator.mediaDevices.getUserMedia = async () => (window.stream = c.captureStream(15));
      }, code.padStart(13, "0"));
      await p.tap("text=Scan een barcode");
      await p.waitForSelector(".verdict");
      need(await p.evaluate(() => stream.getTracks().every((x) => x.readyState === "ended")), "camera blijft aan");
      return p.innerText(".verdict h2");
    };
    const says = async (code, text) => { const got = await scan(code); need(got === text, `oordeel: ${got}`); };
    await t.check("C1", async () => { await says("8712345100100", "Deze heb je al"); await p.waitForFunction(() => [...document.querySelectorAll(".verdict .shelf-box")].some((e) => Number(e.style.getPropertyValue("--lift")) > 0.95)); });
    await t.check("C2", () => says("712345678904", "Je hebt een andere persing"));
    await t.check("C3", async () => { await says("8712345200022", "Deze heb je nog niet"); await p.locator(".results >> text=Toevoegen").tap(); await p.waitForSelector(".verdict:has-text('Deze heb je al')"); });
    await t.check("C4", async () => {
      await p.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("", "NotAllowedError"); }; });
      await p.tap("text=Scan de volgende");
      await p.waitForSelector("text=Platenkast mag de camera niet gebruiken");
    });
  },

  async wantlist(t) {
    const p = await t.user(PHONE, "/#/wantlist", [[1003, "wants"], [1005, "wants"]]);
    await t.check("W1", async () => {
      await p.waitForSelector(".buy");
      const links = await p.locator(".buy").evaluateAll((a) => a.map((x) => x.href));
      need(links.length === 2 && links.every((u) => /^https:\/\/www\.discogs\.com\/sell\/release\/\d+$/.test(u)), `kooplinks: ${links}`);
      await p.waitForSelector(".price:has-text('17,50')");
    });
    await t.check("W2", async () => {
      await p.locator(".crate button").first().tap(); await p.waitForSelector(".tracks li"); await t.landed(p);
      const text = await p.innerText(".shops");
      need(/30 dagen/.test(text) && /jaar/.test(text), "prijsverloop ontbreekt");
      const hosts = await p.locator(".shops a").evaluateAll((a) => a.map((x) => new URL(x.href).hostname));
      need(hosts.join() === "www.discogs.com,www.bol.com,www.marktplaats.nl", `winkels: ${hosts}`);
    });
    await t.check("W3", async () => { await p.tap("text=Gekocht, zet in collectie"); await p.waitForFunction(() => !document.querySelector("dialog").open); const { items } = await t.call(p, "GET", "items"); need(items.filter((i) => i.list === "wants").length === 1 && items.filter((i) => i.list === "collection").length === 1, "plaat niet verhuisd"); });
    await t.check("W4", async () => {
      const at = (auth) => fetch(`${t.app.url}/api/cron`, { headers: auth ? { Authorization: auth } : {} }).then((r) => r.status);
      need((await at()) === 404 && (await at("Bearer fout")) === 404 && (await at("Bearer demo-cron")) === 200, "dagelijkse meting is niet goed afgeschermd");
    });
  },

  async alarm(t) {
    const p = await t.user(PHONE, "/#/wantlist", [[1003, "wants"]]);
    const shop = t.app.mock.state;
    const set = async (text) => { await p.fill(".alarm-form input", text); await p.tap(".alarm-form .btn"); };
    const show = async () => { await p.locator(".crate button").first().tap(); await p.waitForSelector(".tracks li"); await t.landed(p); };
    const again = async (to) => { await p.goto(`${t.app.url}/#/${to}`); const answer = p.waitForResponse("**/api/alerts"); await p.reload(); await answer; await p.waitForTimeout(150); };
    const card = ".alarms li:has-text('Kind Of Blue')";
    await t.check("R1", async () => {
      await show();
      await set("veel"); await p.waitForSelector("#toast:has-text('Vul een bedrag in')");
      await set("20"); await p.waitForSelector("text=Het alarm staat aan, tot en met € 20,00");
      await t.close(p);
    });
    await t.check("R2", async () => {
      await again(""); await p.waitForSelector(".notice.alarm:has-text('Kind Of Blue')");
      need((await p.innerText("#badge")) === "1", "cijfer bij Wantlist ontbreekt");
      await p.tap(".notice.alarm"); await p.waitForSelector(card);
      const text = await p.innerText(card);
      need(/17,50/.test(text) && /20,00/.test(text), `melding: ${text}`);
    });
    await t.check("R3", async () => {
      await p.tap(`${card} >> text=Gezien`); await p.waitForSelector(card, { state: "detached" });
      await again("wantlist"); need((await p.locator(card).count()) === 0, "melding komt dubbel");
    });
    await t.check("R4", async () => {
      shop.forSale = 0; await t.call(p, "GET", "releases/1003");
      await again("wantlist"); need((await p.locator(card).count()) === 0, "melding terwijl de plaat niet te koop is");
      shop.forSale = 5; await t.call(p, "GET", "releases/1003");
      await again("wantlist"); await p.waitForSelector(card);
      await p.tap(`${card} >> text=Gezien`); await p.waitForSelector(card, { state: "detached" });
      await show(); await set("18,50"); await p.waitForSelector("text=tot en met € 18,50"); await t.close(p); await p.waitForSelector(card);
    });
    await t.check("R5", async () => {
      await show(); await p.tap("text=Alarm uitzetten"); await p.waitForSelector("text=Alarm aanzetten"); await t.close(p);
      await p.waitForSelector(card, { state: "detached" });
      need(!(await t.call(p, "GET", "items")).items[0].alert, "alarm staat nog aan");
    });
    await t.check("R6", async () => { const d = await t.open(PHONE, "/#/voorbeeld"); await d.tap(".notice.alarm"); await d.waitForSelector(".alarms li >> text=Nu vanaf"); });
  },

  async luisteren(t) {
    const p = await t.open(DESK);
    await p.route("https://itunes.apple.com/**", (r) => r.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { results: r.request().url().includes("/lookup") ? [1, 2, 4].map((i) => ({ wrapperType: "track", trackName: `Demotrack ${i}`, previewUrl: `https://audio-ssl.itunes.apple.com/${i}.wav` })) : [{ artistName: "Kraftwerk", collectionName: "Autobahn", collectionId: 5, collectionViewUrl: "https://music.apple.com/nl/album/5" }] } }));
    await p.route("https://audio-ssl.itunes.apple.com/**", (r) => r.fulfill({ body: wav, contentType: "audio/wav" }));
    await p.route("https://www.youtube-nocookie.com/**", (r) => r.fulfill({ body: "video", contentType: "text/html" }));
    await p.click("text=Inloggen met Discogs"); await p.click("text=Toestaan"); await p.waitForSelector(".caption .open");
    await p.click("text=Raster"); await p.click(".crate button:has-text('Autobahn')");
    await t.check("L1", async () => { await p.waitForSelector(".play"); await p.click("text=Luister fragmenten"); await p.waitForSelector(".tracks .current"); });
    await t.check("L2", async () => { await p.click("text=Demovideo"); await p.waitForSelector("iframe"); need((await p.locator(".tracks .current").count()) === 0, "fragment speelt door onder de video"); });
    await t.check("L3", async () => { await t.close(p); await p.waitForFunction(() => !document.querySelector("iframe")); });
  },

  async beheer(t) {
    const p = await t.open(DESK, "/#/beheer/demo-code");
    await t.check("B1", async () => { await p.click("text=Inloggen met Discogs"); await p.click("text=Toestaan"); await p.waitForSelector(".people button"); await p.waitForSelector(".feed li"); });
    await t.check("B2", async () => {
      // De waarde komt pas binnen als het bijwerken met Discogs klaar is.
      await p.waitForFunction(() => /waard/.test(document.querySelector(".people")?.innerText)).catch(() => { throw new Error("collectiewaarde ontbreekt"); });
    });
    await t.check("B3", async () => {
      const g = await t.user(PHONE, "/#/beheer");
      // Ook wie als verzamelaar is ingelogd, krijgt alleen het inlogscherm van beheer te zien.
      await g.waitForSelector("text=Beheerwachtwoord");
      need((await g.locator(".people").count()) === 0, "gewone gebruiker ziet beheer");
      await g.goto(`${t.app.url}/#/account`);
      await g.waitForSelector("text=Je gegevens");
      need((await g.locator("text=Beheer openen").count()) === 0, "gewone gebruiker ziet de knop naar beheer");
      for (const at of ["admin", "admin/users", "admin/events"]) need((await t.call(g, "GET", at)).status >= 400, `${at} is open voor iedereen`);
    });
    const a = await t.open(PHONE, "/#/beheer");
    const enter = async (word) => { await a.fill("[name=password]", word); await a.tap("button:has-text('Inloggen')"); };
    await t.check("B4", async () => {
      await enter("helemaal verkeerd");
      await a.waitForFunction(() => document.querySelector(".error")?.textContent);
      need((await a.locator(".people").count()) === 0, "beheer opent met een fout wachtwoord");
      await enter("demo-beheerwachtwoord");
      await a.waitForSelector(".people button"); await a.waitForSelector(".feed li");
      need((await a.locator("nav").count()) === 0, "de platenkast is zichtbaar in beheer");
      const over = await a.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      need(over <= 0, `beheer is ${over}px te breed`);
      await a.reload(); await a.waitForSelector(".people button");
    });
    await t.check("B5", async () => {
      await a.goto(`${t.app.url}/#/`);
      await a.waitForSelector(".door");
      need((await t.call(a, "GET", "me")).user === null, "beheer logt ook in bij de platenkast");
      need((await t.call(a, "POST", "signup", { email: "los@example.com", password: "lang genoeg wachtwoord", name: "Los" })).status === 201, "account maken lukt niet");
      await a.goto(`${t.app.url}/#/beheer`); await a.reload();
      await a.waitForSelector(".people button");
      await a.tap("button:has-text('Uitloggen')");
      await a.waitForSelector("text=Beheerwachtwoord");
      need((await t.call(a, "GET", "me")).user?.name === "Los", "uitloggen bij beheer logt ook de verzamelaar uit");
      need((await t.call(a, "GET", "admin/users")).status === 404, "beheer blijft open na uitloggen");
    });
    await t.check("B7", async () => {
      await enter("demo-beheerwachtwoord");
      await a.waitForSelector("text=Vorige login bij beheer");
      await a.tap(".logins summary");
      need((await a.locator(".logins li").count()) === 2, "niet alle logins staan in de lijst");
      const over = await a.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      need(over <= 0, `beheer is ${over}px te breed`);
    });
    await t.check("B8", async () => {
      const left = () => a.evaluate(() => /@example\.com/.test(document.body.textContent));
      // Uitgelogd in een ander tabblad; dit tabblad komt weer in beeld.
      need(await left(), "geen gegevens om te controleren");
      await t.call(a, "POST", "admin/logout");
      await a.evaluate(() => dispatchEvent(new Event("focus")));
      await a.waitForSelector("text=Beheerwachtwoord");
      need(!(await left()), "gegevens blijven staan na uitloggen");
      // De tijd is om terwijl de pagina open staat.
      await t.call(a, "POST", "admin/login", { password: "demo-beheerwachtwoord" });
      let first = true;
      await a.route("**/api/admin/session", async (r) => {
        const json = first ? { access: "password", until: Date.now() + 1000 } : { access: null, until: null };
        first = false;
        await r.fulfill({ json });
      });
      await a.reload();
      await a.waitForSelector(".people button");
      await a.waitForSelector("text=Beheerwachtwoord");
      need(!(await left()), "gegevens blijven staan na verlopen");
      await a.unroute("**/api/admin/session");
      await t.call(a, "POST", "admin/logout");
    });
    await t.check("B6", async () => {
      const sent = [];
      a.on("request", (r) => sent.push(r.url() + (r.postData() ?? "")));
      await a.tap("text=Wachtwoord instellen of vergeten");
      await a.tap("text=Verzin er een");
      const word = await a.inputValue("[name=password]");
      need(word.length >= 25, "geen sterk wachtwoord verzonnen");
      await a.tap("text=Maak de waarde voor Vercel");
      await a.waitForSelector("text=Zet dit in Vercel");
      need(await checkPassword(word, await a.inputValue("textarea")), "de waarde past niet bij het wachtwoord");
      need(!sent.some((s) => s.includes(word)) && !a.url().includes(word), "het wachtwoord verlaat de browser");
      const over = await a.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      need(over <= 0, `instellen is ${over}px te breed`);
    });
  },

  async vakken(t) {
    const p = await t.open(PHONE, "/#/voorbeeld");
    await p.waitForSelector(".jump button");
    await t.check("E1", async () => {
      await p.tap(".jump button:has-text('Jazz')");
      await p.waitForSelector(".jump [aria-current]:has-text('Jazz')");
      await p.waitForSelector(".caption:has-text('Jazz ·')");
    });
    await t.check("E2", async () => {
      await p.fill("[type=search]", "nachtploeg");
      await p.waitForSelector(".caption:has-text('Nachtploeg')");
      need(/Elektronisch/.test(await p.innerText("#found")), "vak van de gevonden plaat ontbreekt");
    });
    const bay = (p, name) => p.locator(`.bay button[aria-label^="${name}"]`);
    const inBay = async (p, name) => Number((await bay(p, name).getAttribute("aria-label")).match(/(\d+) pla/)[1]);
    const middle = async (at) => { const b = await at.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    await t.check("E3", async () => {
      await p.fill("[type=search]", "");
      await p.goto(`${t.app.url}/#/indelen`);
      await p.waitForSelector(".tray h2:has-text('Nog geen vak (3)')");
      const cdp = await p.context().newCDPSession(p);
      const touch = (type, at) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [at] : [] });
      const swipe = async (from, to) => {
        await touch("touchStart", from);
        // Eerst optillen: de pagina schuift dan zo dat de hele kast te zien is.
        if (typeof to === "function") { for (let i = 1; i <= 4; i++) await touch("touchMove", { x: from.x, y: from.y - i * 8 }); await p.waitForTimeout(500); to = await to(); }
        for (let i = 1; i <= 14; i++) { await touch("touchMove", { x: from.x + ((to.x - from.x) * i) / 14, y: from.y + ((to.y - from.y) * i) / 14 }); await p.waitForTimeout(16); }
      };
      const loose = await p.locator(".strip li").count();
      const from = await middle(p.locator(".strip button").first());
      await swipe(from, async () => { const to = await middle(bay(p, "Rij 2, vak 2")); return { x: to.x, y: to.y + 46 }; });
      await p.waitForTimeout(80);
      need((await p.locator(".ghost").count()) === 1 && (await p.locator(".bay.over").count()) === 1, "hoes hangt niet boven het vak");
      await touch("touchEnd");
      await p.waitForFunction((n) => document.querySelectorAll(".strip li").length === n, loose - 1);
      need((await inBay(p, "Rij 2, vak 2")) === 1, "plaat ligt niet in het vak");
      // Schuin omhoog pakt op, zijwaarts vegen bladert alleen.
      const s = await middle(p.locator(".strip button").first());
      await swipe(s, { x: s.x + 200, y: s.y - 100 });
      need((await p.locator(".ghost").count()) === 1, "schuin omhoog pakt niets op");
      await touch("touchCancel"); await p.waitForFunction(() => !document.querySelector(".ghost"));
      const b = await middle(p.locator(".strip button").first());
      await swipe({ x: 300, y: b.y }, { x: 120, y: b.y + 8 });
      need((await p.locator(".ghost").count()) === 0, "bladeren pakt een hoes op");
      await touch("touchEnd");
      await p.tap(".tray >> text=Ongedaan maken");
      await p.waitForFunction((n) => document.querySelectorAll(".strip li").length === n, loose);
    });
    await t.check("E8", async () => {
      // Het langste wat past, als naam van een plek in de kast en van een los vak.
      const q = await t.user({ viewport: { width: 390, height: 800 } }, "/#/", [[1001]]);
      await t.call(q, "PUT", "cabinet", { rows: [2, 2] });
      await t.call(q, "POST", "sections", { name: "W".repeat(60) });
      const { sections } = await t.call(q, "GET", "items");
      await t.call(q, "PUT", `sections/${sections[0].id}`, { name: "M".repeat(60) });
      await q.goto(`${t.app.url}/#/indelen`); await q.reload();
      for (const name of ["MMM", "WWW"]) {
        await q.click(`[data-drop="${sections[name === "MMM" ? 0 : 4].id}"]`);
        await q.waitForSelector(`.tray h2:has-text('${name}')`);
        const over = await q.evaluate(() => Math.max(document.documentElement.scrollWidth - innerWidth, ...[...document.querySelectorAll(".tray *, .loose *")].filter((e) => !e.closest(".strip")).map((e) => e.getBoundingClientRect().right - innerWidth)));
        need(over <= 0, `indelen is ${over}px te breed`);
      }
    });
    await t.check("E9", async () => {
      const d = await t.open(DESK, "/#/voorbeeld");
      await d.click(".switch >> text=Kast");
      await bay(d, "Elektronisch").click();
      await d.selectOption(".tray select", "genre");
      const n = Number((await d.innerText(".strip li:first-child .soft")).match(/\d+/)[0]), before = await inBay(d, "Jazz");
      need(n > 1, "stapel heeft maar één plaat");
      const from = await middle(d.locator(".strip button").first());
      await d.mouse.move(from.x, from.y); await d.mouse.down(); await d.mouse.move(from.x + 5, from.y - 30, { steps: 3 }); await d.waitForTimeout(500);
      const to = await middle(bay(d, "Jazz"));
      await d.mouse.move(to.x, to.y, { steps: 12 }); await d.waitForTimeout(60); await d.mouse.up();
      await d.waitForFunction((x) => document.querySelector(".bay button[aria-label^='Jazz']").getAttribute("aria-label").includes(`, ${x} platen`), before + n);
      // Loslaten buiten een vak verandert niets.
      const rest = await d.locator(".strip li").count(), f = await middle(d.locator(".strip button").first());
      await d.mouse.move(f.x, f.y); await d.mouse.down(); await d.mouse.move(20, 400, { steps: 8 }); await d.mouse.up(); await d.waitForTimeout(450);
      need((await d.locator(".strip li").count()) === rest && (await d.locator(".ghost").count()) === 0, "loslaten buiten de kast gaat mis");
      // Zonder slepen: aantikken en dan een vak, ook met het toetsenbord.
      await d.locator(".strip button").first().press("Space");
      await bay(d, "Rij 2, vak 2").press("Enter");
      await d.waitForSelector(".bay button[aria-label^='Rij 2, vak 2']:not([aria-label$=' 0 platen'])");
    });
  },

  async eigenkast(t) {
    const p = await t.user(PHONE, "/#/", [[1003], [1012], [1018], [1018]]);
    const state = t.app.mock.state;
    const choose = async (text) => { const [f] = await Promise.all([p.waitForEvent("filechooser"), p.tap(`button:has-text('${text}')`)]); await f.setFiles({ name: "kast.png", mimeType: "image/png", buffer: PIXEL }); };
    const placed = async () => (await t.call(p, "GET", "items")).items.filter((i) => i.section_id).length;
    const read = (artist, title, certain = true) => ({ artist, title, catno: "", certain });
    // Bij elke fotoknop van de kast staat dat de foto naar Anthropic gaat.
    const told = async (where) => need((await p.locator("#crate input[type=file]").count()) > 0 && /Claude van Anthropic leest de foto/.test(await p.innerText("#crate")), `uitleg over Anthropic ontbreekt: ${where}`);
    await t.check("E4", async () => {
      await p.tap(".switch >> text=Kast");
      state.reply = { rows: [3, 3] };
      await p.waitForSelector("text=Zet je eigen kast hier neer"); await told("begin");
      await choose("Foto van je kast");
      await p.waitForSelector("text=Klopt dit?"); await told("nieuwe foto");
      await p.tap("[aria-label='Rijen: meer']");
      await p.tap("text=Dit is mijn kast");
      await p.waitForFunction(() => document.querySelectorAll(".bay button").length === 9);
    });
    await t.check("E5", async () => {
      await p.locator(".bay button").nth(4).tap();
      await p.waitForSelector(".bay-panel h2:has-text('Rij 2, vak 2')");
      state.reply = { records: [read("Miles Davis", "Kind Of Blue"), read("Alice Coltrane", "Journey In Satchidananda"), read("Nina Simone", "Pastel Blues", false), read("", "Loaded")] };
      await choose("Maak een foto");
      await p.waitForSelector("text=2 platen erin gezet"); await told("nog een foto");
      need((await p.locator(".hop").count()) === 0, "losse hoes blijft staan");
      need((await p.locator(".bay").nth(4).locator(".bay-spine").count()) === 2, "platen staan niet in het vak");
      await p.waitForSelector(".missing li:has-text('Loaded')");
    });
    await t.check("E7", async () => {
      await p.tap(".missing >> text=Toevoegen");
      await p.tap(".choices button");
      await p.waitForSelector("text=3 platen erin gezet");
      const { items } = await t.call(p, "GET", "items");
      need(items.some((i) => i.release_id === 1020 && i.section_id), "toegevoegde plaat staat niet in het vak");
      need((await p.locator(".missing").count()) === 0, "plaat blijft als ontbrekend staan");
    });
    await t.check("E6", async () => {
      await p.tap(".question .crate button");
      await p.waitForSelector("text=4 platen erin gezet");
      need((await placed()) === 4, "gekozen plaat niet bewaard");
      await p.tap(".bay-panel >> text=Ongedaan maken");
      await p.waitForSelector(".bay-panel:has-text('Nog leeg')"); await told("leeg vak");
      const { items } = await t.call(p, "GET", "items");
      need((await placed()) === 0 && items.length === 4, "ongedaan maken laat platen staan");
    });
    await t.check("E10", async () => {
      await p.locator(".bay button").nth(4).tap(); // vak sluiten, dan een hoes kiezen en in het vak zetten
      await p.locator(".strip button").first().tap();
      await p.locator(".bay button").nth(4).tap();
      await p.waitForSelector(".tray:has-text('1 plaat in Rij 2, vak 2')");
      await p.locator(".bay button").nth(4).tap();
      await p.waitForSelector(".tray h2:has-text('Rij 2, vak 2')");
      await told("gevuld vak");
    });
    delete state.reply;
  },

  async wisselen(t) {
    const pass = "lang genoeg wachtwoord", mail = () => `${randomBytes(5).toString("hex")}@example.com`;
    const p = await t.open(PHONE);
    const second = mail();
    await t.call(p, "POST", "signup", { email: second, password: pass, name: "Tweede" });
    await t.call(p, "POST", "items", { release_id: 1012 });
    const fresh = async () => {
      await p.context().clearCookies();
      await t.call(p, "POST", "signup", { email: mail(), password: pass, name: "Eerste" });
      await t.call(p, "POST", "items", { release_id: 1003 });
      await t.call(p, "PUT", "cabinet", { rows: [2, 2] });
      await p.evaluate(() => localStorage.setItem("view", "cabinet"));
      await p.reload(); await p.waitForSelector(".strip button");
    };
    // De sessie verloopt, en iemand anders logt in zonder de pagina te herladen.
    const swap = async (trigger) => {
      await p.context().clearCookies();
      await trigger();
      await p.waitForSelector(".door");
      await p.fill("[name=email]", second); await p.fill("[name=password]", pass);
      await p.tap("button:text-is('Inloggen')");
      await p.waitForSelector("nav");
    };
    const empty = async () => {
      await p.waitForSelector("text=Je collectie");
      await p.waitForSelector("text=Zet je eigen kast hier neer");
      const text = await p.innerText("#app");
      need(!/Ongedaan maken|Dit is mijn kast|Rij 1|Kind Of Blue|erin gezet/.test(text), `nog te zien: ${text.slice(0, 200)}`);
      const d = await t.call(p, "GET", "items");
      need(d.items.length === 1 && !d.items[0].section_id && d.sections.length === 0 && d.cabinet.length === 0, "gegevens van het andere account gewijzigd");
    };
    await t.check("A6", async () => {
      await fresh();
      await p.tap(".strip button"); await p.locator(".bay button").first().tap();
      await p.waitForSelector(".tray:has-text('1 plaat in Rij 1, vak 1')");
      await p.fill("[type=search]", "blue");
      await swap(() => p.tap(".tray >> text=Ongedaan maken"));
      await empty();
      need((await p.locator("[type=search]").count()) === 0 || (await p.inputValue("[type=search]")) === "", "zoekopdracht blijft staan");
    });
    await t.check("A7", async () => {
      await fresh();
      await p.tap("text=Kast aanpassen"); await p.tap("[aria-label='Rijen: meer']");
      await swap(() => p.tap("text=Dit is mijn kast"));
      await empty();
    });
    await t.check("A8", async () => {
      await fresh();
      const { items } = await t.call(p, "GET", "items");
      let answer;
      const asked = new Promise((ok) => p.route("**/api/sections/*/photo", (r) => { answer = () => r.fulfill({ json: { sure: [items[0].id], already: [], doubt: [], missing: [], left: 1 } }); ok(); }));
      await p.locator(".bay button").first().tap();
      const [f] = await Promise.all([p.waitForEvent("filechooser"), p.tap("button:has-text('Maak een foto')")]);
      await f.setFiles({ name: "vak.png", mimeType: "image/png", buffer: PIXEL });
      await asked;
      await swap(async () => { await p.fill("[type=search]", ""); await p.tap("nav >> text=Toevoegen"); await p.waitForSelector(".searchbar"); await p.fill("[type=search]", "loaded"); await p.keyboard.press("Enter"); });
      const sent = []; p.on("request", (r) => r.method() !== "GET" && sent.push(r.url()));
      await answer(); await p.waitForTimeout(500);
      await p.tap("nav >> text=Collectie");
      await empty();
      need(!sent.length, `late foto stuurt nog: ${sent}`);
    });
  },

  async scherm(t) {
    const bad = [], unnamed = [];
    await Promise.all([320, 360, 390, 768, 1280].map(async (width) => {
      const p = await t.user({ viewport: { width, height: 800 } }, "/#/", [[1001], [1003, "wants"]]);
      for (const at of ["", "toevoegen", "wantlist", "cijfers", "account", "indelen"]) {
        await p.goto(`${t.app.url}/#/${at}`);
        await p.waitForTimeout(350);
        const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        if (over > 0) bad.push(`${at || "collectie"} op ${width}: ${over}px`);
        // Het vaste menu telt niet mee in de breedte van de pagina, dus dat meten we apart.
        const cut = await p.evaluate(() => [...document.querySelectorAll(".bar nav a")].filter((e) => { const b = e.getBoundingClientRect(); return b.left < 0 || b.right > innerWidth; }).map((e) => e.textContent));
        if (cut.length) bad.push(`menu op ${width}: ${cut.join(", ")}`);
        unnamed.push(...(await p.evaluate(() => [...document.querySelectorAll("button, a, input, select, textarea")].filter((e) => e.offsetParent && !(e.getAttribute("aria-label") || e.textContent.trim() || e.labels?.length || e.title || e.querySelector("img[alt]:not([alt=''])"))).map((e) => e.outerHTML.slice(0, 80)))));
      }
    }));
    await t.check("S1", async () => need(!bad.length, `te breed: ${bad.join(", ")}`));
    await t.check("S2", async () => need(!unnamed.length, `zonder naam: ${[...new Set(unnamed)].join(" ")}`));
    await t.check("S3", async () => {
      const p = await t.open({ ...PHONE, reducedMotion: "reduce" }, "/#/voorbeeld");
      await p.waitForSelector(".caption .open"); await p.tap(".caption .open"); await p.waitForSelector(".tracks li"); await t.landed(p); await t.close(p);
    });
  },
};

/** De nieuwe stijl (public/stijl.css) staat uit, tenzij je hem aanzet met ?stijl=nieuw. */
groups.stijl = async (t) => {
  const look = (p) => p.evaluate(() => { const b = getComputedStyle(document.body); return { on: document.documentElement.dataset.stijl, letter: b.fontFamily, ground: b.backgroundColor, corner: getComputedStyle(document.querySelector(".btn")).borderTopLeftRadius, loaded: [...document.fonts].some((f) => f.family === "Archivo" && f.status === "loaded") }; });
  await t.check("N1", async () => {
    const p = await t.open(PHONE);
    await p.waitForSelector(".door");
    await p.evaluate(() => document.fonts.ready);
    const old = await look(p);
    need(!old.on && old.letter.startsWith("Familjen") && old.ground === "rgb(242, 242, 242)" && old.corner === "32px" && !old.loaded, `zonder schakelaar: ${JSON.stringify(old)}`);
    // Elke regel moet achter de schakelaar zitten, ook een die hier toevallig niet in beeld is.
    const loose = await p.evaluate(() => {
      const walk = (rules) => [...rules].flatMap((r) => (r.selectorText ? [r] : r.cssRules ? walk(r.cssRules) : []));
      const rules = walk([...document.styleSheets].find((s) => s.href.endsWith("/stijl.css")).cssRules);
      return rules.length ? rules.filter((r) => !r.selectorText.split(/,(?![^(]*\))/).every((s) => s.includes('[data-stijl="nieuw"]'))).map((r) => r.selectorText) : ["stijl.css is leeg"];
    });
    need(!loose.length, `geldt ook zonder schakelaar: ${loose.join(" | ")}`);
    await p.goto(`${t.app.url}/?stijl=nieuw`);
    for (const at of ["/?stijl=nieuw", "/"]) {
      await p.goto(t.app.url + at);
      await p.waitForSelector(".door");
      await p.evaluate(() => document.fonts.ready);
      const now = await look(p);
      need(now.on === "nieuw" && now.letter.startsWith("Archivo") && now.ground === "rgb(228, 229, 229)" && now.corner === "6px" && now.loaded, `met schakelaar op ${at}: ${JSON.stringify(now)}`);
    }
    await p.goto(`${t.app.url}/?stijl=oud`);
    await p.waitForSelector(".door");
    need(!(await look(p)).on, "?stijl=oud zet hem niet uit");
  });

  // Alle schermen in de nieuwe stijl, op drie breedtes tegelijk
  const small = new Set(), faint = new Set(), red = new Set(), wide = new Set();
  const measure = async (p, name) => {
    const r = await p.evaluate(() => {
      const root = document.querySelector("dialog[open]") ?? document.body;
      const seen = (e) => e.checkVisibility({ opacityProperty: true }) && e.getBoundingClientRect().width > 2;
      const label = (e) => `${e.className || e.tagName.toLowerCase()} "${e.textContent.trim().slice(0, 20)}"`;
      const rgb = (c) => c.match(/[\d.]+/g).map(Number);
      const light = (c) => { const [r, g, b] = rgb(c).map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const behind = (e) => { for (; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if ((rgb(c)[3] ?? 1) === 1) return c; } return "rgb(255, 255, 255)"; };
      // Links midden in een zin en de vakken van de kast zelf (hun maat hoort bij de indeling) tellen niet mee.
      const taps = [...root.querySelectorAll("button, a, input, select, textarea, summary, .rate label")].filter((e) => seen(e) && getComputedStyle(e).display !== "inline" && !e.closest(".bay, .shelf") && !e.matches(".rate input"));
      const texts = [...root.querySelectorAll("*")].filter((e) => seen(e) && !e.closest(".shelf, .cabinet, .cover, :disabled, video") && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
      return {
        small: taps.filter((e) => { const b = e.getBoundingClientRect(); return b.height < 43.9 || b.width < 43.9; }).map((e) => { const b = e.getBoundingClientRect(); return `${label(e)} ${Math.round(b.width)}x${Math.round(b.height)}`; }),
        faint: texts.map((e) => { const [a, b] = [light(getComputedStyle(e).color), light(behind(e))].sort((x, y) => y - x); return [(a + 0.05) / (b + 0.05), label(e)]; }).filter(([c]) => c < 4.5).map(([c, l]) => `${l} ${c.toFixed(1)}`),
        red: taps.filter((e) => getComputedStyle(e).backgroundColor === "rgb(200, 32, 26)").map((e) => e.textContent),
        wide: document.documentElement.scrollWidth - innerWidth,
      };
    });
    r.small.forEach((x) => small.add(x)); r.faint.forEach((x) => faint.add(x));
    if (r.red.length > 1) red.add(`${name}: ${r.red.join(" en ")}`);
    if (name.startsWith("toevoegen") && r.red[0] !== "Scan een barcode") red.add(`${name}: scannen is niet rood`);
    if (/^(shelf|grid)/.test(name) && r.red.length) red.add(`${name}: ${r.red[0]}`);
    if (r.wide > 0) wide.add(`${name}: ${r.wide}px`);
  };
  await t.check("N2", async () => {
    await Promise.all([320, 390, 1280].map(async (width) => {
      const p = await t.open({ viewport: { width, height: 800 }, reducedMotion: "reduce" }, "/?stijl=nieuw");
      await p.waitForSelector(".door"); await measure(p, `welkom op ${width}`);
      await t.call(p, "POST", "signup", { email: `${randomBytes(5).toString("hex")}@example.com`, password: "lang genoeg wachtwoord", name: "Test" });
      for (const view of ["cabinet", "shelf"]) { await p.evaluate((v) => localStorage.setItem("view", v), view); await p.reload(); await p.waitForSelector("nav"); await measure(p, `lege collectie op ${width}`); }
      for (const [release_id, list] of [[1001], [1002], [1003, "wants"]]) await t.call(p, "POST", "items", { release_id, list });
      for (const rows of [null, [2, 2]]) {
        if (rows) await t.call(p, "PUT", "cabinet", { rows });
        for (const view of ["cabinet", "shelf", "grid"]) { await p.evaluate((v) => localStorage.setItem("view", v), view); await p.reload(); await p.waitForSelector("#crate > *"); await measure(p, `${view} op ${width}`); }
      }
      for (const at of ["toevoegen", "cijfers", "account", "beheer", "wantlist"]) { await p.goto(`${t.app.url}/#/${at}`); await p.waitForTimeout(300); await measure(p, `${at} op ${width}`); }
      for (const at of ["wantlist", ""]) {
        await p.goto(`${t.app.url}/#/${at}`); await p.waitForTimeout(300);
        await p.locator(".crate button").first().click(); await p.waitForSelector(".tracks li"); await t.landed(p);
        await measure(p, `plaat uit ${at || "collectie"} op ${width}`); await t.close(p);
      }
      await p.goto(`${t.app.url}/#/toevoegen`); await p.fill(".searchbar input", "blue"); await p.keyboard.press("Enter"); await p.waitForSelector(".results li");
      await measure(p, `zoekresultaten op ${width}`);
      // Beheer: inloggen, wachtwoord instellen en het overzicht
      await p.goto(`${t.app.url}/#/beheer/wachtwoord`); await p.click("text=Verzin er een"); await p.click("text=Maak de waarde voor Vercel"); await p.waitForSelector("text=Zet dit in Vercel"); await measure(p, `beheerwachtwoord op ${width}`);
      await p.goto(`${t.app.url}/#/beheer`); await p.fill("[name=password]", "demo-beheerwachtwoord"); await p.keyboard.press("Enter"); await p.waitForSelector(".people button"); await p.waitForSelector(".feed li");
      if (await p.locator(".logins summary").isVisible()) await p.click(".logins summary");
      await measure(p, `beheer op ${width}`);
      // De voorbeeldkast heeft een prijsalarm
      const d = await t.open({ viewport: { width, height: 800 }, reducedMotion: "reduce" }, "/?stijl=nieuw#/voorbeeld");
      await d.waitForSelector(".notice.alarm"); await measure(d, `alarm op ${width}`);
      const tall = await d.evaluate(() => Math.max(...[...document.querySelectorAll(".bar nav a")].map((e) => e.getBoundingClientRect().height)));
      if (tall > 48) wide.add(`menu met alarm op ${width}: ${Math.round(tall)}px hoog`);
      await d.click(".notice.alarm"); await d.waitForSelector(".alarms li"); await measure(d, `alarmlijst op ${width}`);
    }));
    need(!small.size, `tikvlak onder 44 px: ${[...small].join(", ")}`);
  });
  await t.check("N3", async () => need(!faint.size, `contrast onder 4,5: ${[...faint].join(", ")}`));
  await t.check("N4", async () => need(!red.size, `rood klopt niet: ${[...red].join(", ")}`));
  await t.check("N5", async () => need(!wide.size, `te breed: ${[...wide].join(", ")}`));
  await t.check("N7", async () => {
    const p = await t.open({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" }, "/?stijl=nieuw");
    await t.call(p, "POST", "signup", { email: `${randomBytes(5).toString("hex")}@example.com`, password: "lang genoeg wachtwoord", name: "Test" });
    await t.call(p, "POST", "items", { release_id: 1001 });
    await t.call(p, "PUT", "cabinet", { rows: [2, 2] });
    await p.evaluate(() => localStorage.setItem("view", "shelf"));
    await p.reload(); await p.waitForSelector(".caption .open"); await p.evaluate(() => document.fonts.ready);
    const [menu, ...rest] = await p.evaluate(() => [document.querySelector(".bar nav").getBoundingClientRect().top, ...[".open", "p", ".mini"].map((s) => document.querySelector(`.caption ${s}`).getBoundingClientRect().bottom)]);
    need(Math.max(...rest) <= menu, `menu begint op ${menu}, titel, artiest en sterren eindigen op ${rest.map(Math.round)}`);
  });
  await t.check("N6", async () => {
    const p = await t.open({ ...PHONE, reducedMotion: "reduce" }, "/?stijl=nieuw#/voorbeeld");
    await p.waitForSelector(".caption .open");
    await p.evaluate(() => { window.moved = new Set(); const look = () => { for (const a of document.getAnimations()) if (a.playState === "running" && a.effect.getComputedTiming().activeDuration > 0) moved.add(a.animationName ?? a.transitionProperty ?? "script"); requestAnimationFrame(look); }; look(); });
    await p.tap(".caption .open"); await p.waitForSelector(".tracks li"); await t.landed(p); await t.close(p);
    await p.waitForTimeout(300);
    const moved = await p.evaluate(() => [...window.moved]);
    need(!moved.length, `beweegt toch: ${moved.join(", ")}`);
  });
};

/** De echte site: maakt één testaccount aan en verwijdert dat altijd weer. */
async function online(t) {
  await t.check("O1", async () => {
    const r = await fetch(`${LIVE}/`); const h = r.headers;
    need(r.status === 200 && h.get("content-security-policy") && h.get("cache-control")?.includes("no-store") && !h.get("x-robots-tag"), `status ${r.status} of beveiligingsregels ontbreken`);
  });
  await t.check("O2", async () => { for (const at of ["items", "prices", "admin", "export"]) { const s = (await fetch(`${LIVE}/api/${at}`)).status; need(s === 401, `${at} zonder login gaf ${s}`); } need((await fetch(`${LIVE}/api/cron`)).status === 404, "dagelijkse meting is open"); });
  const p = await t.open(PHONE);
  let made = false;
  try {
    await t.check("O3", async () => { const r = await t.call(p, "POST", "signup", { email: `qa-${randomBytes(6).toString("hex")}@example.com`, password: randomBytes(12).toString("hex"), name: "QA-test" }); made = r.status === 201; need(made, `account maken gaf ${r.status}`); });
    if (!made) return;
    await t.check("O4", async () => { const r = await t.call(p, "GET", "search?q=kind%20of%20blue%20miles%20davis"); need(r.results?.length, `zoeken gaf ${r.status} ${r.message ?? ""}`); });
    await t.check("O5", async () => {
      const r = await t.call(p, "POST", "items", { release_id: 249504, list: "wants" }); need(r.status === 201, `toevoegen gaf ${r.status} ${r.message ?? ""}`);
      const { prices } = await t.call(p, "GET", "prices"); need(prices?.[0]?.lowest > 0, "geen prijs van Discogs");
      await p.goto(`${LIVE}/#/wantlist`); await p.reload(); await p.waitForSelector(".price b");
      return `vanaf ${prices[0].lowest} euro`;
    });
    await t.check("O6", async () => { await p.locator(".crate button").first().tap(); await p.waitForSelector(".tracks li"); await t.landed(p); need(await p.evaluate(() => [...document.querySelectorAll("dialog img")].some((i) => i.naturalWidth > 1)), "hoes laadt niet"); });
  } finally {
    if (made) await t.check("O7", async () => { const r = await t.call(p, "DELETE", "account"); need(r.status === 200, `TESTACCOUNT STAAT ER NOG: ${r.status}`); need((await t.call(p, "GET", "me")).user === null, "nog ingelogd"); });
  }
}

const started = Date.now();
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
if (live) await online(kit(browser, { url: LIVE }));
else {
  const names = Object.keys(groups).filter((n) => !only.length || only.includes(n));
  const queue = names.map((name, i) => [name, 8900 + i * 2]);
  // Drie groepen tegelijk, elk met een eigen app en database.
  await Promise.all([0, 1, 2].map(async () => {
    for (let job; (job = queue.shift()); ) {
      const [name, port] = job;
      let app;
      try {
        app = await startApp({ port, mockPort: port + 1, pageSize: 50 });
        await groups[name](kit(browser, app));
      } catch (e) {
        results.push([name, false, `groep brak af: ${e.message.split("\n")[0]}`]);
      } finally {
        await app?.stop();
      }
    }
  }));
}
await browser.close();
results.sort((a, b) => a[0].localeCompare(b[0]));
for (const [id, ok, note] of results) console.log(`${ok ? "goed" : "FOUT"}  ${id}${note ? `  ${note}` : ""}`);
const wrong = results.filter((r) => !r[1]).length;
console.log(`\n${results.length - wrong} goed, ${wrong} fout, ${Math.round((Date.now() - started) / 1000)} s`);
process.exit(wrong ? 1 : 0);
