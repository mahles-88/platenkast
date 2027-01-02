// Lokale server: statische bestanden plus de Vercel-functie, met de regels uit vercel.json.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import handler from "../api/index.js";

await import("./migrate.js");
const port = Number(process.env.PORT ?? 8787);
const { headers } = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url))).headers.find((r) => r.source === "/(.*)");
const security = Object.fromEntries(headers.map((x) => [x.key, x.value]));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain", ".wasm": "application/wasm" };

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (/^\/(api|auth)\//.test(url.pathname)) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const out = await handler.fetch(new Request(url, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined }));
      const { "set-cookie": _, ...rest } = Object.fromEntries(out.headers);
      res.writeHead(out.status, { ...security, ...rest, "Set-Cookie": out.headers.getSetCookie() });
      return res.end(Buffer.from(await out.arrayBuffer()));
    }
    // URL normaliseert ".." al weg, dus paden blijven binnen public/.
    const path = url.pathname === "/" ? "/index.html" : url.pathname;
    const file = await readFile(new URL(`../public${path}`, import.meta.url)).catch(() => null);
    res.writeHead(file ? 200 : 404, { ...security, "Content-Type": TYPES[extname(path)] ?? "text/plain" });
    res.end(file ?? "Niet gevonden");
  })
  .listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}`));
