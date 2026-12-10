ALTER TABLE member_credentials ADD COLUMN verified_phone VARCHAR(16) NULL;

CREATE TABLE registration_verifications (
  phone_hash BINARY(32) NOT NULL PRIMARY KEY,
  challenge_id CHAR(36) NOT NULL,
  code_hash BINARY(32) NOT NULL,
  expires_at DATETIME(6) NOT NULL,
  last_sent_at DATETIME(6) NOT NULL,
  window_started_at DATETIME(6) NOT NULL,
  send_count SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  attempts SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  consumed BOOLEAN NOT NULL DEFAULT FALSE
) ENGINE=InnoDB;
