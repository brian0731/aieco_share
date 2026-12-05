CREATE TABLE service_contacts (
  community_id VARCHAR(36) NOT NULL,
  service_id CHAR(36) NOT NULL,
  member_id VARCHAR(36) NOT NULL,
  phone VARCHAR(16) NOT NULL,
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (community_id, service_id, member_id),
  FOREIGN KEY (community_id, service_id) REFERENCES services(community_id, id),
  FOREIGN KEY (community_id, member_id) REFERENCES members(community_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
