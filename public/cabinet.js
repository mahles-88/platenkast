/**
 * Je eigen kast: een versimpeld 3D-model van het meubel thuis. De vorm komt van een foto
 * of van de knoppen; per vak zet één foto de platen erin.
 */
const MAX_SIDE = 12;
const MAX_BAYS = 100;
const SPINE = 0.07; // dikte van een rug, als deel van de rijhoogte
const MIN_COLS = 3; // een lange plank wordt niet hoger dan een derde van de kast

const el = (cls, ...kids) => {
  const node = document.createElement("div");
  node.className = cls;
  node.append(...kids);
  return node;
};

/** Tekent de kast. `bays` is per plek { name, items, dim }, of leeg voor alleen de vorm. */
export function drawCabinet({ rows, bays = [], chosen = -1, onPick }) {
  const widest = Math.max(MIN_COLS, ...rows);
  const body = el("cabinet-body");
  const buttons = [];
  let n = 0;
  rows.forEach((size, r) => {
    const row = el("cabinet-row");
    for (let c = 0; c < size; c++) {
      const at = n++;
      const bay = bays[at];
      const spines = el("spines");
      const room = Math.floor((widest / size - 0.08) / SPINE);
      const items = bay?.items ?? [];
      // Past niet alles, dan een gelijkmatige greep; een vol vak oogt dan ook vol.
      const shown = items.length <= room ? items : Array.from({ length: room }, (_, k) => items[Math.floor((k * items.length) / room)]);
      shown.forEach((item, k) => {
        const spine = el("bay-spine");
        const src = item.thumb || item.cover;
        if (src) spine.style.backgroundImage = `linear-gradient(rgb(0 0 0 / .2), rgb(0 0 0 / .2)), url("${src.replace(/["\\\n]/g, encodeURIComponent)}")`;
        spine.style.height = `${88 + ((item.release_id * 7 + k) % 5) * 1.6}%`;
        spine.style.setProperty("--k", k);
        spines.append(spine);
      });
      const box = el(`bay${at === chosen ? " chosen" : ""}${bay?.dim ? " dim" : ""}`, el("wall back"), el("wall left"), el("wall right"), el("wall top"), el("wall bottom"), spines);
      if (onPick) {
        const button = document.createElement("button");
        button.type = "button";
        button.setAttribute("aria-label", `${bay.name}, ${items.length} ${items.length === 1 ? "plaat" : "platen"}`);
        button.setAttribute("aria-pressed", String(at === chosen));
        button.addEventListener("click", () => onPick(at));
        // Pijltjes volgen de plekken in de kast.
        button.addEventListener("keydown", (e) => {
          const start = rows.slice(0, r).reduce((a, b) => a + b, 0);
          const to = { ArrowLeft: at - 1, ArrowRight: at + 1, ArrowUp: r ? start - rows[r - 1] + Math.min(c, rows[r - 1] - 1) : -1, ArrowDown: r < rows.length - 1 ? start + size + Math.min(c, rows[r + 1] - 1) : -1 }[e.key];
          if (to === undefined) return;
          e.preventDefault();
          buttons[to]?.focus();
        });
        buttons.push(button);
        box.append(button);
      }
      row.append(box);
      // De kast draait iets naar het gekozen vak toe.
      if (at === chosen) body.style.setProperty("--turn", `${(0.5 - (c + 0.5) / size) * 26}deg`);
    }
    body.append(row);
  });
  const root = el("cabinet", body);
  root.style.setProperty("--cols", widest);
  return { root, buttons, bayAt: (i) => root.querySelectorAll(".bay")[i] };
}

