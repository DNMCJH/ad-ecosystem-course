const db = require('../db');

const { eligibleCount } = require('./engine');

function dayKeys(days = 7, now = new Date()) {
  const local = now.getTime() + 8 * 3600000;
  return Array.from({ length: days }, (_, i) =>
    new Date(local - (days - 1 - i) * 86400000).toISOString().slice(0, 10));
}

function sinceMidnight(days) {
  return new Date(dayKeys(days)[0] + 'T00:00:00+08:00').toISOString();
}

function series(rows, days = 7) {
  const keys = dayKeys(days);
  const map = new Map(rows.map((r) => [r.day, r]));
  return keys.map((day) => ({ day, ...(map.get(day) || { requests: 0, impressions: 0, clicks: 0, spend_micros: 0 }) }));
}

// Only actual deliveries carrying a recorded bid-only winner enter this cohort.
function liveDecisions(traffic) {
  return db.prepare(`
    WITH receipts AS (
      SELECT request_id,
        SUM(CASE WHEN entry_type='advertiser_debit' THEN amount_micros ELSE 0 END) debit,
        SUM(CASE WHEN entry_type='publisher_credit' THEN amount_micros ELSE 0 END) media,
        SUM(CASE WHEN entry_type='platform_credit' THEN amount_micros ELSE 0 END) fee
      FROM ledger GROUP BY request_id
    )
    SELECT COUNT(*) requests, COUNT(impressed_at) impressions, COUNT(clicked_at) clicks,
      COUNT(*) FILTER (WHERE match_tier > 0) matches,
      COUNT(*) FILTER (WHERE baseline_ad_id <> ad_id) switches,
      COUNT(decision_json) FILTER (WHERE COALESCE(json_extract(decision_json,'$.contextApplied'),0)=0) measured,
      COUNT(*) FILTER (WHERE COALESCE(json_extract(decision_json,'$.contextApplied'),0)=0 AND json_extract(decision_json,'$.controlId') <> ad_id) preference_switches,
      COALESCE(SUM(cost_micros),0) spend, COALESCE(SUM(publisher_micros),0) publisher,
      COALESCE(SUM(platform_micros),0) platform,
      COUNT(*) FILTER (WHERE cost_micros <> publisher_micros + platform_micros
        OR cost_micros <> COALESCE(debit,0) OR publisher_micros <> COALESCE(media,0)
        OR platform_micros <> COALESCE(fee,0)) discrepancies
    FROM ad_requests LEFT JOIN receipts USING(request_id)
    WHERE baseline_ad_id IS NOT NULL AND traffic=?
  `).get(traffic);
}

function adminSummary(traffic='live', days=7) {
  const summary = db.prepare(`
    SELECT COUNT(*) requests, COUNT(impressed_at) impressions, COUNT(clicked_at) clicks,
      COUNT(DISTINCT uid) viewers, COUNT(DISTINCT ad_id) creatives,
      COALESCE(SUM(cost_micros),0) spend_micros,
      COALESCE(SUM(publisher_micros),0) publisher_micros,
      COALESCE(SUM(platform_micros),0) platform_micros
    FROM ad_requests WHERE traffic=? AND created_at >= ?`);
  const totals = summary.get(traffic,'');
  const today = summary.get(traffic,sinceMidnight(1));
  const daily = series(db.prepare(`
    SELECT date(created_at, '+8 hours') AS day, COUNT(*) requests,
      COUNT(impressed_at) impressions, COUNT(clicked_at) clicks, SUM(cost_micros) spend_micros
    FROM ad_requests WHERE traffic=? AND created_at>=? GROUP BY day
  `).all(traffic,sinceMidnight(days)),days);
  const review = db.prepare("SELECT COUNT(*) AS n FROM ads WHERE status = 'pending'").get().n;
  const recentRequests = db.prepare(`
    SELECT r.*, a.headline, m.name AS site_name
    FROM ad_requests r JOIN ads a ON a.id = r.ad_id
    JOIN members m ON m.id = r.site_member_id
    WHERE r.traffic=? ORDER BY r.created_at DESC, r.rowid DESC LIMIT 8
  `).all(traffic);
  const topCampaigns = db.prepare(`
    SELECT c.*, m.name AS member_name,
      SUM(r.cost_micros) AS spend_micros, COUNT(r.impressed_at) impressions, COUNT(r.clicked_at) clicks
    FROM campaigns c JOIN members m ON m.id = c.member_id
    JOIN ad_requests r ON r.campaign_id=c.id AND r.traffic=?
    GROUP BY c.id ORDER BY spend_micros DESC LIMIT 6
  `).all(traffic);
  const inventory = db.prepare(`SELECT COUNT(*) ads,COUNT(DISTINCT category) categories,
    COUNT(DISTINCT member_id) brands FROM ads`).get();
  return { traffic, inventory, totals, today, daily, review, recentRequests, topCampaigns,
    live: liveDecisions(traffic), eligible: eligibleCount(new Date().toISOString()) };
}

