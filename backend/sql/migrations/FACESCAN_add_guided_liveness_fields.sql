ALTER TABLE kyc_sessions
  ADD COLUMN liveness_mode VARCHAR(20) NULL DEFAULT 'single' AFTER challenge_expires_at,
  ADD COLUMN liveness_steps JSON NULL AFTER liveness_mode;

UPDATE kyc_sessions
SET liveness_steps = JSON_ARRAY()
WHERE liveness_steps IS NULL;

ALTER TABLE kyc_sessions
  MODIFY COLUMN liveness_steps JSON NOT NULL;
