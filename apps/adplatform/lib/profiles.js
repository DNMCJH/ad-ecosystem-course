const db = require('../db');
const eventTransaction = require('./transaction');
const { buildProfile, splitTags, POLICY } = require('./preferences');
const nowIso = () => new Date().toISOString();

function profileSnapshot(uid) {
  const interests = db.prepare(
    'SELECT category, weight, last_seen FROM user_interest WHERE uid = ? ORDER BY weight DESC, last_seen DESC, category'
  ).all(uid);
  const categories = interests.filter((row) => !row.category.startsWith('tag:'));
  const tags = interests.filter((row) => row.category.startsWith('tag:'));
  return { interests, categories, tags };
}

function writeProfile(uid, displayName, increment, at = nowIso()) {
  const snapshot = profileSnapshot(uid);
  const top = snapshot.categories.slice(0, 6).map((row) => ({ key: row.category, weight: row.weight }));
  const topTags = snapshot.tags.slice(0, 6).map((row) => ({ key: row.category.slice(4), weight: row.weight }));
  const existing = db.prepare('SELECT * FROM user_profiles WHERE uid = ?').get(uid);
  const total = (existing ? existing.total_events : 0) + (increment ? 1 : 0);
  db.prepare(`
    INSERT INTO user_profiles (uid, display_name, top_categories, total_events, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(uid) DO UPDATE SET
      display_name = excluded.display_name,
      top_categories = excluded.top_categories,
      total_events = ${increment ? 'user_profiles.total_events + 1' : 'user_profiles.total_events'},
      updated_at = MAX(user_profiles.updated_at,excluded.updated_at)
  `).run(uid, displayName || existing?.display_name || uid, JSON.stringify({ categories: top, tags: topTags }), total, at);
  return { top, topTags };
}

function rebuildProfile(uid, displayName) {
  return writeProfile(uid, displayName, true);
}

function refreshProfile(uid, displayName) {
  return writeProfile(uid, displayName, false);
}

