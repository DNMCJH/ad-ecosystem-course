const { hashPassword } = require('./auth');

module.exports = function configureTalentPublisher(db, config) {
  const { talentDemoUrl, talentSiteKey, talentSiteSecret, talentPublisherPassword } = config;
  if (!talentDemoUrl && !talentSiteKey && !talentSiteSecret && !talentPublisherPassword) return;
  if (!talentDemoUrl || !talentSiteKey || !talentSiteSecret) {
    throw new Error('Set TALENT_DEMO_URL, TALENT_AD_SITE_KEY and TALENT_AD_SITE_SECRET together.');
  }

  const now = new Date().toISOString();
  const registeredSlot = db.prepare("SELECT member_id FROM slots WHERE code = 'talent_interview_demo'").get();
  if (registeredSlot) {
    const registeredMember = db.prepare('SELECT type, name, site_key FROM members WHERE id = ?').get(registeredSlot.member_id);
    if (!registeredMember || registeredMember.type !== 'publisher' || registeredMember.name !== 'Talent Agent' || registeredMember.site_key !== talentSiteKey) {
      throw new Error('Use the existing Talent Agent member key when starting the platform.');
    }
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`
      INSERT INTO members (type, name, status, site_url, site_key, site_secret, created_at)
      VALUES ('publisher', 'Talent Agent', 'active', ?, ?, ?, ?)
      ON CONFLICT(site_key) DO NOTHING
    `).run(talentDemoUrl, talentSiteKey, talentSiteSecret, now);
    const member = db.prepare('SELECT id, type, name FROM members WHERE site_key = ?').get(talentSiteKey);
    if (member.type !== 'publisher' || member.name !== 'Talent Agent') {
      throw new Error('TALENT_AD_SITE_KEY belongs to another member.');
    }
    db.prepare('UPDATE members SET site_url = ?, site_secret = ? WHERE id = ?')
      .run(talentDemoUrl, talentSiteSecret, member.id);

    db.prepare(`
      INSERT INTO slots (member_id, code, name, page, size, floor_cents, created_at)
      VALUES (?, 'talent_interview_demo', '模拟面试示例 · 侧栏', 'interview-demo', 'native', 0, ?)
      ON CONFLICT(code) DO NOTHING
    `).run(member.id, now);
    const slot = db.prepare("SELECT member_id FROM slots WHERE code = 'talent_interview_demo'").get();
    if (slot.member_id !== member.id) {
      throw new Error('Talent Agent slot belongs to another member.');
    }

    if (talentPublisherPassword) {
      const user = db.prepare("SELECT member_id, role FROM users WHERE username = 'talent_pub'").get();
      if (user && (user.member_id !== member.id || user.role !== 'publisher')) {
        throw new Error('The talent_pub username belongs to another account.');
      }
      if (!user) {
        db.prepare(`
          INSERT INTO users (member_id, username, password_hash, display_name, role, created_at)
          VALUES (?, 'talent_pub', ?, 'Talent Agent 运营', 'publisher', ?)
        `).run(member.id, hashPassword(talentPublisherPassword), now);
      }
    }

    const headline = '远程面试，从清晰收音开始';
    const landingUrl = require('../../../shared/site').siteUrl(config.shopUrl, '/product/xinghai-m1');
    const assetPath = '/assets/ads/xinghai-mic.webp';
    const existingAd = db.prepare('SELECT id FROM ads WHERE member_id = ? AND image_url = ? AND headline = ?')
      .get(config.shopMemberId, assetPath, headline);
    if (existingAd) {
      db.prepare('UPDATE ads SET landing_url = ? WHERE id = ? AND landing_url <> ?')
        .run(landingUrl, existingAd.id, landingUrl);
    } else {
      const plan = db.prepare(`
        INSERT INTO campaigns (member_id, name, budget_cents, start_at, created_at)
        VALUES (?, '星海 M1 麦克风 · 演示', 10000, ?, ?)
      `).run(config.shopMemberId, now, now);
      db.prepare(`
        INSERT INTO ads (campaign_id, member_id, headline, description, image_url, landing_url,
          category, tags, billing_mode, bid_cents, status, reviewed_at, created_at, updated_at)
        VALUES (?, ?, ?, '星海 M1 USB 麦克风。桌面收音，即插即用。', ?, ?,
          '数码', '麦克风,收音,远程面试', 'cpm', 950, 'approved', ?, ?, ?)
      `).run(plan.lastInsertRowid, config.shopMemberId, headline, assetPath, landingUrl, now, now, now);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
};
