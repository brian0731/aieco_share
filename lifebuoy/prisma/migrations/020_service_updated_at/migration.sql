ALTER TABLE services ADD COLUMN updated_at DATETIME(6) NULL;

-- Existing settled services have a trustworthy UTC completion time.
UPDATE services SET updated_at=completed_at WHERE completed_at IS NOT NULL;
