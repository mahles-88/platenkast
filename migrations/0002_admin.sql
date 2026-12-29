ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN last_seen INTEGER;

-- Wat gebruikers doen, voor de beheerpagina. Na 90 dagen verdwijnt het.
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  subject TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX events_time ON events(created_at, id);
CREATE INDEX events_user ON events(user_id, created_at, id);

-- Wat al bekend is van voor deze tabel. Platen uit Discogs dragen de datum van Discogs en tellen niet mee.
INSERT INTO events (user_id, type, subject, created_at)
SELECT user_id, type, subject, at FROM (
  SELECT id AS user_id, 'signup' AS type, NULL AS subject, created_at AS at FROM users
  UNION ALL
  SELECT user_id, CASE list WHEN 'wants' THEN 'want' ELSE 'add' END, artist || ' - ' || title, added_at FROM items WHERE on_discogs = 0
  UNION ALL
  SELECT p.user_id, 'play', (SELECT i.artist || ' - ' || i.title FROM items i WHERE i.user_id = p.user_id AND i.release_id = p.release_id LIMIT 1), p.played_at FROM plays p
) ORDER BY at;