function cohort(value) {
  return ['simulation','sample','test'].includes(value) ? value : 'live';
}
function advertiserSummary(memberId,channel) {
  const source=cohort(channel);
  const totals = {
    ads: db.prepare('SELECT COUNT(*) n FROM ads WHERE member_id = ?').get(memberId).n,
    requests: db.prepare('SELECT COUNT(*) n FROM ad_requests r JOIN ads a ON a.id=r.ad_id WHERE a.member_id=? AND r.traffic=?').get(memberId,source).n,
    approved_ads: db.prepare("SELECT COUNT(*) n FROM ads WHERE member_id = ? AND status = 'approved'").get(memberId).n,
    pending_ads: db.prepare("SELECT COUNT(*) n FROM ads WHERE member_id = ? AND status = 'pending'").get(memberId).n,
    spend_micros: db.prepare('SELECT COALESCE(SUM(r.cost_micros), 0) n FROM ad_requests r JOIN ads a ON a.id = r.ad_id WHERE a.member_id = ? AND r.traffic=?').get(memberId,source).n,
    impressions: db.prepare('SELECT COUNT(*) n FROM ad_requests r JOIN ads a ON a.id = r.ad_id WHERE a.member_id = ? AND r.traffic=? AND r.impressed_at IS NOT NULL').get(memberId,source).n,
    clicks: db.prepare('SELECT COUNT(*) n FROM ad_requests r JOIN ads a ON a.id = r.ad_id WHERE a.member_id = ? AND r.traffic=? AND r.clicked_at IS NOT NULL').get(memberId,source).n,
  };
  const campaigns = db.prepare(`
    SELECT c.*, COUNT(DISTINCT a.id) AS ad_count,
      COALESCE(SUM(r.cost_micros), 0) AS spend_micros,
      SUM(CASE WHEN r.impressed_at IS NOT NULL THEN 1 ELSE 0 END) AS impressions,
      SUM(CASE WHEN r.clicked_at IS NOT NULL THEN 1 ELSE 0 END) AS clicks
    FROM campaigns c LEFT JOIN ads a ON a.campaign_id = c.id
    LEFT JOIN ad_requests r ON r.ad_id = a.id AND r.traffic='${source}'
    WHERE c.member_id = ? GROUP BY c.id ORDER BY c.created_at DESC
  `).all(memberId);
  const ads = db.prepare(`
    SELECT a.*, c.name AS campaign_name,
      COALESCE(SUM(r.cost_micros), 0) AS spend_micros,
      SUM(CASE WHEN r.impressed_at IS NOT NULL THEN 1 ELSE 0 END) AS impressions,
      SUM(CASE WHEN r.clicked_at IS NOT NULL THEN 1 ELSE 0 END) AS clicks
    FROM ads a JOIN campaigns c ON c.id = a.campaign_id
    LEFT JOIN ad_requests r ON r.ad_id = a.id AND r.traffic='${source}'
    WHERE a.member_id = ? GROUP BY a.id ORDER BY a.created_at DESC
  `).all(memberId);
  const daily = series(db.prepare(`
    SELECT date(r.created_at, '+8 hours') AS day, COUNT(*) AS requests,
      SUM(CASE WHEN r.impressed_at IS NOT NULL THEN 1 ELSE 0 END) AS impressions,
      SUM(CASE WHEN r.clicked_at IS NOT NULL THEN 1 ELSE 0 END) AS clicks,
      COALESCE(SUM(r.cost_micros), 0) AS spend_micros
    FROM ad_requests r JOIN ads a ON a.id = r.ad_id
    WHERE a.member_id = ? AND r.traffic='${source}' AND r.created_at >= ? GROUP BY day
  `).all(memberId, sinceMidnight(7)));
  const totalBudget = campaigns.reduce((sum, c) => sum + c.budget_cents, 0);
  return { totals, campaigns, ads, daily, totalBudget };
}

