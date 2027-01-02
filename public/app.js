import { createShelf } from "./shelf.js";
import { findPreviews } from "./previews.js";
import { fly, frameOf } from "./flight.js";
import { artwork, createDemo } from "./demo.js";
import { best, judge } from "./match.js";
import { scan } from "./scanner.js";
import { createCabinetView } from "./cabinet.js";
import { copyOf, NOWHERE } from "./sections.js";
import { adminHash, inventPassword } from "./adminhash.js";

const $app = document.getElementById("app");
const $record = document.getElementById("record");
const $toast = document.getElementById("toast");

/* Hulpfuncties. Tekst gaat altijd via DOM-nodes, nooit via innerHTML. */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "value" || k === "checked") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat(9).filter((c) => c != null && c !== false));
  return el;
}

async function api(method, path, body) {
  if (demo && !path.startsWith("admin/")) return demo(method, path, body);
  const mine = visit;
  let res;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    });
  } catch {
    throw new Error("Geen verbinding. Controleer je internet en probeer het opnieuw.");
  }
  const data = await res.json().catch(() => ({ message: "De server gaf een onleesbaar antwoord." }));
  // Intussen uitgelogd of iemand anders: dit antwoord hoort niet meer bij dit scherm.
  if (mine !== visit) throw Object.assign(new Error(""), { code: "stale" });
  if (res.ok) return data;
  if (data.error === "session") {
    forget();
    $record.close();
    render();
  }
  throw Object.assign(new Error(data.message), { code: data.error });
}

let toastTimer;
function toast(text) {
  if (!text) return;
  $toast.textContent = text;
  // Als popover staat de melding ook boven een open plaat.
  $toast.popover = "manual";
  $toast.hidePopover();
  $toast.showPopover();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    $toast.hidePopover();
    $toast.textContent = "";
  }, 4500);
}

/** Voert een knopactie uit, blokkeert dubbelklikken en toont fouten. */
const act = (fn) => async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await fn();
  } catch (e) {
    toast(e.message);
  } finally {
    button.disabled = false;
  }
};

const euro = new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR" });
// Discogs schrijft bedragen als "€1,234.56".
const money = (text) => (/^€[\d,]+(\.\d+)?$/.test(text ?? "") ? euro.format(Number(text.replace(/[€,]/g, ""))) : text);
const day = new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "long", year: "numeric" });
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const btn = (text, onclick, kind = "") => h("button", { type: "button", class: `btn ${kind}`, onclick }, text);

function star(on) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", on ? "star on" : "star");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M12 1.8l3.1 6.6 7.2.9-5.3 5 1.4 7.1L12 17.9l-6.4 3.5L7 14.3l-5.3-5 7.2-.9z");
  svg.append(path);
  return svg;
}

function cover(item, big) {
  const src = big ? item.cover || item.thumb : item.thumb || item.cover;
  const blank = () => h("span", { class: "cover" }, item.title);
  if (!src) return blank();
  const img = h("img", { class: "cover", src, alt: "", loading: "lazy" });
  img.addEventListener("error", () => img.replaceWith(blank()), { once: true });
  return img;
}

/* Toestand */
let me = null;
let visit = 0; // loopt op bij elk vertrek van een gebruiker
let demo = null; // voorbeeldkast in de browser, zonder server
let items = [];
let sections = []; // vakken van de kast, op volgorde
let cabinet = []; // vorm van de kast: vakken per rij
let cabinetView = null;
let syncing = null;
const filters = { q: "", format: "", genre: "", label: "", decade: "", sort: "added" };
let lastSearch = { q: "", page: 1, pages: 0, results: null };
let stopCamera = () => {};
let recheck = () => {}; // toetst de zoekresultaten opnieuw aan je kast

/** Wist alles wat bij de vorige gebruiker hoort. */
function forget() {
  visit++;
  me = null;
  demo = null;
  items = [];
  sections = [];
  cabinet = [];
  cabinetView = null;
  cabinetHits = null;
  shelfItem = null;
  goal = null;
  syncing = null;
  prices = new Map();
  clearTimeout(typing);
  alerts = [];
  alertTicket++;
  lastSearch = { q: "", page: 1, pages: 0, results: null };
  Object.assign(filters, { q: "", format: "", genre: "", label: "", decade: "", sort: "added" });
}

/** Voor werk in stappen: verzoeken die stoppen zodra deze gebruiker weg is, ook na een wachttijd. */
function bound() {
  const mine = visit;
  const check = () => { if (mine !== visit) throw Object.assign(new Error(""), { code: "stale" }); };
  return { api: async (...args) => { check(); return api(...args); }, load: async () => { check(); await load(); } };
}

const collection = () => items.filter((i) => i.list === "collection");
const wants = () => items.filter((i) => i.list === "wants");
const localOnly = () => items.filter((i) => !i.on_discogs);
const decade = (i) => (i.year ? `${Math.floor(i.year / 10) * 10}` : "");
const formatName = (i) => (i.format ?? "").split(",")[0];

async function load() {
  const had = sections.length;
  ({ items, sections = [], cabinet = [] } = await api("GET", "items"));
  // Wie zijn kast heeft ingedeeld, ziet hem ook zo.
  if (!had && sections.length) filters.sort = "home";
  if (!sections.length && filters.sort === "home") filters.sort = "added";
}

