import { HttpError } from "./http.js";

/* Kosten van Claude. Bedragen zijn in honderdsten van een dollarcent, zodat ze hele getallen blijven. */
export const MODEL = "claude-opus-5-6";
const PRICE = [4, 20]; // dollar per miljoen tokens van MODEL: invoer, uitvoer
export const BUDGET = 9000; // $ 0,90 per gebruiker per kalendermaand: met btw en wisselkoers onder € 1
const MAX_INPUT = 6000; // een foto is hoogstens 4784 tokens, de rest is ruim voor de vraag en het antwoordformaat

export const month = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" }).slice(0, 7);
const keyOf = (user) => `claude:${user.id}:${month()}`;
const cost = (input, output) => Math.ceil((input * PRICE[0] + output * PRICE[1]) / 100);

/**
 * Legt vooraf vast wat een foto hoogstens kost, ook bij gelijktijdige foto's. Past dat niet meer in het budget,
 * dan gaat er niets naar Claude. Geeft een functie terug die het bedrag bijstelt naar wat het echt kostte.
 */
export async function reserve(env, user, max_tokens) {
  const key = keyOf(user), most = cost(MAX_INPUT, max_tokens);
  const row = await env.DB.prepare(
    `INSERT INTO attempts VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET count = count + ?2 WHERE count + ?2 <= ?4 RETURNING count`,
  )
    .bind(key, most, Date.now() + 32 * 864e5, BUDGET)
    .first();
  if (!row) throw new HttpError(429, "budget", "Je foto's voor deze maand zijn op. Op de 1e kun je weer verder; zonder foto kan alles gewoon.");
  return (usage) => env.DB.prepare("UPDATE attempts SET count = count + ?2 WHERE key = ?1").bind(key, (usage ? cost(usage.input_tokens, usage.output_tokens) : 0) - most).run();
}

/** Hoeveel foto's er ongeveer nog in het budget passen, als één foto meestal `usual` kost. */
export async function roomFor(env, user, max_tokens, usual) {
  const row = await env.DB.prepare("SELECT count FROM attempts WHERE key = ?").bind(keyOf(user)).first();
  const rest = BUDGET - (row?.count ?? 0);
  return rest < cost(MAX_INPUT, max_tokens) ? 0 : Math.max(1, Math.floor(rest / usual));
}

/** Telt tokens per dag en model, voor het overzicht van de kosten. Een fout hier mag de scan niet breken. */
export const countClaude = (env, { model, usage }) =>
  env.DB.prepare(
    `INSERT INTO claude_usage (day, model, calls, input_tokens, output_tokens) VALUES (?, ?, 1, ?, ?)
     ON CONFLICT DO UPDATE SET calls = calls + 1, input_tokens = input_tokens + excluded.input_tokens, output_tokens = output_tokens + excluded.output_tokens`,
  )
    .bind(new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" }), model, usage.input_tokens, usage.output_tokens)
    .run()
    .catch((e) => console.error("claude_usage", e.message));