/** Hoezen vliegen in een boog van onder in beeld naar hun vak. */
async function flyInto(bay, items, from) {
  const to = bay.getBoundingClientRect();
  const size = 64;
  const moves = items.slice(0, 16).map((item, k) => {
    const src = item.thumb || item.cover;
    const card = el("hop");
    if (src) card.style.backgroundImage = `url("${src.replace(/["\\\n]/g, encodeURIComponent)}")`;
    document.body.append(card);
    const x = from.left + from.width / 2 - size / 2 + ((k % 5) - 2) * 26;
    const y = Math.min(from.top, innerHeight - 120) - size / 2;
    const end = { x: to.left + to.width / 2 - size / 2, y: to.top + to.height / 2 - size / 2 };
    const tilt = ((k % 5) - 2) * 7;
    const move = card.animate([
      { transform: `translate(${x}px, ${y + 30}px) scale(.5)`, opacity: 0, easing: "cubic-bezier(.2, .7, .2, 1)" },
      { transform: `translate(${x}px, ${y - 24}px) rotate(${tilt}deg)`, opacity: 1, offset: 0.35, easing: "cubic-bezier(.5, 0, .3, 1)" },
      { transform: `translate(${end.x}px, ${end.y}px) rotateY(75deg) scale(${Math.min(1, to.height / size) * 0.85})`, opacity: 1, offset: 0.94 },
      { transform: `translate(${end.x}px, ${end.y}px) rotateY(88deg) scale(.5)`, opacity: 0 },
    ], { duration: 820, delay: k * 55, fill: "both" });
    return move.finished.catch(() => {}).then(() => card.remove());
  });
  await Promise.all(moves);
}

const total = (rows) => rows.reduce((n, r) => n + r, 0);