const route = () => location.hash.replace(/^#\/?/, "").split("/");

/* Synchroniseren */
async function runSync() {
  if (syncing) return;
  syncing = "Discogs ophalen";
  showSync();
  const { api, load } = bound();
  try {
    let step = {};
    while (!step.done) {
      try {
        step = await api("POST", "sync", { run: step.run });
        syncing = `${step.list === "wants" ? "Wantlist" : "Collectie"} ophalen, pagina ${step.page} van ${step.pages}`;
      } catch (e) {
        if (e.code !== "rate_limit") throw e;
        syncing = "Discogs vraagt om een minuut pauze, daarna gaan we verder";
        showSync();
        await new Promise((r) => setTimeout(r, 61_000));
      }
      showSync();
    }
    me = (await api("GET", "me")).user;
    await load();
  } catch (e) {
    if (e.code === "stale") return;
    if (e.code !== "sync_replaced") toast(e.message);
  }
  syncing = null;
  // Niet hertekenen terwijl iemand zoekt of typt.
  if (route()[0] !== "toevoegen" && !document.querySelector(".gate")) render();
  else showSync();
}

function showSync() {
  const el = document.getElementById("sync");
  if (!el) return;
  el.textContent = syncing ?? "";
  el.hidden = !syncing;
}

async function runPush() {
  let left = Infinity;
  while (left) {
    const before = left;
    left = (await api("POST", "push")).left;
    if (left >= before) break;
  }
  await load();
  render();
  toast("Je platen staan nu ook op Discogs");
}

/* Schermen */
const LEGAL = "Deze app gebruikt de API van Discogs, maar is niet verbonden aan, gesponsord of goedgekeurd door Discogs. ‘Discogs’ is een handelsmerk van Zink Media, LLC.";

const MESSAGES = {
  denied: "Je hebt de toegang bij Discogs niet goedgekeurd. Er is niets gewijzigd.",
  expired: "De aanmelding bij Discogs is verlopen. Probeer het opnieuw.",
  taken: "Dit Discogs-account is al aan een ander account gekoppeld. Log in met Discogs om dat te openen.",
  other: "Er is al een ander Discogs-account gekoppeld. Ontkoppel dat eerst.",
  not_configured: "De Discogs-sleutels zijn nog niet ingesteld op deze server.",
  discogs_down: "Discogs is niet bereikbaar. Probeer het zo nog eens.",
  rate_limit: "Discogs krijgt nu te veel verzoeken. Wacht een minuut.",
  too_many: "Te veel pogingen. Probeer het over een kwartier opnieuw.",
};

/** Eigen abstracte hoezen voor het schap op de inlogpagina. */
function welcomeShelf() {
  const list = Array.from({ length: 24 }, (_, i) => ({ artist: "Platenkast", title: "", catno: `PK ${i + 1}`, cover: artwork(i) }));
  shelf = createShelf({ items: list, start: 4, label: "Voorbeeld van een schap met platen" });
  setTimeout(() => shelf?.root.isConnected && !me && shelf.spinTo(11), 500);
  return shelf.root;
}

function welcome() {
  let mode = "login";
  const error = h("p", { class: "error", role: "alert" });
  const name = h("label", { hidden: true }, "Naam", h("input", { name: "name", autocomplete: "nickname", maxlength: 60 }));
  const password = h("input", { name: "password", type: "password", required: true, autocomplete: "current-password" });
  const hint = h("span", { class: "soft", hidden: true }, "Minstens 10 tekens");
  const submit = h("button", { class: "btn quiet" }, "Inloggen");
  const swap = h("button", { type: "button", class: "link" }, "Nog geen account? Maak er een");
  swap.addEventListener("click", () => {
    mode = mode === "login" ? "signup" : "login";
    const fresh = mode === "signup";
    name.hidden = hint.hidden = !fresh;
    password.autocomplete = fresh ? "new-password" : "current-password";
    submit.textContent = fresh ? "Account maken" : "Inloggen";
    swap.textContent = fresh ? "Heb je al een account? Log in" : "Nog geen account? Maak er een";
    error.textContent = "";
  });
  const form = h(
    "form",
    {
      onsubmit: async (e) => {
        e.preventDefault();
        submit.disabled = true;
        error.textContent = "";
        try {
          await api("POST", mode, Object.fromEntries(new FormData(form)));
          await start();
        } catch (err) {
          error.textContent = err.message;
        }
        submit.disabled = false;
      },
    },
    name,
    h("label", {}, "E-mailadres", h("input", { name: "email", type: "email", required: true, autocomplete: "email" })),
    h("label", {}, "Wachtwoord", password, hint),
    error,
    submit,
  );
  return h(
    "div",
    { class: "welcome" },
    h(
      "section",
      { class: "poster" },
      h("h1", {}, "Je platenkast, overal bij je"),
      welcomeShelf(),
    ),
    h(
      "main",
      { class: "door" },
      h("p", { class: "lead" }, "Blader door je collectie, geef sterren en houd bij wat je draait."),
      h("a", { class: "btn", href: "/auth/discogs" }, "Inloggen met Discogs"),
      h("p", { class: "soft" }, "Of gebruik je e-mailadres. Discogs koppelen kan ook later."),
      form,
      swap,
      h("a", { class: "demo-link", href: "#/voorbeeld" }, "Bekijk eerst een voorbeeldkast"),
      h("p", { class: "legal" }, LEGAL),
    ),
  );
}

/* Waar je een plaat kunt kopen: Discogs opent precies deze persing, de andere winkels zoeken op artiest en titel. */
function shops(item) {
  const artist = /^(various|unknown artist|onbekend)$/i.test(item.artist) ? "" : item.artist;
  const words = `${artist} ${item.title}`.trim();
  const medium = /vinyl/i.test(item.format ?? "") ? " lp" : /^cd/i.test(item.format ?? "") ? " cd" : "";
  return {
    discogs: `https://www.discogs.com/sell/release/${item.release_id}`,
    bol: `https://www.bol.com/nl/nl/s/?${new URLSearchParams({ searchtext: words + medium })}`,
    marktplaats: `https://www.marktplaats.nl/q/${encodeURIComponent(words.replaceAll("/", " ")).replaceAll("%20", "+")}/`,
  };
}

/* Prijsverloop: de laagste vraagprijs op Discogs, die Platenkast zelf elke dag meet. */
let prices = new Map();
async function loadPrices() {
  prices = new Map((await api("GET", "prices")).prices.map((p) => [p.release_id, p]));
}
/** "12% gedaald", of null zolang er geen meting van toen is. */
function change(now, then) {
  if (!now || !then) return null;
  const pct = Math.round((now / then - 1) * 100);
  return pct ? `${Math.abs(pct)}% ${pct < 0 ? "gedaald" : "gestegen"}` : "gelijk gebleven";
}
function priceTag(id) {
  const p = prices.get(id);
  if (!p) return "";
  if (!p.lowest) return "Nu niet te koop";
  const month = change(p.lowest, p.month);
  return [h("b", {}, `Vanaf ${euro.format(p.lowest)}`), month && h("span", { class: "soft" }, `${month} in 30 dagen`)].filter(Boolean);
}
function priceTrend(id) {
  const p = prices.get(id);
  if (!p) return [];
  const row = (label, then, days) => {
    const ready = new Date(Date.parse(p.since) + days * 864e5);
    const text = change(p.lowest, then);
    return [h("dt", {}, label), h("dd", {}, text ? `${text}, was ${euro.format(then)}` : !p.lowest ? "Nu niet te koop" : ready > Date.now() ? `Bekend vanaf ${day.format(ready)}` : "Geen prijs bekend van toen")];
  };
  return [row("Afgelopen 30 dagen", p.month, 30), row("Afgelopen jaar", p.year, 365)];
}
/* Prijsalarm: meldingen van platen die op of onder je grens te koop staan. De server haalt de prijs daarvoor vers op. */
let alerts = [];
let alertTicket = 0;
async function loadAlerts() {
  const mine = ++alertTicket;
  let fresh = [];
  try {
    if (wants().some((i) => i.alert)) fresh = (await api("POST", "alerts")).alerts;
  } catch {
    // Zonder verse prijs geen bedrag.
    fresh = alerts.map((a) => ({ ...a, price: null }));
  }
  if (mine !== alertTicket) return;
  alerts = fresh;
  drawAlerts();
}
const openAlerts = () => alerts.map((a) => [a, wants().find((i) => i.release_id === a.release_id)]).filter(([, item]) => item);
async function seeAlert(id) {
  await api("PUT", `alerts/${id}/seen`);
  alerts = alerts.filter((a) => a.release_id !== id);
  drawAlerts();
}
function drawAlerts() {
  const open = openAlerts();
  const badge = document.getElementById("badge");
  if (badge) {
    badge.textContent = open.length || "";
    badge.setAttribute("aria-label", count(open.length, "melding", "meldingen"));
    badge.hidden = !open.length;
  }
  const box = document.getElementById("alerts");
  if (!box) return;
  if (!open.length) return box.replaceChildren();
  if (route()[0] !== "wantlist")
    return box.replaceChildren(h("a", { class: "notice alarm", href: "#/wantlist" }, h("strong", {}, open.length === 1 ? `Prijsalarm voor ${open[0][1].title}` : `Prijsalarm voor ${open.length} platen`), h("span", { class: "more" }, "Bekijk")));
  box.replaceChildren(
    h("section", { class: "alarms" },
      h("h2", {}, "Prijsalarm"),
      h("ul", {}, open.map(([a, item]) => h("li", { class: "alarm" },
        cover(item),
        h("div", {},
          h("button", { type: "button", class: "link open", onclick: () => openRecord(item) }, item.title),
          h("p", { class: "soft" }, item.artist),
          h("p", {}, a.price ? [h("b", {}, `Nu vanaf ${euro.format(a.price)}`), `, jouw grens is ${euro.format(a.max)}`] : "Tijd om te kijken op Discogs. De prijs van dit moment is nu niet op te halen.")),
        h("div", { class: "actions" },
          !demo && away(shops(item).discogs, "Bekijk op Discogs", { class: "btn pink", onclick: () => seeAlert(item.release_id).catch(() => {}) }),
          btn("Gezien", act(() => seeAlert(item.release_id)), "quiet"))))),
      h("p", { class: "soft" }, "Prijzen zijn zonder verzendkosten. Kijk bij de verkoper naar de staat van de plaat.")),
  );
}
// Een tabblad dat lang openstaat houdt zo geen oude prijs in beeld.
const recheckAlerts = () => me && !document.hidden && loadAlerts();
document.addEventListener("visibilitychange", recheckAlerts);
setInterval(recheckAlerts, 30 * 60_000);

/** Leest "17,50", "17.50" en "1.250,50" als bedrag. */
function amount(text) {
  const s = text.replace(/[€\s]/g, "");
  const plain = s.includes(",") || /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replaceAll(".", "").replace(",", ".") : s;
  return /^\d+(\.\d{1,2})?$/.test(plain) ? Number(plain) : NaN;
}

/* Notities die nog niet op de server staan, bijvoorbeeld zonder verbinding. Elk concept hoort bij één gebruiker. */
const drafts = new Map();
const saving = new Set();
const who = () => me && (demo ? "voorbeeld" : me.email || `discogs:${me.discogs}`);
const draftKey = (owner, release) => `${release} ${owner}`;
async function saveNote(owner, release, text) {
  const key = draftKey(owner, release);
  drafts.set(key, { owner, release, text });
  // Is iemand anders ingelogd, of niemand, dan wacht het concept op zijn eigenaar.
  if (saving.has(key) || who() !== owner) return;
  saving.add(key);
  try {
    while (drafts.has(key) && who() === owner) {
      const sent = drafts.get(key);
      const saved = (await api("PUT", `releases/${release}/note`, { note: sent.text })).note;
      if (drafts.get(key) === sent) drafts.delete(key);
      if (who() !== owner) return;
      for (const i of items) if (i.release_id === release) i.note = saved;
    }
    if (who() === owner) toast("Notitie bewaard");
  } catch (e) {
    toast(e.message);
  } finally {
    saving.delete(key);
  }
}
const sendDrafts = () => { for (const d of [...drafts.values()]) if (d.owner === who()) saveNote(d.owner, d.release, d.text); };
window.addEventListener("online", sendDrafts);

/** Het alarm instellen, wijzigen en uitzetten bij een plaat op de wantlist. */
function alarmForm(item, own) {
  const input = h("input", { inputmode: "decimal", autocomplete: "off", maxlength: 12, placeholder: "17,50" });
  const save = h("button", { class: "btn" });
  const state = h("p", { role: "status" });
  const draw = () => {
    const max = own()?.alert;
    input.value = max ? max.toLocaleString("nl-NL", { minimumFractionDigits: max % 1 ? 2 : 0, maximumFractionDigits: 2 }) : "";
    save.textContent = max ? "Grens wijzigen" : "Alarm aanzetten";
    off.hidden = !max;
    state.textContent = max ? `Het alarm staat aan, tot en met ${euro.format(max)}.` : "";
    state.hidden = !max;
  };
  const store = async (max) => {
    await api(max ? "PUT" : "DELETE", `alerts/${item.release_id}`, max ? { max } : undefined);
    const mine = own();
    if (mine) mine.alert = max;
    draw();
    await loadAlerts();
    const hit = max && alerts.some((a) => a.release_id === item.release_id);
    toast(!max ? "Prijsalarm staat uit" : hit ? "Prijsalarm staat aan, en deze plaat is er nu al voor te koop" : "Prijsalarm staat aan");
  };
  const off = h("button", { type: "button", class: "link", onclick: act(() => store(null)) }, "Alarm uitzetten");
  const form = h("form", { class: "alarm-form", onsubmit: async (e) => {
    e.preventDefault();
    const max = amount(input.value);
    if (!(max > 0 && max <= 100_000)) return toast("Vul een bedrag in, bijvoorbeeld 17,50");
    save.disabled = true;
    await store(max).catch((err) => toast(err.message));
    save.disabled = false;
  } }, h("label", {}, "Hoogste prijs in euro", input), save);
  draw();
  return h("section", { class: "shops" }, h("h3", {}, "Prijsalarm"), state, form, off,
    h("p", { class: "soft" }, "Je krijgt een melding in Platenkast als de plaat op Discogs voor dit bedrag of minder te koop staat. We kijken meestal één keer per dag en als je de app opent. De prijs is zonder verzendkosten en zegt niets over de staat van de plaat."));
}
const away = (href, text, props) => h("a", { href, target: "_blank", rel: "noopener noreferrer", ...props }, text);

function tile(item) {
  return h(
    "li",
    {},
    h(
      "button",
      { type: "button", onclick: (e) => openRecord(item, e.currentTarget.querySelector(".cover")) },
      cover(item),
      h("strong", {}, item.title),
      h("span", { class: "soft" }, item.artist),
      item.rating > 0 && h("span", { class: "mini", role: "img", "aria-label": `${item.rating} van 5 sterren` }, [1, 2, 3, 4, 5].map((n) => star(n <= item.rating))),
    ),
    item.list === "wants" && h("p", { class: "price", "data-release": item.release_id }, priceTag(item.release_id)),
    item.list === "wants" && item.alert && h("p", { class: "soft" }, `Alarm tot ${euro.format(item.alert)}`),
    item.list === "wants" && !demo && away(shops(item).discogs, "Koop op Discogs", { class: "buy", "aria-label": `Koop ${item.title} op Discogs` }),
  );
}

const SORTS = {
  added: ["Laatst toegevoegd", (a, b) => b.added_at - a.added_at],
  artist: ["Artiest", (a, b) => a.artist.replace(/^the /i, "").localeCompare(b.artist.replace(/^the /i, ""), "nl") || (a.year ?? 0) - (b.year ?? 0)],
  title: ["Titel", (a, b) => a.title.localeCompare(b.title, "nl")],
  year: ["Jaar", (a, b) => (a.year ?? 9999) - (b.year ?? 9999)],
  catno: ["Catalogusnummer", (a, b) => (a.label ?? "").localeCompare(b.label ?? "", "nl") || (a.catno ?? "").localeCompare(b.catno ?? "", "nl", { numeric: true })],
  rating: ["Hoogste rating", (a, b) => b.rating - a.rating],
  dusty: ["Langst niet gedraaid", (a, b) => (a.last_played ?? 0) - (b.last_played ?? 0)],
  home: ["Zoals thuis", (a, b) => shelfOrder(a) - shelfOrder(b) || SORTS.artist[1](a, b)],
};

/* De kast zoals thuis: vak voor vak, en daarbinnen op artiest. */
const shelfOrder = (i) => { const n = sections.findIndex((s) => s.id === i.section_id); return n < 0 ? sections.length : n; };
const sectionName = (id) => sections.find((s) => s.id === id)?.name ?? NOWHERE;
// Zoeken laat de kast dan heel en beweegt hem naar de plaat.
const seeking = () => view === "shelf" && filters.sort === "home";
let goal = null; // plaat waar de kast naartoe beweegt zodra hij er weer staat
let hit = -1;

function hits() {
  if (!shelf || !seeking() || !filters.q.trim()) return [];
  const found = new Set(filtered(filters.q).map((i) => i.id));
  return shelf.items.flatMap((i, n) => (found.has(i.id) ? [n] : []));
}
function drawFound(n = 0) {
  const line = document.getElementById("found");
  const list = hits();
  line.hidden = !shelf || !seeking() || !filters.q.trim();
  if (line.hidden) return;
  if (!list.length) return line.replaceChildren("Niet gevonden. Pas je zoekopdracht of filters aan.");
  hit = (n + list.length) % list.length;
  const item = shelf.items[list[hit]];
  line.replaceChildren(h("span", {}, `${list.length > 1 ? `${hit + 1} van ${list.length}, in ` : "Staat in "}`, h("strong", {}, sectionName(item.section_id))), ...(list.length > 1 ? [btn("Volgende", () => drawFound(hit + 1), "quiet")] : []));
  shelfItem = item.id;
  shelf.seek(list[hit]);
}
let typing;
function searchCrate(q) {
  filters.q = q;
  if (!shelf || !seeking()) return drawCrate();
  clearTimeout(typing);
  typing = setTimeout(drawFound, 220);
}

/** Vakken boven de kast: tik erop en de kast beweegt erheen. */
function drawSections(list) {
  const row = document.getElementById("sections");
  const counts = new Map();
  for (const i of list) counts.set(shelfOrder(i), (counts.get(shelfOrder(i)) ?? 0) + 1);
  const names = [...sections.map((s) => s.name), counts.has(sections.length) && NOWHERE].filter(Boolean);
  row.replaceChildren(
    ...(sections.length ? names.map((name, n) => h("button", { type: "button", "data-n": n, disabled: !counts.has(n), "aria-label": `Naar ${name}, ${count(counts.get(n) ?? 0, "plaat", "platen")}`, onclick: () => jumpTo(n) }, name)) : []),
    h("a", { href: "#/indelen" }, sections.length ? "Indelen" : "Deel je kast in zoals thuis"),
  );
}
function markSection(n) {
  const row = document.getElementById("sections");
  for (const b of row?.querySelectorAll("button") ?? []) {
    const on = Number(b.dataset.n) === n;
    if (on === b.hasAttribute("aria-current")) continue;
    on ? b.setAttribute("aria-current", "true") : b.removeAttribute("aria-current");
    if (on) row.scrollTo({ left: b.offsetLeft - (row.clientWidth - b.offsetWidth) / 2, behavior: still.matches ? "instant" : "smooth" });
  }
}
function jumpTo(n) {
  if (filters.sort !== "home") {
    filters.sort = "home";
    const sort = document.querySelector('[aria-label="Sorteren"]');
    if (sort) sort.value = "home";
    drawCrate();
  }
  if (view === "grid") return document.getElementById(`vak-${n}`)?.scrollIntoView({ behavior: still.matches ? "auto" : "smooth", block: "start" });
  const first = shelf?.items.findIndex((i) => shelfOrder(i) === n) ?? -1;
  if (first < 0) return;
  // Net hertekend: wacht tot het schap zijn maten kent.
  const mine = shelf;
  requestAnimationFrame(() => requestAnimationFrame(() => mine === shelf && mine.spinTo(first)));
}
/** Toont een plaat op haar plek in de kast, los van zoekopdracht en filters. */
function showAtHome(id) {
  Object.assign(filters, { q: "", format: "", genre: "", label: "", decade: "", sort: "home" });
  view = "shelf";
  goal = id;
  if (route()[0]) location.hash = "#/";
  else render();
}

function filtered(q = seeking() ? "" : filters.q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return collection()
    .filter((i) => {
      const text = [i.artist, i.title, i.label, i.catno, i.year, i.note, ...i.styles].join(" ").toLowerCase();
      return (
        words.every((w) => text.includes(w)) &&
        (!filters.format || formatName(i) === filters.format) &&
        (!filters.genre || i.genres.includes(filters.genre)) &&
        (!filters.label || i.label === filters.label) &&
        (!filters.decade || decade(i) === filters.decade)
      );
    })
    .sort(SORTS[filters.sort][1]);
}

function picker(key, label, options) {
  return h(
    "select",
    { "aria-label": label, onchange: (e) => { filters[key] = e.target.value; drawCrate(); } },
    options.map(([value, text]) => h("option", { value, selected: filters[key] === value }, text)),
  );
}

let view = ["grid", "cabinet"].includes(localStorage.getItem("view")) ? localStorage.getItem("view") : "shelf";
let shelf = null;
let cabinetHits = null; // gevonden platen zolang er gezocht of gefilterd wordt
let shelfItem = null; // onthoudt waar je gebleven was

function dropShelf() {
  shelf?.destroy();
  shelf = null;
}

function drawCrate() {
  const crate = document.getElementById("crate");
  if (!crate) return;
  dropShelf();
  const list = filtered();
  if (view === "cabinet") {
    for (const id of ["nothing", "found"]) document.getElementById(id).hidden = true;
    document.getElementById("sections").replaceChildren();
    const narrowed = ["q", "format", "genre", "label", "decade"].some((key) => filters[key].trim());
    cabinetView ??= createCabinetView({
      h, btn, act, toast, count, cover, still, shrink, ...bound(), collection, goTo: goToSection,
      me: () => me, demo: () => Boolean(demo), sections: () => sections, cabinet: () => cabinet, matches: () => cabinetHits,
    });
    cabinetHits = narrowed ? new Set(list.map((i) => i.id)) : null;
    // Ruimte voor kast en bak samen: filters alleen als er een aan staat.
    document.querySelector(".filters").classList.toggle("bare", ["format", "genre", "label", "decade"].every((key) => !filters[key]));
    return cabinetView.show(crate);
  }
  document.querySelector(".filters").classList.remove("bare");
  document.getElementById("nothing").hidden = list.length > 0;
  drawSections(list);
  if (!shelf) document.getElementById("found").hidden = true;
  if (!list.length) return crate.replaceChildren();
  if (view === "grid" && filters.sort === "home")
    return crate.replaceChildren(...[...new Set(list.map(shelfOrder))].map((n) => h("section", { class: "section", id: `vak-${n}` }, h("h2", {}, sections[n]?.name ?? NOWHERE), h("ul", { class: "crate" }, list.filter((i) => shelfOrder(i) === n).map(tile)))));
  if (view === "grid") return crate.replaceChildren(h("ul", { class: "crate" }, list.map(tile)));

  const caption = h("div", { class: "caption", "aria-live": "polite" });
  shelf = createShelf({
    items: list,
    label: "Je platen op een schap",
    start: Math.max(0, list.findIndex((i) => i.id === shelfItem)),
    onOpen: (item) => openRecord(item),
    onActive: (item, n, hovered) => {
      if (!hovered) shelfItem = item.id;
      markSection(filters.sort === "home" ? shelfOrder(item) : -1);
      caption.replaceChildren(
        h("button", { type: "button", class: "link open", onclick: () => openRecord(item) }, item.title),
        h("p", {}, [item.artist, item.year].filter(Boolean).join(", ")),
        h("div", { class: "mini", role: "img", "aria-label": item.rating ? `${item.rating} van 5 sterren` : "Nog geen rating" }, [1, 2, 3, 4, 5].map((k) => star(k <= item.rating))),
        h("p", { class: "soft" }, [sections.length > 0 && sectionName(item.section_id), `${n + 1} van ${list.length}`].filter(Boolean).join(" · ")),
      );
    },
  });
  crate.replaceChildren(shelf.root, caption);
  const n = goal ? list.findIndex((i) => i.id === goal) : -1;
  goal = null;
  if (n >= 0) {
    shelf.root.focus({ preventScroll: true });
    shelf.root.scrollIntoView({ block: "center" });
    shelf.seek(n);
  } else drawFound();
}

function pickRandom() {
  const list = filtered();
  if (!list.length) return toast("Geen plaat past bij deze filters");
  const n = Math.floor(Math.random() * list.length);
  if (!shelf) return openRecord(list[n]);
  shelf.spinTo(n);
  const mine = shelf;
  setTimeout(() => shelf === mine && !$record.open && openRecord(list[n]), 1300);
}

function library() {
  const mine = collection();
  if (!mine.length)
    return [
      h("h1", {}, "Je collectie"),
      h(
        "div",
        { class: "empty" },
        h("p", { class: "lead" }, me.discogs ? "Er staan nog geen platen in je collectie op Discogs. Zoek je eerste plaat op." : "Zoek je eerste plaat op, of koppel Discogs om je hele collectie in één keer binnen te halen."),
        h("div", { class: "actions" }, h("a", { class: "btn", href: "#/toevoegen" }, "Plaat toevoegen"), !me.discogs && h("a", { class: "btn quiet", href: "/auth/discogs" }, "Discogs koppelen")),
      ),
    ];
  const uniq = (fn) => [...new Set(mine.flatMap(fn).filter(Boolean))].sort((a, b) => a.localeCompare(b, "nl"));
  const choice = (all, list, suffix = "") => [["", all], ...list.map((v) => [v, suffix ? `${suffix} ${v}` : v])];
  for (const [key, list] of [["format", uniq(formatName)], ["genre", uniq((i) => i.genres)], ["label", uniq((i) => i.label)], ["decade", uniq(decade)]])
    if (!list.includes(filters[key])) filters[key] = "";
  const page = [
    h(
      "div",
      { class: "head" },
      h("div", {}, h("h1", {}, "Je collectie"), h("p", { class: "soft" }, count(mine.length, "plaat", "platen"))),
      h(
        "div",
        { class: "actions" },
        h("div", { class: "switch", role: "group", "aria-label": "Weergave" }, [["cabinet", "Kast"], ["shelf", "Schap"], ["grid", "Raster"]].map(([key, text]) =>
          h("button", { type: "button", "aria-pressed": String(view === key), onclick: (e) => {
            view = key;
            localStorage.setItem("view", key);
            for (const b of e.currentTarget.parentNode.children) b.setAttribute("aria-pressed", String(b === e.currentTarget));
            drawCrate();
          } }, text))),
      ),
    ),
    h(
      "div",
      { class: "filters" },
      h("input", { type: "search", placeholder: "Zoek in je collectie", "aria-label": "Zoek in je collectie", value: filters.q, oninput: (e) => searchCrate(e.target.value), onkeydown: (e) => {
        if (e.key !== "Enter" || !seeking()) return;
        // Op een telefoon eerst het toetsenbord weg, zodat je de kast ziet.
        if (matchMedia("(pointer: coarse)").matches) e.target.blur();
        else drawFound(hit + 1);
      } }),
      h("div", { class: "picks" },
      btn("Kies een plaat voor me", pickRandom, "pink"),
      canScan && matchMedia("(pointer: coarse)").matches && h("a", { class: "btn quiet", href: "#/toevoegen/scan" }, "Heb ik deze al?"),
      picker("format", "Formaat", choice("Alle formaten", uniq(formatName))),
      picker("genre", "Genre", choice("Alle genres", uniq((i) => i.genres))),
      picker("label", "Label", choice("Alle labels", uniq((i) => i.label))),
      picker("decade", "Decennium", choice("Alle jaren", uniq(decade), "Jaren")),
      picker("sort", "Sorteren", Object.entries(SORTS).filter(([k]) => k !== "home" || sections.length).map(([k, [text]]) => [k, text]))),
    ),
    h("p", { id: "nothing", class: "lead", hidden: true }, "Geen platen gevonden. Pas je zoekopdracht of filters aan."),
    h("div", { id: "sections", class: "jump", role: "group", "aria-label": "Vakken" }),
    h("p", { id: "found", class: "found", role: "status", hidden: true }),
    h("div", { id: "crate" }),
  ];
  queueMicrotask(drawCrate);
  return page;
}

function wantlist() {
  const list = wants();
  const crate = h("ul", { class: "crate" }, list.map(tile));
  const draw = async () => {
    await loadPrices();
    for (const el of crate.querySelectorAll(".price")) el.replaceChildren(...[priceTag(Number(el.dataset.release))].flat());
  };
  // Meet rustig bij wat vandaag nog niet gemeten is, zolang dit scherm openstaat.
  const follow = async () => {
    loadAlerts().then(draw).catch(() => {});
    await draw();
    for (let done = false; !done && crate.isConnected; ) {
      ({ done } = await api("POST", "prices"));
      if (!crate.isConnected) return;
      await Promise.all([draw(), loadAlerts()]);
      if (!done) await new Promise((ok) => setTimeout(ok, 12_000));
    }
  };
  if (list.length) follow().catch(() => {});
  return [
    h("div", { class: "head" }, h("div", {}, h("h1", {}, "Wantlist"), h("p", { class: "soft" }, count(list.length, "plaat", "platen"), list.length > 0 && !list.some((i) => i.alert) && ". Open een plaat om een prijsalarm in te stellen."))),
    list.length
      ? crate
      : h("div", { class: "empty" }, h("p", { class: "lead" }, "Kom je iets tegen dat je wilt hebben? Zoek het op en zet het op je wantlist."), h("a", { class: "btn", href: "#/toevoegen" }, "Plaat zoeken")),
  ];
}

async function add(release_id, list) {
  await api("POST", "items", { release_id, list });
  await load();
  toast(list === "wants" ? "Op je wantlist gezet" : "Toegevoegd aan je collectie");
}

const canScan = Boolean(navigator.mediaDevices?.getUserMedia);
const isBarcode = (q) => /^\d{8,14}$/.test(q.replace(/[\s-]/g, ""));
const edition = (i) => [i.year, i.format, i.label, i.catno].filter(Boolean).join(", ");

function resultRow(r) {
  const li = h("li");
  const draw = () => {
    const owned = collection().filter((i) => i.release_id === r.release_id);
    const wanted = wants().some((i) => i.release_id === r.release_id);
    const addTo = (list) => act(async () => { await add(r.release_id, list); recheck(); });
    const mine = owned.length ? {} : best([r], collection());
    const wish = owned.length || wanted ? {} : best([r], wants());
    li.replaceChildren(
      cover(r),
      h(
        "div",
        {},
        h("button", { type: "button", class: "link open", onclick: () => openRecord(owned[0] ?? r, li.querySelector(".cover")) }, r.title),
        h("p", { class: "soft" }, [r.year, r.country, r.format, r.label, r.catno].filter(Boolean).join(", ")),
        owned.length > 0 && h("p", {}, h("strong", {}, owned.length === 1 ? "In je collectie" : `${owned.length} keer in je collectie`)),
        mine.kind && h("p", {}, h("strong", {}, mine.kind === "pressing" ? "Andere persing in je collectie" : "Lijkt op een plaat in je collectie"), h("span", { class: "soft" }, ` ${edition(mine.items[0])}`)),
        wish.kind && h("p", {}, h("strong", {}, wish.kind === "pressing" ? "Andere persing op je wantlist" : "Lijkt op een plaat op je wantlist")),
      ),
      h(
        "div",
        { class: "actions" },
        btn(owned.length ? "Nog een exemplaar" : "Toevoegen", addTo("collection"), owned.length ? "quiet" : ""),
        !owned.length && (wanted ? h("span", { class: "soft" }, "Op je wantlist") : btn("Wantlist", addTo("wants"), "quiet")),
      ),
    );
  };
  draw();
  return li;
}

/** Het antwoord op "heb ik deze al?", met jouw exemplaar uit het schap. */
function verdict(found) {
  const { tone, title, text, show } = found;
  const [item] = show;
  const box = h("section", { class: `verdict ${tone}` }, h("h2", {}, title), text && h("p", {}, text));
  if (show.length > 1) box.append(h("ul", { class: "crate small" }, show.slice(0, 12).map(tile)));
  if (show.length !== 1) return box;
  const list = collection().sort(SORTS[filters.sort][1]);
  const at = list.indexOf(item);
  const mine = (shelf = createShelf({ items: list, label: "Jouw exemplaar op het schap", start: still.matches ? at : Math.max(0, at - 9), onOpen: (i) => openRecord(i) }));
  box.append(mine.root, h("div", { class: "yours" },
    h("button", { type: "button", class: "link open", onclick: () => openRecord(item) }, item.title),
    h("p", {}, item.artist),
    h("p", { class: "soft" }, `Jouw exemplaar: ${edition(item)}`)));
  // De rij bladert naar jouw plaat, die daarna naar voren draait tot je zelf gaat bladeren.
  const turn = async () => {
    if (shelf !== mine || $record.open) return;
    await mine.present(at);
    mine.root.addEventListener("scroll", () => !$record.open && mine.release(), { once: true });
  };
  setTimeout(() => {
    if (shelf !== mine) return;
    mine.spinTo(at);
    setTimeout(turn, still.matches ? 100 : 1100);
  }, 250);
  return box;
}

/** Verkleint een foto tot JPEG, zodat hij snel verstuurd is. */
async function shrink(file, { edge = 1400, area = Infinity } = {}) {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height), Math.sqrt(area / (bitmap.width * bitmap.height)));
    const canvas = h("canvas", { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const jpeg = canvas.toDataURL("image/jpeg", 0.85);
    return jpeg.length < 2_900_000 ? jpeg : canvas.toDataURL("image/jpeg", 0.6);
  } catch {
    throw new Error("Deze foto kan niet worden gelezen. Maak een nieuwe.");
  }
}

