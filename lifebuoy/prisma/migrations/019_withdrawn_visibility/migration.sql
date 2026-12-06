CREATE TABLE app_settings (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  show_withdrawn_listings BOOLEAN NOT NULL DEFAULT TRUE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO app_settings (id,show_withdrawn_listings) VALUES (1,TRUE);
