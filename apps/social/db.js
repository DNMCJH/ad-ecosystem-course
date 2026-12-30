const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');
fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });
const db = new DatabaseSync(config.dbFile);
db.exec('PRAGMA journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  author TEXT NOT NULL,
  handle TEXT NOT NULL,
  avatar_color TEXT NOT NULL DEFAULT '#e8e2d8',
  content TEXT NOT NULL,
  image TEXT DEFAULT '',
  tag TEXT DEFAULT '',
  likes INTEGER NOT NULL DEFAULT 0,
  comments INTEGER NOT NULL DEFAULT 0,
  reposts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS post_likes (
  post_id INTEGER NOT NULL REFERENCES posts(id),
  uid TEXT NOT NULL,
  PRIMARY KEY (post_id, uid)
);
CREATE TABLE IF NOT EXISTS ad_requests (
  request_id TEXT PRIMARY KEY,
  slot TEXT NOT NULL,
  uid TEXT NOT NULL,
  ad_id INTEGER,
  headline TEXT DEFAULT '',
  reason TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ad_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  uid TEXT DEFAULT '',
  ad_id INTEGER,
  platform_ok INTEGER NOT NULL DEFAULT 0,
  detail TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE(request_id, event_type)
);
CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at);
`);
module.exports = db;
