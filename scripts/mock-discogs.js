// Nagebootste Discogs-API voor de demo en de tests. Alle data hier is verzonnen of vereenvoudigd.
import http from "node:http";

const DATA = `Kraftwerk|Autobahn|1974|Electronic|Krautrock|Philips
Fleetwood Mac|Rumours|1977|Rock|Pop Rock|Warner Bros. Records
Miles Davis|Kind Of Blue|1959|Jazz|Modal|Columbia
Sade|Diamond Life|1984|Electronic|Downtempo|Epic
Air (4)|Moon Safari|1998|Electronic|Downtempo|Virgin
Donna Summer|Bad Girls|1979|Electronic|Disco|Casablanca Records
Larry Heard|Alien|1996|Electronic|Deep House|Black Market International
Theo Parrish|First Floor|1998|Electronic|Deep House|Peacefrog Records
Joy Division|Unknown Pleasures|1979|Rock|Post-Punk|Factory
Portishead|Dummy|1994|Electronic|Trip Hop|Go! Beat
Fela Kuti|Zombie|1976|Funk / Soul|Afrobeat|Coconut
Nina Simone|Pastel Blues|1965|Jazz|Soul-Jazz|Philips
Boards Of Canada|Music Has The Right To Children|1998|Electronic|IDM|Warp Records
Doe Maar|Doris Day En Andere Stukken|1982|Reggae|Ska|Sky
Golden Earring|Moontan|1973|Rock|Hard Rock|Polydor
Marvin Gaye|What's Going On|1971|Funk / Soul|Soul|Tamla
Aphex Twin|Selected Ambient Works 85-92|1992|Electronic|Ambient|Apollo
Alice Coltrane|Journey In Satchidananda|1971|Jazz|Free Jazz|Impulse!
Massive Attack|Blue Lines|1991|Electronic|Trip Hop|Wild Bunch Records
The Velvet Underground|Loaded|1970|Rock|Art Rock|Cotillion`;

const PALETTE = [["#d9472b", "#f3c9a5"], ["#1d3f72", "#e8b93c"], ["#222", "#e6e6e6"], ["#e9b7c6", "#7a1f3d"], ["#2c7a6b", "#f4e4b8"], ["#e6d9c2", "#334a7d"], ["#6b2f7d", "#ffb35c"]];
function art(i) {
  const [a, b] = PALETTE[i % PALETTE.length];
  const shape = [
    `<circle cx="50" cy="${40 + (i % 4) * 7}" r="${18 + (i % 5) * 4}" fill="${b}"/>`,
    `<path d="M0 ${30 + (i % 5) * 8}L100 ${70 - (i % 3) * 9}V100H0z" fill="${b}"/>`,
    [0, 1, 2, 3, 4].map((n) => `<rect x="${12 + n * 16}" y="${20 + ((n * i) % 5) * 7}" width="9" height="55" fill="${b}"/>`).join(""),
  ][i % 3];
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none"><rect width="100" height="100" fill="${a}"/>${shape}</svg>`)}`;
}

const releases = DATA.split("\n").map((line, i) => {
  const [artist, title, year, genre, style, label] = line.split("|");
  return {
    id: 1001 + i, title, year: Number(year), artists: [{ name: artist, anv: "", join: "" }],
    formats: [{ name: i % 6 === 4 ? "CD" : "Vinyl", qty: "1", descriptions: ["LP", "Album"] }],
    labels: [{ name: label, catno: `DEMO ${100 + i}` }], genres: [genre], styles: [style], thumb: art(i), cover_image: art(i),
    barcode: `8712345${String(10000 + i)}0`, master_id: 5001 + i,
  };
});
// Andere persingen van Zombie (1011) en Kind Of Blue (1003); die laatste kent op Discogs geen master.
const pressing = (of, more) => releases.push({ ...releases.find((r) => r.id === of), ...more });
pressing(1011, { id: 2001, year: 2009, barcode: "712345678904", labels: [{ name: "Knitting Factory", catno: "DEMO 201" }] });
pressing(1003, { id: 2002, year: 1997, barcode: "8712345200022", master_id: 0, formats: [{ name: "CD", qty: "1", descriptions: ["Album"] }] });

