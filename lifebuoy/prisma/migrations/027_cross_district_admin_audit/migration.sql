ALTER TABLE time_journals ADD COLUMN actor_community_id VARCHAR(36) NULL;
UPDATE time_journals SET actor_community_id=community_id WHERE actor_community_id IS NULL;
ALTER TABLE time_journals
  DROP FOREIGN KEY time_journals_ibfk_2,
  MODIFY actor_community_id VARCHAR(36) NOT NULL,
  ADD CONSTRAINT time_journals_actor_fk FOREIGN KEY (actor_community_id,actor_id) REFERENCES members(community_id,id);

ALTER TABLE audit_log ADD COLUMN target_community_id VARCHAR(36) NULL;
