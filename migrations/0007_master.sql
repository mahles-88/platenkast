-- Het album waar een persing bij hoort, volgens Discogs. Zo herken je andere persingen. Vult zich bij de volgende synchronisatie.
ALTER TABLE items ADD COLUMN master_id INTEGER;
