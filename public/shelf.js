/**
 * Het schap: hoezen als 3D-dozen op een boog. Recht voor je zie je de rug,
 * naar de zijkanten draaien de hoezen open. Het scrollen zelf is gewoon
 * horizontaal scrollen, dus vegen, trackpad en uitloop komen van de browser.
 */
const GAP = 0.21; // afstand tussen ruggen, als deel van de hoesmaat
const TURN = 8.3; // graden draaiing per plaat
const MAX_TURN = 45;

const div = (cls, ...kids) => {
  const el = document.createElement("div");
  el.className = cls;
  el.append(...kids);
  return el;
};

export function createShelf({ items, start = 0, label, onOpen, onCenter }) {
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

  function draw() {
    frame = 0;
    if (!ready) return;
    const pos = position();
    const reach = Math.ceil(root.clientWidth / 2 / step) + 3;
    const from = clamp(Math.floor(pos) - reach);
    const to = clamp(Math.ceil(pos) + reach);
    for (const [i, el] of boxes) if (i < from || i > to) { el.remove(); boxes.delete(i); }
    for (let i = from; i <= to; i++) {
      let el = boxes.get(i);
      if (!el) {
        el = box(i);
        boxes.set(i, el);
        scene.append(el);
      }
      const d = i - pos;
      const far = Math.abs(d);
      const depth = far < 2 ? 0.035 * far * far : 0.14 + (far - 2) * 0.1;
      const turn = Math.max(-MAX_TURN, Math.min(MAX_TURN, d * TURN));
      el.style.transform = `translate3d(${d * step}px, 0, ${-depth * size}px) rotateY(${turn}deg)`;
      el.style.zIndex = 1000 - Math.round(far * 10); // dichtst bij het midden ligt bovenop
    }
    const now = clamp(Math.round(pos));
    if (now !== center) {
      center = now;
      onCenter?.(items[now], now);
    }
  }
  const request = () => { frame ||= requestAnimationFrame(draw); };

  function go(i, smooth = !calm) {
    root.scrollTo({ left: clamp(i) * step, behavior: smooth ? "smooth" : "instant" });
  }

  const snap = () => {
    if (drag || touching) return;
    const target = clamp(Math.round(position()));
    if (Math.abs(target - position()) > 0.02) go(target);
  };

  root.addEventListener("scroll", () => {
    request();
    clearTimeout(settle);
    settle = setTimeout(snap, 170);
  }, { passive: true });
  root.addEventListener("touchstart", () => { touching = true; }, { passive: true });
  for (const type of ["touchend", "touchcancel"])
    root.addEventListener(type, () => { touching = false; clearTimeout(settle); settle = setTimeout(snap, 170); }, { passive: true });

  // Een gewoon muiswiel scrolt verticaal; hier bladert het, tot het einde van het schap.
  root.addEventListener("wheel", (e) => {
    if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
    const end = root.scrollWidth - root.clientWidth;
    if ((e.deltaY < 0 && root.scrollLeft <= 0) || (e.deltaY > 0 && root.scrollLeft >= end - 1)) return;
    e.preventDefault();
    root.scrollLeft += e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
  }, { passive: false });

  // Slepen met de muis, met een beetje uitloop.
  let moved = false;
  root.addEventListener("pointerdown", (e) => {
    moved = false;
    if (e.pointerType !== "mouse" || e.button) return;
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
    const el = e.target.closest(".shelf-box");
    if (el && !moved) onOpen?.(items[el.dataset.index]);
  });
  root.addEventListener("keydown", (e) => {
    const to = { ArrowLeft: center - 1, ArrowRight: center + 1, PageUp: center - 10, PageDown: center + 10, Home: 0, End: items.length - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      go(to);
    } else if (e.key === "Enter") {
      e.preventDefault(); // anders activeert dezelfde Enter meteen de sluitknop
      onOpen?.(items[center]);
    }
  });

  const resize = new ResizeObserver(() => {
    if (!root.isConnected || !root.clientWidth) return;
    const keep = ready ? position() : clamp(start);
    size = scene.clientHeight * 0.84;
    step = size * GAP;
    root.style.setProperty("--size", `${size}px`);
    track.style.width = `${root.clientWidth + (items.length - 1) * step}px`;
    scene.style.width = `${root.clientWidth}px`;
    ready = true;
    root.scrollTo({ left: keep * step, behavior: "instant" });
    draw();
  });
  resize.observe(root);

  return {
    root,
    /** Bladert naar plaat i; bij grote afstanden alleen het laatste stuk zichtbaar. */
    spinTo(i) {
      if (!calm && Math.abs(i - position()) > 14) go(i + (i > position() ? -14 : 14), false);
      go(i);
    },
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
