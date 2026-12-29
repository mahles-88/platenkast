/**
 * De hoes met de LP schuift aan de bovenkant uit de plaat in de kast en landt
 * in de pop-up. Een kopie van de hoes vliegt boven alles; pas bij de landing
 * neemt de echte hoes het over. Terug is dezelfde baan, achterstevoren.
 */
const unit = (v) => Math.max(0, Math.min(1, v));
const smooth = (v) => { const t = unit(v); return t * t * t * (t * (6 * t - 15) + 10); };
const FRAMES = 60;

/** Baan van plaat naar pop-up op tijdstip t (0..1), in schermcoördinaten. */
function pathAt(t, pocket, target) {
  const rise = smooth(t / 0.58); // omhoog, uit de plaat
  const travel = smooth((t - 0.4) / 0.6); // naar de pop-up; begint voordat het stijgen stopt
  const size = pocket.size + (target.size - pocket.size) * travel;
  const x = pocket.x + (target.x - pocket.x) * travel;
  const top = pocket.top - pocket.size * rise * (1 - travel) + (target.top - pocket.top) * travel;
  // Zolang hij er nog in zit, is alleen te zien wat boven de rand uitsteekt.
  const inside = rise < 0.995 ? unit((top + size - pocket.top) / size) : 0;
  const peek = smooth(t / 0.25) * (1 - travel); // de LP komt net als eerste tevoorschijn
  return { x, top, size, inside, peek, travel };
}

/** Rechthoek van een vierkante hoes op het scherm. */
export function frameOf(el) {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, top: r.top, size: r.height };
}

export function fly({ sleeve, pocket, back = false, duration }) {
  const target = frameOf(sleeve);
  const flyer = document.createElement("div");
  flyer.className = "flyer";
  flyer.popover = "manual";
  flyer.setAttribute("aria-hidden", "true");
  const copy = sleeve.cloneNode(true);
  copy.classList.remove("listening", "playing");
  const shade = document.createElement("div");
  shade.className = "flyer-shade";
  copy.prepend(shade);
  flyer.append(copy);
  Object.assign(flyer.style, { left: `${target.x - target.size / 2}px`, top: `${target.top}px`, width: `${target.size}px`, height: `${target.size}px` });
  document.body.append(flyer);
  flyer.showPopover();
  sleeve.style.visibility = "hidden";

  const body = [];
  const disc = [];
  const shadow = [];
  for (let i = 0; i <= FRAMES; i++) {
    const p = pathAt(back ? 1 - i / FRAMES : i / FRAMES, pocket, target);
    const scale = p.size / target.size;
    body.push({
      transform: `translate(${p.x - target.x + ((1 - scale) * target.size) / 2}px, ${p.top - target.top}px) scale(${scale})`,
      clipPath: `inset(-40% -40% ${p.inside ? p.inside * 100 : -40}% -40%)`,
    });
    disc.push({ transform: `translate(${16 * p.travel}%, ${-15 * p.peek}%) rotate(${90 * p.travel}deg)` });
    shadow.push({ opacity: 4 * p.travel * (1 - p.travel) });
  }
  const timing = { duration, fill: "both", easing: "linear" };
  const moves = [flyer.animate(body, timing), copy.querySelector(".disc").animate(disc, timing), shade.animate(shadow, timing)];

  return {
    done: Promise.all(moves.map((m) => m.finished)).catch(() => {}),
    finish: () => moves.forEach((m) => m.finish()),
    clear() {
      sleeve.style.visibility = "";
      flyer.remove();
    },
  };
}
