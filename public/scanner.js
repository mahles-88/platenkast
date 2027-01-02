/**
 * Barcodes lezen met de camera. Kan de browser het zelf (Chrome op Android), dan
 * gebruiken we dat. Anders, zoals op de iPhone, laden we pas bij het scannen ZXing.
 */
const FORMATS = ["ean_13", "upc_a"]; // wat er op platen en cd's staat; kortere codes geven valse treffers
const VENDOR = new URL("./vendor/barcode-detector-3.2.6/", import.meta.url).href;
const SIDE = 1280; // langste kant van het beeld dat we lezen
const PATIENCE = 90_000; // daarna gaat de camera uit, dat spaart de accu

let loaded = null;

async function load() {
  if ("BarcodeDetector" in globalThis) {
    const known = await BarcodeDetector.getSupportedFormats().catch(() => []);
    if (FORMATS.every((f) => known.includes(f))) return BarcodeDetector;
  }
  // Eerst ophalen, dan pas importeren: een mislukte import kan een browser onthouden.
  const get = async (name) => {
    const res = await fetch(VENDOR + name, { signal: AbortSignal.timeout(40_000) });
    if (!res.ok) throw new Error(name);
    return res.arrayBuffer();
  };
  const [wasmBinary] = await Promise.all(["zxing_reader.wasm", "ponyfill.js", "zxing-exported.js"].map(get));
  const zxing = await import(`${VENDOR}ponyfill.js`);
  try {
    await zxing.prepareZXingModule({ overrides: { wasmBinary }, fireImmediately: true });
  } catch (e) {
    zxing.purgeZXingModule();
    throw e;
  }
  return zxing.BarcodeDetector;
}

const CAMERA = {
  NotAllowedError: "Platenkast mag de camera niet gebruiken. Geef toestemming in de instellingen van je browser, of typ het nummer onder de barcode.",
  NotFoundError: "Geen camera gevonden. Typ het nummer onder de barcode.",
  NotReadableError: "De camera is in gebruik door een andere app. Sluit die, of typ het nummer onder de barcode.",
};

/**
 * Start de camera in `video` en zoekt tot er een barcode gelezen is.
 * Geeft meteen { stop, done } terug; `done` levert de code, of null na stoppen.
 * onReady({ torch }) volgt zodra er beeld is, met torch(aan) als het toestel een lamp heeft.
 */
export function scan(video, { onReady, onSlow }) {
  let live = true;
  let stream = null;
  let timer = 0;
  let finish;
  const stopped = new Promise((ok) => { finish = ok; });
  const stop = (code = null) => {
    live = false;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", away);
    stream?.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
    finish(code);
  };
  const away = () => document.hidden && stop();

  const run = async () => {
    loaded ??= load().catch((e) => { loaded = null; throw e; });
    const loading = loaded; // na een fout is `loaded` weer leeg, zodat het opnieuw kan
    loading.catch(() => {}); // de fout komt hieronder aan bod
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } } });
    } catch (e) {
      throw new Error(CAMERA[e.name] ?? "De camera start niet. Typ het nummer onder de barcode.");
    }
    if (!live) return stream.getTracks().forEach((t) => t.stop());
    document.addEventListener("visibilitychange", away);
    const [track] = stream.getVideoTracks();
    const can = track.getCapabilities?.() ?? {};
    if (can.focusMode?.includes("continuous")) track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
    video.muted = true;
    video.srcObject = stream;
    await video.play().catch(() => {}); // zelf gestopt tijdens het starten
    if (!live) return;
    onReady({ torch: can.torch ? (on) => track.applyConstraints({ advanced: [{ torch: on }] }) : null });

    let Detector;
    try {
      Detector = await loading;
    } catch {
      throw new Error("De scanner kon niet laden. Controleer je verbinding en probeer het opnieuw, of typ het nummer onder de barcode.");
    }
    const detector = new Detector({ formats: FORMATS });
    const canvas = document.createElement("canvas");
    const pen = canvas.getContext("2d", { willReadFrequently: true });
    const began = Date.now();
    let last = "";
    let hinted = false;
    while (live) {
      // Alleen wat je in beeld ziet telt mee.
      const box = video.getBoundingClientRect();
      const fit = Math.max(box.width / video.videoWidth, box.height / video.videoHeight);
      const w = box.width / fit;
      const k = Math.min(1, SIDE / Math.max(w, box.height / fit));
      let code = "";
      if (w > 0 && Number.isFinite(w)) {
        const hh = box.height / fit;
        canvas.width = Math.round(w * k);
        canvas.height = Math.round(hh * k);
        pen.drawImage(video, (video.videoWidth - w) / 2, (video.videoHeight - hh) / 2, w, hh, 0, 0, canvas.width, canvas.height);
        code = (await detector.detect(canvas).catch(() => []))[0]?.rawValue ?? "";
      }
      if (!live) return;
      // Twee keer hetzelfde gelezen: dan klopt het.
      if (code && code === last) {
        navigator.vibrate?.(60);
        return stop(code);
      }
      last = code;
      if (!hinted && Date.now() - began > 8000) { hinted = true; onSlow(); }
      if (Date.now() - began > PATIENCE) throw new Error("Geen barcode gelezen, de camera is uit. Probeer het opnieuw of typ het nummer onder de barcode.");
      await new Promise((ok) => { timer = setTimeout(ok, code ? 30 : 120); });
    }
  };
  const done = Promise.race([run().then(() => stopped), stopped]).catch((e) => {
    stop();
    throw e;
  });
  return { stop: () => stop(), done };
}
