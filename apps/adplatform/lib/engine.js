const crypto = require('node:crypto');
const db = require('../db');
const { isHttpUrl, isSafeImage, campaignWindow } = require('./validate');

const nowIso = () => new Date().toISOString();

const eventTransaction = require('./transaction');
const profiles = require('./profiles');
const {learn}=require('./yield');
const emptyProfile=()=>({signals:new Map(),summary:{evidence:0,days:0,top:[],feedback:[]}});
const { splitTags, scoreAd } = require('./preferences');
const { rank, ecpmRank } = require('./ranking');

const {pacing,released} = require('./budget');
const {recordImpression, recordClick, splitCost} = require('./settlement');

function eligibleAds(slot, now) {
  const { day, hours } = pacing(now);
  return db.prepare(`
    SELECT a.*, c.name AS campaign_name, c.budget_cents, c.spent_micros,
           c.daily_budget_cents, COALESCE(d.amount_micros,0) day_spent, m.name AS advertiser_name
    FROM ads a
    JOIN campaigns c ON c.id = a.campaign_id
    JOIN members m ON m.id = a.member_id
    LEFT JOIN campaign_spend d ON d.campaign_id=c.id AND d.day=?
    WHERE a.status = 'approved'
      AND c.status = 'active'
      AND m.status = 'active'
      AND c.spent_micros < c.budget_cents * 10000
      AND (c.start_at IS NULL OR c.start_at <= ?)
      AND (c.end_at IS NULL OR c.end_at >= ?)
  `).all(day, now, now)
    .filter(ad => released(ad, hours))
    .filter((ad) => !slot.floor_cents || ecpmRank(ad) >= slot.floor_cents);
}

function eligibleCount(now) {
  const { floor } = db.prepare(`
    SELECT MIN(s.floor_cents) floor FROM slots s JOIN members m ON m.id=s.member_id
    WHERE s.status='active' AND m.status='active'
  `).get();
  return floor === null ? 0 : eligibleAds({floor_cents: floor}, now).length;
}

function selectForSlot(inventory, slot, uid, profile, now, exclude = [], topic = "") {
  const since = new Date(Date.parse(now)-86400000).toISOString();
  const exposures = db.prepare(`
    SELECT r.ad_id,a.member_id,r.landing_url,(r.slot_id=?) AS local,COUNT(*) n
    FROM ad_requests r JOIN ads a ON a.id=r.ad_id
    WHERE r.uid=? AND r.impressed_at>? AND r.impressed_at<=?
    GROUP BY r.ad_id,r.landing_url,local
  `).all(slot.id,uid,since,now);
  const excluded = [...new Set(exclude.map(Number).filter(Number.isSafeInteger))].slice(0,50);
  const served = excluded.length ? db.prepare(`
    SELECT landing_url,member_id FROM ads WHERE id IN (SELECT value FROM json_each(?))
  `).all(JSON.stringify(excluded)) : [];
  let pool=inventory;
  if(uid && profile?.purchases?.size) pool=pool.filter(ad=>!profile.purchases.has(ad.landing_url));
  if(profile.reduced?.size) {
    const other=pool.filter(ad=>![ad.category,...splitTags(ad.tags)].some(key=>profile.reduced.has(key)));
    const alternate=rank(other,slot.floor_cents,profile,exposures,served,topic);
    if(alternate.winner)return alternate;
  }
  return rank(pool,slot.floor_cents,profile,exposures,served,topic);
}

function previewSelection(winner) {
  if (!winner) return null;
  const { id, headline, image_url, category } = winner.ad;
  return { id, headline, image_url, category, reason: winner.reason, matched: winner.tier > 0 };
}

function comparison(uid, slotCodes, now = nowIso(), personalized=true) {
  return compareProfile(personalized ? profiles.loadProfile(uid,now) : emptyProfile(),slotCodes,now,uid);
}

function replay(input,slotCodes,now=nowIso()) {
  const profile = require('./replay').replayProfile(input,now);
  return compareProfile(profile,slotCodes,now,null);
}

