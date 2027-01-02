import { dailyPrices, listPrices, refreshPrices } from "./prices.js";
import { HttpError, json, setCookie } from "./http.js";
import { decrypt } from "./security.js";
import * as auth from "./auth.js";
import * as lib from "./library.js";
import { checkAlerts, removeAlert, seeAlert, setAlert } from "./alerts.js";
import * as sec from "./sections.js";
import { findRecord, photoCabinet, photoSection, shelfPhotosLeft } from "./recognize.js";
import { admin, log, seen } from "./admin.js";
import { identify, photosLeft, PER_MONTH } from "./identify.js";

async function route(request, env) {
  const url = new URL(request.url);
  const [, area, name, id, action] = url.pathname.split("/");
  const at = `${request.method} ${name ?? ""}${id ? "/:id" : ""}${action ? "/" + action : ""}`;

  if (area === "auth") {
    if (url.pathname === "/auth/discogs") return auth.discogsStart(request, env);
    if (url.pathname === "/auth/discogs/callback") return auth.discogsCallback(request, env, decrypt);
    throw new HttpError(404, "route", "Niet gevonden.");
  }

  let body = {};
  if (request.method !== "GET") {
    if (request.headers.get("Origin") !== url.origin) throw new HttpError(403, "origin", "Verzoek geweigerd.");
    body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") throw new HttpError(400, "json", "Ongeldig verzoek.");
  }

  if (at === "POST signup") return auth.signup(request, env, body);
  if (at === "POST login") return auth.login(request, env, body);
  if (at === "POST logout") return auth.logout(request, env);

  if (at === "GET cron") return dailyPrices(env, request);

  const user = await auth.currentUser(request, env);
  if (at === "GET me" && user) await seen(env, user);
  if (at === "GET me")
    return json({ user: user && { name: user.name, email: user.email, discogs: user.discogs_username, synced_at: user.synced_at, photo: Boolean(env.ANTHROPIC_API_KEY), photos_left: await photosLeft(env, user), photos_max: PER_MONTH, shelf_left: await shelfPhotosLeft(env, user), admin: Boolean(user.is_admin) } });
  if (!user) throw new HttpError(401, "session", "Log eerst in.");
  const linked = () => {
    if (!user.discogs_id) throw new HttpError(400, "not_linked", "Koppel eerst je Discogs-account.");
  };

  if (name === "admin") return admin(env, user, request.method, id, url.searchParams, body);

  switch (at) {
    case "GET items": return json({ items: await lib.listItems(env, user), sections: await sec.listSections(env, user), cabinet: sec.cabinetOf(user) });
    case "POST items": return lib.addItem(env, user, body);
    case "DELETE items/:id": return lib.removeItem(env, user, id);
    case "PUT items/:id/rating": return lib.rateItem(env, user, id, body);
    case "POST sections": return sec.addSection(env, user, body);
    case "PUT sections": return sec.orderSections(env, user, body);
    case "PUT sections/:id": return sec.renameSection(env, user, id, body);
    case "DELETE sections/:id": return sec.removeSection(env, user, id);
    case "PUT cabinet": return sec.saveCabinet(env, user, body);
    case "POST cabinet": return photoCabinet(env, user, body);
    case "POST sections/:id/photo": return photoSection(env, user, id, body);
    case "GET find": return findRecord(env, user, url.searchParams);
    case "PUT placements": return sec.placeItems(env, user, body);
    case "GET search": return lib.search(env, user, url.searchParams);
    case "POST identify": return identify(env, user, body);
    case "GET releases/:id": return lib.release(env, user, id);
    case "PUT releases/:id/note": return lib.saveNote(env, user, id, body);
    case "POST releases/:id/plays": return lib.addPlay(env, user, id);
    case "DELETE releases/:id/plays": return lib.undoPlay(env, user, id);
    case "GET prices": return listPrices(env, user);
    case "POST prices": return refreshPrices(env, user);
    case "POST alerts": return checkAlerts(env, user);
    case "PUT alerts/:id": return setAlert(env, user, id, body);
    case "DELETE alerts/:id": return removeAlert(env, user, id);
    case "PUT alerts/:id/seen": return seeAlert(env, user, id);
    case "GET plays": return lib.listPlays(env, user);
    case "GET export": await log(env, user.id, "export"); return lib.exportCsv(env, user);
    case "GET value": linked(); return json(await lib.value(env, user));
    case "POST sync": linked(); return lib.sync(env, user, body);
    case "POST push": linked(); return lib.push(env, user);
    case "DELETE discogs":
      linked();
      if (!user.email) throw new HttpError(400, "only_login", "Discogs is je enige manier om in te loggen. Verwijder je account als je wilt stoppen.");
      await env.DB.batch([
        env.DB.prepare("UPDATE users SET discogs_id = NULL, discogs_username = NULL, discogs_token = NULL, sync_state = NULL, synced_at = NULL, value_min = NULL, value_median = NULL, value_max = NULL, value_at = NULL WHERE id = ?").bind(user.id),
        env.DB.prepare("UPDATE items SET on_discogs = 0, instance_id = NULL, folder_id = NULL WHERE user_id = ?").bind(user.id),
      ]);
      await log(env, user.id, "unlink");
      return json({ ok: true });
    case "DELETE account":
      await env.DB.batch(
        ["alerts", "events", "placements", "sections", "items", "notes", "plays", "sessions", "oauth_requests"]
          .map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(user.id))
          .concat(auth.forgetAttempts(env, user), env.DB.prepare("DELETE FROM users WHERE id = ?").bind(user.id)),
      );
      return json({ ok: true }, 200, { "Set-Cookie": setCookie(request, "sid", "", 0) });
  }
  throw new HttpError(404, "route", "Niet gevonden.");
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.code, message: e.message }, e.status);
      console.error(e);
      return json({ error: "server", message: "Er ging iets mis op de server. Probeer het opnieuw." }, 500);
    }
  },
};
