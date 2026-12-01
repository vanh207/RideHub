CREATE TABLE IF NOT EXISTS rate_limit_locks (
  scope_key VARCHAR(255) NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (scope_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rate_limit_events (
  id INT NOT NULL AUTO_INCREMENT,
  scope_key VARCHAR(255) NOT NULL,
  occurred_at DOUBLE NOT NULL,
  PRIMARY KEY (id),
  KEY idx_rate_limit_events_key_time (scope_key, occurred_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
