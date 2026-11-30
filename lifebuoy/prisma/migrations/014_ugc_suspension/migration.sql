ALTER TABLE members MODIFY account_state ENUM('active','moved','deleted','suspended') NOT NULL DEFAULT 'active';
