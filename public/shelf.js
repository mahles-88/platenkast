/**
 * Het schap: hoezen als 3D-dozen op een boog. Recht voor je zie je de rug,
 * naar de zijkanten draaien de hoezen open. Het scrollen zelf is gewoon
 * horizontaal scrollen, dus vegen, trackpad en uitloop komen van de browser.
 */
const GAP = 0.21; // afstand tussen ruggen, als deel van de hoesmaat
const TURN = 8.3; // graden draaiing per plaat
const MAX_TURN = 45;
const VIEW = 3.5; // kijkafstand, als deel van de hoesmaat; gelijk aan perspective in style.css
const FACING = 80; // graden: net geen 90, zodat je de dikte van de hoes blijft zien
const FORWARD = 0.18; // hoe ver de plaat onder de muis naar voren komt
const SPREAD = 0.53; // hoe ver de rij aan weerszijden opzij schuift: een halve hoes en een kier
const SNUG = 0.15; // zoveel minder ruimte is nodig waar de buurhoes van de open plaat af wijst
const PACE = 5.8; // tempo van de veren; lager is trager, bij 5,8 duurt het geheel ruim een seconde
const GLIDE = 80; // ms waarmee de rij het muiswiel naijlt, zodat losse tikjes één beweging worden
const DWELL = 110; // ms dat de muis moet blijven hangen voordat er iets beweegt
const LEAN = 7; // graden dat de open hoes met de muis meekantelt

const div = (cls, ...kids) => {
  const el = document.createElement("div");
  el.className = cls;
  el.append(...kids);
  return el;
};

