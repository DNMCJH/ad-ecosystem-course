const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });
const db = new DatabaseSync(config.dbFile);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK(type IN ('advertiser','publisher')),
  name TEXT NOT NULL,
  contact TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','pending','suspended')),
  site_url TEXT DEFAULT '',
  site_key TEXT UNIQUE NOT NULL,
  site_secret TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','advertiser','publisher')),
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  FOREIGN KEY(member_id) REFERENCES members(id)
);
CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  budget_cents INTEGER NOT NULL CHECK(budget_cents >= 0),
  spent_micros INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('draft','active','paused','ended')),
  start_at TEXT,
  end_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY(member_id) REFERENCES members(id)
);
CREATE TABLE IF NOT EXISTS ads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  headline TEXT NOT NULL,
  description TEXT DEFAULT '',
  image_url TEXT DEFAULT '',
  landing_url TEXT NOT NULL,
  category TEXT NOT NULL,
  tags TEXT DEFAULT '',
  billing_mode TEXT NOT NULL CHECK(billing_mode IN ('cpm','cpc')),
  bid_cents INTEGER NOT NULL CHECK(bid_cents > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('draft','pending','approved','rejected','paused')),
  reject_reason TEXT DEFAULT '',
  reviewed_by INTEGER,
  reviewed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(campaign_id) REFERENCES campaigns(id),
  FOREIGN KEY(member_id) REFERENCES members(id)
);
CREATE TABLE IF NOT EXISTS slots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  page TEXT DEFAULT '',
  size TEXT DEFAULT '',
  floor_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  FOREIGN KEY(member_id) REFERENCES members(id)
);
CREATE TABLE IF NOT EXISTS user_interest (
  uid TEXT NOT NULL,
  category TEXT NOT NULL,
  weight INTEGER NOT NULL DEFAULT 0,
  last_seen TEXT NOT NULL,
  PRIMARY KEY(uid, category)
);
CREATE TABLE IF NOT EXISTS user_profiles (
  uid TEXT PRIMARY KEY,
  display_name TEXT DEFAULT '',
  top_categories TEXT DEFAULT '',
  total_events INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS track_events (
  event_id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ad_requests (
  request_id TEXT PRIMARY KEY,
  site_member_id INTEGER NOT NULL,
  slot_id INTEGER NOT NULL,
  uid TEXT NOT NULL,
  ad_id INTEGER NOT NULL,
  campaign_id INTEGER NOT NULL,
  reason TEXT DEFAULT '',
  landing_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'served',
  created_at TEXT NOT NULL,
  impressed_at TEXT,
  clicked_at TEXT,
  cost_micros INTEGER NOT NULL DEFAULT 0,
  publisher_micros INTEGER NOT NULL DEFAULT 0,
  platform_micros INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY(site_member_id) REFERENCES members(id),
  FOREIGN KEY(slot_id) REFERENCES slots(id),
  FOREIGN KEY(ad_id) REFERENCES ads(id),
  FOREIGN KEY(campaign_id) REFERENCES campaigns(id)
);
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  entry_type TEXT NOT NULL,
  member_id INTEGER,
  amount_micros INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(request_id, event_type, entry_type)
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ads_status ON ads(status);
CREATE INDEX IF NOT EXISTS idx_ads_member ON ads(member_id);
CREATE INDEX IF NOT EXISTS idx_requests_created ON ad_requests(created_at);
CREATE INDEX IF NOT EXISTS idx_requests_site ON ad_requests(site_member_id);
CREATE INDEX IF NOT EXISTS idx_ledger_request ON ledger(request_id);
`);

// Older requests have no reliable counterfactual. Leave their decision fields null.
const columns = new Set(db.prepare('PRAGMA table_info(ad_requests)').all().map(c => c.name));
for (const key of ['baseline_ad_id', 'match_tier', 'candidate_count']) {
  if (!columns.has(key)) db.exec(`ALTER TABLE ad_requests ADD COLUMN ${key} INTEGER`);
}
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_track_latest ON track_events(uid, kind, created_at);
  CREATE INDEX IF NOT EXISTS idx_requests_uid ON ad_requests(uid, created_at);
  CREATE INDEX IF NOT EXISTS idx_requests_ad ON ad_requests(ad_id, created_at);
`);

if (!columns.has('traffic')) {
  db.exec("ALTER TABLE ad_requests ADD COLUMN traffic TEXT NOT NULL DEFAULT 'live' CHECK(traffic IN ('live','simulation','sample','test'))");
  db.exec("UPDATE ad_requests SET traffic='sample' WHERE baseline_ad_id IS NULL");
}
if (!db.prepare('PRAGMA table_info(campaigns)').all().some(c => c.name === 'daily_budget_cents')) {
  db.exec('ALTER TABLE campaigns ADD COLUMN daily_budget_cents INTEGER NOT NULL DEFAULT 0 CHECK(daily_budget_cents>=0)');
}
db.exec(`
  CREATE TABLE IF NOT EXISTS campaign_spend (
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id), day TEXT NOT NULL,
    amount_micros INTEGER NOT NULL, PRIMARY KEY(campaign_id,day)
  );
  CREATE INDEX IF NOT EXISTS idx_requests_frequency ON ad_requests(uid,slot_id,impressed_at) WHERE impressed_at IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_requests_source ON ad_requests(traffic,created_at);
`);
if (!columns.has('decision_json')) db.exec('ALTER TABLE ad_requests ADD COLUMN decision_json TEXT');
db.exec(`
  CREATE TABLE IF NOT EXISTS interest_edits (
    uid TEXT NOT NULL, category TEXT NOT NULL,
    delta INTEGER NOT NULL DEFAULT 0, cutoff INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(uid,category)
  );
  CREATE INDEX IF NOT EXISTS idx_profile_exposure ON ad_requests(uid,impressed_at)
    WHERE impressed_at IS NOT NULL;
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS profile_resets (uid TEXT PRIMARY KEY, cleared_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_reset_expiry ON profile_resets(cleared_at);
`);
require('./lib/traffic').migrate(db);
db.exec(`
  CREATE TABLE IF NOT EXISTS permissions(uid TEXT PRIMARY KEY, enabled INTEGER NOT NULL,changed_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS interaction_ids(member_id INTEGER,event_id TEXT,uid TEXT,created_at TEXT,PRIMARY KEY(member_id,event_id));
  CREATE TABLE IF NOT EXISTS interests_media(uid TEXT,member_id INTEGER,item TEXT,kind TEXT,topic TEXT,weight REAL,updated_at TEXT,
    PRIMARY KEY(uid,member_id,item,kind));
  CREATE INDEX IF NOT EXISTS idx_signals_time ON interests_media(uid,updated_at);
`);
module.exports = db;
