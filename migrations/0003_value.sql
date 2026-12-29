-- Waarde van de collectie volgens Discogs, in de valuta van de gebruiker. Bijgewerkt bij elke synchronisatie.
ALTER TABLE users ADD COLUMN value_min TEXT;
ALTER TABLE users ADD COLUMN value_median TEXT;
ALTER TABLE users ADD COLUMN value_max TEXT;
ALTER TABLE users ADD COLUMN value_at INTEGER;
