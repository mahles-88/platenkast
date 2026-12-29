CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE,
  password TEXT,
  name TEXT NOT NULL,
  discogs_id INTEGER UNIQUE,
  discogs_username TEXT,
  discogs_token TEXT,          -- AES-GCM versleuteld: token + secret
  sync_state TEXT,             -- JSON {run, list, page} zolang een sync loopt
  synced_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,         -- SHA-256 van het cookie
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE oauth_requests (
  token TEXT PRIMARY KEY,
  secret TEXT NOT NULL,
  browser TEXT NOT NULL,       -- SHA-256 van het cookie waarmee de flow begon
  user_id TEXT,                -- gevuld bij koppelen, leeg bij inloggen
  expires_at INTEGER NOT NULL
);

CREATE TABLE items (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  list TEXT NOT NULL CHECK (list IN ('collection', 'wants')),
  release_id INTEGER NOT NULL,
  instance_id INTEGER,
  folder_id INTEGER,
  on_discogs INTEGER NOT NULL DEFAULT 0,
  sync_run TEXT,
  rating INTEGER NOT NULL DEFAULT 0 CHECK (rating BETWEEN 0 AND 5),
  artist TEXT NOT NULL,
  title TEXT NOT NULL,
  year INTEGER,
  format TEXT,
  label TEXT,
  catno TEXT,
  genres TEXT NOT NULL DEFAULT '[]',
  styles TEXT NOT NULL DEFAULT '[]',
  thumb TEXT,
  cover TEXT,
  added_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX items_instance ON items(user_id, instance_id) WHERE instance_id IS NOT NULL;
CREATE UNIQUE INDEX items_want ON items(user_id, release_id) WHERE list = 'wants';
CREATE INDEX items_user ON items(user_id, list, release_id);

-- Notities en draaibeurten hangen aan de release, zodat een sync ze nooit weggooit.
CREATE TABLE notes (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  release_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (user_id, release_id)
);
CREATE TABLE plays (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  release_id INTEGER NOT NULL,
  played_at INTEGER NOT NULL
);
CREATE INDEX plays_user ON plays(user_id, release_id);

CREATE TABLE attempts (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
