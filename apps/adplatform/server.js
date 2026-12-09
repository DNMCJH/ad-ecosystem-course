const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const ejs = require('ejs');
const db = require('./db');
const config = require('./config');
const auth = require('./lib/auth');
const { verifySignedRequest } = require('./lib/security');
const engine = require('./lib/engine');
const stats = require('./lib/stats');
const { traceAd } = require('./lib/trace');
const creativeImage = require('./lib/creative-image');
const fmt = require('./lib/format');
const { asyncHandler } = require('./lib/http');
const { isHttpUrl, isSafeImage } = require('./lib/validate');

require('./lib/talent-demo')(db, config);

const app = express();
app.disable('x-powered-by');
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.get('/assets/ads/:asset', (req, res, next) => {
  const image = creativeImage(req.path);
  if (image === req.path) return next();
  res.redirect(image);
});
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json({
  limit: '1mb',
  verify: (req, res, buf) => { req.rawBody = buf.toString('utf8'); },
}));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

app.use((req, res, next) => {
  req.user = auth.loadUser(req, db);
  res.locals.user = req.user;
  res.locals.fmt = fmt;
  res.locals.statusText = fmt.statusText;
  res.locals.currentPath = req.path;
  if (req.user && req.user.role === 'admin') {
    res.locals.reviewBadge = db.prepare("SELECT COUNT(*) n FROM ads WHERE status = 'pending'").get().n;
  }
  next();
});

const statusText = fmt.statusText;

function money(value) {
  return '¥' + (Number(value || 0) / 100).toFixed(2);
}

