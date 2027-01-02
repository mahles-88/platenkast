-- Laagste vraagprijs op Discogs in euro, één meting per dag, alleen voor platen die op een wantlist staan.
CREATE TABLE prices (
  release_id INTEGER NOT NULL,
  day TEXT NOT NULL,           -- JJJJ-MM-DD, Nederlandse tijd
  lowest REAL,                 -- leeg: die dag niet te koop
  for_sale INTEGER NOT NULL,
  PRIMARY KEY (release_id, day)
) WITHOUT ROWID;
CREATE INDEX items_wanted ON items(release_id) WHERE list = 'wants';
