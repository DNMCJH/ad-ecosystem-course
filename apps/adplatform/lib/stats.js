const db = require('../db');

function dayKeys(days = 7) {
  const out = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

function series(rows, days = 7) {
  const keys = dayKeys(days);
  const map = new Map(rows.map((r) => [r.day, r]));
  return keys.map((day) => ({ day, ...(map.get(day) || { requests: 0, impressions: 0, clicks: 0, spend_micros: 0 }) }));
}

function adminSummary() {
  const members = db.prepare('SELECT type, status, COUNT(*) AS n FROM members GROUP BY type, status').all();
  const ads = db.prepare('SELECT status, COUNT(*) AS n FROM ads GROUP BY status').all();
  const totals = db.prepare(`
    SELECT COUNT(*) AS requests,
      SUM(CASE WHEN impressed_at IS NOT NULL THEN 1 ELSE 0 END) AS impressions,
      SUM(CASE WHEN clicked_at IS NOT NULL THEN 1 ELSE 0 END) AS clicks,
      COALESCE(SUM(cost_micros), 0) AS spend_micros,
      COALESCE(SUM(publisher_micros), 0) AS publisher_micros,
      COALESCE(SUM(platform_micros), 0) AS platform_micros
    FROM ad_requests
  `).get();
  const today = db.prepare(`
    SELECT COUNT(*) AS requests,
      SUM(CASE WHEN impressed_at IS NOT NULL THEN 1 ELSE 0 END) AS impressions,
      SUM(CASE WHEN clicked_at IS NOT NULL THEN 1 ELSE 0 END) AS clicks,
      COALESCE(SUM(cost_micros), 0) AS spend_micros
    FROM ad_requests WHERE substr(created_at, 1, 10) = ?
  `).get(new Date().toISOString().slice(0, 10));
  const daily = series(db.prepare(`
    SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS requests,
      SUM(CASE WHEN impressed_at IS NOT NULL THEN 1 ELSE 0 END) AS impressions,
      SUM(CASE WHEN clicked_at IS NOT NULL THEN 1 ELSE 0 END) AS clicks,
      COALESCE(SUM(cost_micros), 0) AS spend_micros
    FROM ad_requests GROUP BY day
  `).all());
  const review = db.prepare("SELECT COUNT(*) AS n FROM ads WHERE status = 'pending'").get().n;
  const recentRequests = db.prepare(`
    SELECT r.*, a.headline, m.name AS site_name, u.username AS advertiser_name
    FROM ad_requests r JOIN ads a ON a.id = r.ad_id
    JOIN members m ON m.id = r.site_member_id
    LEFT JOIN users u ON u.member_id = a.member_id AND u.role = 'advertiser'
    ORDER BY r.created_at DESC LIMIT 8
  `).all();
  const topCampaigns = db.prepare(`
    SELECT c.*, m.name AS member_name,
      COALESCE(SUM(r.cost_micros), 0) AS spend_micros,
      SUM(CASE WHEN r.impressed_at IS NOT NULL THEN 1 ELSE 0 END) AS impressions,
      SUM(CASE WHEN r.clicked_at IS NOT NULL THEN 1 ELSE 0 END) AS clicks
    FROM campaigns c JOIN members m ON m.id = c.member_id
    LEFT JOIN ads a ON a.campaign_id = c.id
    LEFT JOIN ad_requests r ON r.ad_id = a.id
    GROUP BY c.id ORDER BY spend_micros DESC LIMIT 6
  `).all();
  return { members, ads, totals, today, daily, review, recentRequests, topCampaigns };
}

function advertiserSummary(memberId) {
  const totals = {
    ads: db.prepare('SELECT COUNT(*) n FROM ads WHERE member_id = ?').get(memberId).n,
    approved_ads: db.prepare("SELECT COUNT(*) n FROM ads WHERE member_id = ? AND status = 'approved'").get(memberId).n,
    pending_ads: db.prepare("SELECT COUNT(*) n FROM ads WHERE member_id = ? AND status = 'pending'").get(memberId).n,
    spend_micros: db.prepare('SELECT COALESCE(SUM(r.cost_micros), 0) n FROM ad_requests r JOIN ads a ON a.id = r.ad_id WHERE a.member_id = ?').get(memberId).n,
    impressions: db.prepare('SELECT COUNT(*) n FROM ad_requests r JOIN ads a ON a.id = r.ad_id WHERE a.member_id = ? AND r.impressed_at IS NOT NULL').get(memberId).n,
    clicks: db.prepare('SELECT COUNT(*) n FROM ad_requests r JOIN ads a ON a.id = r.ad_id WHERE a.member_id = ? AND r.clicked_at IS NOT NULL').get(memberId).n,
  };
  const campaigns = db.prepare(`
    SELECT c.*, COUNT(DISTINCT a.id) AS ad_count,
      COALESCE(SUM(r.cost_micros), 0) AS spend_micros,
      SUM(CASE WHEN r.impressed_at IS NOT NULL THEN 1 ELSE 0 END) AS impressions,
      SUM(CASE WHEN r.clicked_at IS NOT NULL THEN 1 ELSE 0 END) AS clicks
    FROM campaigns c LEFT JOIN ads a ON a.campaign_id = c.id
    LEFT JOIN ad_requests r ON r.ad_id = a.id
    WHERE c.member_id = ? GROUP BY c.id ORDER BY c.created_at DESC
  `).all(memberId);
  const ads = db.prepare(`
    SELECT a.*, c.name AS campaign_name,
      COALESCE(SUM(r.cost_micros), 0) AS spend_micros,
      SUM(CASE WHEN r.impressed_at IS NOT NULL THEN 1 ELSE 0 END) AS impressions,
      SUM(CASE WHEN r.clicked_at IS NOT NULL THEN 1 ELSE 0 END) AS clicks
    FROM ads a JOIN campaigns c ON c.id = a.campaign_id
    LEFT JOIN ad_requests r ON r.ad_id = a.id
    WHERE a.member_id = ? GROUP BY a.id ORDER BY a.created_at DESC
  `).all(memberId);
  const daily = series(db.prepare(`
    SELECT substr(r.created_at, 1, 10) AS day, COUNT(*) AS requests,
      SUM(CASE WHEN r.impressed_at IS NOT NULL THEN 1 ELSE 0 END) AS impressions,
      SUM(CASE WHEN r.clicked_at IS NOT NULL THEN 1 ELSE 0 END) AS clicks,
      COALESCE(SUM(r.cost_micros), 0) AS spend_micros
    FROM ad_requests r JOIN ads a ON a.id = r.ad_id
    WHERE a.member_id = ? GROUP BY day
  `).all(memberId));
  const totalBudget = campaigns.reduce((sum, c) => sum + c.budget_cents, 0);
  return { totals, campaigns, ads, daily, totalBudget };
}

function publisherSummary(memberId) {
  const totals = db.prepare(`
    SELECT COUNT(*) AS requests,
      SUM(CASE WHEN impressed_at IS NOT NULL THEN 1 ELSE 0 END) AS impressions,
      SUM(CASE WHEN clicked_at IS NOT NULL THEN 1 ELSE 0 END) AS clicks,
      COALESCE(SUM(cost_micros), 0) AS spend_micros,
      COALESCE(SUM(publisher_micros), 0) AS revenue_micros
    FROM ad_requests WHERE site_member_id = ?
  `).get(memberId);
  const slots = db.prepare(`
    SELECT s.*,
      COUNT(r.request_id) AS requests,
      SUM(CASE WHEN r.impressed_at IS NOT NULL THEN 1 ELSE 0 END) AS impressions,
      COALESCE(SUM(r.publisher_micros), 0) AS revenue_micros
    FROM slots s LEFT JOIN ad_requests r ON r.slot_id = s.id AND r.site_member_id = s.member_id
    WHERE s.member_id = ? GROUP BY s.id ORDER BY s.id
  `).all(memberId);
  const daily = series(db.prepare(`
    SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS requests,
      SUM(CASE WHEN impressed_at IS NOT NULL THEN 1 ELSE 0 END) AS impressions,
      SUM(CASE WHEN clicked_at IS NOT NULL THEN 1 ELSE 0 END) AS clicks,
      COALESCE(SUM(publisher_micros), 0) AS spend_micros
    FROM ad_requests WHERE site_member_id = ? GROUP BY day
  `).all(memberId));
  const ledger = db.prepare(`
    SELECT l.*, r.created_at AS request_created, a.headline
    FROM ledger l JOIN ad_requests r ON r.request_id = l.request_id
    JOIN ads a ON a.id = r.ad_id
    WHERE l.entry_type = 'publisher_credit' AND l.member_id = ?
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
    ORDER BY p.updated_at DESC LIMIT 100
  `).all(q, q);
  return profiles.map((p) => {
    let parsed = { categories: [], tags: [] };
    try { parsed = JSON.parse(p.top_categories || '{}'); } catch {}
    return { ...p, top: parsed };
  });
}

function allCampaigns() {
  return db.prepare(`
    SELECT c.*, m.name AS member_name, COUNT(DISTINCT a.id) AS ad_count,
      COALESCE(SUM(r.cost_micros), 0) AS spend_micros
    FROM campaigns c JOIN members m ON m.id = c.member_id
    LEFT JOIN ads a ON a.campaign_id = c.id
    LEFT JOIN ad_requests r ON r.ad_id = a.id
    GROUP BY c.id ORDER BY c.created_at DESC
  `).all();
}

function ledgerRows(limit = 80) {
  return db.prepare(`
    SELECT l.*, a.headline, r.uid, r.created_at AS request_created
    FROM ledger l JOIN ad_requests r ON r.request_id = l.request_id
    JOIN ads a ON a.id = r.ad_id
    ORDER BY l.created_at DESC LIMIT ?
  `).all(limit);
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