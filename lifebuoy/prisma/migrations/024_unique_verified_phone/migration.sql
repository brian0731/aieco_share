-- NULL is allowed for existing accounts without a verified number.
ALTER TABLE member_credentials ADD CONSTRAINT member_credentials_verified_phone_key UNIQUE (verified_phone);
