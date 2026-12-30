const db = require('../db');

function findAd(id, ownerId) {
  const scoped = ownerId == null ? '' : 'AND a.member_id = ?';
  return db.prepare(`
    SELECT a.id, a.headline, a.status, a.created_at, a.reviewed_at, a.reject_reason,
           a.billing_mode, a.bid_cents, m.name AS advertiser_name,
           c.id AS campaign_id, c.name AS campaign_name, c.status AS campaign_status,
           c.budget_cents, c.spent_micros
    FROM ads a JOIN members m ON m.id = a.member_id
    JOIN campaigns c ON c.id = a.campaign_id
    WHERE a.id = ? ${scoped}
  `).get(...(ownerId == null ? [id] : [id, ownerId]));
}

function traceAd(id, ownerId, traffic='live') {
  const ad = findAd(id, ownerId);
  if (!ad) return null;
  const sites = db.prepare(`
    SELECT m.name, COUNT(r.request_id) AS requests, COUNT(r.impressed_at) AS impressions,
           COUNT(r.clicked_at) AS clicks, COALESCE(SUM(r.cost_micros), 0) AS spent
    FROM members m LEFT JOIN ad_requests r ON r.site_member_id = m.id AND r.ad_id = ? AND r.traffic=?
    WHERE m.type = 'publisher'
    GROUP BY m.id
    ORDER BY requests DESC, m.id
  `).all(id,traffic);
  const deliveries = ownerId == null ? db.prepare(`
    SELECT r.request_id, r.traffic, r.uid, r.reason, r.baseline_ad_id, r.decision_json, r.created_at, r.impressed_at, r.clicked_at,
           m.name AS media, s.name AS slot,
           COALESCE(SUM(CASE WHEN l.entry_type = 'advertiser_debit' THEN l.amount_micros ELSE 0 END), 0) AS debit,
           COALESCE(SUM(CASE WHEN l.entry_type = 'publisher_credit' THEN l.amount_micros ELSE 0 END), 0) AS publisher_credit,
           COALESCE(SUM(CASE WHEN l.entry_type = 'platform_credit' THEN l.amount_micros ELSE 0 END), 0) AS platform_credit
    FROM ad_requests r JOIN members m ON m.id = r.site_member_id JOIN slots s ON s.id = r.slot_id
    LEFT JOIN ledger l ON l.request_id = r.request_id
    WHERE r.ad_id = ? AND r.traffic=?
    GROUP BY r.request_id ORDER BY r.created_at DESC, r.rowid DESC LIMIT 30
  `).all(id,traffic) : null;
  return { ad, sites, deliveries, traffic };
}

module.exports = { traceAd };