/** Het scherm met de kast. Houdt zelf bij welk vak open staat en welke foto er loopt. */
export function createCabinetView({ h, btn, act, toast, api, count, cover, load, still, shrink, me, demo, sections, cabinet, collection, matches, goTo }) {
  let chosen = null; // id van het vak
  let editing = null; // vorm die nog niet bewaard is
  let job = null; // laatste foto van een vak: { section, state, added, before, already, doubt, missing, made, pick }
  let host = null;

  const inSection = (id) => collection().filter((i) => i.section_id === id).sort((a, b) => a.artist.localeCompare(b.artist, "nl") || (a.year ?? 0) - (b.year ?? 0));
  const canShoot = () => Boolean(me().photo) && !demo();
  const redraw = () => host?.isConnected && draw();

  /** Knop die een foto laat kiezen of maken. */
  function shootButton(text, use, kind) {
    const input = h("input", { type: "file", accept: "image/*", hidden: true, tabindex: -1, "aria-hidden": "true" });
    const button = btn(text, () => input.click(), kind);
    button.disabled = me().shelf_left === 0;
    input.addEventListener("change", () => {
      const [file] = input.files;
      input.value = "";
      if (file) use(file);
    });
    return [button, input];
  }
  const readable = async (file) => (await shrink(file, { edge: 2560, area: 3_600_000 })).split(",")[1];
  const quota = () => h("p", { class: "soft" }, me().shelf_left ? `Claude van Anthropic leest de foto; Platenkast bewaart hem niet. Nog ${count(me().shelf_left, "foto", "foto's")} deze maand.` : "Je foto's voor het indelen zijn op voor deze maand. Zelf platen in een vak zetten kan altijd.");

  /* Stap 1: de vorm */
  async function shootCabinet(file) {
    editing = { rows: null, busy: true };
    redraw();
    try {
      const data = await api("POST", "cabinet", { image: await readable(file) });
      me().shelf_left = data.left;
      if (!data.rows.length) toast("Geen kast herkend. Stel hem hieronder zelf in.");
      editing = { rows: data.rows.length ? data.rows : [4, 4], seen: data.rows.length > 0 };
    } catch (e) {
      toast(e.message);
      editing = null;
    }
    redraw();
  }

  function startScreen() {
    return h("div", { class: "empty" },
      h("h2", {}, "Zet je eigen kast hier neer"),
      h("p", { class: "lead" }, canShoot() ? "Maak één foto van je hele kast. Je krijgt hem hier na, vak voor vak." : "Kies hoeveel rijen en vakken je kast heeft."),
      h("div", { class: "actions" }, canShoot() && shootButton("Foto van je kast", shootCabinet, "pink"), btn("Zelf instellen", () => { editing = { rows: [4, 4] }; draw(); }, "quiet")),
      canShoot() && quota());
  }

  function editScreen() {
    if (editing.busy) return h("div", { class: "working", role: "status" }, drawCabinet({ rows: [4, 4, 4] }).root, h("p", { class: "lead" }, "Je kast wordt nagebouwd"));
    const { rows } = editing;
    const wide = Math.max(...rows);
    const set = (next) => { editing.rows = next; draw(); };
    const stepper = (label, value, less, more, canMore) => {
      const step = (sign, name, go, ok) => h("button", { type: "button", class: "step", "data-step": `${label}${sign}`, disabled: !ok, "aria-label": `${label}: ${name}`, onclick: () => { set(go()); host.querySelector(`[data-step="${label}${sign}"]:not(:disabled)`)?.focus(); } }, sign);
      return h("div", { class: "stepper", role: "group", "aria-label": label }, h("span", {}, label), step("−", "minder", less, value > 1), h("output", {}, String(value)), step("+", "meer", more, canMore));
    };
    const taller = [...rows, rows.at(-1)];
    const wider = rows.map((n) => Math.min(MAX_SIDE, n + 1));
    return h("div", { class: "shape" },
      drawCabinet({ rows }).root,
      h("h2", {}, editing.seen ? "Klopt dit?" : "Hoe ziet je kast eruit?"),
      h("div", { class: "steppers" },
        stepper("Rijen", rows.length, () => rows.slice(0, -1), () => taller, rows.length < MAX_SIDE && total(taller) <= MAX_BAYS),
        stepper("Vakken per rij", wide, () => rows.map((n) => Math.max(1, n - 1)), () => wider, wide < MAX_SIDE && total(wider) <= MAX_BAYS)),
      h("div", { class: "actions" },
        btn("Dit is mijn kast", act(async () => {
          await api("PUT", "cabinet", { rows });
          await load();
          editing = null;
          chosen = null;
          draw();
          host.querySelector(".bay button")?.focus({ preventScroll: true });
        }), "pink"),
        canShoot() && shootButton("Nieuwe foto", shootCabinet, "quiet"),
        btn("Annuleren", () => { editing = null; draw(); }, "quiet")));
  }

  /* Stap 2 en 3: een vak vullen */
  const placesOf = (ids) => new Map(collection().filter((i) => ids.includes(i.id)).map((i) => [i.id, i.section_id]));

  async function put(section, ids) {
    for (const [id, old] of placesOf(ids)) if (!job.before.has(id)) job.before.set(id, old);
    await api("PUT", "placements", { section, items: ids });
    job.added.push(...ids);
    await load();
  }

  async function arrive(section, ids) {
    const bays = sections();
    const at = bays.findIndex((s) => s.id === section);
    const bay = host?.isConnected && host.querySelectorAll(".bay")[at];
    if (!bay || still.matches || !ids.length) return;
    bay.scrollIntoView({ block: "nearest" });
    await flyInto(bay, collection().filter((i) => ids.includes(i.id)), host.querySelector(".bay-panel").getBoundingClientRect());
  }

  async function shootSection(section, file) {
    if (job?.state === "reading") return toast("De vorige foto wordt nog gelezen");
    const mine = (job = { section, state: "reading", added: [], before: new Map(), already: 0, doubt: [], missing: [], made: [], pick: null });
    redraw();
    try {
      const data = await api("POST", `sections/${section}/photo`, { image: await readable(file) });
      me().shelf_left = data.left;
      Object.assign(mine, { already: data.already.length, doubt: data.doubt, missing: data.missing });
      if (data.sure.length) {
        await put(section, data.sure);
        await arrive(section, data.sure);
      }
      mine.state = "done";
    } catch (e) {
      toast(e.message);
      if (job === mine && !mine.added.length) job = null;
      else mine.state = "done";
    }
    redraw();
    if (host?.isConnected) host.querySelector(".bay-panel")?.scrollIntoView({ block: "nearest", behavior: still.matches ? "auto" : "smooth" });
  }

  const undo = act(async () => {
    const back = new Map();
    for (const [id, old] of job.before) if (!job.made.includes(id)) back.set(old, [...(back.get(old) ?? []), id]);
    for (const [section, items] of back) await api("PUT", "placements", { section, items });
    for (const id of job.made) await api("DELETE", `items/${id}`);
    job = null;
    await load();
    draw();
    toast("Alles staat weer zoals het stond");
  });

  function question(doubt) {
    const next = () => { job.doubt = job.doubt.filter((d) => d !== doubt); };
    const options = collection().filter((i) => doubt.options.includes(i.id) && !job.added.includes(i.id)).sort((a, b) => doubt.options.indexOf(a.id) - doubt.options.indexOf(b.id));
    return h("div", { class: "question" },
      h("h3", {}, "Is het deze?"),
      h("p", {}, `Op de foto staat ‘${doubt.text}’.`, job.doubt.length > 1 && h("span", { class: "soft" }, ` Nog ${job.doubt.length} te kiezen.`)),
      h("ul", { class: "crate small" }, options.map((i) => h("li", {}, h("button", { type: "button", onclick: act(async () => {
        await put(job.section, [i.id]);
        next();
        await arrive(job.section, [i.id]);
        redraw();
      }) }, cover(i), h("strong", {}, i.title), h("span", { class: "soft" }, [i.artist, i.catno].filter(Boolean).join(", ")))))),
      h("div", { class: "actions" }, btn("Geen van deze", () => { job.missing.push(doubt); next(); draw(); }, "quiet")));
  }

  /* Stap 4: wat nog niet in de collectie staat, erbij zetten en meteen in dit vak. */
  async function addMissing(record, release) {
    const mine = job;
    const { id } = await api("POST", "items", { release_id: release.release_id, list: "collection" });
    mine.made.push(id);
    mine.missing = mine.missing.filter((m) => m !== record);
    mine.pick = null;
    await load();
    await put(mine.section, [id]);
    await arrive(mine.section, [id]);
    redraw();
  }
  async function lookUp(record) {
    const mine = job;
    const { results, exact } = await api("GET", `find?${new URLSearchParams({ artist: record.artist, title: record.title, catno: record.catno })}`);
    if (job !== mine) return;
    if (exact) return addMissing(record, results[0]);
    mine.pick = { record, results };
    redraw();
    host.querySelector(".choices button")?.focus({ preventScroll: true });
  }
  function missingList(mine) {
    const row = (m) => {
      const pick = mine.pick?.record === m ? mine.pick : null;
      return h("li", {},
        h("div", { class: "missing-row" }, h("span", {}, m.text), pick ? btn("Sluiten", () => { mine.pick = null; draw(); }, "quiet") : h("button", { type: "button", class: "btn quiet", "aria-label": `${m.text} toevoegen`, onclick: act(() => lookUp(m)) }, "Toevoegen")),
        pick && (pick.results.length
          ? [h("p", { class: "soft" }, "Welke uitgave is het?"), h("ul", { class: "crate small choices" }, pick.results.map((r) => h("li", {}, h("button", { type: "button", onclick: act(() => addMissing(m, r)) }, cover(r), h("strong", {}, r.title), h("span", { class: "soft" }, [r.year, r.country, r.label, r.catno].filter(Boolean).join(", "))))))]
          : h("p", { class: "soft" }, "Niet gevonden op Discogs. Zoek hem zelf bij Toevoegen.")));
    };
    return h("section", { class: "missing" }, h("h3", {}, "Nog niet in je collectie"), me().discogs && h("p", { class: "soft" }, "Toevoegen zet de plaat ook in je collectie op Discogs."), h("ul", {}, mine.missing.map(row)));
  }

  function panel(section) {
    const items = inSection(section.id);
    const mine = job?.section === section.id ? job : null;
    const head = h("div", { class: "bay-head" }, h("div", {}, h("h2", {}, section.name), h("p", { class: "soft" }, items.length ? count(items.length, "plaat", "platen") : "Nog leeg")),
      h("button", { type: "button", class: "link", onclick: act(async () => {
        const name = prompt("Hoe noem je dit vak?", section.name)?.trim();
        if (!name || name === section.name) return;
        await api("PUT", `sections/${section.id}`, { name });
        await load();
        draw();
      }) }, "Naam geven"));
    if (mine?.state === "reading") return h("div", { class: "bay-panel", role: "status" }, head, h("p", { class: "lead" }, "Claude leest je foto. Dat duurt even bij een vol vak."));
    // Vragen die intussen beantwoord zijn door een andere keuze, vallen weg.
    if (mine) mine.doubt = mine.doubt.filter((d) => d.options.some((id) => !mine.added.includes(id)));
    const result = mine && [
      h("p", { class: "lead", role: "status" }, mine.added.length ? `${count(mine.added.length, "plaat", "platen")} erin gezet.` : mine.already ? "Geen nieuwe platen." : mine.doubt.length ? "Kijk even mee." : "Geen platen herkend. Kom dichterbij en zorg voor goed licht.", mine.already > 0 && ` ${count(mine.already, "stond", "stonden")} er al.`),
      mine.doubt.length > 0 && question(mine.doubt[0]),
      mine.missing.length > 0 && missingList(mine),
    ];
    return h("div", { class: "bay-panel" }, head, result,
      h("div", { class: "actions" },
        canShoot() && shootButton(mine ? "Nog een foto" : items.length ? "Platen toevoegen met een foto" : "Maak een foto", (file) => shootSection(section.id, file), "pink"),
        mine?.added.length > 0 && btn("Ongedaan maken", undo, "quiet"),
        items.length > 0 && !mine && btn("Bekijk platen", () => goTo(section.id), "quiet")),
      !mine && (canShoot() ? [h("p", {}, "Fotografeer de ruggen van dichtbij, of leg zo'n tien hoezen naast elkaar. Alleen platen uit je collectie gaan erin."), quota()] : h("p", { class: "soft" }, demo() ? "Met een eigen account vul je een vak met één foto." : "Platen erin zetten doe je bij Platen indelen.")));
  }

  function draw() {
    if (editing) return host.replaceChildren(editScreen());
    const rows = cabinet();
    if (!rows.length) return host.replaceChildren(startScreen());
    const hits = matches();
    const all = sections();
    const bays = all.slice(0, total(rows)).map((s) => { const items = inSection(s.id); return { ...s, items, dim: hits && !items.some((i) => hits.has(i.id)) }; });
    const at = bays.findIndex((b) => b.id === chosen);
    const pick = (n) => { chosen = bays[n].id === chosen ? null : bays[n].id; draw(); host.querySelectorAll(".bay button")[n]?.focus({ preventScroll: true }); };
    const turn = host.querySelector(".cabinet-body")?.style.getPropertyValue("--turn");
    const drawing = drawCabinet({ rows, bays, chosen: at, onPick: pick });
    if (job?.state === "reading") drawing.bayAt(bays.findIndex((b) => b.id === job.section))?.classList.add("reading");
    const rest = [...all.slice(total(rows)).map((s) => [s.id, s.name, inSection(s.id).length]), [null, "Nog geen vak", inSection(null).length]].filter(([, , n]) => n);
    host.replaceChildren(...[
      hits && h("p", { class: "found", role: "status" }, hits.size ? h("span", {}, `${count(hits.size, "plaat", "platen")} gevonden in `, h("strong", {}, [...new Set(collection().filter((i) => hits.has(i.id)).map((i) => all.find((s) => s.id === i.section_id)?.name ?? "nog geen vak"))].slice(0, 3).join("; "))) : "Niet gevonden. Pas je zoekopdracht of filters aan."),
      drawing.root,
      at >= 0 ? panel(all[at]) : h("p", { class: "soft bay-hint" }, "Tik op een vak om het te vullen of te bekijken."),
      rest.length > 0 && h("p", { class: "soft bay-hint" }, rest.map(([, name, n]) => `${name}: ${count(n, "plaat", "platen")}`).join(" · ")),
      h("div", { class: "cabinet-links" }, h("button", { type: "button", class: "link", onclick: () => { editing = { rows: [...rows] }; draw(); } }, "Kast aanpassen"), h("a", { href: "#/indelen" }, "Platen indelen")),
    ].filter(Boolean));
    // Begin in de oude stand, zodat de kast zichtbaar meedraait.
    const body = drawing.root.firstChild;
    const now = body.style.getPropertyValue("--turn");
    if (!still.matches && turn !== undefined && turn !== now) {
      body.style.setProperty("--turn", turn || "-9deg");
      body.getBoundingClientRect();
      requestAnimationFrame(() => (now ? body.style.setProperty("--turn", now) : body.style.removeProperty("--turn")));
    }
  }

  return { show(element) { host = element; draw(); } };
}
