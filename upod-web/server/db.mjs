// upod-web/server/db.mjs
// Schema and queries for the account server.
//
// node:sqlite rather than better-sqlite3, and node:crypto rather than
// bcrypt, so the whole server has zero dependencies. That is a real
// feature for this project and not a purity exercise: uPod is
// distributed as a file people install themselves, and anyone who wants
// to run their own sync server should be able to clone the repo and
// start it, without an npm install that might not resolve in a year's
// time and without trusting a dependency tree to hold their password
// hashes.
//
// Blobs live on disk, not in the database. A compressed album is
// megabytes; SQLite would hold it fine but every read would pass through
// the process rather than being handed to the OS to stream.

import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

export function openDatabase(path) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);

  // WAL so a long blob upload doesn't block reads; foreign keys so
  // deleting an account really does take its rows with it.
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id            TEXT PRIMARY KEY,
      email         TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at    INTEGER NOT NULL,
      quota_bytes   INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash  TEXT PRIMARY KEY,
      user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at  INTEGER NOT NULL,
      expires_at  INTEGER NOT NULL,
      label       TEXT
    );
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

    -- One row per synced thing. 'kind' is audio | lyrics | cover, and
    -- 'key' is the client's stable identifier for it (a track id), so an
    -- upload of the same track twice replaces rather than duplicates.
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

    -- The small, structured half of a library: playlists, settings,
    -- listening stats. Kept as one JSON document per user because it is
    -- always read and written whole, and because the shape is the app's
    -- business rather than the server's — the server should not need a
    -- migration every time a playlist gains a field.
    CREATE TABLE IF NOT EXISTS state (
      user_id     TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      doc         TEXT NOT NULL,
      revision    INTEGER NOT NULL,
      updated_at  INTEGER NOT NULL
    );
  `);

  return db;
}

export function makeQueries(db) {
  const q = {
    insertUser: db.prepare(
      "INSERT INTO users (id, email, password_hash, created_at, quota_bytes) VALUES (?, ?, ?, ?, ?)"
    ),
    userByEmail: db.prepare("SELECT * FROM users WHERE email = ?"),
    userById: db.prepare("SELECT * FROM users WHERE id = ?"),
    deleteUser: db.prepare("DELETE FROM users WHERE id = ?"),

    insertSession: db.prepare(
      "INSERT INTO sessions (token_hash, user_id, created_at, expires_at, label) VALUES (?, ?, ?, ?, ?)"
    ),
    sessionByHash: db.prepare("SELECT * FROM sessions WHERE token_hash = ?"),
    deleteSession: db.prepare("DELETE FROM sessions WHERE token_hash = ?"),
    deleteUserSessions: db.prepare("DELETE FROM sessions WHERE user_id = ?"),
    pruneSessions: db.prepare("DELETE FROM sessions WHERE expires_at < ?"),

    upsertItem: db.prepare(`
      INSERT INTO items (user_id, kind, key, size, sha256, meta, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id, kind, key) DO UPDATE SET
        size = excluded.size, sha256 = excluded.sha256,
        meta = excluded.meta, updated_at = excluded.updated_at
    `),
    item: db.prepare("SELECT * FROM items WHERE user_id = ? AND kind = ? AND key = ?"),
    deleteItem: db.prepare("DELETE FROM items WHERE user_id = ? AND kind = ? AND key = ?"),
    itemsForUser: db.prepare("SELECT kind, key, size, sha256, meta, updated_at FROM items WHERE user_id = ? ORDER BY updated_at DESC"),
    usage: db.prepare("SELECT COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS count FROM items WHERE user_id = ?"),
    usageByKind: db.prepare("SELECT kind, COUNT(*) AS count, COALESCE(SUM(size), 0) AS bytes FROM items WHERE user_id = ? GROUP BY kind"),

    getState: db.prepare("SELECT doc, revision, updated_at FROM state WHERE user_id = ?"),
    putState: db.prepare(`
      INSERT INTO state (user_id, doc, revision, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (user_id) DO UPDATE SET
        doc = excluded.doc, revision = excluded.revision, updated_at = excluded.updated_at
    `),
  };
  return q;
}

// Where a blob lives. The key is hashed into the path rather than used
// directly: a track id is client-supplied, and client-supplied strings
// have no business being path segments — "../../etc" would otherwise be
// a valid key. Hashing makes traversal impossible by construction rather
// than by validation, which is the difference between a rule and a
// guarantee.
export function blobPath(root, userId, kind, keyHash) {
  return join(root, userId, kind, `${keyHash.slice(0, 2)}`, keyHash.slice(2));
}

export const KINDS = new Set(["audio", "lyrics", "cover"]);

// No limit by default: this server holds a handful of people's music,
// and the disk is the real limit. 0 means unlimited. A server opened up
// to more people can set one with --quota-gb (or UPOD_QUOTA_GB), which
// applies to accounts created from then on.
export const DEFAULT_QUOTA = 0;
export const hasQuota = (user) => Number(user?.quota_bytes) > 0;
