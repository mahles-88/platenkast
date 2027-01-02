/** Telt tokens per dag en model, voor het overzicht van de kosten. Een fout hier mag de scan niet breken. */
export const countClaude = (env, { model, usage }) =>
  env.DB.prepare(
    `INSERT INTO claude_usage (day, model, calls, input_tokens, output_tokens) VALUES (?, ?, 1, ?, ?)
     ON CONFLICT DO UPDATE SET calls = calls + 1, input_tokens = input_tokens + excluded.input_tokens, output_tokens = output_tokens + excluded.output_tokens`,
  )
    .bind(new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" }), model, usage.input_tokens, usage.output_tokens)
    .run()
    .catch((e) => console.error("claude_usage", e.message));