function addScreen() {
  const results = h("ul", { class: "results" });
  const status = h("p", { class: "lead", role: "status" });
  const answer = h("div", { role: "status" });
  const more = btn("Meer resultaten", null, "quiet");
  const input = h("input", { type: "search", name: "q", required: true, placeholder: "Artiest, titel of nummer", "aria-label": "Zoek op Discogs", value: lastSearch.q });
  const video = h("video", { playsinline: true, muted: true });
  const lamp = btn("Lamp aan", null, "quiet");
  const tip = h("p", { class: "lead", role: "status" });
  const viewer = h("div", { class: "viewer", hidden: true }, h("div", { class: "window" }, video), tip, h("div", { class: "actions" }, btn("Stoppen", () => stopCamera(), "quiet"), lamp));
  let latest = 0;

  const clear = () => {
    dropShelf();
    for (const el of [results, answer]) el.replaceChildren();
    more.hidden = again.hidden = true;
    shot.hidden = true;
  };
  const draw = () => {
    dropShelf();
    const found = lastSearch.results && judge(lastSearch.results, items, isBarcode(lastSearch.q));
    answer.replaceChildren(...(found ? [verdict(found)] : []));
    results.replaceChildren(...(lastSearch.results ?? []).map(resultRow));
    more.hidden = lastSearch.page >= lastSearch.pages;
    again.hidden = !canScan || !isBarcode(lastSearch.q);
    status.textContent = lastSearch.results && !lastSearch.results.length ? isBarcode(lastSearch.q) ? `Discogs kent barcode ${lastSearch.q} niet, dus we weten niet of je deze hebt. Zoek op artiest en titel.` : "Niets gevonden. Probeer alleen de artiest, of het nummer op de rug van de hoes." : "";
  };
  const find = async (q, page) => {
    const ticket = ++latest;
    if (page === 1) clear();
    status.textContent = "Zoeken";
    const slow = setTimeout(() => { if (ticket === latest) status.textContent = "Nog aan het zoeken, de verbinding is traag"; }, 5000);
    let limit;
    try {
      const data = await Promise.race([
        api("GET", `search?${new URLSearchParams({ q, page })}`),
        new Promise((_, no) => { limit = setTimeout(() => no(new Error("Dit duurt te lang. Zoek beter bereik en tik op Zoeken.")), 30_000); }),
      ]);
      if (ticket !== latest) return;
      lastSearch = { q, page, pages: data.pages, results: page > 1 ? [...lastSearch.results, ...data.results] : data.results };
      draw();
    } catch (e) {
      if (ticket === latest) status.textContent = e.message;
    } finally {
      clearTimeout(slow);
      clearTimeout(limit);
    }
  };
  more.addEventListener("click", act(() => find(lastSearch.q, lastSearch.page + 1)));

  const startScan = async () => {
    stopCamera();
    const mine = ++latest;
    clear();
    input.value = "";
    lastSearch = { q: "", page: 1, pages: 0, results: null };
    status.textContent = "";
    tip.textContent = "Camera starten";
    viewer.hidden = false;
    lamp.hidden = true;
    snap.hidden = true;
    const run = scan(video, {
      onReady: ({ torch }) => {
        tip.textContent = "Houd de barcode in beeld";
        if (!torch) return;
        let on = false;
        lamp.textContent = "Lamp aan";
        lamp.hidden = false;
        lamp.onclick = act(async () => { await torch(!on); on = !on; lamp.textContent = on ? "Lamp uit" : "Lamp aan"; });
      },
      onSlow: () => { tip.textContent = "Lukt het niet? Houd de plaat iets verder weg en voorkom schittering, of stop en typ het nummer onder de barcode."; },
    });
    stopCamera = () => { run.stop(); viewer.hidden = true; snap.hidden = false; stopCamera = () => {}; };
    const end = stopCamera;
    try {
      const code = await run.done;
      if (stopCamera === end) end();
      if (!video.isConnected) return;
      // Zelf gestopt: laat een zoekopdracht die intussen loopt met rust.
      if (!code) return void (latest === mine && (status.textContent = ""));
      input.value = code;
      await find(code, 1);
      if (answer.firstChild) answer.scrollIntoView({ behavior: still.matches ? "auto" : "smooth", block: "start" });
    } catch (e) {
      if (stopCamera === end) end();
      status.textContent = e.message;
    }
  };
  const scanner = btn("Scan een barcode", startScan);
  const again = btn("Scan de volgende", startScan);

  // Een foto van de hoes: verkleinen op het toestel, daarna laten herkennen.
  const shot = h("img", { class: "shot", alt: "Je foto", hidden: true });
  const camera = h("input", { type: "file", accept: "image/*", capture: "environment", hidden: true });
  const photo = btn("Maak een foto", () => camera.click(), canScan ? "quiet" : "");
  const quota = h("strong", {});
  const showQuota = () => {
    quota.textContent = me.photos_left ? `Nog ${me.photos_left} van ${me.photos_max} foto's deze maand.` : "Je foto's voor deze maand zijn op. Op de 1e kun je weer verder.";
    photo.disabled = !me.photos_left;
  };
  showQuota();
  camera.addEventListener("change", async () => {
    const [file] = camera.files;
    camera.value = "";
    if (!file) return;
    stopCamera();
    const ticket = ++latest;
    photo.disabled = true;
    clear();
    status.textContent = "We zoeken uit welke plaat dit is";
    try {
      const src = await shrink(file);
      if (ticket !== latest) return;
      shot.src = src;
      shot.hidden = false;
      const data = await api("POST", "identify", { image: src.split(",")[1] });
      me.photos_left = data.left;
      if (ticket !== latest) return;
      lastSearch = { q: data.q, page: 1, pages: 1, results: data.results };
      input.value = data.q;
      draw();
      status.textContent = data.results.length
        ? "Dit kan het zijn. Kies jouw plaat."
        : data.q ? `Dit lijkt ${data.q}, maar Discogs vindt er niets bij. Pas de zoekopdracht aan.` : "Niet herkend. Maak de foto recht van voren en zonder schittering, of typ de artiest.";
    } catch (e) {
      if (ticket === latest) status.textContent = e.message;
    } finally {
      showQuota();
    }
  });

  const snap = h("div", { class: "snap", hidden: !canScan && !me.photo }, canScan && scanner, me.photo && [photo, camera, shot], me.photo && h("p", { class: "soft" }, quota, " Van de hoes of het label. Claude van Anthropic leest de foto; Platenkast bewaart hem niet."));

  draw();
  recheck = draw;
  // Rechtstreeks vanuit je collectie: meteen scannen, maar niet opnieuw bij terugbladeren.
  if (route()[1] === "scan") {
    history.replaceState(null, "", "#/toevoegen");
    if (canScan) queueMicrotask(startScan);
  }
  return [
    h("h1", { class: "head" }, "Plaat zoeken of toevoegen"),
    h("p", { class: "soft hint" }, "Je ziet meteen of je hem al hebt, ook als het een andere persing is."),
    viewer,
    snap,
    h(
      "form",
      { class: "searchbar", onsubmit: (e) => { e.preventDefault(); stopCamera(); input.blur(); find(input.value.trim(), 1); } },
      input,
      h("button", { class: "btn" }, "Zoeken"),
    ),
    status,
    answer,
    results,
    again,
    more,
  ];
}

