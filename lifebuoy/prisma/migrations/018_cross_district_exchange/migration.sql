ALTER TABLE exchanges ADD COLUMN offered_community_id VARCHAR(36) NULL;
UPDATE exchanges SET offered_community_id=community_id;
ALTER TABLE exchanges MODIFY offered_community_id VARCHAR(36) NOT NULL;
ALTER TABLE exchanges DROP FOREIGN KEY exchanges_ibfk_1;
ALTER TABLE exchanges ADD CONSTRAINT exchanges_offered_item_fk FOREIGN KEY (offered_community_id,offered_id) REFERENCES items(community_id,id);

CREATE TABLE exchange_contacts (
  community_id VARCHAR(36) NOT NULL,
  exchange_id CHAR(36) NOT NULL,
  member_id VARCHAR(36) NOT NULL,
  phone VARCHAR(16) NOT NULL,
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (community_id,exchange_id,member_id),
  FOREIGN KEY (community_id,exchange_id) REFERENCES exchanges(community_id,id),
  FOREIGN KEY (community_id,member_id) REFERENCES members(community_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
