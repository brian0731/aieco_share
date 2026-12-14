ALTER TABLE members ADD COLUMN created_at DATETIME(6) NULL;
ALTER TABLE services ADD COLUMN created_at DATETIME(6) NULL;
ALTER TABLE exchanges ADD COLUMN created_at DATETIME(6) NULL;

UPDATE members m JOIN admin_accounts a ON (a.community_id,a.member_id)=(m.community_id,m.id)
SET m.created_at=a.created_at;

UPDATE services s JOIN (
  SELECT community_id,target_id,MIN(created_at) AS created_at
  FROM audit_log WHERE action='match_service' GROUP BY community_id,target_id
) a ON (a.community_id,a.target_id)=(s.community_id,s.id)
SET s.created_at=a.created_at;

UPDATE exchanges e JOIN (
  SELECT community_id,target_id,MIN(created_at) AS created_at
  FROM audit_log WHERE action='propose_exchange' GROUP BY community_id,target_id
) a ON (a.community_id,a.target_id)=(e.community_id,e.id)
SET e.created_at=a.created_at;

ALTER TABLE members ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP(6);
ALTER TABLE services ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP(6);
ALTER TABLE exchanges ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP(6);
