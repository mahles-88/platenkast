-- De losse beheerlogin: sessies, en toestellen waarop al eens goed is ingelogd. Staat los van users en sessions.
CREATE TABLE admin_tokens (
  id TEXT PRIMARY KEY,         -- SHA-256 van het cookie
  kind TEXT NOT NULL CHECK (kind IN ('session', 'device')),
  password TEXT NOT NULL,      -- SHA-256 van ADMIN_PASSWORD_HASH: een nieuw wachtwoord maakt alles hier ongeldig
  expires_at INTEGER NOT NULL
);
