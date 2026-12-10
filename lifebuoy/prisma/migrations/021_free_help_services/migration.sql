-- NULL represents a free service; the existing CHECK still enforces 1–1440 for paid services.
ALTER TABLE services MODIFY COLUMN minutes SMALLINT UNSIGNED NULL;