function compareProfile(profile,slotCodes,now,uid) {
  const getSlot = db.prepare(`
    SELECT s.* FROM slots s
    JOIN members m ON s.member_id = m.id
    WHERE s.code = ? AND s.status = 'active' AND m.status = 'active'
  `);
  const inventory = eligibleAds({ floor_cents: 0 }, now);
  if(uid!==null) learn(db,inventory,now);
  const slots = slotCodes.map(code => {
    const slot = getSlot.get(code);
    if (!slot) return { code, available: false };
    const { baseline, winner, decision, count } = uid===null
      ? rank(inventory,slot.floor_cents,profile,[],[])
      : selectForSlot(inventory,slot,uid,profile,now);
    return {
      code,
      available: true,
      candidates: count,
      decision,
      ordinary: previewSelection(baseline),
      personalized: previewSelection(winner),
    };
  });
  return {slots, preference:profile.summary};
}

function compareAds(uid,slotCodes,at) {
  return comparison(uid,slotCodes,at).slots;
}

function describeProfile(uid,at=nowIso()) {
  return profiles.loadProfile(uid,at).summary;
}

function pickAd({ siteMemberId, slot, uid, exclude = [], topic = "", personalized=true }, now = nowIso(), traffic = 'live', pool = null) {
  const candidates = eligibleAds(slot, now).filter(ad => !pool || pool.has(ad.campaign_id));
  if(traffic!=='simulation') learn(db,candidates,now);
  const profile = personalized ? profiles.loadProfile(uid,now) : emptyProfile();
  const {winner,baseline,decision,count} = selectForSlot(candidates,slot,uid,profile,now,exclude,topic);
  if (!winner) return null;

  const requestId = crypto.randomUUID();
  db.prepare(`
    INSERT INTO ad_requests
      (request_id, site_member_id, slot_id, uid, ad_id, campaign_id, reason, landing_url, status, created_at,
       baseline_ad_id, match_tier, candidate_count, traffic, decision_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'served', ?, ?, ?, ?, ?, ?)
  `).run(requestId, siteMemberId, slot.id, uid, winner.ad.id, winner.ad.campaign_id, winner.reason, winner.ad.landing_url, now,
    baseline.ad.id, winner.tier, count, traffic, JSON.stringify(decision));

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

function createPartnerAd({ member, payload }) {
  const headline = String(payload.headline || '').trim();
  const landingUrl = String(payload.landing_url || '').trim();
  const category = String(payload.category || '').trim();
  const billingMode = payload.billing_mode === 'cpc' ? 'cpc' : 'cpm';
  const bidCents = Number(payload.bid_cents);
  const budgetCents = Number(payload.budget_cents);
  if (!Number.isSafeInteger(bidCents) || bidCents < 1 || bidCents > 10000000 ||
      !Number.isSafeInteger(budgetCents) || budgetCents < 100 || budgetCents > 1000000000) {
    return { error: '请使用整数分，预算至少 1 元，出价至少 0.01 元' };
  }
  const window = campaignWindow(payload.start_at, payload.end_at);
  if (!window) return { error: '请检查投放时间，结束时间必须晚于开始时间' };
  if (!headline || !landingUrl || !category) {
    return { error: 'headline / landing_url / category required' };
  }
  if (!isHttpUrl(landingUrl)) return { error: 'landing_url must be http(s)' };
  if (!isSafeImage(payload.image_url)) return { error: 'image_url must be relative or http(s)' };
  const now = nowIso();
  const tx = eventTransaction();
  try {
    const campaign = db.prepare(`
      INSERT INTO campaigns (member_id, name, budget_cents, spent_micros, status, start_at, end_at, created_at)
      VALUES (?, ?, ?, 0, 'active', ?, ?, ?)
    `).run(member.id, payload.campaign_name || (headline + ' · 投放'), budgetCents, window.from, window.to, now);
    const campaignId = Number(campaign.lastInsertRowid);
    const ad = db.prepare(`
      INSERT INTO ads (campaign_id, member_id, headline, description, image_url, landing_url, category, tags,
        billing_mode, bid_cents, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    `).run(campaignId, member.id, headline, String(payload.description || ''), String(payload.image_url || ''),
      landingUrl, category, String(payload.tags || ''), billingMode, bidCents, now, now);
    tx.commit();
    return { campaign_id: campaignId, ad_id: Number(ad.lastInsertRowid) };
  } catch (err) {
    tx.rollback();
    throw err;
  }
}

module.exports = {
  nowIso, eligibleCount, splitTags, ...profiles, comparison, replay, compareAds, describeProfile, pickAd,
  recordImpression, recordClick, createPartnerAd, splitCost, ecpmRank, scoreAd,
};
