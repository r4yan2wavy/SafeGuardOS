-- SafeguardOS policy database, schema version 1.
-- Passwords are never stored here: parent accounts authenticate against the
-- Linux shadow database. This database contains policy, requests, usage
-- aggregates and bounded activity events only.

CREATE TABLE accounts (
  id            INTEGER PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  display_name  TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('parent', 'child')),
  linux_uid     INTEGER NOT NULL UNIQUE,
  created_at    TEXT NOT NULL
);

CREATE TABLE website_rules (
  id                 TEXT PRIMARY KEY,
  child_id           INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  hostname           TEXT NOT NULL,
  display_host       TEXT NOT NULL,
  include_subdomains INTEGER NOT NULL DEFAULT 0,
  enabled            INTEGER NOT NULL DEFAULT 1,
  label              TEXT,
  category           TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  created_by         TEXT NOT NULL
);
CREATE UNIQUE INDEX website_rules_child_host ON website_rules(child_id, hostname);
CREATE INDEX website_rules_child ON website_rules(child_id);

CREATE TABLE app_approvals (
  child_id   INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  app_id     TEXT NOT NULL,
  approved   INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (child_id, app_id)
);

CREATE TABLE schedules (
  child_id            INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  enabled             INTEGER NOT NULL DEFAULT 0,
  timezone            TEXT NOT NULL,
  daily_limit_minutes INTEGER,
  updated_at          TEXT NOT NULL
);

CREATE TABLE schedule_windows (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id  INTEGER NOT NULL REFERENCES schedules(child_id) ON DELETE CASCADE,
  weekday   INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_time TEXT NOT NULL,
  end_time   TEXT NOT NULL
);
CREATE INDEX schedule_windows_child ON schedule_windows(child_id);

CREATE TABLE locks (
  child_id   INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  locked     INTEGER NOT NULL DEFAULT 0,
  reason     TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE temp_exceptions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id   INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  hostname   TEXT,
  minutes    INTEGER,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT
);

CREATE TABLE access_requests (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id           INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  hostname           TEXT NOT NULL,
  display_host       TEXT NOT NULL,
  note               TEXT,
  status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied')),
  requested_at       TEXT NOT NULL,
  decided_at         TEXT,
  decided_by         TEXT,
  resulting_rule_id  TEXT
);
CREATE INDEX access_requests_status ON access_requests(status, requested_at DESC);
CREATE INDEX access_requests_child_host ON access_requests(child_id, hostname, requested_at DESC);

CREATE TABLE events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id     INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL,
  hostname     TEXT,
  display_host TEXT,
  app_id       TEXT,
  result       TEXT NOT NULL,
  reason       TEXT NOT NULL,
  source       TEXT NOT NULL,
  created_at   TEXT NOT NULL
);
CREATE INDEX events_child_time ON events(child_id, created_at DESC);
CREATE INDEX events_time ON events(created_at);

CREATE TABLE usage_days (
  child_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  day      TEXT NOT NULL,
  seconds  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (child_id, day)
);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE security_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT NOT NULL,
  detail     TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX security_events_time ON security_events(created_at DESC);

CREATE TABLE recovery (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  code_hash  TEXT NOT NULL,
  created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO settings(key, value) VALUES ('setup_complete', '0');
INSERT OR IGNORE INTO settings(key, value) VALUES ('timezone', 'UTC');