function recordView(payload, at = nowIso()) {
  if (['uid','category','event_id'].some(key=>typeof payload[key]!=='string') ||
      (payload.tags!=null && typeof payload.tags!=='string' && !Array.isArray(payload.tags))) {
    throw new RangeError('invalid event fields');
  }
  const uid = String(payload.uid || '').trim();
  const category = String(payload.category || '').trim();
  const eventId = String(payload.event_id || '').trim();
  if (!uid || !category || !eventId) throw new RangeError('uid/category/event_id required');

  if (category.startsWith('tag:')) throw new RangeError('reserved category prefix');
  const tags = [...new Set(splitTags(payload.tags).slice(0,20).map(tag=>tag.slice(0,60)))];
  if (uid.length > 100 || category.length > 60 || eventId.length > 100) throw new RangeError('event fields too long');

  // A retry carries the original shop time. Reject unbounded or malformed dates.
  const received=Date.parse(at);
  const timed=payload.occurred_at!==undefined;
  if (timed) {
    const time=Date.parse(payload.occurred_at);
    if (!Number.isFinite(time) || new Date(time).toISOString()!==payload.occurred_at ||
        time>received+30000 || received-time>=86400000) throw new RangeError('invalid event time');
    at=new Date(Math.min(received,time)).toISOString();
  }
  const tx = eventTransaction();
  try {
    if (timed) {
      db.prepare('DELETE FROM profile_resets WHERE cleared_at<=?').run(new Date(received-86400000).toISOString());
      if (db.prepare('SELECT 1 FROM profile_resets WHERE uid=? AND cleared_at>=?').get(uid,at)) {
        tx.commit();
        return {ignored:true,reason:'profile cleared'};
      }
    }
    const inserted = db.prepare(
      'INSERT OR IGNORE INTO track_events (event_id, uid, kind, payload, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(eventId, uid, 'product_view', JSON.stringify({ category, tags }), at);
    if (Number(inserted.changes) === 0) {
      tx.commit();
      return { duplicate: true, uid, category };
    }
    const bump = (key, amount) => {
      db.prepare(`
        INSERT INTO user_interest (uid, category, weight, last_seen) VALUES (?, ?, ?, ?)
        ON CONFLICT(uid, category) DO UPDATE SET
          weight = user_interest.weight + excluded.weight,
          last_seen = MAX(user_interest.last_seen,excluded.last_seen)
      `).run(uid, key, amount, at);
    };
    bump(category, 3);
    for (const tag of new Set(tags)) bump('tag:' + tag, 1);
    const snapshot = writeProfile(uid, undefined, true, at);
    tx.commit();
    return { duplicate: false, uid, category, profile: snapshot };
  } catch (err) {
    tx.rollback();
    throw err;
  }
}

function getProfile(uid) {
  const profile = db.prepare('SELECT * FROM user_profiles WHERE uid = ?').get(uid);
  const snapshot = profileSnapshot(uid);
  return { profile: profile || null, ...snapshot, preference:loadProfile(uid,nowIso()).summary };
}

function loadProfile(uid,at) {
  const since = new Date(Date.parse(at)-POLICY.horizonDays*86400000).toISOString();
  const events = db.prepare(`
    SELECT rowid seq,created_at,payload FROM track_events WHERE uid=? AND kind='product_view'
    AND created_at>? AND created_at<=? ORDER BY created_at,rowid
  `).all(uid,since,at);
  const controls = new Map(db.prepare(`
    SELECT i.category, i.weight, i.last_seen, coalesce(e.delta,0) delta, coalesce(e.cutoff,0) cutoff
    FROM user_interest i LEFT JOIN interest_edits e USING(uid,category) WHERE i.uid=? AND i.weight>0
  `).all(uid).map(row=>[row.category,row]));
  // Legacy sample accounts can contain manual weights without a view log.
  if (!events.length && controls.size && !db.prepare(
    "SELECT 1 FROM track_events WHERE uid=? AND kind='product_view' LIMIT 1").get(uid)) {
    for(const row of controls.values()) {
      if (!row.delta && row.last_seen>since && row.last_seen<=at) row.delta=row.weight;
    }
  }
  const profile=buildProfile(events,controls,at);
  profile.media=require('./participation').mediaTopics(uid,at);
  if(require('./participation').allowedAt(uid,at) && db.prepare("SELECT 1 FROM sqlite_master WHERE name='conversion_items'").get()){
    const bought=db.prepare(`SELECT r.landing_url FROM conversion_items i JOIN conversion_orders o USING(order_id)
      JOIN ad_requests r USING(request_id) JOIN permissions p ON p.uid=r.uid
      WHERE r.uid=? AND o.occurred_at>=p.changed_at AND o.occurred_at BETWEEN ? AND ?`)
      .all(uid,new Date(Date.parse(at)-7*86400000).toISOString(),at);
    profile.purchases=new Set(bought.map(row=>row.landing_url));
  }
  profile.reduced=new Set(db.prepare(`SELECT topic FROM interests_media
    WHERE uid=? AND kind='less' AND updated_at BETWEEN ? AND ?`).all(uid,new Date(Date.parse(at)-7*86400000).toISOString(),at).map(row=>row.topic));
  profile.summary.reduced=[...profile.reduced];
  profile.summary.feedback=[...profile.media].map(([topic,value])=>({topic,value:Math.round(value*100)/100}));
  return profile;
}

function adjustInterest(uid, key, amount, displayName) {
  if (!key || key==='tag:' || key.length>64 || !Number.isSafeInteger(amount) || amount===0) {
    throw new RangeError('请填写兴趣项和有效的整数增减值');
  }
  const tx=eventTransaction();
  try {
    const row=db.prepare('SELECT weight FROM user_interest WHERE uid=? AND category=?').get(uid,key);
    const weight=Math.max(0,(row?.weight||0)+amount);
    if (!Number.isSafeInteger(weight)) throw new RangeError('权重过大');
    if (weight===0) {
      db.prepare('DELETE FROM user_interest WHERE uid=? AND category=?').run(uid,key);
      db.prepare(`INSERT INTO interest_edits(uid,category,delta,cutoff)
        VALUES(?,?,0,(SELECT COALESCE(MAX(rowid),0) FROM track_events WHERE uid=?))
        ON CONFLICT(uid,category) DO UPDATE SET cutoff=excluded.cutoff,delta=0`).run(uid,key,uid);
    } else {
      db.prepare(`INSERT INTO user_interest(uid,category,weight,last_seen) VALUES(?,?,?,?)
        ON CONFLICT(uid,category) DO UPDATE SET weight=excluded.weight,last_seen=excluded.last_seen`)
        .run(uid,key,weight,nowIso());
      db.prepare(`INSERT INTO interest_edits(uid,category,delta) VALUES(?,?,?)
        ON CONFLICT(uid,category) DO UPDATE SET delta=delta+excluded.delta`).run(uid,key,amount);
    }
    refreshProfile(uid,displayName);
    tx.commit();
  } catch(error) { tx.rollback(); throw error; }
}

function clearProfile(uid) {
  const tx=eventTransaction();
  try {
    db.prepare(`INSERT INTO profile_resets(uid,cleared_at) VALUES (?,?)
      ON CONFLICT(uid) DO UPDATE SET cleared_at=excluded.cleared_at`).run(uid,nowIso());
    // Retain only idempotency tombstones. Replaying an old event cannot rebuild a cleared preference.
    db.prepare("UPDATE track_events SET payload='{}', kind='cleared',uid='' WHERE uid=? AND kind='product_view'").run(uid);
    db.prepare('DELETE FROM interests_media WHERE uid=?').run(uid);
    db.prepare('DELETE FROM interaction_ids WHERE uid=?').run(uid);
    db.prepare('DELETE FROM interest_edits WHERE uid=?').run(uid);
    db.prepare('DELETE FROM user_interest WHERE uid=?').run(uid);
    db.prepare('DELETE FROM user_profiles WHERE uid=?').run(uid);
    tx.commit();
  } catch(error) { tx.rollback(); throw error; }
}

module.exports = { recordView, getProfile, loadProfile, adjustInterest, clearProfile,
  profileSnapshot, refreshProfile, rebuildProfile };
