-- Verbruik van Claude per dag en model, alleen aantallen: geen gebruiker, foto of antwoord.
CREATE TABLE claude_usage (
  day TEXT NOT NULL,           -- JJJJ-MM-DD, Nederlandse tijd
  model TEXT NOT NULL,
  calls INTEGER NOT NULL,
  input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  PRIMARY KEY (day, model)
) WITHOUT ROWID;
