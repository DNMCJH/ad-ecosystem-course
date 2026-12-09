const crypto = require('node:crypto');
const db = require('../db');
const config = require('../config');
const { isHttpUrl, isSafeImage } = require('./validate');

const nowIso = () => new Date().toISOString();

function splitTags(value) {
  return String(value || '')
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function clampInt(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function profileSnapshot(uid) {
  const interests = db.prepare(
    'SELECT category, weight, last_seen FROM user_interest WHERE uid = ? ORDER BY weight DESC, last_seen DESC LIMIT 12'
  ).all(uid);
  const categories = interests.filter((row) => !row.category.startsWith('tag:'));
  const tags = interests.filter((row) => row.category.startsWith('tag:'));
  return { interests, categories, tags };
}

function writeProfile(uid, displayName, increment) {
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
      updated_at = excluded.updated_at
  `).run(uid, displayName || existing?.display_name || uid, JSON.stringify({ categories: top, tags: topTags }), total, nowIso());
  return { top, topTags };
}

function rebuildProfile(uid, displayName) {
  return writeProfile(uid, displayName, true);
}

function refreshProfile(uid, displayName) {
  return writeProfile(uid, displayName, false);
}

function recordView(payload) {
  const uid = String(payload.uid || '').trim();
  const category = String(payload.category || '').trim();
  const eventId = String(payload.event_id || '').trim();
  if (!uid || !category || !eventId) throw new Error('uid/category/event_id required');

  const tags = [...new Set(splitTags(payload.tags))].slice(0, 20).map(tag => tag.slice(0, 60));
  if (uid.length > 100 || category.length > 60 || eventId.length > 100) throw new Error('event fields too long');

  db.exec('BEGIN IMMEDIATE');
  try {
    const inserted = db.prepare(
      'INSERT OR IGNORE INTO track_events (event_id, uid, kind, payload, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(eventId, uid, 'product_view', JSON.stringify({ category, tags }), nowIso());
    if (Number(inserted.changes) === 0) {
      db.exec('COMMIT');
      return { duplicate: true, uid, category };
    }
    const bump = (key, amount) => {
      db.prepare(`
        INSERT INTO user_interest (uid, category, weight, last_seen) VALUES (?, ?, ?, ?)
        ON CONFLICT(uid, category) DO UPDATE SET
          weight = user_interest.weight + excluded.weight,
          last_seen = excluded.last_seen
      `).run(uid, key, amount, nowIso());
    };
    bump(category, 3);
    for (const tag of new Set(tags)) bump('tag:' + tag, 1);
    const snapshot = rebuildProfile(uid);
    db.exec('COMMIT');
    return { duplicate: false, uid, category, profile: snapshot };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function getProfile(uid) {
  const profile = db.prepare('SELECT * FROM user_profiles WHERE uid = ?').get(uid);
  const snapshot = profileSnapshot(uid);
  return { profile: profile || null, ...snapshot };
}

function interestMap(uid) {
  const map = new Map();
  for (const row of db.prepare('SELECT category, weight FROM user_interest WHERE uid = ?').all(uid)) {
    map.set(row.category, row.weight);
  }
  return map;
}

function ecpmRank(ad) {
  return ad.billing_mode === 'cpm' ? ad.bid_cents : ad.bid_cents * 25;
}

function scoreAd(ad, interests) {
  const catWeight = interests.get(ad.category) || 0;
  const tags = [...new Set(splitTags(ad.tags))]
    .map((tag) => ({ tag, weight: interests.get('tag:' + tag) || 0 }))
    .filter(({ weight }) => weight > 0)
    .sort((a, b) => b.weight - a.weight);
  const tagWeight = tags.reduce((sum, { weight }) => sum + weight, 0);
  const tier = catWeight > 0 ? 2 : tagWeight > 0 ? 1 : 0;
  let reason = '没有匹配到当前兴趣，按版位与广告出价展示。';
  if (tier === 2 && tags.length) reason = `命中「${ad.category}」类目和「${tags[0].tag}」标签。`;
  else if (tier === 2) reason = `命中「${ad.category}」类目。`;
  else if (tier === 1) reason = `命中「${tags[0].tag}」标签。`;
  return { tier, reason, catWeight, tagWeight };
}

function eligibleAds(slot, now, exclude = []) {
  const excluded = new Set(exclude.map(String));
  return db.prepare(`
    SELECT a.*, c.name AS campaign_name, c.budget_cents, c.spent_micros,
           m.name AS advertiser_name
    FROM ads a
    JOIN campaigns c ON c.id = a.campaign_id
    JOIN members m ON m.id = a.member_id
    WHERE a.status = 'approved'
      AND c.status = 'active'
      AND m.status = 'active'
      AND c.spent_micros < c.budget_cents * 10000
      AND (c.start_at IS NULL OR c.start_at <= ?)
      AND (c.end_at IS NULL OR c.end_at >= ?)
  `).all(now, now)
    .filter((ad) => !excluded.has(String(ad.id)))
    .filter((ad) => !slot.floor_cents || ecpmRank(ad) >= slot.floor_cents);
}

function rankAds(candidates, interests) {
  const ranked = candidates
    .map((ad) => ({ ad, ...scoreAd(ad, interests) }))
    .sort((a, b) =>
      b.tier - a.tier ||
      b.catWeight - a.catWeight ||
      b.tagWeight - a.tagWeight ||
      ecpmRank(b.ad) - ecpmRank(a.ad) ||
      a.ad.id - b.ad.id
    );
  return ranked[0] || null;
}

function previewSelection(winner) {
  if (!winner) return null;
  const { id, headline, image_url, category } = winner.ad;
  return { id, headline, image_url, category, reason: winner.reason, matched: winner.tier > 0 };
}

function compareAds(uid, slotCodes) {
  const interests = interestMap(uid);
  const withoutInterests = new Map();
  const now = nowIso();
  const getSlot = db.prepare(`
    SELECT s.* FROM slots s
    JOIN members m ON s.member_id = m.id
    WHERE s.code = ? AND s.status = 'active' AND m.status = 'active'
  `);
  return slotCodes.map(code => {
    const slot = getSlot.get(code);
    if (!slot) return { code, available: false };
    const candidates = eligibleAds(slot, now);
    return {
      code,
      available: true,
      ordinary: previewSelection(rankAds(candidates, withoutInterests)),
      personalized: previewSelection(rankAds(candidates, interests)),
    };
  });
}

function pickAd({ siteMemberId, slot, uid, exclude = [] }) {
  const now = nowIso();
  const winner = rankAds(eligibleAds(slot, now, exclude), interestMap(uid));
  if (!winner) return null;

  const requestId = crypto.randomUUID();
  db.prepare(`
    INSERT INTO ad_requests
      (request_id, site_member_id, slot_id, uid, ad_id, campaign_id, reason, landing_url, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'served', ?)
  `).run(requestId, siteMemberId, slot.id, uid, winner.ad.id, winner.ad.campaign_id, winner.reason, winner.ad.landing_url, now);

  return {
    request_id: requestId,
    ad: {
      id: winner.ad.id,
      headline: winner.ad.headline,
      description: winner.ad.description,
      image_url: winner.ad.image_url,
      landing_url: winner.ad.landing_url,
      category: winner.ad.category,
      tags: winner.ad.tags,
      billing_mode: winner.ad.billing_mode,
      bid_cents: winner.ad.bid_cents,
      advertiser_name: winner.ad.advertiser_name,
      campaign_name: winner.ad.campaign_name,
    },
    reason: winner.reason,
    match: winner.tier > 0 ? 'interest' : 'fallback',
  };
}

function splitCost(costMicros) {
  const publisher = Math.floor((costMicros * 7) / 10);
  return { publisher, platform: costMicros - publisher };
}

function insertLedger(requestId, eventType, memberId, cost, createdAt) {
  if (cost <= 0) return;
  const split = splitCost(cost);
  const rows = [
    ['advertiser_debit', memberId.advertiser, cost],
    ['publisher_credit', memberId.publisher, split.publisher],
    ['platform_credit', null, split.platform],
  ];
  const stmt = db.prepare(
    'INSERT OR IGNORE INTO ledger (request_id, event_type, entry_type, member_id, amount_micros, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  for (const [entryType, mid, amount] of rows) {
    if (amount > 0) stmt.run(requestId, eventType, entryType, mid, amount, createdAt);
  }
  return split;
}

function recordImpression(requestId, siteMemberId) {
  const request = db.prepare('SELECT * FROM ad_requests WHERE request_id = ?').get(requestId);
  if (!request) return { ok: false, status: 404, error: 'request not found' };
  if (request.site_member_id !== siteMemberId) return { ok: false, status: 403, error: 'request belongs to another site' };
  if (Date.now() - new Date(request.created_at).getTime() > 2 * 3600 * 1000) return { ok: false, status: 410, error: 'request expired' };
  if (request.impressed_at) return { ok: true, duplicate: true, status: 'impressed', cost_micros: 0 };

  db.exec('BEGIN IMMEDIATE');
  try {
    const fresh = db.prepare('SELECT * FROM ad_requests WHERE request_id = ?').get(requestId);
    if (fresh.impressed_at) {
      db.exec('COMMIT');
      return { ok: true, duplicate: true, status: 'impressed', cost_micros: 0 };
    }
    const ad = db.prepare('SELECT a.*, c.budget_cents, c.spent_micros, c.status AS campaign_status FROM ads a JOIN campaigns c ON c.id = a.campaign_id WHERE a.id = ?').get(request.ad_id);
    if (!ad) {
      db.exec('ROLLBACK');
      return { ok: false, status: 404, error: 'ad not found' };
    }
    let cost = 0;
    if (ad.billing_mode === 'cpm' && ad.campaign_status === 'active') {
      const remaining = ad.budget_cents * 10000 - ad.spent_micros;
      cost = Math.max(0, Math.min(ad.bid_cents * 10, remaining));
    }
    const split = splitCost(cost);
    const at = nowIso();
    db.prepare(`
      UPDATE ad_requests SET status = 'impressed', impressed_at = ?, cost_micros = cost_micros + ?,
        publisher_micros = publisher_micros + ?, platform_micros = platform_micros + ?
      WHERE request_id = ?
    `).run(at, cost, split.publisher, split.platform, requestId);
    if (cost > 0) {
      db.prepare('UPDATE campaigns SET spent_micros = spent_micros + ? WHERE id = ?').run(cost, request.campaign_id);
      db.prepare("UPDATE campaigns SET status = 'ended' WHERE id = ? AND spent_micros >= budget_cents * 10000").run(request.campaign_id);
      insertLedger(requestId, 'impression', { advertiser: ad.member_id, publisher: siteMemberId }, cost, at);
    }
    db.exec('COMMIT');
    return { ok: true, duplicate: false, status: 'impressed', cost_micros: cost, split };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function recordClick(requestId, siteMemberId) {
  let request = db.prepare('SELECT * FROM ad_requests WHERE request_id = ?').get(requestId);
  if (!request) return { ok: false, status: 404, error: 'request not found' };
  if (request.site_member_id !== siteMemberId) return { ok: false, status: 403, error: 'request belongs to another site' };
  if (Date.now() - new Date(request.created_at).getTime() > 2 * 3600 * 1000) return { ok: false, status: 410, error: 'request expired' };
  if (request.clicked_at) return { ok: true, duplicate: true, landing_url: request.landing_url, cost_micros: 0 };
  if (!request.impressed_at) {
    const impression = recordImpression(requestId, siteMemberId);
    if (!impression.ok) return impression;
    request = db.prepare('SELECT * FROM ad_requests WHERE request_id = ?').get(requestId);
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const fresh = db.prepare('SELECT * FROM ad_requests WHERE request_id = ?').get(requestId);
    if (fresh.clicked_at) {
      db.exec('COMMIT');
      return { ok: true, duplicate: true, landing_url: fresh.landing_url, cost_micros: 0 };
    }
    const ad = db.prepare('SELECT a.*, c.budget_cents, c.spent_micros, c.status AS campaign_status FROM ads a JOIN campaigns c ON c.id = a.campaign_id WHERE a.id = ?').get(request.ad_id);
    if (!ad) {
      db.exec('ROLLBACK');
      return { ok: false, status: 404, error: 'ad not found' };
    }
    let cost = 0;
    if (ad.billing_mode === 'cpc' && ad.campaign_status === 'active') {
      const remaining = ad.budget_cents * 10000 - ad.spent_micros;
      cost = Math.max(0, Math.min(ad.bid_cents * 10000, remaining));
    }
    const split = splitCost(cost);
    const at = nowIso();
    db.prepare(`
      UPDATE ad_requests SET status = 'clicked', clicked_at = ?, cost_micros = cost_micros + ?,
        publisher_micros = publisher_micros + ?, platform_micros = platform_micros + ?
      WHERE request_id = ?
    `).run(at, cost, split.publisher, split.platform, requestId);
    if (cost > 0) {
      db.prepare('UPDATE campaigns SET spent_micros = spent_micros + ? WHERE id = ?').run(cost, request.campaign_id);
      db.prepare("UPDATE campaigns SET status = 'ended' WHERE id = ? AND spent_micros >= budget_cents * 10000").run(request.campaign_id);
      insertLedger(requestId, 'click', { advertiser: ad.member_id, publisher: siteMemberId }, cost, at);
    }
    db.exec('COMMIT');
    return { ok: true, duplicate: false, landing_url: request.landing_url, cost_micros: cost, split };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function createPartnerAd({ member, payload }) {
  const headline = String(payload.headline || '').trim();
  const landingUrl = String(payload.landing_url || '').trim();
  const category = String(payload.category || '').trim();
  const billingMode = payload.billing_mode === 'cpc' ? 'cpc' : 'cpm';
  const bidCents = clampInt(payload.bid_cents, 1, 10000000);
  const budgetCents = clampInt(payload.budget_cents, 100, 1000000000);
  if (!headline || !landingUrl || !category) {
    return { error: 'headline / landing_url / category required' };
  }
  if (!isHttpUrl(landingUrl)) return { error: 'landing_url must be http(s)' };
  if (!isSafeImage(payload.image_url)) return { error: 'image_url must be relative or http(s)' };
  const now = nowIso();
  db.exec('BEGIN IMMEDIATE');
  try {
    const campaign = db.prepare(`
      INSERT INTO campaigns (member_id, name, budget_cents, spent_micros, status, start_at, end_at, created_at)
      VALUES (?, ?, ?, 0, 'active', ?, ?, ?)
    `).run(member.id, payload.campaign_name || (headline + ' · 投放'), budgetCents, payload.start_at || now, payload.end_at || null, now);
    const campaignId = Number(campaign.lastInsertRowid);
    const ad = db.prepare(`
      INSERT INTO ads (campaign_id, member_id, headline, description, image_url, landing_url, category, tags,
        billing_mode, bid_cents, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    `).run(campaignId, member.id, headline, String(payload.description || ''), String(payload.image_url || ''),
      landingUrl, category, String(payload.tags || ''), billingMode, bidCents, now, now);
    db.exec('COMMIT');
    return { campaign_id: campaignId, ad_id: Number(ad.lastInsertRowid) };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = {
  nowIso, splitTags, recordView, getProfile, compareAds, pickAd, recordImpression, recordClick,
  createPartnerAd, profileSnapshot, splitCost, ecpmRank, scoreAd, rebuildProfile, refreshProfile,
};