/** Platen uit je eigen kast die hierop lijken: gedeelde stijl telt het zwaarst. */
function similar(item) {
  const shared = (a, b) => a.filter((x) => b.includes(x)).length;
  const seen = new Set([item.release_id]);
  return collection()
    .map((i) => [i, shared(i.styles, item.styles) * 3 + shared(i.genres, item.genres) + (i.label === item.label ? 1 : 0) + (decade(i) === decade(item) ? 1 : 0)])
    .filter(([i, score]) => score > 1 && !seen.has(i.release_id) && seen.add(i.release_id))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([i]) => i);
}

function stats() {
  const mine = collection();
  if (!mine.length) return [h("h1", {}, "Cijfers"), h("div", { class: "empty" }, h("p", { class: "lead" }, "Zodra er platen in je collectie staan, zie je hier wat je hebt en wat je draait."), h("a", { class: "btn", href: "#/toevoegen" }, "Plaat toevoegen"))];
  const tally = (fn) => {
    const m = new Map();
    for (const i of mine) for (const k of [fn(i)].flat()) if (k) m.set(k, (m.get(k) ?? 0) + 1);
    return [...m];
  };
  const top = (list, n = 8) => list.sort((a, b) => b[1] - a[1]).slice(0, n);
  const bars = (title, rows) => {
    const max = Math.max(...rows.map((r) => r[1]), 1);
    return rows.length > 0 && h("section", {}, h("h2", {}, title), h("ul", { class: "bars" }, rows.map(([k, n]) => {
      const bar = h("i");
      bar.style.width = `${(n / max) * 100}%`;
      if (!n) bar.style.minWidth = "0";
      return h("li", {}, h("div", {}, h("span", {}, k), h("span", {}, String(n))), bar);
    })));
  };
  const rated = mine.filter((i) => i.rating);
  const unique = [...new Map(mine.map((i) => [i.release_id, i])).values()];
  const plays = unique.reduce((n, i) => n + i.plays, 0);
  const never = unique.filter((i) => !i.plays).length;
  const avg = rated.length && (rated.reduce((n, i) => n + i.rating, 0) / rated.length).toLocaleString("nl-NL", { maximumFractionDigits: 1 });
  const value = h("p", { class: "lead" });
  if (me.discogs)
    api("GET", "value").then((v) => { if (v.median) value.textContent = `Volgens Discogs is je collectie ongeveer ${money(v.median)} waard, tussen ${money(v.minimum)} en ${money(v.maximum)}.`; }).catch(() => {});
  const history = h("section", { class: "history" });
  api("GET", "plays").then(({ plays: log }) => {
    const known = new Map(mine.map((i) => [i.release_id, i]));
    const days = new Map();
    for (const p of log) {
      const item = known.get(p.release_id);
      if (item) days.set(day.format(p.played_at), [...(days.get(day.format(p.played_at)) ?? []), item]);
    }
    if (days.size) history.replaceChildren(h("h2", {}, "Draaigeschiedenis"), ...[...days].flatMap(([date, list]) => [h("h3", {}, date), h("ul", { class: "crate small" }, list.map(tile))]));
  }).catch(() => {});
  return [
    h("h1", { class: "head" }, "Cijfers"),
    h("p", { class: "lead" }, `Je hebt ${count(mine.length, "plaat", "platen")} en draaide er samen ${plays} keer een. ${never ? `${count(never, "plaat wacht", "platen wachten")} nog op een eerste draaibeurt.` : "Alles is minstens één keer gedraaid."}${avg ? ` Je geeft gemiddeld ${avg} sterren.` : ""}`),
    value,
    h(
      "div",
      { class: "columns" },
      bars("Meest gedraaid", top(unique.filter((i) => i.plays).map((i) => [`${i.artist}, ${i.title}`, i.plays]))),
      bars("Artiesten", top(tally((i) => i.artist))),
      bars("Genres", top(tally((i) => i.genres))),
      bars("Decennia", tally((i) => decade(i) && `Jaren ${decade(i)}`).sort((a, b) => a[0].localeCompare(b[0]))),
      bars("Sterren", [5, 4, 3, 2, 1].map((n) => [count(n, "ster", "sterren"), mine.filter((i) => i.rating === n).length])),
    ),
    history,
  ];
}

