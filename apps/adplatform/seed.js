function seedKeys() {
  const keys = {};
  for (const name of ['shop', 'news', 'social']) {
    const value = process.env[name.toUpperCase() + '_CREDENTIAL'];
    if (!value) throw new Error('Missing site configuration: ' + name);
    keys[name] = value;
  }
  for (const name of ['yunbu', 'senyu', 'chenlu', 'shanhai']) {
    keys[name] = require('node:crypto').randomBytes(32).toString('hex');
  }
  return keys;
}
const keys = process.env.COURSE_SITE ? seedKeys() : require('./demo-keys');
const db = require('./db');
const { hashPassword } = require('./lib/auth');

const now = new Date();
const iso = (d) => d.toISOString();
const daysAgo = (n, hour = 10, minute = 0) => {
  const d = new Date(now);
  d.setDate(d.getDate() - n);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
};
const addMinutes = (isoString, minutes) => new Date(new Date(isoString).getTime() + minutes * 60000).toISOString();

const PASSWORD = 'demo123';
const config = require('./config');

db.exec('BEGIN IMMEDIATE');
try {
  for(const name of ['conversion_items', 'conversion_orders', 'interaction_ids', 'interests_media', 'permissions']) {
    if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)) db.exec('DELETE FROM '+name);
  }
  for (const table of ['profile_resets', 'interest_edits', 'campaign_spend', 'ledger', 'ad_requests', 'track_events', 'user_interest', 'user_profiles', 'slots', 'ads', 'campaigns', 'users', 'members', 'audit_log']) {
    db.exec(`DELETE FROM ${table}`);
  }
  db.exec('DELETE FROM sqlite_sequence');
} catch (err) {
  db.exec('ROLLBACK');
  throw err;
}
db.exec('COMMIT');

const insertMember = db.prepare(`
  INSERT INTO members (id, type, name, contact, status, site_url, site_key, site_secret, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const insertUser = db.prepare(`
  INSERT INTO users (id, member_id, username, password_hash, display_name, role, status, created_at)
  VALUES (?, ?, ?, ?, ?, ?, 'active', ?)
`);
const insertCampaign = db.prepare(`
  INSERT INTO campaigns (id, member_id, name, budget_cents, spent_micros, status, start_at, end_at, created_at)
  VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)
