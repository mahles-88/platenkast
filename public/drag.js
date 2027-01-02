/**
 * Hoezen oppakken en neerleggen. De bak met hoezen bladert horizontaal; wie een hoes
 * omhoog trekt, pakt hem op. Zo is er geen wachttijd nodig en blijft bladeren gewoon bladeren.
 */
const PULL = 9; // pixels voordat een vinger een hoes oppakt
const SLANT = 0.4; // ook schuin omhoog telt als oppakken, tot ongeveer 20 graden boven vlak
const EDGE = 70; // zo dicht bij de rand schuift de pagina mee

/** `grab(el)` geeft { covers, n } van wat meegaat, of niets. `drop(id)` krijgt het vak. */
export function makeDraggable(strip, { grab, lift, over, drop, calm }) {
  let start = null;
  let held = null; // { ghost, x, y, lift, card, target }
  let frame = 0;
  let dropped = 0;
  const lifting = (x, y) => start.y - y > Math.abs(x - start.x) * SLANT;

  function pickUp(card, e) {
    const load = grab(card);
    if (!load) return;
    const ghost = document.createElement("div");
    ghost.className = "ghost";
    for (const src of load.covers.slice(0, 3).reverse()) {
      const sheet = document.createElement("div");
      if (src) sheet.style.backgroundImage = `url("${src.replace(/["\\\n]/g, encodeURIComponent)}")`;
      ghost.append(sheet);
    }
    if (load.n > 1) {
      const badge = document.createElement("b");
      badge.textContent = load.n;
      ghost.append(badge);
    }
    document.body.append(ghost);
    const r = card.getBoundingClientRect();
    held = { ghost, card, home: { x: r.left + r.width / 2, y: r.top + r.height / 2 }, x: e.clientX, y: e.clientY, lift: e.pointerType === "mouse" ? 0 : 46, target: null, n: load.n };
    document.documentElement.classList.add("dragging-records");
    card.classList.add("lifted");
    if (!calm) ghost.animate([{ scale: ".7", rotate: "0deg" }, { scale: "1", rotate: "-5deg" }], { duration: 220, easing: "cubic-bezier(.2, .8, .2, 1)", fill: "forwards" });
    lift?.();
    tick();
  }

  // De plek telt onder het midden van de hoes, want je vinger zit ervoor.
  function tick() {
    frame = 0;
    if (!held) return;
    const at = { x: held.x, y: held.y - held.lift };
    held.ghost.style.transform = `translate(${at.x}px, ${at.y}px) translate(-50%, -50%)`;
    const target = document.elementFromPoint(at.x, at.y)?.closest("[data-drop]") ?? null;
    if (target !== held.target) {
      held.target = target;
      held.ghost.classList.toggle("over", Boolean(target));
      over(target?.dataset.drop ?? null);
      if (target) navigator.vibrate?.(8);
    }
    const floor = strip.getBoundingClientRect().top - 20;
    const pace = at.y < EDGE ? at.y - EDGE : at.y > floor - 30 && at.y < floor ? 8 : 0;
    if (pace) scrollBy(0, Math.max(-14, Math.min(14, pace / 3)));
    frame = requestAnimationFrame(tick);
  }

  async function let_go(cancelled) {
    const was = held;
    held = null;
    cancelAnimationFrame(frame);
    document.documentElement.classList.remove("dragging-records");
    dropped = performance.now();
    over(null);
    const { ghost, card, home, target } = was;
    const end = (to, extra, duration) => (calm ? null : ghost.animate({ transform: `translate(${to.x}px, ${to.y}px) translate(-50%, -50%)`, ...extra }, { duration, easing: "cubic-bezier(.3, 0, .2, 1)", fill: "forwards" }).finished.catch(() => {}));
    if (target && !cancelled) {
      const r = target.getBoundingClientRect();
      const done = drop(target.dataset.drop);
      await end({ x: r.left + r.width / 2, y: r.top + r.height / 2 }, { scale: ".25", opacity: 0 }, 260);
      ghost.remove();
      await done;
    } else {
      await end(home, { scale: ".9" }, 280);
      ghost.remove();
    }
    card.classList.remove("lifted");
  }

  const move = (e) => {
    if (!start || e.pointerId !== start.id) return;
    if (held) { held.x = e.clientX; held.y = e.clientY; return; }
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    const far = Math.hypot(dx, dy) > PULL;
    if (far && (start.mouse || lifting(e.clientX, e.clientY))) pickUp(start.card, e);
  };
  const stop = (e) => {
    if (!start || e.pointerId !== start.id) return;
    start = null;
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", stop);
    removeEventListener("pointercancel", stop);
    removeEventListener("keydown", escape);
    if (held) let_go(e.type === "pointercancel");
  };
  const escape = (e) => { if (e.key === "Escape" && held) stop({ pointerId: start.id, type: "pointercancel" }); };

  strip.addEventListener("pointerdown", (e) => {
    const card = e.target.closest("[data-card]");
    if (!card || start || e.button || !e.isPrimary) return;
    start = { id: e.pointerId, x: e.clientX, y: e.clientY, card, mouse: e.pointerType === "mouse" };
    addEventListener("pointermove", move);
    addEventListener("pointerup", stop);
    addEventListener("pointercancel", stop);
    addEventListener("keydown", escape);
  });
  // Bij oppakken mag de browser niet gaan scrollen; dat moet al bij de eerste beweging vastliggen.
  strip.addEventListener("touchmove", (e) => {
    const t = e.touches[0];
    if (e.cancelable && (held || (start && e.touches.length === 1 && lifting(t.clientX, t.clientY)))) e.preventDefault();
  }, { passive: false });
  // De klik die op het loslaten volgt, is geen tik.
  strip.addEventListener("click", (e) => { if (performance.now() - dropped < 350) { e.stopPropagation(); e.preventDefault(); } }, true);
  strip.addEventListener("dragstart", (e) => e.preventDefault());
  strip.addEventListener("contextmenu", (e) => { if (start) e.preventDefault(); });
  strip.addEventListener("wheel", (e) => {
    if (Math.abs(e.deltaX) >= Math.abs(e.deltaY) || strip.scrollWidth <= strip.clientWidth) return;
    e.preventDefault();
    strip.scrollLeft += e.deltaY;
  }, { passive: false });
}