function account() {
  if (demo)
    return [
      h("h1", { class: "head" }, "Account"),
      h("div", { class: "empty" }, h("p", { class: "lead" }, "Dit is een voorbeeldkast. Met een eigen account koppel je Discogs, bewaar je je platen en download je ze als CSV."), btn("Voorbeeld verlaten", reset)),
    ];
  const local = localOnly().length;
  return [
    h("h1", { class: "head" }, "Account"),
    h(
      "div",
      { class: "settings" },
      h(
        "section",
        {},
        h("h2", {}, "Discogs"),
        me.discogs
          ? [
              h("p", {}, `Gekoppeld aan ${me.discogs}. ${me.synced_at ? `Laatst bijgewerkt op ${day.format(me.synced_at)}.` : ""} Wat je hier toevoegt, ratet of verwijdert, verandert ook op Discogs. Notities en draaibeurten blijven hier.`),
              h("div", { class: "actions" }, btn("Nu bijwerken", act(runSync)), h("a", { class: "btn quiet", href: "/auth/discogs" }, "Opnieuw koppelen")),
              me.email && h("button", { type: "button", class: "link", onclick: act(async () => {
                if (!confirm("Discogs ontkoppelen? Je platen blijven hier staan.")) return;
                await api("DELETE", "discogs");
                await start();
              }) }, "Discogs ontkoppelen"),
            ]
          : [h("p", {}, "Koppel je Discogs-account om je collectie, ratings en wantlist hierheen te halen en gelijk te houden."), h("a", { class: "btn", href: "/auth/discogs" }, "Discogs koppelen")],
        me.discogs && local > 0 && h("div", { class: "notice" }, h("span", {}, `${count(local, "plaat staat", "platen staan")} alleen hier.`), btn("Ook op Discogs zetten", act(runPush))),
      ),
      me.admin && h("section", {}, h("h2", {}, "Beheer"), h("p", {}, "Alle gebruikers en wat ze in de app doen."), h("a", { class: "btn", href: "#/beheer" }, "Beheer openen")),
      h("section", {}, h("h2", {}, "Je gegevens"), h("p", {}, me.email ? `Je logt in met ${me.email}.` : "Je logt in met Discogs.", " De beheerder van Platenkast kan je naam, e-mailadres, de waarde van je collectie volgens Discogs en je activiteit van de laatste 90 dagen zien, niet je notities of wachtwoord. Maak je foto's, dan onthouden we hoeveel dat deze maand kost, zodat het binnen de grens blijft. Dat bedrag verdwijnt als je je account verwijdert."), h("p", {}, "Bij inloggen, een account maken of koppelen bewaart Platenkast je IP-adres, en bij inloggen ook het ingevulde e-mailadres. Dat is tegen misbruik en wordt binnen twee dagen gewist."), h("p", {}, "Open je een plaat, dan zoekt je browser artiest en titel op bij Apple, voor de fragmenten. Apple ziet daarbij ook je IP-adres."), h("a", { class: "btn quiet", href: "/api/export" }, "Download als CSV")),
      h(
        "section",
        {},
        h("h2", {}, "Afsluiten"),
        h("div", { class: "actions" }, btn("Uitloggen", act(async () => { await api("POST", "logout"); reset(); }), "quiet"), btn("Account verwijderen", act(async () => {
          if (!confirm("Je account, notities en draaibeurten hier definitief verwijderen? Je collectie op Discogs blijft bestaan.")) return;
          await api("DELETE", "account");
          reset();
          toast("Je account is verwijderd");
        }), "danger")),
      ),
    ),
  ];
}