export function startMock(port, { pageSize = 5 } = {}) {
  let nextInstance = 1;
  const state = { rateLimit: false, revoked: false, calls: [], wants: [1010, 1017], collection: [] };
  const put = (id, rating = 0, date = Date.now()) => {
    const entry = { id, instance_id: nextInstance++, folder_id: 1, rating, date_added: new Date(date).toISOString() };
    state.collection.unshift(entry);
    return entry;
  };
  for (let i = 0; i < 12; i++) put(1001 + i, [5, 0, 4, 3, 0, 5][i % 6], Date.UTC(2025, i, 3));

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://mock");
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
    const auth = req.headers.authorization ?? "";
    const send = (status, data) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(status === 204 ? undefined : JSON.stringify(data)); };
    const text = (data) => { res.writeHead(200); res.end(new URLSearchParams(data).toString()); };
    const at = `${req.method} ${url.pathname}`;
    state.calls.push(at);

    if (at === "GET /oauth/authorize") {
      const cb = `${state.callback}?oauth_token=${encodeURIComponent(url.searchParams.get("oauth_token"))}&oauth_verifier=ok`;
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(`<!doctype html><meta name="viewport" content="width=device-width"><body style="font:18px sans-serif;padding:3rem"><h1>Nagebootste Discogs</h1><p>Dit is de demo. Op de echte site geef je hier toestemming.</p><a href="${cb.replaceAll("&", "&amp;")}">Toestaan</a>`);
    }
    // Speelt ook de herkenning van foto's na.
    if (at === "POST /v1/messages") {
      state.vision = body;
      return send(200, { id: "msg_1", type: "message", role: "assistant", model: body.model, stop_reason: state.stop ?? "end_turn", usage: state.usage ?? { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: JSON.stringify(state.reply ?? { guesses: state.guesses }) }] });
    }
    if (!req.headers["user-agent"]) return send(403, {});
    if (state.rateLimit) return send(429, {});
    if (at === "GET /oauth/request_token") {
      if (!auth.includes('oauth_signature="demo-secret%26"')) return send(401, {});
      state.callback = decodeURIComponent(/oauth_callback="([^"]+)"/.exec(auth)[1]);
      return text({ oauth_token: `req-${crypto.randomUUID()}`, oauth_token_secret: "req-secret", oauth_callback_confirmed: "true" });
    }
    if (at === "POST /oauth/access_token") {
      if (!auth.includes("demo-secret%26req-secret") || !auth.includes('oauth_verifier="ok"')) return send(401, {});
      return text({ oauth_token: "access", oauth_token_secret: "access-secret" });
    }

    const signed = auth.includes('oauth_token="access"') && auth.includes("demo-secret%26access-secret") && !state.revoked;
    const app = auth === "Discogs key=demo-key, secret=demo-secret";
    if (!signed && !app) return send(401, {});

    let m;
    if (at === "GET /database/search") {
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const code = url.searchParams.get("barcode");
      const catno = url.searchParams.get("catno");
      const hits = releases.filter((r) => (code ? r.barcode === code : catno ? r.labels[0].catno.replace(/\W/g, "") === catno.replace(/\W/g, "") : `${r.artists[0].name} ${r.title}`.toLowerCase().includes(q)));
      return send(200, { pagination: { page: 1, pages: 1 }, results: hits.map((r) => ({ id: r.id, master_id: r.master_id, title: `${r.artists[0].name} - ${r.title}`, year: String(r.year), country: "Netherlands", format: ["Vinyl", "LP", "Album"], label: [r.labels[0].name], catno: r.labels[0].catno, thumb: r.thumb, cover_image: r.cover_image })) });
    }
    if ((m = /^GET \/releases\/(\d+)$/.exec(at))) {
      const r = releases.find((x) => x.id === Number(m[1]));
      if (!r) return send(404, {});
      const { cover_image, ...rest } = r;
      return send(200, { ...rest, images: [{ uri: cover_image }], country: "Netherlands", released: String(r.year), community: { rating: { average: 4.41, count: 318 } }, lowest_price: state.price ?? 17.5, num_for_sale: state.forSale ?? 23, videos: [{ uri: "https://www.youtube.com/watch?v=abcdefghijk", title: "Demovideo" }, { uri: "https://example.com/geen-video", title: "Fout" }], tracklist: ["A1", "A2", "A3", "B1", "B2"].map((position, i) => ({ type_: "track", position, title: `Demotrack ${i + 1}`, duration: `${3 + i}:${10 + i * 7}` })) });
    }
    if (!signed) return send(401, {});
    if (at === "GET /oauth/identity") return send(200, { id: 42, username: "demo_digger" });
    if (!url.pathname.startsWith("/users/demo_digger/")) return send(403, {});
    const path = `${req.method} ${url.pathname.slice("/users/demo_digger".length)}`;
    const paged = (key, list) => {
      const page = Number(url.searchParams.get("page"));
      const pages = Math.max(1, Math.ceil(list.length / pageSize));
      return send(200, { pagination: { page, pages }, [key]: list.slice((page - 1) * pageSize, page * pageSize) });
    };
    const info = (id) => releases.find((r) => r.id === id);
    if (path === "GET /collection/value") return send(200, { minimum: "€181.40", median: "€312.75", maximum: "€540.00" });
    if (path === "GET /collection/folders/0/releases") return paged("releases", state.collection.map((c) => ({ ...c, basic_information: info(c.id) })));
    if (path === "GET /wants") return paged("wants", state.wants.map((id) => ({ id, rating: 0, date_added: "2025-06-01T12:00:00-07:00", basic_information: info(id) })));
    if ((m = /^POST \/collection\/folders\/1\/releases\/(\d+)$/.exec(path))) return send(201, { instance_id: put(Number(m[1])).instance_id });
    if ((m = /^(POST|DELETE) \/collection\/folders\/1\/releases\/(\d+)\/instances\/(\d+)$/.exec(path))) {
      const c = state.collection.find((x) => x.instance_id === Number(m[3]) && x.id === Number(m[2]));
      if (!c) return send(404, {});
      if (m[1] === "POST") c.rating = body.rating;
      else state.collection.splice(state.collection.indexOf(c), 1);
      return send(204);
    }
    if ((m = /^(PUT|DELETE) \/wants\/(\d+)$/.exec(path))) {
      const id = Number(m[2]);
      state.wants = state.wants.filter((w) => w !== id);
      if (m[1] === "PUT") state.wants.unshift(id);
      return m[1] === "PUT" ? send(201, { id }) : send(204);
    }
    send(404, {});
  });
  return new Promise((ok) => server.listen(port, "127.0.0.1", () => ok({ state, put, close: () => server.close() })));
}
