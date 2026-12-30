const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });
const db = new DatabaseSync(config.dbFile);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('consumer','merchant')),
  platform_uid TEXT UNIQUE,
  member_id INTEGER,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  tagline TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  merchant_id INTEGER NOT NULL,
  brand TEXT NOT NULL,
  name TEXT NOT NULL,
  subtitle TEXT DEFAULT '',
  description TEXT DEFAULT '',
  price_cents INTEGER NOT NULL,
  original_price_cents INTEGER DEFAULT 0,
  category TEXT NOT NULL,
  tags TEXT DEFAULT '',
  image TEXT NOT NULL,
  stock INTEGER NOT NULL DEFAULT 100,
  rating REAL NOT NULL DEFAULT 4.8,
  reviews INTEGER NOT NULL DEFAULT 0,
  badge TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY(merchant_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS browse_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL,
  product_id INTEGER NOT NULL,
  category TEXT NOT NULL,
  tags TEXT DEFAULT '',
  event_id TEXT UNIQUE NOT NULL,
  synced INTEGER NOT NULL DEFAULT 0,
  sync_error TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY(product_id) REFERENCES products(id)
);
CREATE TABLE IF NOT EXISTS ad_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  merchant_id INTEGER NOT NULL,
  product_id INTEGER,
  campaign_id INTEGER,
  ad_id INTEGER,
  headline TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  FOREIGN KEY(merchant_id) REFERENCES users(id),
  FOREIGN KEY(product_id) REFERENCES products(id)
);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
CREATE INDEX IF NOT EXISTS idx_browse_uid ON browse_events(uid);
CREATE INDEX IF NOT EXISTS idx_browse_synced ON browse_events(synced);
`);

const fields=new Set(db.prepare('PRAGMA table_info(browse_events)').all().map(row=>row.name));
if (!fields.has('sync_attempts')) db.exec('ALTER TABLE browse_events ADD COLUMN sync_attempts INTEGER NOT NULL DEFAULT 0');
// NULL keeps legacy unsynced fixtures out of the retry queue.
if (!fields.has('retry_at')) db.exec('ALTER TABLE browse_events ADD COLUMN retry_at INTEGER');
db.exec('CREATE INDEX IF NOT EXISTS idx_retry_views ON browse_events(retry_at,id) WHERE synced=0 AND retry_at IS NOT NULL');
module.exports = db;