/* Beheer: een eigen ingang, los van Discogs en van je eigen account. De server controleert de toegang bij elk verzoek. */
async function adminApi(method, path) {
  try {
    return await api(method, `admin/${path}`);
  } catch (e) {
    // Verlopen of ingetrokken: terug naar het inlogscherm.
    if (["admin_session", "route"].includes(e.code) && route()[0] === "beheer") {
      render();
      throw new Error("Je beheersessie is verlopen. Log opnieuw in.");
    }
    throw e;
  }
}

/** Namen en activiteit blijven niet staan als de toegang voorbij is: niet na 8 uur, en niet na uitloggen in een ander tabblad. */
let guard = () => {};
function guardAdmin(main, until) {
  const check = async () => {
    if (!main.isConnected || document.hidden) return;
    const { access } = await api("GET", "admin/session");
    if (!access && main.isConnected) render();
  };
  guard = () => check().catch(() => {});
  if (until) setTimeout(() => main.isConnected && render(), Math.max(0, until - Date.now()) + 1000);
}
document.addEventListener("visibilitychange", () => guard());
window.addEventListener("focus", () => guard());

function adminPage(sub) {
  const out = h("div", { class: "actions" });
  const main = h("main", {}, h("p", { class: "lead", role: "status" }, "Laden"));
  const open = async () => {
    const code = me && !demo && sessionStorage.getItem("beheer");
    if (code) {
      sessionStorage.removeItem("beheer");
      try {
        await api("POST", "admin/claim", { code });
        me = (await api("GET", "me")).user;
        toast("Je bent nu beheerder");
      } catch (e) {
        toast(e.message);
      }
    }
    if (sub === "wachtwoord") return main.replaceChildren(...adminPassword());
    const { access, until } = await api("GET", "admin/session");
    if (!main.isConnected) return;
    if (!access || (sub === "inloggen" && access !== "password")) return main.replaceChildren(...adminDoor());
    guardAdmin(main, until);
    if (access === "password") out.append(btn("Uitloggen", act(async () => { await api("POST", "admin/logout"); history.replaceState(null, "", "#/beheer/inloggen"); render(); }), "quiet"));
    else out.append(h("a", { class: "btn quiet", href: "#/account" }, "Mijn account"));
    const notice = access === "account" && h("div", { class: "notice" }, h("span", {}, "Je bent hier via je eigen account. Beheer heeft nu ook een eigen login."), h("a", { class: "btn", href: "#/beheer/inloggen" }, "Probeer de nieuwe login"));
    main.replaceChildren(...[notice, ...adminScreen(access)].filter(Boolean));
  };
  open().catch((e) => main.replaceChildren(h("p", { class: "lead", role: "alert" }, e.message), btn("Opnieuw proberen", render)));
  return [
    h("header", { class: "bar" }, h("a", { class: "brand", href: "#/beheer" }, "Platenkast beheer", location.hostname.startsWith("test.") && h("span", { class: "test" }, "Test")), out),
    main,
  ];
}

function adminDoor() {
  const error = h("p", { class: "error", role: "alert" });
  const password = h("input", { name: "password", type: "password", required: true, maxlength: 200, autocomplete: "current-password" });
  const submit = h("button", { class: "btn" }, "Inloggen");
  const send = async (e) => {
    e.preventDefault();
    submit.disabled = true;
    error.textContent = "";
    try {
      await api("POST", "admin/login", { password: password.value });
      history.replaceState(null, "", "#/beheer");
      render();
    } catch (err) {
      error.textContent = err.message;
    }
    submit.disabled = false;
  };
  // De verborgen naam houdt dit wachtwoord in een wachtwoordbeheerder apart van je eigen account.
  const name = h("input", { name: "username", value: "beheer", autocomplete: "username", readonly: true, hidden: true });
  return [h("div", { class: "gate" },
    h("h1", {}, "Inloggen bij beheer"),
    h("p", {}, "Dit staat los van je eigen platenkast en van Discogs."),
    h("form", { onsubmit: send }, name, h("label", {}, "Beheerwachtwoord", password), error, submit),
    h("a", { href: "#/beheer/wachtwoord" }, "Wachtwoord instellen of vergeten"))];
}

/** Maakt de waarde die de eigenaar zelf in Vercel zet. Er gaat niets naar de server. */
function adminPassword() {
  const password = h("input", { name: "password", required: true, minlength: 16, maxlength: 200, autocomplete: "off", autocapitalize: "none", spellcheck: "false" });
  const result = h("textarea", { readonly: true, rows: 4, "aria-label": "Waarde voor Vercel" });
  const done = h("section", { hidden: true },
    h("h2", {}, "Zet dit in Vercel"),
    result,
    btn("Kopieer", act(async () => { await navigator.clipboard.writeText(result.value); toast("Gekopieerd"); }), "quiet"),
    h("ol", {},
      h("li", {}, "Open in Vercel het project platenkast, dan Settings en Environment Variables."),
      h("li", {}, "Voeg toe of wijzig: ", h("code", {}, "ADMIN_PASSWORD_HASH"), ". Plak de waarde hierboven."),
      h("li", {}, "Voor de echte site kies je alleen Production. Voor de testsite kies je alleen Preview, met branch testing. Gebruik voor elk een eigen wachtwoord."),
      h("li", {}, "Zet de site opnieuw online: Deployments, de nieuwste van die omgeving, Redeploy. Daarna werkt het nieuwe wachtwoord en moet iedereen bij beheer opnieuw inloggen.")));
  const clear = () => { done.hidden = true; result.value = ""; };
  password.addEventListener("input", clear);
  const make = h("button", { class: "btn" }, "Maak de waarde voor Vercel");
  const send = async (e) => {
    e.preventDefault();
    make.disabled = true;
    try {
      result.value = await adminHash(password.value);
      done.hidden = false;
      done.scrollIntoView({ block: "nearest" });
    } catch {
      toast("Dat lukte niet in deze browser.");
    }
    make.disabled = false;
  };
  return [h("div", { class: "gate" },
    h("h1", {}, "Beheerwachtwoord instellen"),
    h("p", {}, "Bewaar het wachtwoord eerst in je wachtwoordbeheerder. Het blijft op dit toestel. Alleen wie bij Vercel kan, kan het instellen."),
    h("form", { onsubmit: send },
      h("label", {}, "Nieuw beheerwachtwoord", password, h("span", { class: "soft" }, "Minstens 16 tekens")),
      h("div", { class: "actions" }, btn("Verzin er een", () => { password.value = inventPassword(); clear(); }, "quiet"), make)),
    done,
    h("a", { href: "#/beheer/inloggen" }, "Terug naar inloggen"))];
}

const DID = {
  signup: "maakte een account", login: "logde in", link: "koppelde Discogs", unlink: "ontkoppelde Discogs", sync: "werkte bij met Discogs",
  add: "voegde toe", want: "zette op de wantlist", remove: "verwijderde", unwant: "haalde van de wantlist", unrate: "wiste de rating van",
  play: "draaide", unplay: "maakte een draaibeurt ongedaan van", photo: "zocht met een foto", shelf: "deelde de kast in met een foto", export: "downloadde de collectie",
};
const didWhat = (type) => DID[type] ?? (type.startsWith("rate") ? `gaf ${count(Number(type.slice(4)), "ster", "sterren")} aan` : type);
const clock = new Intl.DateTimeFormat("nl-NL", { hour: "2-digit", minute: "2-digit" });
const moment = (t) => `${day.format(t)} om ${clock.format(t)}`;

function adminScreen(access) {
  const logins = h("details", { class: "logins", hidden: true });
  const loadLogins = async () => {
    const list = (await adminApi("GET", "logins")).logins;
    if (!list.length) return;
    // Wie met het wachtwoord binnen is, ziet bovenaan de login van daarvoor; de nieuwste is die van jezelf.
    const last = list[access === "password" ? 1 : 0];
    logins.append(
      h("summary", {}, last ? `Vorige login bij beheer: ${moment(last)}` : "Dit is de eerste login bij beheer"),
      h("ol", {}, list.map((t) => h("li", {}, moment(t)))),
      h("p", {}, "Alleen logins met het beheerwachtwoord, van de laatste 90 dagen. Staat er een bij die je niet herkent? ", h("a", { href: "#/beheer/wachtwoord" }, "Stel een nieuw wachtwoord in"), "."),
    );
    logins.hidden = false;
  };
  const summary = h("p", { class: "lead", role: "status" }, "Laden");
  const search = h("input", { type: "search", placeholder: "Zoek op naam, e-mail of Discogs", "aria-label": "Zoek een gebruiker" });
  const people = h("ul", { class: "people" });
  const feed = h("div", { class: "feed" });
  const title = h("h2", {}, "Activiteit");
  const all = btn("Toon iedereen", () => show(null), "quiet");
  const more = btn("Eerdere activiteit", null, "quiet");
  let users = [];
  let chosen = null;
  let next = null;
  let lastDay = "";
  let ticket = 0;

  const drawPeople = () => {
    const q = search.value.trim().toLowerCase();
    const hits = users.filter((u) => `${u.name} ${u.email ?? ""} ${u.discogs ?? ""}`.toLowerCase().includes(q));
    people.replaceChildren(...hits.map((u) => h("li", {}, h("button", { type: "button", "aria-pressed": String(u.id === chosen?.id), onclick: () => show(u.id === chosen?.id ? null : u) },
      h("strong", {}, u.name, u.is_admin ? " (beheerder)" : ""),
      h("span", {}, [u.email, u.discogs && `Discogs: ${u.discogs}`].filter(Boolean).join(", ")),
      h("span", {}, [count(u.collection, "plaat", "platen"), `${u.wants} op wantlist`, `${u.plays} keer gedraaid`, u.photos > 0 && count(u.photos, "foto", "foto's")].filter(Boolean).join(", ")),
      h("span", {}, u.value_median ? [h("b", {}, `Ongeveer ${money(u.value_median)} waard`), `, tussen ${money(u.value_min)} en ${money(u.value_max)} (${day.format(u.value_at)})`] : u.discogs ? "Waarde volgt na de volgende keer bijwerken met Discogs" : "Waarde onbekend, geen Discogs gekoppeld"),
      h("span", { class: "soft" }, `Lid sinds ${day.format(u.created_at)}. ${u.last_seen ? `Laatst gezien ${moment(u.last_seen)}.` : "Nog niet gezien sinds de meting begon."}`),
    ))));
    if (!hits.length) people.append(h("li", { class: "soft" }, "Niemand gevonden."));
  };

  const loadMore = async () => {
    const mine = ticket;
    const params = new URLSearchParams({ ...(chosen && { user: chosen.id }), ...(next && { before: next }) });
    const data = await adminApi("GET", `events?${params}`);
    if (mine !== ticket) return;
    next = data.next;
    more.hidden = !next;
    for (const e of data.events) {
      const date = day.format(e.created_at);
      if (date !== lastDay) feed.append(h("h3", {}, date), h("ul"));
      lastDay = date;
      feed.lastElementChild.append(h("li", {}, h("time", { datetime: new Date(e.created_at).toISOString() }, clock.format(e.created_at)), h("p", {}, h("strong", {}, e.name), ` ${didWhat(e.type)}`, e.subject && (e.type === "photo" || e.type === "link" ? `: ${e.subject}` : ` ${e.subject}`))));
    }
    if (!feed.children.length) feed.append(h("p", { class: "soft" }, "Nog geen activiteit in de laatste 90 dagen."));
  };

  const show = (user) => {
    chosen = user;
    ticket++;
    next = null;
    lastDay = "";
    feed.replaceChildren();
    more.hidden = true;
    all.hidden = !user;
    title.textContent = user ? `Activiteit van ${user.name}` : "Activiteit";
    drawPeople();
    loadMore().catch((e) => toast(e.message));
    // Op een telefoon staat de activiteit onder de lijst.
    if (user && title.getBoundingClientRect().top > innerHeight) title.scrollIntoView({ behavior: still.matches ? "auto" : "smooth", block: "center" });
  };

  search.addEventListener("input", drawPeople);
  more.addEventListener("click", act(loadMore));
  const open = async () => {
    users = (await adminApi("GET", "users")).users;
    const week = (key) => users.filter((u) => u[key] > Date.now() - 7 * 864e5).length;
    summary.textContent = `${count(users.length, "gebruiker", "gebruikers")}. In de afgelopen week ${week("last_seen") === 1 ? "was er 1" : `waren er ${week("last_seen")}`} actief en ${week("created_at") === 1 ? "kwam er 1" : `kwamen er ${week("created_at")}`} bij.`;
    show(null);
    await loadLogins();
  };
  open().catch((e) => { summary.textContent = e.message; });
  more.hidden = all.hidden = true;
  return [
    h("h1", { class: "head" }, "Beheer"),
    summary,
    logins,
    h("div", { class: "admin" },
      h("section", {}, h("h2", {}, "Gebruikers"), search, people),
      h("section", {}, h("div", { class: "head" }, title, all), feed, more)),
  ];
}