export function createShelf({ items, start = 0, label, onOpen, onActive }) {
  const scene = div("shelf-scene");
  const track = div("shelf-track", scene);
  const root = div("shelf", track);
  root.tabIndex = 0;
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", `${label}. Blader met de pijltjestoetsen, open met Enter.`);
  scene.setAttribute("aria-hidden", "true");

  const boxes = new Map();
  let size = 0;
  let step = 1;
  let center = -1;
  let frame = 0;
  let settle = 0;
  let drag = null;
  let touching = false;
  let ready = false;
  let mouse = null; // laatste muispositie boven het schap
  let hover = -1;
  let shown = -1;
  let shownHover = false;
  let scrolling = false;
  let clock = 0;
  let wish = -1; // plaat onder de muis die nog niet gekozen is
  let wishSince = 0;
  let view = null; // positie die getekend wordt; volgt de scrollpositie
  let follow = GLIDE;
  let bounds = null;
  let held = -1; // deze plaat blijft open zolang de pop-up er is
  let waiting = null;
  let aimed = -1; // deze plaat draait open zodra de rij daar stilligt
  const lean = { x: 0, y: 0, flat: 0 };
  const lifts = new Map(); // index -> { space, turn: { amount: 0..1, speed }, side: -1 | 1, nudge, left, right }

  const position = () => root.scrollLeft / step;
  const clamp = (i) => Math.max(0, Math.min(items.length - 1, i));
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

  function face(item, side) {
    const src = item.cover || item.thumb;
    const el = div(`shelf-face ${side}`);
    const blank = () => el.replaceChildren(div("shelf-blank", item.title));
    if (!src) blank();
    else {
      const img = new Image();
      img.alt = "";
      img.draggable = false;
      img.decoding = "async";
      img.onerror = blank;
      img.src = src;
      el.append(img);
    }
    return el;
  }

  function box(i) {
    const item = items[i];
    const name = document.createElement("span");
    name.textContent = `${item.artist}  ${item.title}`;
    const catno = document.createElement("small");
    catno.textContent = item.catno ?? "";
    const spine = div("shelf-spine", name, catno);
    // De rug krijgt de kleur van de linkerrand van de hoes.
    const src = item.cover || item.thumb;
    if (src) spine.style.backgroundImage = `linear-gradient(rgb(0 0 0 / .42), rgb(0 0 0 / .42)), url("${src.replace(/["\\\n]/g, encodeURIComponent)}")`;
    const el = div("shelf-box", spine, face(item, "right"), face(item, "left"));
    el.dataset.index = i;
    return el;
  }

  const depthAt = (far) => (far < 2 ? 0.035 * far * far : 0.14 + (far - 2) * 0.1);

  const rest = (i, pos) => ((i - pos) * step * VIEW) / (VIEW + depthAt(Math.abs(i - pos)));
  const unit = (v) => Math.max(0, Math.min(1, v));
  // Ruimte die plaat j links (-1) of rechts (1) van zich vraagt als hij open ligt.
  const berth = (j, way, pos) => size * (SPREAD - SNUG * unit(way > 0 ? pos - j - 0.5 : j - pos - 0.5));
  const room = () => Math.max(0, root.clientWidth / 2 - size * 0.56);
  // Een open plaat blijft binnen beeld; de rij schuift evenveel mee.
  const nudge = (x) => Math.max(-room(), Math.min(room(), x)) - x;

  /**
   * Welke plaat hoort bij de muis? Gerekend met de stand waar de rij naartoe
   * beweegt, niet met het tussenbeeld. Zo blijft de keuze stil tijdens het draaien.
   */
  function underMouse(pos) {
    if (!mouse || scrolling || drag) return -1;
    const rect = bounds;
    const x = mouse.x - rect.left - rect.width / 2;
    if (Math.abs(mouse.y - rect.top - rect.height / 2) > size * 0.53) return -1;
    const reach = size * 0.62; // iets ruimer dan de hoes zelf, zodat de keuze niet heen en weer springt
    const open = lifts.get(hover);
    const slide = open?.nudge ?? 0;
    if (hover >= 0) {
      const at = rest(hover, pos) + slide;
      const edge = slide ? rect.width : reach; // tegen de rand: tot aan de rand
      if (x >= at - (slide > 0 ? edge : reach) && x <= at + (slide < 0 ? edge : reach)) return hover;
    }
    const spine = (i) => rest(i, pos) + slide + (hover < 0 ? 0 : (i === hover ? 0 : (i < hover ? -open.left : open.right)));
    const half = size * 0.016;
    const middle = Math.round(pos);
    if (hover < 0 && Math.abs(x - spine(middle)) <= half) return clamp(middle);
    let found = -1;
    for (const i of boxes.keys()) {
      if (i === hover) continue;
      // Links van het midden ligt de hoes rechts van zijn rug, rechts andersom.
      if (i < pos ? x < spine(i + 1) && x >= spine(i) - half : x > spine(i - 1) && x <= spine(i) + half) {
        if (found < 0 || Math.abs(x - spine(i)) < Math.abs(x - spine(found))) found = i;
      }
    }
    return found;
  }

  // Kritisch gedempte veer: komt zacht op gang, loopt zacht uit en schiet niet door.
  function spring(lift, goal, dt, pace = PACE) {
    if (calm || (Math.abs(goal - lift.amount) < 0.001 && Math.abs(lift.speed) < 0.005)) {
      lift.amount = goal;
      lift.speed = 0;
      return false;
    }
    const off = lift.amount - goal;
    const pull = lift.speed + off * pace;
    const fade = Math.exp(-pace * dt);
    lift.amount = goal + (off + pull * dt) * fade;
    lift.speed = (lift.speed - pull * pace * dt) * fade;
    return true;
  }

  function choose(pos, now) {
    const under = held >= 0 ? held : underMouse(pos);
    if (under !== wish) { wish = under; wishSince = now; }
    if (wish === hover) return false;
    if (held < 0 && !scrolling && !drag && !mouse?.tap && now - wishSince < DWELL) return true;
    hover = wish;
    if (hover >= 0) {
      // De maten liggen vast zodra de plaat gekozen is; anders remt hij de rij af tijdens het scrollen.
      const lift = lifts.get(hover) ?? { space: { amount: 0, speed: 0 }, turn: { amount: 0, speed: 0 }, side: hover > pos && hover !== clamp(Math.round(pos)) ? 1 : -1 };
      if (!lifts.has(hover)) Object.assign(lift, { nudge: nudge(rest(hover, pos)), left: berth(hover, -1, pos), right: berth(hover, 1, pos) });
      lifts.set(hover, lift);
    }
    return true;
  }

  function draw() {
    frame = 0;
    if (!ready) return;
    const now = performance.now();
    const dt = Math.min(50, clock ? now - clock : 16) / 1000;
    clock = now;
    const target = position();
    if (view === null || calm || !follow || Math.abs(target - view) < 0.002) view = target;
    else view += (target - view) * (1 - Math.exp((-dt * 1000) / follow));
    const pos = view;
    const reach = Math.ceil(root.clientWidth / 2 / step) + 2;
    // Ruim vooruit klaarzetten, zodat hoezen al geladen zijn voor ze in beeld komen.
    const from = clamp(Math.floor(pos) - reach - 8);
    const to = clamp(Math.ceil(pos) + reach + 8);
    for (const [i, el] of boxes) if (i < from - 6 || i > to + 6) { el.remove(); boxes.delete(i); lifts.delete(i); }
    for (let i = from; i <= to; i++) {
      if (boxes.has(i)) continue;
      const el = box(i);
      boxes.set(i, el);
      scene.append(el);
    }

    let moving = choose(pos, now) || view !== target;
    for (const [i, lift] of lifts) {
      // Eerst wijkt de rij, dan draait de plaat open. Terug andersom, zodat hoezen elkaar niet raken.
      const chosen = i === hover;
      // Ga je scrollen, dan klapt een open plaat vlot dicht terwijl de rij doorloopt.
      const pace = scrolling || drag || held >= 0 ? PACE * 1.8 : PACE;
      const a = spring(lift.space, chosen || (lift.turn.amount > 0.45 && !scrolling) ? 1 : 0, dt, pace);
      const b = spring(lift.turn, chosen && lift.space.amount > 0.6 ? 1 : 0, dt, pace);
      if (a || b || (chosen && lift.turn.amount < 1)) moving = true;
      else if (!chosen) {
        if (lift.space.amount) moving = true;
        else lifts.delete(i);
      }
    }

    // De open hoes leunt een beetje met de muis mee.
    const aim = { x: 0, y: 0, flat: held >= 0 ? 1 : 0 };
    if (held < 0 && hover >= 0 && mouse && !calm) {
      const rect = bounds;
      const at = rest(hover, pos) + lifts.get(hover).nudge;
      aim.x = Math.max(-1, Math.min(1, (mouse.x - rect.left - rect.width / 2 - at) / (size / 2)));
      aim.y = Math.max(-1, Math.min(1, (mouse.y - rect.top - rect.height / 2) / (size / 2)));
    }
    for (const axis of ["x", "y", "flat"]) {
      lean[axis] += (aim[axis] - lean[axis]) * (1 - Math.exp(-(held >= 0 ? 16 : 4) * dt));
      if (Math.abs(aim[axis] - lean[axis]) > 0.004) moving = true;
    }

    for (const [i, el] of boxes) {
      const d = i - pos;
      const lift = lifts.get(i);
      // Buiten beeld niets tekenen, en van de rest alleen de kant die je kunt zien.
      const show = Math.abs(d) > reach + 5 ? "none" : lift || Math.abs(d) < 1.5 ? "both" : d < 0 ? "right" : "left";
      if (el.dataset.show !== show) el.dataset.show = show;
      if (show === "none") continue;
      const k = lift?.space.amount ?? 0;
      const open = lift?.turn.amount ?? 0;
      let x = rest(i, pos);
      for (const [j, other] of lifts) {
        x += other.space.amount * (other.nudge + (i === j ? 0 : i < j ? -other.left : other.right));
      }
      const z = -depthAt(Math.abs(d)) * (1 - k) + FORWARD * k;
      const turn = Math.max(-MAX_TURN, Math.min(MAX_TURN, d * TURN));
      const facing = lift ? turn + (lift.side * (FACING + (90 - FACING) * lean.flat) + lean.x * LEAN - turn) * open : turn;
      const tilt = -lean.y * LEAN * 0.5 * open;
      // De hoes draait om zijn rug; schuif mee zodat hij midden in de opening uitkomt.
      const shift = lift ? lift.side * size * 0.5 * open : 0;
      el.style.transform = `translate3d(${(x * (VIEW - z)) / VIEW + shift}px, 0, ${z * size}px) rotateX(${tilt}deg) rotateY(${facing}deg)`;
      const glow = open.toFixed(3);
      if (el.lift !== glow) el.style.setProperty("--lift", (el.lift = glow));
    }

    if (waiting && lifts.get(held)?.turn.amount > 0.94 && lean.flat > 0.94) {
      waiting();
      waiting = null;
    }

    center = clamp(Math.round(pos));
    const active = hover >= 0 ? hover : center;
    if (active !== shown || (hover >= 0) !== shownHover) {
      shown = active;
      shownHover = hover >= 0;
      onActive?.(items[active], active, shownHover);
    }
    if (moving) request();
    else clock = 0;
  }
  const request = () => { frame ||= requestAnimationFrame(draw); };

  function go(i, smooth = !calm) {
    if (!smooth) view = null;
    root.scrollTo({ left: clamp(i) * step, behavior: smooth ? "smooth" : "instant" });
  }

  const snap = () => {
    if (drag || touching) return;
    const target = clamp(Math.round(position()));
    if (Math.abs(target - position()) > 0.02) go(target);
  };

  // Tijdens het bladeren draait er niets; pas als de rij stilligt telt de muis weer.
  const settled = () => {
    scrolling = false;
    if (aimed >= 0 && aimed === clamp(Math.round(position())) && Math.abs(aimed - position()) < 0.02) {
      bounds = scene.getBoundingClientRect();
      mouse = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2, tap: true };
      aimed = -1;
    }
    request();
    snap();
  };
  // Wie zelf gaat bladeren, wint van een beweging die nog onderweg is.
  for (const type of ["touchstart", "pointerdown", "wheel", "keydown"]) root.addEventListener(type, () => { aimed = -1; }, { passive: true });
  root.addEventListener("scroll", () => {
    scrolling = true;
    if (mouse?.tap) mouse = null;
    request();
    clearTimeout(settle);
    settle = setTimeout(settled, 170);
  }, { passive: true });
  root.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    mouse = { x: e.clientX, y: e.clientY };
    bounds = scene.getBoundingClientRect();
    request();
  });
  root.addEventListener("pointerleave", (e) => {
    if (e.pointerType !== "mouse") return;
    mouse = null;
    request();
  });

  // Aanraken: de eerste tik draait een plaat naar voren, de tweede opent hem.
  // De plaat onder je vinger wordt berekend; Safari wijst 3D-vlakken in een
  // scrollend element niet betrouwbaar aan.
  let touch = null;
  root.addEventListener("touchstart", (e) => {
    touching = true;
    follow = 0;
    const t = e.changedTouches[0];
    touch = e.touches.length === 1 && !scrolling ? { x: t.clientX, y: t.clientY, left: root.scrollLeft, time: e.timeStamp } : null;
  }, { passive: true });
  root.addEventListener("touchend", (e) => {
    const from = touch;
    touch = null;
    const t = e.changedTouches[0];
    if (!from || e.timeStamp - from.time > 600 || Math.hypot(t.clientX - from.x, t.clientY - from.y) > 10 || Math.abs(root.scrollLeft - from.left) > 2) return;
    e.preventDefault(); // geen nagebootste muisklik erachteraan
    mouse = { x: t.clientX, y: t.clientY, tap: true };
    bounds = scene.getBoundingClientRect();
    const hit = underMouse(view ?? position());
    if (hit >= 0 && hit === hover) onOpen?.(items[hit]);
    else request();
  });
  for (const type of ["touchend", "touchcancel"])
    root.addEventListener(type, () => { touching = false; clearTimeout(settle); settle = setTimeout(settled, 170); }, { passive: true });

  // Een gewoon muiswiel scrolt verticaal; hier bladert het, tot het einde van het schap.
  root.addEventListener("wheel", (e) => {
    if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
    const end = root.scrollWidth - root.clientWidth;
    if ((e.deltaY < 0 && root.scrollLeft <= 0) || (e.deltaY > 0 && root.scrollLeft >= end - 1)) return;
    e.preventDefault();
    follow = GLIDE;
    root.scrollLeft += e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
  }, { passive: false });

  // Slepen met de muis, met een beetje uitloop.
  let moved = false;
  root.addEventListener("pointerdown", (e) => {
    moved = false;
    if (e.pointerType !== "mouse" || e.button) return;
    follow = GLIDE / 2;
    drag = { x: e.clientX, left: root.scrollLeft, last: e.clientX, time: e.timeStamp, speed: 0 };
  });
  const move = (e) => {
    if (!drag) return;
    if (!moved && Math.abs(e.clientX - drag.x) < 5) return;
    if (!moved) { moved = true; root.classList.add("dragging"); }
    root.scrollLeft = drag.left - (e.clientX - drag.x);
    const dt = Math.max(1, e.timeStamp - drag.time);
    drag.speed = 0.7 * ((drag.last - e.clientX) / dt) + 0.3 * drag.speed;
    drag.last = e.clientX;
    drag.time = e.timeStamp;
  };
  const release = (e) => {
    if (!drag) return;
    const speed = e.timeStamp - drag.time < 60 ? drag.speed : 0;
    drag = null;
    root.classList.remove("dragging");
    if (moved) go(Math.round((root.scrollLeft + speed * 260) / step));
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", release);
  addEventListener("pointercancel", release);

  root.addEventListener("click", (e) => {
    if (moved) return;
    const el = e.target.closest(".shelf-box");
    const i = hover >= 0 ? hover : el?.dataset.index;
    if (i !== undefined) onOpen?.(items[i]);
  });
  root.addEventListener("keydown", (e) => {
    follow = GLIDE;
    const to = { ArrowLeft: center - 1, ArrowRight: center + 1, PageUp: center - 10, PageDown: center + 10, Home: 0, End: items.length - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      go(to);
    } else if (e.key === "Enter") {
      e.preventDefault(); // anders activeert dezelfde Enter meteen de sluitknop
      onOpen?.(items[center]);
    }
  });

  /** Bladert naar plaat i; bij grote afstanden alleen het laatste stuk zichtbaar. */
  function spinTo(i) {
    if (!calm && Math.abs(i - position()) > 14) go(i + (i > position() ? -14 : 14), false);
    go(i);
  }
  function seek(i) {
    aimed = i;
    if (!ready) return; // gaat verder zodra de maten bekend zijn
    mouse = null;
    follow = GLIDE;
    spinTo(i);
    clearTimeout(settle);
    settle = setTimeout(settled, 170);
  }

  const resize = new ResizeObserver(() => {
    if (!root.isConnected || !root.clientWidth) return;
    const keep = ready ? position() : clamp(start);
    size = scene.clientHeight * 0.84;
    step = size * GAP;
    root.style.setProperty("--size", `${size}px`);
    track.style.width = `${root.clientWidth + (items.length - 1) * step}px`;
    scene.style.width = `${root.clientWidth}px`;
    ready = true;
    view = null;
    root.scrollTo({ left: keep * step, behavior: "instant" });
    request();
    if (aimed >= 0) seek(aimed);
  });
  resize.observe(root);

  return {
    root,
    items,
    /** Draait plaat i recht naar voren en houdt hem daar. Geeft het element van de hoes. */
    async present(i) {
      held = i;
      clearTimeout(settle);
      scrolling = false;
      await new Promise((ok) => {
        waiting = ok;
        setTimeout(ok, 1500);
        request();
      });
      const el = boxes.get(i);
      return root.isConnected && el && lifts.has(i) ? el.querySelector(lifts.get(i).side < 0 ? ".right" : ".left") : null;
    },
    release() {
      held = -1;
      if (mouse?.tap) mouse = null;
      request();
    },
    /** Tekent de titel opnieuw na een wijziging. */
    refresh() {
      shown = -1;
      request();
    },
    spinTo,
    /** Bladert naar plaat i en draait hem daar open, alsof je erop tikt. */
    seek,
    destroy() {
      resize.disconnect();
      clearTimeout(settle);
      cancelAnimationFrame(frame);
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", release);
      removeEventListener("pointercancel", release);
    },
  };
}