function publisherSummary(memberId,channel) {
  const source=cohort(channel);
  const totals = db.prepare(`
    SELECT COUNT(*) AS requests,
      SUM(CASE WHEN impressed_at IS NOT NULL THEN 1 ELSE 0 END) AS impressions,
      SUM(CASE WHEN clicked_at IS NOT NULL THEN 1 ELSE 0 END) AS clicks,
      COALESCE(SUM(cost_micros), 0) AS spend_micros,
      COALESCE(SUM(publisher_micros), 0) AS revenue_micros
    FROM ad_requests WHERE site_member_id = ? AND traffic='${source}'
  `).get(memberId);
  const slots = db.prepare(`
    SELECT s.*,
      COUNT(r.request_id) AS requests,
      SUM(CASE WHEN r.impressed_at IS NOT NULL THEN 1 ELSE 0 END) AS impressions,
      COALESCE(SUM(r.publisher_micros), 0) AS revenue_micros
    FROM slots s LEFT JOIN ad_requests r ON r.slot_id = s.id AND r.site_member_id = s.member_id AND r.traffic='${source}'
    WHERE s.member_id = ? GROUP BY s.id ORDER BY s.id
  `).all(memberId);
  const daily = series(db.prepare(`
    SELECT date(created_at, '+8 hours') AS day, COUNT(*) AS requests,
      SUM(CASE WHEN impressed_at IS NOT NULL THEN 1 ELSE 0 END) AS impressions,
      SUM(CASE WHEN clicked_at IS NOT NULL THEN 1 ELSE 0 END) AS clicks,
      COALESCE(SUM(publisher_micros), 0) AS spend_micros
    FROM ad_requests WHERE site_member_id = ? AND traffic='${source}' AND created_at >= ? GROUP BY day
  `).all(memberId, sinceMidnight(7)));
  const ledger = db.prepare(`
    SELECT l.*, r.traffic, r.created_at AS request_created, a.headline
    FROM ledger l JOIN ad_requests r ON r.request_id = l.request_id
    JOIN ads a ON a.id = r.ad_id
    WHERE l.entry_type = 'publisher_credit' AND l.member_id = ? AND r.traffic='${source}'
    ORDER BY l.created_at DESC LIMIT 20
  `).all(memberId);
  return { totals, slots, daily, ledger };
}

function listMembers() {
  return db.prepare(`
    SELECT m.*,
      (SELECT COUNT(*) FROM users u WHERE u.member_id = m.id) AS user_count,
      (SELECT COUNT(*) FROM ads a WHERE a.member_id = m.id) AS ad_count,
      (SELECT COUNT(*) FROM slots s WHERE s.member_id = m.id) AS slot_count
    FROM members m ORDER BY m.type, m.id
  `).all();
}

function reviewQueue() {
  return db.prepare(`
    SELECT a.*, c.name AS campaign_name, c.budget_cents, c.start_at, c.end_at, m.name AS advertiser_name
    FROM ads a JOIN campaigns c ON c.id = a.campaign_id JOIN members m ON m.id = a.member_id
    WHERE a.status = 'pending' ORDER BY a.created_at ASC
  `).all();
}

function interestProfiles(search = '') {
  const q = '%' + search + '%';
  const profiles = db.prepare(`
    SELECT p.*,
      (SELECT COUNT(*) FROM user_interest i WHERE i.uid = p.uid) AS interest_count
    FROM user_profiles p
    WHERE p.uid LIKE ? OR p.display_name LIKE ?
    ORDER BY p.updated_at DESC,p.uid
  `).all(q, q);
  return profiles.map((p) => {
    let parsed = { categories: [], tags: [] };
    try { parsed = JSON.parse(p.top_categories || '{}'); } catch {}
    return { ...p, top: parsed };
  });
}

function allCampaigns() {
  return db.prepare(`
    SELECT c.*, m.name AS member_name, COUNT(DISTINCT a.id) AS ad_count, COUNT(r.impressed_at) impressions,
      COALESCE(SUM(r.cost_micros), 0) AS spend_micros
    FROM campaigns c JOIN members m ON m.id = c.member_id
    LEFT JOIN ads a ON a.campaign_id = c.id
    LEFT JOIN ad_requests r ON r.ad_id = a.id AND r.traffic<>'test'
    GROUP BY c.id ORDER BY c.created_at DESC
  `).all();
}

function ledgerRows(limit = 30, request = '', traffic = '') {
  return db.prepare(`
    WITH recent AS (
      SELECT l.request_id, MAX(l.id) last_id FROM ledger l JOIN ad_requests r USING(request_id)
      WHERE (? = '' OR substr(l.request_id, 1, length(?)) = ?) AND (?='' OR r.traffic=?)
      GROUP BY l.request_id ORDER BY MAX(l.created_at) DESC,last_id DESC LIMIT ?
    )
    SELECT l.*, a.headline, r.uid, r.traffic, r.created_at AS request_created
    FROM ledger l JOIN ad_requests r ON r.request_id = l.request_id
    JOIN ads a ON a.id = r.ad_id
    JOIN recent ON recent.request_id=l.request_id
    ORDER BY recent.last_id DESC, l.id
  `).all(request, request, request, traffic, traffic, limit);
}

function profileDeliveries(uid) {
  return db.prepare(`
    SELECT r.*, a.headline, a.billing_mode, m.name AS media_name, s.name AS slot_name
    FROM ad_requests r
    JOIN ads a ON a.id = r.ad_id
    JOIN members m ON m.id = r.site_member_id
    JOIN slots s ON s.id = r.slot_id
    WHERE r.uid = ?
    ORDER BY r.created_at DESC, r.rowid DESC LIMIT 24
  `).all(uid);
}

function recentAudit(limit = 20) {
  return db.prepare('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT ?').all(limit);
}

module.exports = {
  adminSummary, advertiserSummary, publisherSummary, listMembers, reviewQueue,
  interestProfiles, profileDeliveries, allCampaigns, ledgerRows, recentAudit, dayKeys,
};