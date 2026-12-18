-- uPod accounts, sync and trends on Cloudflare D1.
-- Same shape as upod-web/server/db.mjs, so the two servers stay
-- interchangeable for the app.

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  quota_bytes   INTEGER NOT NULL DEFAULT 0   -- 0 = no limit
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  label       TEXT
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

-- One row per synced thing; the bytes live in R2.
CREATE TABLE IF NOT EXISTS items (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  key         TEXT NOT NULL,
  size        INTEGER NOT NULL,
  sha256      TEXT NOT NULL,
  meta        TEXT,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind, key)
);
CREATE INDEX IF NOT EXISTS items_user ON items(user_id);

CREATE TABLE IF NOT EXISTS state (
  user_id     TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  doc         TEXT NOT NULL,
  revision    INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

-- What the weekly GitHub job last computed: the /api/trends and
-- /api/trends/suggestions answers, stored whole.
CREATE TABLE IF NOT EXISTS trends_snapshot (
  name        TEXT PRIMARY KEY,
  json        TEXT NOT NULL,
  updated_at  INTEGER NOT NULL
);