function reset() {
  forget();
  drafts.clear();
  location.hash = "#/";
  render();
}

/* Luisteren: fragmenten van Apple Music per track, en video's die Discogs bij de plaat heeft. */
let stopListening = () => {};

function addListening({ item, r, rows, sleeve, listening, top }) {
  const audio = new Audio();
  audio.preload = "none";
  const buttons = new Map(); // tracknummer -> knop
  let clips = [];
  let current = -1;
  let playAll = false;
  const player = h("div", { class: "video" });
  const main = btn("Luister fragmenten", () => {
    if (current >= 0) return stop();
    play(clips.findIndex(Boolean), true);
  }, "quiet");

  const show = () => {
    for (const [i, b] of buttons) {
      const on = i === current;
      b.setAttribute("aria-pressed", String(on));
      b.setAttribute("aria-label", `${on ? "Stop" : "Speel"} fragment van ${r.tracklist[i].title}`);
      rows[i].classList.toggle("current", on);
    }
    main.textContent = current >= 0 ? "Stop met luisteren" : "Luister fragmenten";
    sleeve.classList.toggle("listening", current >= 0);
  };
  const stop = () => {
    current = -1;
    audio.pause();
    player.replaceChildren();
    show();
  };
  const play = async (i, all = false) => {
    stop();
    current = i;
    playAll = all;
    audio.src = clips[i].url;
    show();
    try {
      await audio.play();
    } catch (e) {
      // AbortError hoort bij zelf stoppen of doorschakelen.
      if (e.name === "AbortError" || current !== i) return;
      stop();
      toast("Dit fragment kan nu niet worden afgespeeld");
    }
  };
  audio.addEventListener("timeupdate", () => rows[current]?.style.setProperty("--played", `${(audio.currentTime / (audio.duration || 30)) * 100}%`));
  audio.addEventListener("ended", () => {
    const next = playAll ? clips.findIndex((c, i) => c && i > current) : -1;
    if (next >= 0) play(next, true);
    else stop();
  });
  stopListening = () => {
    stop();
    audio.removeAttribute("src");
    stopListening = () => {};
  };

  const watch = (v) => {
    stop();
    player.replaceChildren(h("iframe", { src: `https://www.youtube-nocookie.com/embed/${v.id}?autoplay=1`, title: v.title, allow: "autoplay; encrypted-media; picture-in-picture", allowfullscreen: true }), h("p", {}, h("a", { href: `https://www.youtube.com/watch?v=${v.id}`, target: "_blank", rel: "noopener" }, "Speelt hij niet? Open op YouTube")));
    player.scrollIntoView({ block: "nearest" });
  };
  if (r.videos.length) {
    listening.append(h("h3", {}, "Video’s"), player, h("ul", { class: "videos" }, r.videos.map((v) => h("li", {}, h("button", { type: "button", class: "link", onclick: () => watch(v) }, v.title)))));
    const tube = btn("Luister op YouTube", () => watch(r.videos[0]), "quiet");
    tube.dataset.youtube = "";
    top.append(tube);
  }

  if (demo || !r.tracklist.length) return;
  findPreviews({ id: item.release_id, artist: r.artist, title: r.title, tracks: r.tracklist.map((t) => (t.type === "heading" ? "" : t.title)) })
    .then(({ found, link }) => {
      if (!sleeve.isConnected || !found.some(Boolean)) return;
      clips = found;
      clips.forEach((clip, i) => {
        if (!clip) return;
        const b = h("button", { type: "button", class: "play", onclick: () => (current === i ? stop() : play(i)) });
        buttons.set(i, b);
        rows[i].append(b);
      });
      top.querySelector("[data-youtube]") ? top.querySelector("[data-youtube]").before(main) : top.append(main);
      listening.prepend(h("p", { class: "soft" }, "Fragmenten via ", link ? h("a", { href: link, target: "_blank", rel: "noopener" }, "Apple Music") : "Apple Music"));
      show();
    })
    .catch(() => {}); // geen fragmenten: de video's blijven over
}

/* Openen en sluiten: de hoes komt uit de plaat en gaat er weer in terug. */
const still = matchMedia("(prefers-reduced-motion: reduce)");
let origin = null; // hoes in de pagina waar de pop-up uit kwam
let flight = null;
let busy = false;
let before = "";

async function showRecord(item, source) {
  const inside = $record.open;
  if (inside) shelf?.release();
  else {
    before = JSON.stringify(items);
    const n = source ? -1 : (shelf?.items.findIndex((i) => i.id === item.id) ?? -1);
    if (n >= 0 && !still.matches) source = await shelf.present(n);
  }
  origin = inside || still.matches ? null : source;
  $record.classList.remove("leaving", "arriving");
  if (!inside) $record.showModal();
  $record.scrollTop = 0;
  if (!origin) return;
  // Eerst meten waar de hoes landt, dan pas de pop-up laten bewegen.
  const mine = (flight = fly({ sleeve: $record.querySelector(".sleeve"), pocket: frameOf(origin), duration: 920 }));
  $record.classList.add("arriving");
  mine.done.then(() => {
    if (flight !== mine) return;
    mine.clear();
    flight = null;
  });
}

async function closeRecord() {
  if (!$record.open || $record.classList.contains("leaving")) return;
  if (flight) {
    flight.finish();
    flight.clear();
    flight = null;
  }
  stopListening();
  const sleeve = $record.querySelector(".sleeve");
  const box = sleeve?.getBoundingClientRect();
  const home = origin?.isConnected && box?.bottom > box?.height / 2 ? origin : null;
  $record.classList.remove("arriving");
  if (still.matches) return $record.close();
  $record.classList.add("leaving");
  if (home) {
    const mine = fly({ sleeve, pocket: frameOf(home), back: true, duration: 700 });
    await mine.done;
    mine.clear();
  } else await new Promise((ok) => setTimeout(ok, 220));
  $record.close();
}