function yuanToCents(value) {
  const n = Number(String(value || '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

function centsToYuan(cents) {
  return (Number(cents || 0) / 100).toFixed(2);
}

function memberOf(user) {
  if (!user || !user.member_id) return null;
  return db.prepare('SELECT * FROM members WHERE id = ?').get(user.member_id) || null;
}

function audit(actorId, action, detail = '') {
  db.prepare('INSERT INTO audit_log (actor_id, action, detail, created_at) VALUES (?, ?, ?, ?)')
    .run(actorId, action, detail, new Date().toISOString());
}

function redirectWith(res, path, type, message) {
  const sep = path.includes('?') ? '&' : '?';
  res.redirect(path + sep + type + '=' + encodeURIComponent(message));
}

async function renderPage(req, res, view, data = {}) {
  const locals = {
    user: req.user,
    fmt,
    statusText,
    siteUrls: config,
    active: data.active || '',
    title: data.title || '潮汐广告平台',
    flash: {
      ok: req.query.ok || '',
      err: req.query.err || '',
    },
    ...data,
  };
  const body = await ejs.renderFile(path.join(__dirname, 'views', view + '.ejs'), locals, { async: true });
  res.render('layout', { ...locals, body });
}

function roleHome(role) {
  if (role === 'admin') return '/admin';
  if (role === 'publisher') return '/publisher';
  return '/advertiser';
}

function traceReturn(value) {
  const next = String(value || '');
  const allowed = /^\/admin\/(?:interests\/[a-z0-9_-]{1,100}|ad-traces(?:\/[0-9]{1,16})?)$/i;
  return allowed.test(next) ? next : '';
}

function apiAuth(req, res, type) {
  const result = verifySignedRequest(req, type);
  if (result.error) {
    res.status(result.status || 401).json({ ok: false, error: result.error });
    return null;
  }
  return result.member;
}

function absoluteUrl(value) {
  if (!value) return '';
  if (/^https?:\/\//i.test(value)) return value;
  return new URL(creativeImage(value), config.baseUrl).href;
}

// ---------- Public pages ----------
app.get('/health', (req, res) => res.json({ ok: true, app: 'adplatform', db: path.basename(config.dbFile) }));

app.get('/', (req, res) => {
  if (req.user) return res.redirect(roleHome(req.user.role));
  res.redirect('/login');
});

app.get('/login', (req, res) => {
  const next = traceReturn(req.query.next);
  if (req.user) return res.redirect(req.user.role === 'admin' && next ? next : roleHome(req.user.role));
  res.render('login', {
    next,
    shopUrl: config.shopUrl,
    showTalentDemoRole: Boolean(config.talentDemoUrl && config.talentPublisherPassword === config.demoPassword),
    title: '登录 · 潮汐广告平台',
    err: req.query.err || '',
    ok: req.query.ok || '',
    fmt,
  });
});

app.post('/login', (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const next = traceReturn(req.body.next);
  const loginPath = next ? '/login?next=' + encodeURIComponent(next) : '/login';
  const user = db.prepare('SELECT * FROM users WHERE username = ? AND status = ?').get(username, 'active');
  if (!user || !auth.verifyPassword(password, user.password_hash)) {
    return redirectWith(res, loginPath, 'err', '账号或密码不正确');
  }
  if (user.member_id) {
    const member = db.prepare('SELECT * FROM members WHERE id = ?').get(user.member_id);
    if (!member || member.status !== 'active') {
      return redirectWith(res, loginPath, 'err', '所属会员已被停用，请联系平台管理员');
    }
  }
  auth.setSession(res, user);
  res.redirect(user.role === 'admin' && next ? next : roleHome(user.role));
});

app.post('/logout', (req, res) => {
  auth.clearSession(res);
  res.redirect('/login');
});

// ---------- Signed APIs ----------
app.post('/api/track/view', (req, res) => {
  const member = apiAuth(req, res, 'advertiser');
  if (!member) return;
  if (member.id !== config.shopMemberId) return res.status(403).json({ ok: false, error: 'only the e-commerce member can report views' });
  try {
    const body = req.body || {};
    const result = engine.recordView(body);
    res.json({ ok: true, member: member.name, ...result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.get('/api/partner/ad-comparison', (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const member = apiAuth(req, res, 'advertiser');
  if (!member) return;
  if (member.id !== config.shopMemberId) {
    return res.status(403).json({ ok: false, error: 'comparison is available to the shop member only' });
  }
  const uid = req.query.uid;
  if (typeof uid !== 'string' || !/^[a-z0-9_-]{1,100}$/i.test(uid)) {
    return res.status(400).json({ ok: false, error: 'invalid viewer ID' });
  }
  const slotCodes = ['news_home_top', 'social_feed_1'];
  if (config.talentDemoUrl) slotCodes.push('talent_interview_demo');
  const slots = engine.compareAds(uid, slotCodes);
  for (const slot of slots) {
    for (const ad of [slot.ordinary, slot.personalized]) {
      if (ad) ad.image_url = absoluteUrl(ad.image_url);
    }
  }
  res.json({ ok: true, slots });
});

app.get('/api/ads/request', (req, res) => {
  const member = apiAuth(req, res, 'publisher');
  if (!member) return;
  const uid = String(req.query.uid || '').trim();
  const slotCode = String(req.query.slot || '').trim();
  if (!uid || !slotCode) return res.status(400).json({ ok: false, error: 'uid and slot required' });
  const slot = db.prepare('SELECT * FROM slots WHERE code = ? AND member_id = ? AND status = ?')
    .get(slotCode, member.id, 'active');
  if (!slot) return res.status(404).json({ ok: false, error: 'slot not found' });
  const exclude = String(req.query.exclude || '').split(',').map((s) => s.trim()).filter(Boolean);
  const result = engine.pickAd({ siteMemberId: member.id, slot, uid, exclude });
  if (!result) return res.json({ ok: true, ad: null, reason: '当前没有满足条件的广告', slot: { code: slot.code, name: slot.name } });
  result.ad.image_url = absoluteUrl(result.ad.image_url);
  res.json({
    ok: true,
    ...result,
    slot: { code: slot.code, name: slot.name, size: slot.size },
    impression_path: '/ad/impression/' + result.request_id,
    click_path: '/ad/click/' + result.request_id,
  });
});

app.post('/api/events/impression', (req, res) => {
  const member = apiAuth(req, res, 'publisher');
  if (!member) return;
  const result = engine.recordImpression(String(req.body?.request_id || ''), member.id);
  res.status(result.ok ? 200 : (result.status || 400)).json(result);
});

app.post('/api/events/click', (req, res) => {
  const member = apiAuth(req, res, 'publisher');
  if (!member) return;
  const result = engine.recordClick(String(req.body?.request_id || ''), member.id);
  res.status(result.ok ? 200 : (result.status || 400)).json(result);
});

app.post('/api/partner/ads', (req, res) => {
  const member = apiAuth(req, res, 'advertiser');
  if (!member) return;
  if (req.body.member_id && Number(req.body.member_id) !== member.id) {
    return res.status(403).json({ ok: false, error: 'member mismatch' });
  }
  const result = engine.createPartnerAd({ member, payload: req.body || {} });
  if (result.error) return res.status(400).json({ ok: false, error: result.error });
  res.status(201).json({ ok: true, ...result, status: 'pending' });
});

app.get('/api/partner/ads', (req, res) => {
  const member = apiAuth(req, res, 'advertiser');
  if (!member) return;
  if (req.query.member_id && Number(req.query.member_id) !== member.id) {
    return res.status(403).json({ ok: false, error: 'member mismatch' });
  }
  const rows = db.prepare(`
    SELECT a.id, a.headline, a.status, a.reject_reason, a.category, a.billing_mode, a.bid_cents,
      c.id AS campaign_id, c.name AS campaign_name, c.budget_cents, c.spent_micros, c.status AS campaign_status,
      a.created_at
    FROM ads a JOIN campaigns c ON c.id = a.campaign_id
    WHERE a.member_id = ? ORDER BY a.created_at DESC LIMIT 50
  `).all(member.id);
  res.json({ ok: true, ads: rows });
});

// ---------- Admin ----------
app.get('/admin', auth.requireRole('admin'), asyncHandler(async (req, res) => {
  await renderPage(req, res, 'admin/dashboard', {
    active: 'dashboard',
    title: '平台总览',
    summary: stats.adminSummary(),
  });
}));

app.get('/admin/ad-traces', auth.requireRole('admin'), asyncHandler(async (req, res) => {
  const query = String(req.query.q || '').trim().slice(0, 80);
  const rows = db.prepare(`
    SELECT a.id, a.headline, a.created_at, a.status, m.name AS advertiser_name
    FROM ads a JOIN members m ON m.id = a.member_id
    WHERE instr(a.headline, ?) > 0 OR ? = ''
    ORDER BY a.id DESC LIMIT 100
  `).all(query, query);
  await renderPage(req, res, 'admin/ad-traces', { active: 'traces', title: '广告链路', query, rows });
}));

app.get(['/admin/ad-traces/:id', '/advertiser/ads/:id/trace'], asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const role = req.path.startsWith('/admin/') ? 'admin' : 'advertiser';
  if (!req.user) {
    const next = traceReturn(req.path);
    return res.redirect(next ? '/login?next=' + encodeURIComponent(next) : '/login');
  }
  if (req.user.role !== role || (role === 'advertiser' && !req.user.member_id)) {
    return res.status(403).send('当前账号无权查看此页面。');
  }
  const id = Number(req.params.id);
  const trace = Number.isSafeInteger(id) && id > 0 ? traceAd(id, role === 'admin' ? null : req.user.member_id) : null;
  if (!trace) return res.status(404).send('没有找到这条广告。');
  await renderPage(req, res, 'trace', { trace, active: role === 'admin' ? 'traces' : 'ads', title: '广告链路' });
}));

app.get('/admin/review', auth.requireRole('admin'), asyncHandler(async (req, res) => {
  await renderPage(req, res, 'admin/review', {
    active: 'review',
    title: '广告审核',
    queue: stats.reviewQueue(),
  });
}));

app.post('/admin/review/:id', auth.requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const action = String(req.body.action || '');
  const ad = db.prepare('SELECT a.*, c.status AS campaign_status, m.status AS member_status FROM ads a JOIN campaigns c ON c.id = a.campaign_id JOIN members m ON m.id = a.member_id WHERE a.id = ?').get(id);
  if (!ad || ad.status !== 'pending') return redirectWith(res, '/admin/review', 'err', '广告不存在或已处理');
  if (action === 'approve') {
    if (ad.member_status !== 'active') return redirectWith(res, '/admin/review', 'err', '广告主会员未激活');
    db.prepare("UPDATE ads SET status = 'approved', reject_reason = '', reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?")
      .run(req.user.id, new Date().toISOString(), new Date().toISOString(), id);
    db.prepare("UPDATE campaigns SET status = 'active' WHERE id = ? AND status = 'draft'").run(ad.campaign_id);
    audit(req.user.id, 'approve_ad', 'ad=' + id);
    return redirectWith(res, '/admin/review', 'ok', '广告已通过审核');
  }
  if (action === 'reject') {
    const reason = String(req.body.reason || '').trim() || '素材不符合平台规范';
    db.prepare("UPDATE ads SET status = 'rejected', reject_reason = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?")
      .run(reason, req.user.id, new Date().toISOString(), new Date().toISOString(), id);
    audit(req.user.id, 'reject_ad', 'ad=' + id + ' reason=' + reason);
    return redirectWith(res, '/admin/review', 'ok', '广告已驳回');
  }
  redirectWith(res, '/admin/review', 'err', '未知操作');
});

app.get('/admin/members', auth.requireRole('admin'), asyncHandler(async (req, res) => {
  await renderPage(req, res, 'admin/members', {
    active: 'members',
    title: '会员管理',
    members: stats.listMembers(),
  });
}));

app.post('/admin/members', auth.requireRole('admin'), (req, res) => {
  const type = req.body.type === 'publisher' ? 'publisher' : 'advertiser';
  const name = String(req.body.name || '').trim();
  const contact = String(req.body.contact || '').trim();
  const siteUrl = String(req.body.site_url || '').trim();
  if (siteUrl && !isHttpUrl(siteUrl)) return redirectWith(res, '/admin/members', 'err', '站点地址必须是 http(s) URL');
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '').trim();
  if (!name) return redirectWith(res, '/admin/members', 'err', '会员名称不能为空');
  const key = (type === 'publisher' ? 'site_' : 'partner_') + crypto.randomBytes(8).toString('hex');
  const secret = crypto.randomBytes(24).toString('hex');
  try {
    db.exec('BEGIN IMMEDIATE');
    const result = db.prepare(`
      INSERT INTO members (type, name, contact, status, site_url, site_key, site_secret, created_at)
      VALUES (?, ?, ?, 'active', ?, ?, ?, ?)
    `).run(type, name, contact, siteUrl, key, secret, new Date().toISOString());
    const memberId = Number(result.lastInsertRowid);
    if (username) {
      if (!password) throw new Error('创建账号需要初始密码');
      db.prepare(`
        INSERT INTO users (member_id, username, password_hash, display_name, role, status, created_at)
        VALUES (?, ?, ?, ?, ?, 'active', ?)
      `).run(memberId, username, auth.hashPassword(password), name + ' · 账号', type === 'publisher' ? 'publisher' : 'advertiser', new Date().toISOString());
    }
    db.exec('COMMIT');
    audit(req.user.id, 'create_member', 'member=' + memberId + ' type=' + type);
    redirectWith(res, '/admin/members/' + memberId, 'ok', '会员已创建，密钥仅在本页展示');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    redirectWith(res, '/admin/members', 'err', err.message.includes('UNIQUE') ? '账号已存在' : err.message);
  }
});

app.get('/admin/members/:id', auth.requireRole('admin'), asyncHandler(async (req, res) => {
  const member = db.prepare('SELECT * FROM members WHERE id = ?').get(Number(req.params.id));
  if (!member) return res.status(404).render('error', { title: '会员不存在', message: '该会员不存在', user: req.user, fmt });
  const users = db.prepare('SELECT * FROM users WHERE member_id = ?').all(member.id);
  const adCount = db.prepare('SELECT COUNT(*) n FROM ads WHERE member_id = ?').get(member.id).n;
  await renderPage(req, res, 'admin/member-detail', {
    active: 'members', title: '会员详情', member, users, adCount,
  });
}));

app.post('/admin/members/:id/status', auth.requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const status = ['active', 'pending', 'suspended'].includes(req.body.status) ? req.body.status : 'active';
  db.prepare('UPDATE members SET status = ? WHERE id = ?').run(status, id);
  audit(req.user.id, 'member_status', 'member=' + id + ' status=' + status);
  redirectWith(res, '/admin/members', 'ok', '会员状态已更新');
});

app.get('/admin/interests', auth.requireRole('admin'), asyncHandler(async (req, res) => {
  await renderPage(req, res, 'admin/interests', {
    active: 'interests', title: '用户兴趣档案', search: req.query.q || '',
    profiles: stats.interestProfiles(String(req.query.q || '')),
  });
}));

app.get('/admin/interests/:uid', auth.requireRole('admin'), asyncHandler(async (req, res) => {
  const uid = String(req.params.uid);
  const profile = engine.getProfile(uid);
  await renderPage(req, res, 'admin/interest-detail', {
    active: 'interests', title: '兴趣档案', uid, ...profile,
    deliveries: stats.profileDeliveries(uid),
  });
}));

app.post('/admin/interests/:uid/adjust', auth.requireRole('admin'), (req, res) => {
  const uid = String(req.params.uid);
  let key = String(req.body.key || '').trim();
  const amount = Number(req.body.amount || 0);
  if (!key || !Number.isFinite(amount) || amount === 0) return redirectWith(res, '/admin/interests/' + encodeURIComponent(uid), 'err', '请填写兴趣项和增减值');
  if (!key.startsWith('tag:')) key = key.replace(/^tag:/, '');
  const existing = db.prepare('SELECT * FROM user_interest WHERE uid = ? AND category = ?').get(uid, key);
  const next = Math.max(0, (existing ? existing.weight : 0) + amount);
  if (next === 0) db.prepare('DELETE FROM user_interest WHERE uid = ? AND category = ?').run(uid, key);
  else db.prepare(`
    INSERT INTO user_interest (uid, category, weight, last_seen) VALUES (?, ?, ?, ?)
    ON CONFLICT(uid, category) DO UPDATE SET weight = excluded.weight, last_seen = excluded.last_seen
  `).run(uid, key, next, new Date().toISOString());
  engine.refreshProfile(uid, req.body.display_name || uid);
  audit(req.user.id, 'adjust_interest', uid + ' ' + key + ' ' + amount);
  redirectWith(res, '/admin/interests/' + encodeURIComponent(uid), 'ok', '兴趣权重已更新');
});

app.post('/admin/interests/:uid/clear', auth.requireRole('admin'), (req, res) => {
  const uid = String(req.params.uid);
  db.prepare('DELETE FROM user_interest WHERE uid = ?').run(uid);
  db.prepare('DELETE FROM user_profiles WHERE uid = ?').run(uid);
  audit(req.user.id, 'clear_interest', uid);
  redirectWith(res, '/admin/interests', 'ok', '兴趣档案已清空');
});

app.get('/admin/campaigns', auth.requireRole('admin'), asyncHandler(async (req, res) => {
  await renderPage(req, res, 'admin/campaigns', {
    active: 'campaigns', title: '全部投放', campaigns: stats.allCampaigns(),
  });
}));

app.post('/admin/campaigns/:id/status', auth.requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const status = ['active', 'paused', 'ended'].includes(req.body.status) ? req.body.status : 'paused';
  db.prepare('UPDATE campaigns SET status = ? WHERE id = ?').run(status, id);
  audit(req.user.id, 'campaign_status', 'campaign=' + id + ' status=' + status);
  redirectWith(res, '/admin/campaigns', 'ok', '投放状态已更新');
});

app.get('/admin/ledger', auth.requireRole('admin'), asyncHandler(async (req, res) => {
  const rows = stats.ledgerRows();
  await renderPage(req, res, 'admin/ledger', { active: 'ledger', title: '结算流水', rows });
}));

// ---------- Advertiser ----------
app.get('/advertiser', auth.requireRole('advertiser'), asyncHandler(async (req, res) => {
  const member = memberOf(req.user);
  const summary = stats.advertiserSummary(member.id);
  await renderPage(req, res, 'advertiser/dashboard', {
    active: 'dashboard', title: '投放总览', member, ...summary,
  });
}));

app.get('/advertiser/campaigns', auth.requireRole('advertiser'), asyncHandler(async (req, res) => {
  const member = memberOf(req.user);
  const summary = stats.advertiserSummary(member.id);
  await renderPage(req, res, 'advertiser/campaigns', {
    active: 'campaigns', title: '广告计划', member, campaigns: summary.campaigns,
  });
}));

app.post('/advertiser/campaigns', auth.requireRole('advertiser'), (req, res) => {
  const member = memberOf(req.user);
  const name = String(req.body.name || '').trim();
  const budget = yuanToCents(req.body.budget_yuan);
  if (!name || budget <= 0) return redirectWith(res, '/advertiser/campaigns', 'err', '请填写计划名称和预算');
  db.prepare(`
    INSERT INTO campaigns (member_id, name, budget_cents, spent_micros, status, start_at, end_at, created_at)
    VALUES (?, ?, ?, 0, 'active', ?, ?, ?)
  `).run(member.id, name, budget, req.body.start_at || new Date().toISOString(), req.body.end_at || null, new Date().toISOString());
  audit(req.user.id, 'create_campaign', 'member=' + member.id + ' name=' + name);
  redirectWith(res, '/advertiser/campaigns', 'ok', '广告计划已创建');
});

app.post('/advertiser/campaigns/:id/status', auth.requireRole('advertiser'), (req, res) => {
  const member = memberOf(req.user);
  const id = Number(req.params.id);
  const campaign = db.prepare('SELECT * FROM campaigns WHERE id = ? AND member_id = ?').get(id, member.id);
  if (!campaign) return redirectWith(res, '/advertiser/campaigns', 'err', '计划不存在');
  const status = req.body.status === 'active' ? 'active' : 'paused';
  db.prepare('UPDATE campaigns SET status = ? WHERE id = ?').run(status, id);
  redirectWith(res, '/advertiser/campaigns', 'ok', '计划状态已更新');
});

app.get('/advertiser/ads', auth.requireRole('advertiser'), asyncHandler(async (req, res) => {
  const member = memberOf(req.user);
  const summary = stats.advertiserSummary(member.id);
  await renderPage(req, res, 'advertiser/ads', {
    active: 'ads', title: '广告素材', member, ads: summary.ads, campaigns: summary.campaigns,
  });
}));

app.get('/advertiser/ads/new', auth.requireRole('advertiser'), asyncHandler(async (req, res) => {
  const member = memberOf(req.user);
  const campaigns = db.prepare("SELECT * FROM campaigns WHERE member_id = ? AND status <> 'ended' ORDER BY id DESC").all(member.id);
  await renderPage(req, res, 'advertiser/ad-new', {
    active: 'ads', title: '新建广告', member, campaigns, presetCampaign: req.query.campaign || '',
  });
}));

app.post('/advertiser/ads', auth.requireRole('advertiser'), (req, res) => {
  const member = memberOf(req.user);
  const campaignId = Number(req.body.campaign_id);
  const campaign = db.prepare('SELECT * FROM campaigns WHERE id = ? AND member_id = ?').get(campaignId, member.id);
  if (!campaign) return redirectWith(res, '/advertiser/ads/new', 'err', '请选择自己的广告计划');
  const headline = String(req.body.headline || '').trim();
  const landingUrl = String(req.body.landing_url || '').trim();
  const category = String(req.body.category || '').trim();
  const billing = req.body.billing_mode === 'cpc' ? 'cpc' : 'cpm';
  const bid = yuanToCents(req.body.bid_yuan);
  const imageUrl = String(req.body.image_url || '/assets/ads/placeholder.svg');
  if (!headline || !landingUrl || !category || bid <= 0) return redirectWith(res, '/advertiser/ads/new', 'err', '请完整填写标题、落地页、类目和出价');
  if (!isHttpUrl(landingUrl)) return redirectWith(res, '/advertiser/ads/new', 'err', '落地页必须是 http(s) URL');
  if (!isSafeImage(imageUrl)) return redirectWith(res, '/advertiser/ads/new', 'err', '图片必须是相对路径或 http(s) URL');
  const at = new Date().toISOString();
  const ad = db.prepare(`
    INSERT INTO ads (campaign_id, member_id, headline, description, image_url, landing_url, category, tags,
      billing_mode, bid_cents, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `).run(campaignId, member.id, headline, String(req.body.description || ''), imageUrl,
    landingUrl, category, String(req.body.tags || ''), billing, bid, at, at);
  audit(req.user.id, 'create_ad', 'ad=' + Number(ad.lastInsertRowid));
  redirectWith(res, '/advertiser/ads', 'ok', '广告已提交审核');
});

// ---------- Publisher ----------
app.get('/publisher', auth.requireRole('publisher'), asyncHandler(async (req, res) => {
  const member = memberOf(req.user);
  const summary = stats.publisherSummary(member.id);
  await renderPage(req, res, 'publisher/dashboard', {
    active: 'dashboard', title: '媒体收益', member, ...summary,
  });
}));

app.get('/publisher/slots', auth.requireRole('publisher'), asyncHandler(async (req, res) => {
  const member = memberOf(req.user);
  const summary = stats.publisherSummary(member.id);
  await renderPage(req, res, 'publisher/slots', {
    active: 'slots', title: '广告位管理', member, slots: summary.slots,
  });
}));

app.post('/publisher/slots/:id/status', auth.requireRole('publisher'), (req, res) => {
  const member = memberOf(req.user);
  const slot = db.prepare('SELECT * FROM slots WHERE id = ? AND member_id = ?').get(Number(req.params.id), member.id);
  if (!slot) return redirectWith(res, '/publisher/slots', 'err', '广告位不存在');
  const status = req.body.status === 'active' ? 'active' : 'inactive';
  db.prepare('UPDATE slots SET status = ? WHERE id = ?').run(status, slot.id);
  redirectWith(res, '/publisher/slots', 'ok', '广告位状态已更新');
});

app.post('/publisher/slots/:id/floor', auth.requireRole('publisher'), (req, res) => {
  const member = memberOf(req.user);
  const slot = db.prepare('SELECT * FROM slots WHERE id = ? AND member_id = ?').get(Number(req.params.id), member.id);
  if (!slot) return redirectWith(res, '/publisher/slots', 'err', '广告位不存在');
  const floor = yuanToCents(req.body.floor_yuan);
  db.prepare('UPDATE slots SET floor_cents = ? WHERE id = ?').run(floor, slot.id);
  redirectWith(res, '/publisher/slots', 'ok', '底价已更新');
});

app.get('/publisher/revenue', auth.requireRole('publisher'), asyncHandler(async (req, res) => {
  const member = memberOf(req.user);
  const summary = stats.publisherSummary(member.id);
  await renderPage(req, res, 'publisher/revenue', {
    active: 'revenue', title: '收益流水', member, ...summary,
  });
}));

// ---------- Errors ----------
app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ ok: false, error: 'not found' });
  res.status(404).render('error', { title: '页面不存在', message: '没有找到这个页面', user: req.user, fmt });
});

app.use((err, req, res, next) => {
  console.error(err);
  if (req.path.startsWith('/api/')) return res.status(500).json({ ok: false, error: 'internal error' });
  res.status(500).render('error', { title: '服务异常', message: err.message || '服务器内部错误', user: req.user, fmt });
});

app.listen(config.port, config.host, () => {
  console.log(`[adplatform] http://127.0.0.1:${config.port}`);
});