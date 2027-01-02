-- De kast zoals thuis: vakken met een eigen naam en volgorde. Staat los van de mappen van Discogs.
CREATE TABLE sections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,          -- leeg: genoemd naar de plek in de kast
  position INTEGER NOT NULL
);
CREATE INDEX sections_user ON sections(user_id, position);

-- Een plek hoort bij één exemplaar. Verdwijnt dat bij een sync, dan blijft de plek staan:
-- komt dezelfde release later terug, dan neemt het nieuwe exemplaar haar over.
CREATE TABLE placements (
  item_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  release_id INTEGER NOT NULL,
  section_id TEXT NOT NULL REFERENCES sections(id) ON DELETE CASCADE
);
CREATE INDEX placements_user ON placements(user_id, release_id);
CREATE INDEX placements_section ON placements(section_id);

-- 1 zolang een plaat uit Discogs nog geen hele synchronisatie heeft meegemaakt.
ALTER TABLE items ADD COLUMN fresh INTEGER NOT NULL DEFAULT 0;

-- De vorm van de kast: JSON met het aantal vakken per rij, van boven naar beneden. De eerste vakken op volgorde vullen haar.
ALTER TABLE users ADD COLUMN cabinet TEXT;