`);
const insertAd = db.prepare(`
  INSERT INTO ads (id, campaign_id, member_id, headline, description, image_url, landing_url, category, tags,
    billing_mode, bid_cents, status, reject_reason, reviewed_by, reviewed_at, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const insertSlot = db.prepare(`
  INSERT INTO slots (id, member_id, code, name, page, size, floor_cents, status, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)
`);

const members = [
  [1, 'advertiser', '星海数码', 'digital@xinghai.example', 'active', config.shopUrl, 'partner_shop_demo', keys.shop, daysAgo(40)],
  [2, 'advertiser', '云步运动', 'run@yunbu.example', 'active', config.shopUrl, 'partner_yunbu_demo', keys.yunbu, daysAgo(38)],
  [3, 'advertiser', '森屿生活', 'home@senyu.example', 'active', config.shopUrl, 'partner_senyu_demo', keys.senyu, daysAgo(35)],
  [4, 'advertiser', '晨露实验室', 'lab@chenlu.example', 'active', config.shopUrl, 'partner_chenlu_demo', keys.chenlu, daysAgo(31)],
  [5, 'publisher', '晨报传媒', 'ads@morningpost.example', 'active', config.newsUrl, 'site_news_demo', keys.news, daysAgo(29)],
  [6, 'publisher', '微光社区', 'ads@weiguang.example', 'active', config.socialUrl, 'site_social_demo', keys.social, daysAgo(27)],
  [7, 'advertiser', '山海优选', 'hi@shanhai.example', 'pending', config.shopUrl, 'partner_shanhai_demo', keys.shanhai, daysAgo(2)],
];
for (const m of members) insertMember.run(...m);

const users = [
  [1, null, 'admin', hashPassword('admin123'), '平台管理员', 'admin', daysAgo(40)],
  [2, 1, 'advertiser', hashPassword(PASSWORD), '星海数码 · 投放负责人', 'advertiser', daysAgo(40)],
  [3, 2, 'advertiser_yunbu', hashPassword(PASSWORD), '云步运动 · 投放负责人', 'advertiser', daysAgo(38)],
  [4, 5, 'news_pub', hashPassword(PASSWORD), '晨报传媒 · 广告位运营', 'publisher', daysAgo(29)],
  [5, 6, 'social_pub', hashPassword(PASSWORD), '微光社区 · 广告位运营', 'publisher', daysAgo(27)],
];
for (const u of users) insertUser.run(...u);

const campaigns = [
  [1, 1, '星海影像季', 80000, 'active', daysAgo(8), daysAgo(-30), daysAgo(8)],
  [2, 1, '星海通勤声场', 50000, 'active', daysAgo(7), daysAgo(-30), daysAgo(7)],
  [3, 2, '云步轻跑计划', 60000, 'active', daysAgo(6), daysAgo(-25), daysAgo(6)],
  [4, 3, '森屿好眠计划', 40000, 'active', daysAgo(5), daysAgo(-20), daysAgo(5)],
  [5, 4, '晨露水光计划', 45000, 'active', daysAgo(4), daysAgo(-20), daysAgo(4)],
  [6, 2, '云步山野计划', 35000, 'active', daysAgo(3), daysAgo(-18), daysAgo(3)],
  [7, 1, '星海新年礼盒', 30000, 'active', daysAgo(1), daysAgo(-15), daysAgo(1)],
];
for (const c of campaigns) {
  // Only the dedicated classroom fixtures are evergreen.
  if (['1','5'].includes(process.env.COURSE_DEMO)) c[6] = null;
  insertCampaign.run(...c);
}

const ads = [
  [1, 1, 1, '把春天装进取景框', '星海 X1 微单相机，轻至 399g，五轴防抖。现在下单赠 64G 卡与相机包。',
    '/assets/ads/x1-camera.svg', config.shopUrl + '/product/1', '数码', '摄影,旅行,相机,微单', 'cpm', 1200, 'approved', '', 1, daysAgo(7), daysAgo(8), daysAgo(7)],
  [2, 2, 1, '通勤路上，只剩音乐', '极光降噪耳机，42dB 深度降噪，单次续航 38 小时。',
    '/assets/ads/aurora-headphone.svg', config.shopUrl + '/product/4', '数码', '耳机,通勤,音乐,降噪', 'cpc', 180, 'approved', '', 1, daysAgo(7), daysAgo(7), daysAgo(7)],
  [3, 3, 2, '今晚，去跑一条新路线', '云步 Air 跑鞋，单只 186g，回弹中底。城市轻跑计划正在进行。',
    '/assets/ads/yunbu-run.svg', config.shopUrl + '/product/2', '运动', '跑步,轻量,运动,跑鞋', 'cpm', 850, 'approved', '', 1, daysAgo(6), daysAgo(6), daysAgo(6)],
  [4, 4, 3, '把睡眠调成静音', '森屿香薰机，超声波冷雾，三档定时，夜间低噪运行。',
    '/assets/ads/senyu-diffuser.svg', config.shopUrl + '/product/3', '家居', '香薰,助眠,家居,生活', 'cpm', 600, 'approved', '', 1, daysAgo(5), daysAgo(5), daysAgo(5)],
  [5, 5, 4, '换季维稳，从一瓶精华开始', '晨露修护精华，5% 泛醇与神经酰胺，敏感肌可用。',
    '/assets/ads/chenlu-serum.svg', config.shopUrl + '/product/5', '美妆', '护肤,保湿,敏感肌,精华', 'cpc', 150, 'approved', '', 1, daysAgo(4), daysAgo(4), daysAgo(4)],
  [6, 6, 2, '周末，把家搬到山野', '野径轻量帐篷，2.1kg，三分钟搭建。露营季装备清单已上线。',
    '/assets/ads/yunjing-tent.svg', config.shopUrl + '/product/7', '运动', '露营,户外,运动,帐篷', 'cpc', 120, 'approved', '', 1, daysAgo(3), daysAgo(3), daysAgo(3)],
  [7, 7, 1, '新年礼盒，把影像送给他', '星海新年影像礼盒，相机、肩带与摄影集一次带走。限量 500 套。',
    '/assets/ads/x1-camera.svg', config.shopUrl + '/product/1', '数码', '摄影,礼盒,相机', 'cpm', 1000, 'pending', '', null, null, daysAgo(1), daysAgo(1)],
];
for (const a of ads) insertAd.run(...a);

const slots = [
  [1, 5, 'news_home_top', '首页顶部横幅', '首页', '970×90', 300, daysAgo(28)],
  [2, 5, 'news_article_inline', '文章页正文内嵌', '文章页', '300×250', 400, daysAgo(28)],
  [3, 5, 'news_sidebar', '全站右侧栏', '全站', '300×250', 350, daysAgo(28)],
  [4, 6, 'social_feed_1', '信息流第 2 条', '首页信息流', '600×360', 500, daysAgo(26)],
  [5, 6, 'social_sidebar', '全站右侧栏', '全站', '300×250', 300, daysAgo(26)],
];
for (const s of slots) insertSlot.run(...s);

const interestRows = [
  ['u_alice', '数码', 12, daysAgo(0, 9)],
  ['u_alice', '运动', 5, daysAgo(1, 16)],
  ['u_alice', 'tag:摄影', 7, daysAgo(0, 9)],
  ['u_alice', 'tag:耳机', 4, daysAgo(1, 16)],
  ['u_alice', 'tag:通勤', 3, daysAgo(1, 16)],
  ['u_alice', 'tag:跑步', 2, daysAgo(1, 16)],
  ['u_bob', '美妆', 8, daysAgo(0, 11)],
  ['u_bob', '家居', 4, daysAgo(2, 14)],
  ['u_bob', 'tag:护肤', 5, daysAgo(0, 11)],
  ['u_bob', 'tag:香薰', 3, daysAgo(2, 14)],
  ['u_carol', '图书', 5, daysAgo(3, 10)],
  ['u_carol', 'tag:摄影', 2, daysAgo(3, 10)],
];
const insertInterest = db.prepare('INSERT INTO user_interest (uid, category, weight, last_seen) VALUES (?, ?, ?, ?)');
for (const row of interestRows) insertInterest.run(...row);

const profiles = [
  ['u_alice', 'alice', JSON.stringify({ categories: [{ key: '数码', weight: 12 }, { key: '运动', weight: 5 }], tags: [{ key: '摄影', weight: 7 }, { key: '耳机', weight: 4 }, { key: '通勤', weight: 3 }] }), 18, daysAgo(0, 9)],
  ['u_bob', 'bob', JSON.stringify({ categories: [{ key: '美妆', weight: 8 }, { key: '家居', weight: 4 }], tags: [{ key: '护肤', weight: 5 }, { key: '香薰', weight: 3 }] }), 11, daysAgo(0, 11)],
  ['u_carol', 'carol', JSON.stringify({ categories: [{ key: '图书', weight: 5 }], tags: [{ key: '摄影', weight: 2 }] }), 6, daysAgo(3, 10)],
];
const insertProfile = db.prepare('INSERT INTO user_profiles (uid, display_name, top_categories, total_events, updated_at) VALUES (?, ?, ?, ?, ?)');
for (const p of profiles) insertProfile.run(...p);

const insertTrackEvent = db.prepare('INSERT INTO track_events (event_id, uid, kind, payload, created_at) VALUES (?, ?, ?, ?, ?)');
for (let i = 0; i < 6; i += 1) {
  insertTrackEvent.run('seed_alice_' + i, 'u_alice', 'product_view', JSON.stringify({ uid: 'u_alice', category: i % 2 ? '运动' : '数码', tags: '摄影,耳机' }), daysAgo(1 + i, 9));
}

const getAd = db.prepare('SELECT * FROM ads WHERE id = ?');
const getCampaign = db.prepare('SELECT * FROM campaigns WHERE id = ?');
const insertRequest = db.prepare(`
  INSERT INTO ad_requests (request_id, site_member_id, slot_id, uid, ad_id, campaign_id, reason, landing_url, status,
    created_at, impressed_at, clicked_at, cost_micros, publisher_micros, platform_micros)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const insertLedger = db.prepare(`
  INSERT OR IGNORE INTO ledger (request_id, event_type, entry_type, member_id, amount_micros, created_at)
  VALUES (?, ?, ?, ?, ?, ?)
`);
const addSpend = db.prepare('UPDATE campaigns SET spent_micros = spent_micros + ? WHERE id = ?');

function seedRequest({ id, adId, siteMemberId, slotId, uid, createdAt, clicked = false, reason = '' }) {
  const ad = getAd.get(adId);
  const campaign = getCampaign.get(ad.campaign_id);
  const impressionAt = addMinutes(createdAt, 1);
  const clickAt = clicked ? addMinutes(createdAt, 3) : null;
  let cost = 0;
  let publisher = 0;
  let platform = 0;
  let status = 'impressed';
  if (ad.billing_mode === 'cpm') {
    cost = ad.bid_cents * 10;
    status = 'impressed';
  }
  if (clicked && ad.billing_mode === 'cpc') {
    cost = ad.bid_cents * 10000;
    status = 'clicked';
  } else if (clicked && ad.billing_mode === 'cpm') {
    status = 'clicked';
  }
  if (cost > 0) {
    publisher = Math.floor(cost * 7 / 10);
    platform = cost - publisher;
    addSpend.run(cost, campaign.id);
  }
  insertRequest.run(id, siteMemberId, slotId, uid, ad.id, campaign.id, reason || `你在商城浏览过「${ad.category}」相关商品`,
    ad.landing_url, status, createdAt, impressionAt, clickAt, cost, publisher, platform);
  if (cost > 0) {
    insertLedger.run(id, ad.billing_mode === 'cpc' ? 'click' : 'impression', 'advertiser_debit', ad.member_id, cost, ad.billing_mode === 'cpc' ? clickAt : impressionAt);
    insertLedger.run(id, ad.billing_mode === 'cpc' ? 'click' : 'impression', 'publisher_credit', siteMemberId, publisher, ad.billing_mode === 'cpc' ? clickAt : impressionAt);
    insertLedger.run(id, ad.billing_mode === 'cpc' ? 'click' : 'impression', 'platform_credit', null, platform, ad.billing_mode === 'cpc' ? clickAt : impressionAt);
  }
}

// [adId, slotId, uid, daysAgo, clicked]
const samplePlan = [
  [1, 1, 'u_alice', 6, false],
  [2, 3, 'u_alice', 6, true],
  [1, 2, 'u_alice', 5, true],
  [3, 3, 'u_alice', 5, false],
  [4, 4, 'u_bob', 4, false],
  [5, 2, 'u_bob', 4, true],
  [1, 1, 'u_alice', 3, false],
  [2, 3, 'u_alice', 3, true],
  [3, 2, 'u_alice', 3, false],
  [6, 4, 'u_alice', 2, true],
  [4, 5, 'u_bob', 2, false],
  [1, 1, 'u_alice', 1, true],
  [2, 3, 'u_alice', 1, false],
  [3, 4, 'u_alice', 1, false],
  [5, 2, 'u_bob', 0, true],
  [1, 1, 'u_alice', 0, false],
];
let n = 1;
for (const [adId, slotId, uid, ago, clicked] of samplePlan) {
  const siteMemberId = [1, 2, 3].includes(slotId) ? 5 : 6;
  seedRequest({
    id: 'seed_req_' + String(n).padStart(3, '0'),
    adId, siteMemberId, slotId, uid,
    createdAt: daysAgo(ago, 9 + (n % 8), (n * 7) % 60),
    clicked,
  });
  n += 1;
}

db.prepare("INSERT INTO audit_log (actor_id, action, detail, created_at) VALUES (1, 'seed', '演示数据初始化完成', ?)").run(iso(now));

db.exec("UPDATE ad_requests SET traffic='sample' WHERE baseline_ad_id IS NULL");
const counts = {
  members: db.prepare('SELECT COUNT(*) n FROM members').get().n,
  users: db.prepare('SELECT COUNT(*) n FROM users').get().n,
  campaigns: db.prepare('SELECT COUNT(*) n FROM campaigns').get().n,
  ads: db.prepare('SELECT COUNT(*) n FROM ads').get().n,
  slots: db.prepare('SELECT COUNT(*) n FROM slots').get().n,
  requests: db.prepare('SELECT COUNT(*) n FROM ad_requests').get().n,
  ledger: db.prepare('SELECT COUNT(*) n FROM ledger').get().n,
};
console.log('adplatform seeded', JSON.stringify(counts));