/* Eén plaat. `item` is een plaat uit de kast of een zoekresultaat. */
async function openRecord(item, source) {
  if (busy) return;
  busy = true;
  const id = item.id;
  const own = () => items.find((i) => i.id === id);
  const inCrate = Boolean(own());
  const close = btn("Sluiten", closeRecord, "quiet");
  const extra = h("div", {}, h("p", { class: "soft" }, "Tracklist ophalen"));
  const sleeve = h("div", { class: "sleeve" }, h("div", { class: "disc" }), cover(item, true));
  const stage = h("div", { class: "stage" }, sleeve);
  const info = h("div", { class: "info" }, h("div", { class: "top" }, h("div", {}, h("h2", {}, item.title), item.artist && h("p", { class: "artist" }, item.artist)), close));
  close.classList.add("close");
  // In welk vak staat dit exemplaar?
  const placeField = () => {
    if (!sections.length) return h("p", {}, h("a", { href: "#/indelen", onclick: () => $record.close() }, "Deel je kast in"), " om te onthouden waar deze plaat staat.");
    const find = btn("Toon in de kast", () => { goal = id; origin = null; closeRecord(); }, "quiet");
    const pick = h("select", { onchange: async () => {
      pick.disabled = true;
      try {
        await api("PUT", "placements", { section: pick.value || null, items: [id] });
        await load();
        toast(pick.value ? `Staat nu in ${sectionName(pick.value)}` : "Staat nu in geen vak");
      } catch (e) {
        toast(e.message);
      }
      pick.disabled = false;
      pick.value = own()?.section_id ?? "";
      pick.focus();
    } }, [["", NOWHERE], ...sections.map((s) => [s.id, s.name])].map(([value, text]) => h("option", { value, selected: value === (own().section_id ?? "") }, text)));
    const copy = copyOf(own(), collection());
    return h("div", { class: "place" }, h("label", {}, copy ? `Vak van ${copy}` : "Staat in vak", pick), find);
  };
  const offer = h("p", { class: "soft" }, "Prijs ophalen");
  const trend = h("dl", { class: "facts" }, priceTrend(item.release_id));

  if (inCrate) {
    if (item.list === "collection") {
      const plays = h("p", { class: "plays" });
      const undo = h("button", { type: "button", class: "link", hidden: true, onclick: act(async () => {
        await api("DELETE", `releases/${item.release_id}/plays`);
        sleeve.classList.remove("playing");
        undo.hidden = true;
        await load();
        drawPlays();
      }) }, "Ongedaan maken");
      const drawPlays = () => {
        const i = own();
        plays.textContent = i?.plays ? `${i.plays} keer gedraaid, laatst op ${day.format(i.last_played)}` : "Nog niet gedraaid";
      };
      drawPlays();
      stage.append(plays, undo);

      const rate = h("fieldset", { class: "rate" });
      const drawRate = (focus) => {
        const now = own()?.rating ?? 0;
        rate.replaceChildren(
          h("legend", {}, "Jouw rating"),
          ...[1, 2, 3, 4, 5].map((n) => {
            const input = h("input", { type: "radio", name: "rating", value: n, checked: now === n, "aria-label": count(n, "ster", "sterren"), onchange: () => setRating(n) });
            if (focus && now === n) queueMicrotask(() => input.focus());
            return h("label", {}, input, star(n <= now));
          }),
        );
        clear.hidden = !now;
      };
      const setRating = async (n) => {
        const i = own();
        const before = i.rating;
        i.rating = n;
        drawRate(true);
        rate.disabled = true;
        try {
          await api("PUT", `items/${id}/rating`, { rating: n });
        } catch (e) {
          i.rating = before;
          toast(e.message);
        }
        rate.disabled = false;
        drawRate(true);
      };
      const clear = h("button", { type: "button", class: "link", onclick: () => setRating(0) }, "Rating wissen");
      drawRate();
      info.append(h("div", {}, rate, clear));
      info.append(h("div", { class: "actions" }, btn("Ik draai deze nu", act(async () => {
        await api("POST", `releases/${item.release_id}/plays`);
        sleeve.classList.add("playing");
        undo.hidden = false;
        await load();
        drawPlays();
      }), "pink")));
      info.append(placeField());
    } else {
      info.append(h("div", { class: "actions" }, btn("Gekocht, zet in collectie", act(async () => { await add(item.release_id, "collection"); $record.close(); }))));
      // De platen in de voorbeeldkast bestaan niet echt, dus daar valt niets te kopen.
      const to = shops(item);
      info.append(h("section", { class: "shops" }, h("h3", {}, "Kopen"), offer, trend, !demo && h("div", { class: "actions" }, away(to.discogs, "Discogs", { class: "btn pink" }), away(to.bol, "Zoek op bol", { class: "btn quiet" }), away(to.marktplaats, "Zoek op Marktplaats", { class: "btn quiet" }))));
      info.append(alarmForm(item, own));
    }
    const note = h("textarea", { rows: 3, maxlength: 5000, placeholder: "Waar gekocht, staat van de hoes, uitgeleend aan" });
    const owner = who();
    const draft = () => drafts.get(draftKey(owner, item.release_id));
    note.value = draft()?.text ?? item.note ?? "";
    note.addEventListener("change", () => saveNote(owner, item.release_id, note.value));
    // Mislukte het bewaren eerder, dan is verlaten van het veld een nieuwe poging.
    note.addEventListener("blur", () => draft() && saveNote(owner, item.release_id, note.value));
    info.append(h("label", {}, "Notitie", note));
  }
  const listenTop = info.querySelector(".actions") ?? h("div", { class: "actions" });
  if (!listenTop.parentNode) info.append(listenTop);
  info.append(extra);
  const alike = inCrate ? similar(item) : [];
  if (alike.length) info.append(h("section", {}, h("h3", {}, "Past hierbij uit je kast"), h("ul", { class: "crate small" }, alike.map(tile))));
  if (inCrate)
    info.append(h("div", {}, btn(item.list === "wants" ? "Van wantlist halen" : "Uit collectie verwijderen", act(async () => {
      if (!confirm(`‘${item.title}’ verwijderen?${item.on_discogs ? " De plaat verdwijnt ook van Discogs." : ""}`)) return;
      await api("DELETE", `items/${id}`);
      await load();
      $record.close();
      toast("Verwijderd");
    }), "danger")));

  stopListening();
  $record.replaceChildren(h("div", { class: "record" }, stage, info));
  const details = api("GET", `releases/${item.release_id}`);
  details.catch(() => {}); // de fout komt hieronder aan bod
  await showRecord(item, $record.contains(source) ? null : source).finally(() => { busy = false; });

  try {
    const r = await details;
    const facts = [
      ["Uitgebracht", [r.released || r.year, r.country].filter(Boolean).join(", ")],
      ["Formaat", r.format],
      ["Label", [r.label, r.catno].filter(Boolean).join(", ")],
      ["Genre", [...r.genres, ...r.styles].join(", ")],
      ["Community", r.community.count ? `${r.community.average.toLocaleString("nl-NL")} gemiddeld uit ${count(r.community.count, "rating", "ratings")}` : ""],
      ["Te koop", r.for_sale ? `${count(r.for_sale, "exemplaar", "exemplaren")}${r.lowest_price ? ` vanaf ${euro.format(r.lowest_price)}` : ""}` : ""],
    ].filter(([, v]) => v);
    if (!sleeve.isConnected) return;
    offer.textContent = r.for_sale ? `${count(r.for_sale, "exemplaar", "exemplaren")} op Discogs${r.lowest_price ? ` vanaf ${euro.format(r.lowest_price)}, zonder verzendkosten` : ""}.` : "Deze persing staat nu niet te koop op Discogs. Kijk ook bij de andere winkels.";
    if (item.list === "wants") loadPrices().then(() => trend.replaceChildren(...priceTrend(item.release_id).flat())).catch(() => {});
    const rows = r.tracklist.map((t) => (t.type === "heading" ? h("li", { class: "heading" }, t.title) : h("li", {}, h("span", { class: "soft" }, t.position), h("span", {}, t.title), h("span", { class: "soft" }, t.duration))));
    const tracks = h("ol", { class: "tracks" }, rows);
    const listening = h("div", { class: "listen" });
    addListening({ item, r, rows, sleeve, listening, top: listenTop });
    extra.replaceChildren(
      h("dl", { class: "facts" }, facts.map(([k, v]) => [h("dt", {}, k), h("dd", {}, String(v))])),
      tracks,
      listening,
      r.url ? h("p", {}, h("a", { href: r.url, target: "_blank", rel: "noopener" }, "Bekijk op Discogs")) : "",
    );
  } catch (e) {
    offer.textContent = "De prijs is nu niet op te halen.";
    extra.replaceChildren(h("p", { class: "error" }, e.message));
  }
}

$record.addEventListener("click", (e) => e.target === $record && closeRecord());
$record.addEventListener("cancel", (e) => {
  e.preventDefault();
  closeRecord();
});
$record.addEventListener("close", () => {
  stopListening();
  $record.classList.remove("arriving", "leaving");
  $record.replaceChildren();
  origin = null;
  shelf?.release();
  if (goal && me) return showAtHome(goal);
  if (!me || JSON.stringify(items) === before) return;
  if (route()[0] === "toevoegen") return recheck();
  // Staan dezelfde platen er nog, dan blijft het schap staan en verandert alleen de tekst.
  const fresh = shelf ? filtered() : [];
  if (shelf && fresh.length === shelf.items.length && fresh.every((x, n) => x.id === shelf.items[n].id)) {
    shelf.items.forEach((old, n) => Object.assign(old, fresh[n]));
    shelf.refresh();
  } else render();
});

const SCREENS = {
  "": ["Collectie", library],
  toevoegen: ["Toevoegen", addScreen],
  wantlist: ["Wantlist", wantlist],
  cijfers: ["Cijfers", stats],
  account: ["Account", account],
};

function goToSection(id) {
  const first = collection().filter((i) => i.section_id === id).sort(SORTS.home[1])[0];
  if (first) showAtHome(first.id);
  else toast("Er staan nog geen platen in dit vak");
}

function render() {
  stopCamera();
  recheck = () => {};
  dropShelf();
  const [name, code] = route();
  if (name === "melding") {
    toast(MESSAGES[code] ?? "Inloggen met Discogs lukte niet. Probeer het opnieuw.");
    history.replaceState(null, "", me ? "#/account" : "#/");
    return render();
  }
  // De code blijft bewaard tijdens het inloggen, ook via Discogs, en verdwijnt uit de adresbalk.
  const claiming = name === "beheer" && code && !["inloggen", "wachtwoord"].includes(code);
  if (claiming) sessionStorage.setItem("beheer", code);
  if (claiming || (me && !demo && name !== "beheer" && sessionStorage.getItem("beheer"))) {
    history.replaceState(null, "", "#/beheer");
    return render();
  }
  // Indelen gebeurt in de kast zelf.
  if (name === "indelen") {
    view = "cabinet";
    localStorage.setItem("view", view);
    history.replaceState(null, "", "#/");
    return render();
  }
  if (name === "voorbeeld") {
    if (!me) {
      demo = createDemo();
      me = { name: "Voorbeeld" };
      load().then(() => { render(); return loadAlerts(); });
    }
    history.replaceState(null, "", "#/");
    if (demo) return;
    return render();
  }
  if (name === "beheer" && (me || code || !sessionStorage.getItem("beheer"))) {
    document.title = "Beheer | Platenkast";
    return $app.replaceChildren(...adminPage(code));
  }
  if (!me) {
    document.title = "Platenkast";
    return $app.replaceChildren(welcome());
  }
  const current = SCREENS[name] ? name : "";
  const [heading, screen] = SCREENS[current];
  document.title = `${heading} | Platenkast`;
  $app.replaceChildren(
    h("header", { class: "bar" }, h("a", { class: "brand", href: "#/" }, "Platenkast", location.hostname.startsWith("test.") && h("span", { class: "test" }, "Test")), h("nav", { "aria-label": "Hoofdmenu" }, Object.entries(SCREENS).map(([key, [text]]) => h("a", { href: `#/${key}`, "aria-current": key === current && "page" }, text, key === "wantlist" && h("span", { id: "badge", class: "badge", hidden: true }))))),
    h("main", {}, h("p", { id: "sync", class: "notice", role: "status", hidden: !syncing }, syncing ?? ""), demo && h("p", { class: "soft" }, "Voorbeeldkast, er wordt niets bewaard."), (current === "" || current === "wantlist") && h("div", { id: "alerts", role: "status" }), screen()),
    h("footer", { class: "legal" }, h("p", {}, "Gegevens geleverd door Discogs. ", LEGAL)),
  );
  drawAlerts();
}

const SIX_HOURS = 6 * 60 * 60 * 1000;

async function start() {
  me = (await api("GET", "me")).user;
  alerts = [];
  if (me) await load();
  sendDrafts();
  render();
  // De wantlist haalt de meldingen zelf op.
  if (me && route()[0] !== "wantlist") loadAlerts();
  if (me?.discogs && Date.now() - (me.synced_at ?? 0) > SIX_HOURS) runSync();
}

window.addEventListener("hashchange", () => { render(); scrollTo(0, 0); });
start().catch((e) => $app.replaceChildren(h("main", {}, h("p", { class: "lead" }, e.message), btn("Opnieuw proberen", () => location.reload()))));
