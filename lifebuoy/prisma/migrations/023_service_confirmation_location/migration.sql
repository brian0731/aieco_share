CREATE TABLE service_confirmation_locations (
  community_id VARCHAR(36) NOT NULL,
  service_id CHAR(36) NOT NULL,
  member_id VARCHAR(36) NOT NULL,
  latitude DOUBLE NOT NULL,
  longitude DOUBLE NOT NULL,
  expires_at DATETIME(6) NOT NULL,
  PRIMARY KEY (community_id, service_id),
  INDEX (expires_at),
  FOREIGN KEY (community_id,service_id) REFERENCES services(community_id,id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
