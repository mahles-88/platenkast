-- Wanneer er met het beheerwachtwoord is ingelogd. Alleen het tijdstip; na 90 dagen verdwijnt het.
CREATE TABLE admin_logins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL
);
