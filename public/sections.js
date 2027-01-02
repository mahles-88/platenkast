/**
 * Het scherm om de kast in te delen: vakken beheren en platen er groepsgewijs in zetten.
 * De indeling staat alleen in Platenkast en raakt de mappen van Discogs niet.
 */
const GROUPS = {
  genre: ["Genre", (i) => i.genres[0]],
  style: ["Stijl", (i) => i.styles[0]],
  artist: ["Artiest", (i) => i.artist],
  label: ["Label", (i) => i.label],
  decade: ["Decennium", (i) => i.year && `Jaren ${Math.floor(i.year / 10) * 10}`],
};
const OPEN_BELOW = 40; // zo weinig treffers laten we meteen allemaal zien

export const NOWHERE = "Nog geen vak";

/** "Exemplaar 2 van 2" als je deze persing vaker hebt, anders niets. */
export function copyOf(item, collection) {
  const copies = collection.filter((i) => i.release_id === item.release_id).sort((a, b) => a.added_at - b.added_at || (a.id < b.id ? -1 : 1));
  return copies.length > 1 ? `exemplaar ${copies.findIndex((i) => i.id === item.id) + 1} van ${copies.length}` : "";
}

export function arrangeScreen({ h, btn, act, toast, api, count, cover, load, still, sections, collection, goTo }) {
  const chosen = new Set();
  const opened = new Set();
  let editing = null;
  let where = collection().some((i) => !i.section_id) ? "none" : "all";
  let by = "genre";
  let target = "";

  const nameOf = (id) => sections().find((s) => s.id === id)?.name ?? NOWHERE;
  const inSection = (id) => collection().filter((i) => i.section_id === id).length;

  /* Vakken */
  const list = h("ul", { class: "sections" });
  const input = h("input", { name: "name", required: true, maxlength: 60, placeholder: "Bijvoorbeeld Woonkamer, vak 3", "aria-label": "Naam van het nieuwe vak", autocomplete: "off" });
  const submit = h("button", { class: "btn" }, "Vak maken");
  const form = h("form", { class: "searchbar", onsubmit: async (e) => {
    e.preventDefault();
    submit.disabled = true;
    try {
      target = (await api("POST", "sections", { name: input.value })).id;
      input.value = "";
      await load();
      draw();
      input.focus();
    } catch (err) {
      toast(err.message);
    }
    submit.disabled = false;
  } }, input, submit);

  const move = async (id, way) => {
    const ids = sections().map((s) => s.id);
    const at = ids.indexOf(id);
    [ids[at], ids[at + way]] = [ids[at + way], ids[at]];
    await api("PUT", "sections", { ids });
    const tops = new Map([...list.children].map((li) => [li.dataset.id, li.getBoundingClientRect().top]));
    await load();
    draw();
    for (const li of list.children) {
      const shift = tops.get(li.dataset.id) - li.getBoundingClientRect().top;
      if (shift && !still.matches) li.animate([{ transform: `translateY(${shift}px)` }, { transform: "none" }], { duration: 320, easing: "cubic-bezier(.2, .7, .2, 1)" });
    }
    const buttons = [...list.querySelectorAll(`[data-id="${CSS.escape(id)}"] .step`)];
    (buttons[way < 0 ? 0 : 1].disabled ? buttons[way < 0 ? 1 : 0] : buttons[way < 0 ? 0 : 1]).focus({ preventScroll: true });
  };

  function editRow(s) {
    const field = h("input", { value: s.name, maxlength: 60, required: true, "aria-label": `Nieuwe naam voor ${s.name}`, autocomplete: "off" });
    const stop = () => { editing = null; drawSections(); list.querySelector(`[data-id="${CSS.escape(s.id)}"] .edit`)?.focus(); };
    const save = h("button", { class: "btn" }, "Bewaren");
    const row = h("form", { class: "rename", onkeydown: (e) => e.key === "Escape" && stop(), onsubmit: async (e) => {
      e.preventDefault();
      save.disabled = true;
      try {
        if (field.value.trim() !== s.name) await api("PUT", `sections/${s.id}`, { name: field.value });
        await load();
        editing = null;
        draw();
        list.querySelector(`[data-id="${CSS.escape(s.id)}"] .edit`)?.focus();
      } catch (err) {
        toast(err.message);
      }
      save.disabled = false;
    } }, field, h("div", { class: "actions" }, save, btn("Annuleren", stop, "quiet"), btn(s.fixed ? "Vak leegmaken" : "Vak verwijderen", act(async () => {
      const n = inSection(s.id);
      if (!confirm(`‘${s.name}’ ${s.fixed ? "leegmaken? De plek in je kast blijft." : "verwijderen?"}${n ? ` Je platen blijven in je collectie; ${n === 1 ? "1 plaat staat" : `${n} platen staan`} daarna in geen vak.` : ""}`)) return;
      await api("DELETE", `sections/${s.id}`);
      editing = null;
      if (where === s.id) where = "none";
      await load();
      draw();
      input.focus({ preventScroll: true });
      toast(s.fixed ? "Vak is leeg" : "Vak verwijderd");
    }), "danger")));
    queueMicrotask(() => field.focus());
    return row;
  }

  function drawSections() {
    const all = sections();
    list.replaceChildren(...all.map((s, n) => {
      const arrow = (way, text, icon) => h("button", { type: "button", class: "step", disabled: !all[n + way], "aria-label": `${s.name} ${text}`, onclick: act(() => move(s.id, way)) }, icon);
      return h("li", { "data-id": s.id }, editing === s.id ? editRow(s) : [
        h("button", { type: "button", class: "go", "aria-label": `${s.name}, toon in de kast`, onclick: () => goTo(s.id) }, h("strong", {}, s.name), h("span", { class: "soft" }, count(inSection(s.id), "plaat", "platen"))),
        arrow(-1, "naar voren", "↑"),
        arrow(1, "naar achteren", "↓"),
        h("button", { type: "button", class: "link edit", "aria-label": `${s.name} wijzigen`, onclick: () => { editing = s.id; drawSections(); } }, "Wijzig"),
      ]);
    }));
  }

  /* Platen */
  const search = h("input", { type: "search", placeholder: "Zoek platen", "aria-label": "Zoek platen om in te delen", oninput: () => drawRecords() });
  const from = h("select", { "aria-label": "Welke platen", onchange: (e) => { where = e.target.value; chosen.clear(); opened.clear(); drawRecords(); } });
  const groupBy = h("select", { "aria-label": "Groeperen", onchange: (e) => { by = e.target.value; opened.clear(); drawRecords(); } }, Object.entries(GROUPS).map(([key, [text]]) => h("option", { value: key }, `Per ${text.toLowerCase()}`)));
  const groups = h("ul", { class: "groups" });
  const empty = h("p", { class: "soft" });
  const tally = h("strong", { role: "status" });
  const into = h("select", { "aria-label": "Zet in vak", onchange: (e) => { target = e.target.value; } });
  const bar = h("div", { class: "placebar" }, h("div", {}, tally, h("button", { type: "button", class: "link", onclick: () => { chosen.clear(); drawRecords(); } }, "Wis keuze")), h("div", { class: "place" }, into, btn("Zet in vak", act(async () => {
    const items = [...chosen];
    const section = into.value || null;
    const { placed } = await api("PUT", "placements", { section, items });
    chosen.clear();
    await load();
    draw();
    toast(section ? `${count(placed, "plaat staat", "platen staan")} nu in ${nameOf(section)}` : `${count(placed, "plaat", "platen")} uit het vak gehaald`);
  }), "pink")));

  function drawBar() {
    bar.hidden = !chosen.size;
    tally.textContent = count(chosen.size, "plaat gekozen", "platen gekozen");
  }

  function drawRecords() {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const pool = collection().filter((i) => {
      if (where === "none" ? i.section_id : where !== "all" && i.section_id !== where) return false;
      const text = [i.artist, i.title, i.label, i.catno, i.year, ...i.genres, ...i.styles].join(" ").toLowerCase();
      return words.every((w) => text.includes(w));
    });
    empty.hidden = pool.length > 0;
    empty.textContent = words.length ? "Geen platen gevonden." : where === "none" ? "Al je platen staan in een vak." : "Hier staan nog geen platen.";
    const map = new Map();
    for (const i of pool) {
      const key = GROUPS[by][1](i) || "Onbekend";
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(i);
    }
    const showAll = words.length > 0 && pool.length <= OPEN_BELOW;
    const sorted = [...map].sort((a, b) => a[0].replace(/^the /i, "").localeCompare(b[0].replace(/^the /i, ""), "nl"));
    groups.replaceChildren(...sorted.map(([key, items], n) => {
      items.sort((a, b) => a.artist.localeCompare(b.artist, "nl") || (a.year ?? 0) - (b.year ?? 0));
      const whole = h("input", { type: "checkbox", "aria-label": `Alle ${count(items.length, "plaat", "platen")} bij ${key}`, onchange: () => {
        for (const i of items) whole.checked ? chosen.add(i.id) : chosen.delete(i.id);
        mark();
      } });
      const inside = h("ul", { id: `groep-${n}`, hidden: true });
      const mark = () => {
        const on = items.filter((i) => chosen.has(i.id)).length;
        whole.checked = on === items.length;
        whole.indeterminate = on > 0 && on < items.length;
        for (const box of inside.querySelectorAll("input")) box.checked = chosen.has(box.value);
        drawBar();
      };
      // De platen zelf pas maken als je de groep opent; dat houdt grote collecties vlot.
      const fill = () => inside.replaceChildren(...items.map((i) => h("li", {}, h("label", {},
        h("input", { type: "checkbox", value: i.id, checked: chosen.has(i.id), onchange: (e) => { e.target.checked ? chosen.add(i.id) : chosen.delete(i.id); mark(); } }),
        cover(i),
        h("span", {}, h("strong", {}, i.title), h("span", { class: "soft" }, [i.artist, copyOf(i, collection()), where === "all" && nameOf(i.section_id)].filter(Boolean).join(" · "))),
      ))));
      const toggle = h("button", { type: "button", "aria-expanded": "false", "aria-controls": `groep-${n}`, onclick: () => show(inside.hidden) }, h("strong", {}, key), h("span", { class: "soft" }, count(items.length, "plaat", "platen")));
      const show = (on) => {
        if (on && !inside.children.length) fill();
        inside.hidden = !on;
        toggle.setAttribute("aria-expanded", String(on));
        on ? opened.add(key) : opened.delete(key);
      };
      if (showAll || opened.has(key)) { fill(); inside.hidden = false; toggle.setAttribute("aria-expanded", "true"); }
      mark();
      return h("li", {}, h("div", { class: "group" }, h("label", {}, whole), toggle), inside);
    }));
    drawBar();
  }

  const sorting = h("section", {}, h("h2", {}, "Platen in een vak zetten"), h("p", { class: "soft" }, "Vink een hele groep aan, of open hem en kies losse platen."), h("div", { class: "sift" }, search, h("div", {}, from, groupBy)), empty, groups, bar);

  function draw() {
    drawSections();
    const all = sections();
    sorting.hidden = !all.length || !collection().length;
    if (!all.some((s) => s.id === target)) target = all[0]?.id ?? "";
    into.replaceChildren(...all.map((s) => h("option", { value: s.id, selected: s.id === target }, s.name)), h("option", { value: "" }, "Uit het vak halen"));
    const loose = collection().filter((i) => !i.section_id).length;
    from.replaceChildren(...[["none", `${NOWHERE} (${loose})`], ["all", "Alle platen"], ...all.map((s) => [s.id, s.name])].map(([value, text]) => h("option", { value, selected: value === where }, text)));
    drawRecords();
  }
  draw();

  return [
    h("div", { class: "head" }, h("h1", {}, "Je kast indelen"), h("a", { class: "btn quiet", href: "#/" }, "Naar de kast")),
    h("div", { class: "arrange" },
      h("section", {}, h("h2", {}, "Vakken"), h("p", { class: "soft" }, "Geef elk vak een naam en zet ze in de volgorde van thuis. De indeling blijft in Platenkast; op Discogs verandert niets."), list, form),
      sorting),
  ];
}
