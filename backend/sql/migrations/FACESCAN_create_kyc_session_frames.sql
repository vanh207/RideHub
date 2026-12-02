CREATE TABLE IF NOT EXISTS kyc_session_frames (
  id INT NOT NULL AUTO_INCREMENT,
  session_id INT NOT NULL,
  step VARCHAR(30) NOT NULL,
  position INT NOT NULL,
  path VARCHAR(500) NOT NULL,
  content_sha256 CHAR(64) NOT NULL,
  dhash VARCHAR(16) NULL,
  width INT NOT NULL,
  height INT NOT NULL,
  byte_size INT NOT NULL,
  client_captured_ms BIGINT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_kyc_session_frame_position (session_id, position),
  KEY idx_kyc_session_frames_session_step (session_id, step),
  CONSTRAINT fk_kyc_session_frames_session
    FOREIGN KEY (session_id) REFERENCES kyc_sessions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
