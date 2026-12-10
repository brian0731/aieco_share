-- Discard only the expired samples from the previous confirmation flow.
DELETE FROM service_confirmation_locations WHERE expires_at <= UTC_TIMESTAMP(6);

ALTER TABLE service_confirmation_locations
  DROP FOREIGN KEY service_confirmation_locations_ibfk_1;

ALTER TABLE service_confirmation_locations
  DROP PRIMARY KEY,
  ADD PRIMARY KEY (community_id, service_id, member_id),
  DROP COLUMN expires_at,
  ADD CONSTRAINT service_confirmation_locations_service_fk
    FOREIGN KEY (community_id, service_id) REFERENCES services (community_id, id) ON DELETE CASCADE;
