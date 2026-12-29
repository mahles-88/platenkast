import app from "../src/index.js";
import { openDb } from "../src/db.js";
import { json } from "../src/http.js";

let env;
export default {
  fetch(request) {
    if (!process.env.TURSO_DATABASE_URL || !process.env.TOKEN_KEY)
      return json({ error: "not_configured", message: "Platenkast is nog niet klaar: de database of sleutels ontbreken op de server." }, 503);
    env ??= {
      DISCOGS_API: "https://api.discogs.com",
      DISCOGS_WEB: "https://www.discogs.com",
      ...process.env,
      DB: openDb(process.env.TURSO_DATABASE_URL, process.env.TURSO_AUTH_TOKEN),
    };
    return app.fetch(request, env);
  },
};
