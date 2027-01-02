-- Prijsalarm: de hoogste prijs in euro die iemand voor een plaat op de wantlist wil betalen. De gemeten prijs staat hier bewust niet bij.
CREATE TABLE alerts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  release_id INTEGER NOT NULL,
  max_price REAL NOT NULL,
  checked_at INTEGER,          -- laatste keer dat Discogs een prijs gaf, leeg na een nieuwe grens
  hit_at INTEGER,              -- sinds wanneer de prijs op of onder de grens ligt; leeg zodra hij erboven komt
  seen_at INTEGER,             -- melding weggeklikt; komt pas terug na een nieuwe hit_at
  PRIMARY KEY (user_id, release_id)
) WITHOUT ROWID;
CREATE INDEX alerts_release ON alerts(release_id);
