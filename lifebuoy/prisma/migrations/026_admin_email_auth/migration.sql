CREATE TABLE admin_accounts (
  id CHAR(36) PRIMARY KEY,
  username VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  email VARCHAR(254) NOT NULL UNIQUE,
  community_id VARCHAR(36) NOT NULL,
  member_id VARCHAR(36) NOT NULL,
  password_salt BINARY(16) NOT NULL,
  password_hash BINARY(64) NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE KEY admin_member (community_id, member_id),
  FOREIGN KEY (community_id, member_id) REFERENCES members(community_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE admin_sessions (
  token_hash BINARY(32) PRIMARY KEY,
  admin_id CHAR(36) NOT NULL,
  expires_at DATETIME(6) NOT NULL,
  FOREIGN KEY (admin_id) REFERENCES admin_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE admin_challenges (
  id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  purpose ENUM('register','login') NOT NULL,
  username VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  email VARCHAR(254) NOT NULL,
  password_salt BINARY(16),
  password_hash BINARY(64),
  code_hash BINARY(32) NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  expires_at DATETIME(6) NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  INDEX (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE admin_setup_lock (id TINYINT PRIMARY KEY) ENGINE=InnoDB;
INSERT INTO admin_setup_lock (id) VALUES (1);
