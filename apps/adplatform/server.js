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
const { isHttpUrl, isSafeImage, campaignWindow } = require('./lib/validate');

require('./lib/talent-demo')(db, config);

const app = express();
const site = require('../../shared/site');
const showIntegrationKeys = !process.env.COURSE_SITE && process.env.NODE_ENV !== 'production';
const renderView = site.configureSite(app, __dirname, ejs);
app.get('/assets/ads/:asset', (req, res, next) => {
  const image = creativeImage(req.path);
  if (image === req.path) return next();
  res.redirect(image);
});
app.use('/campaigns/responsive', express.static(path.join(__dirname, '../../shared/campaigns'), {maxAge:'1d', index:false, redirect:false}));
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders(res, file) {
    if (/\.(webp|svg)$/i.test(file)) res.setHeader('Cache-Control', 'public, max-age=86400');
  },
}));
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
  const text = String(value ?? '').trim();
  if (!/^(?:\d{1,8}(?:\.\d{0,2})?|\.\d{1,2})$/.test(text)) return 0;
  return Math.round(Number(text) * 100);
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
    showIntegrationKeys,
    user: req.user,
    fmt,
    reportChannel:['test','simulation','sample'].includes(req.query.traffic)?req.query.traffic:'live',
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
  return renderView(res, view, locals);
}

function roleHome(role) {
  if (role === 'admin') return '/admin';
  if (role === 'publisher') return '/publisher';
  return '/advertiser';
}

function traceReturn(value) {
  const next = String(value || '');
  const allowed = /^\/admin\/(?:interests\/[a-z0-9_-]{1,100}|ad-traces(?:\/[0-9]{1,16})?)$/i;
  const reports = /^\/admin\?traffic=(live|simulation|test|sample)&days=(7|30)$/;
  return allowed.test(next) || reports.test(next) || /^\/admin\/outcomes\?traffic=(live|simulation|test|sample)$/.test(next) ? next : '';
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
  return site.siteUrl(config.baseUrl, creativeImage(value));
}

function prepareCreative(ad) {
  const spread = creativeImage.spread(ad);
  if (spread) ad.campaign_image_url = absoluteUrl(spread);
  ad.image_url = absoluteUrl(ad.image_url);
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
const participation=require('./lib/participation');
participation.install(app,apiAuth,config);
require('./lib/conversions')({app,db,config,apiAuth,auth,renderPage,asyncHandler,
  micId:config.talentDemoUrl ? Number(process.env.COURSE_MIC_ID||9) : null,
  allowedAt:participation.allowedAt});
app.post('/api/track/view', (req, res) => {
  const member = apiAuth(req, res, 'advertiser');
  if (!member) return;
  if (member.id !== config.shopMemberId) return res.status(403).json({ ok: false, error: 'only the e-commerce member can report views' });
  try {
    const body = req.body || {};
    if(typeof body.uid!=='string'||!participation.allowedAt(body.uid,body.occurred_at)) {
      return res.status(403).json({ok:false,error:'View not authorized'});
    }
    const result = engine.recordView(body);
    res.json({ ok: true, member: member.name, ...result });
  } catch (err) {
    if (err instanceof RangeError) return res.status(400).json({ok:false,error:err.message});
    console.error('[track/view] failed to persist event',err.code);
    res.status(503).json({ok:false,error:'view storage unavailable'});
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
  sendPreview(res,codes=>engine.comparison(uid,codes,undefined,participation.allowedAt(uid)));
});

app.post('/api/partner/replay', (req,res) => {
  res.set('Cache-Control','private, no-store');
  const member=apiAuth(req,res,'advertiser');
  if (!member) return;
  if (member.id!==config.shopMemberId) return res.sendStatus(403);
  try {
    sendPreview(res,codes=>engine.replay(req.body,codes));
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    res.status(400).json({ok:false,error:'Invalid replay'});
  }
});

function sendPreview(res,select) {
  const slotCodes = ['news_home_top', 'social_feed_1'];
  if (config.talentDemoUrl) slotCodes.push('talent_interview_demo');
  const {slots,preference} = select(slotCodes);
  for (const slot of slots) {
    for (const ad of [slot.ordinary, slot.personalized]) {
      if (ad) prepareCreative(ad);
    }
  }
  res.json({ ok: true, slots, preference });
}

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
  const topic=['运动','跑步','摄影','露营','咖啡','数码','家居','户外','阅读','旅行'].includes(req.query.topic) ? req.query.topic : '';
  const result = engine.pickAd({ siteMemberId: member.id, slot, uid, exclude, topic,
    personalized:participation.allowedAt(uid) },undefined,participation.source(uid));
  if (!result) return res.json({ ok: true, ad: null, reason: '当前没有满足条件的广告', slot: { code: slot.code, name: slot.name } });
  prepareCreative(result.ad);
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
    summary: stats.adminSummary(['test','sample','simulation'].includes(req.query.traffic)?req.query.traffic:'live',
      req.query.days === '30' ? 30 : 7),
  });
}));

app.get('/admin/ad-traces', auth.requireRole('admin'), asyncHandler(async (req, res) => {
  const query = String(req.query.q || '').trim().slice(0, 80);
  const category = String(req.query.category || '').slice(0,60);
  const brand = String(req.query.brand || '').slice(0,100);
  const traffic = ['test','sample','simulation'].includes(req.query.traffic)?req.query.traffic:'live';
  const sort = req.query.sort==='id' ? 'id' : 'volume';
  const categories = db.prepare('SELECT DISTINCT category FROM ads ORDER BY category').all();
  const brands = db.prepare("SELECT DISTINCT name FROM members WHERE type='advertiser' ORDER BY name").all();
  const all = db.prepare(`
    SELECT a.id,a.headline,a.status,a.image_url,a.category,a.billing_mode,a.bid_cents,
      m.name AS advertiser_name,COUNT(r.request_id) AS requests,COUNT(r.impressed_at) AS impressions,
      COUNT(r.clicked_at) AS clicks,COALESCE(SUM(r.cost_micros),0) AS spend
    FROM ads a JOIN members m ON m.id=a.member_id
    LEFT JOIN ad_requests r ON r.ad_id=a.id AND r.traffic=?
    WHERE (instr(a.headline,?)>0 OR instr(a.description,?)>0 OR instr(a.tags,?)>0 OR CAST(a.id AS TEXT)=?)
      AND (?='' OR a.category=?) AND (?='' OR m.name=?)
    GROUP BY a.id ORDER BY CASE WHEN ?='volume' THEN COUNT(r.request_id) ELSE 0 END DESC,a.id DESC
  `).all(traffic,query,query,query,query,category,category,brand,brand,sort);
  const pageSize = 12;
  const pages = Math.max(1, Math.ceil(all.length/pageSize));
  const page = Math.min(pages, Math.max(1,parseInt(req.query.page,10)||1));
  const rows = all.slice((page-1)*pageSize,page*pageSize);
  rows.forEach(prepareCreative);
  await renderPage(req, res, 'admin/ad-traces', {
    active:'traces', title:'广告素材库', query, category, brand, traffic, sort, categories, brands, rows,
    page, pages, total:all.length,
  });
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
  const trace = Number.isSafeInteger(id) && id > 0 ? traceAd(id, role === 'admin' ? null : req.user.member_id, ['sample','simulation','test'].includes(req.query.traffic)?req.query.traffic:'live') : null;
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
    redirectWith(res, '/admin/members/' + memberId, 'ok', showIntegrationKeys ? '会员已创建，密钥仅在本页展示' : '会员已创建');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    redirectWith(res, '/admin/members', 'err', err.message.includes('UNIQUE') ? '账号已存在' : err.message);
  }
});

app.get('/admin/members/:id', auth.requireRole('admin'), asyncHandler(async (req, res) => {
  const member = db.prepare('SELECT * FROM members WHERE id = ?').get(Number(req.params.id));
  if (!member) return res.status(404).render('error', { title: '会员不存在', message: '该会员不存在', user: req.user, fmt });
  const users = db.prepare('SELECT * FROM users WHERE member_id = ?').all(member.id);
  if (!showIntegrationKeys) { delete member.site_secret; delete member.site_key; }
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
  const search = String(req.query.q || '').slice(0,100);
  const all = stats.interestProfiles(search);
  const pages = Math.max(1,Math.ceil(all.length/40));
  const page = Math.max(1,Math.min(pages,parseInt(req.query.page,10)||1));
  await renderPage(req, res, 'admin/interests', {
    active: 'interests', title: '用户兴趣档案', search, pages, page, total:all.length,
    profiles: all.slice((page-1)*40,page*40),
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
  const key = String(req.body.key || '').trim();
  const amount = Number(req.body.amount);
  try {
    engine.adjustInterest(uid,key,amount,req.body.display_name || uid);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return redirectWith(res, '/admin/interests/' + encodeURIComponent(uid), 'err', error.message);
  }
  audit(req.user.id, 'adjust_interest', uid + ' ' + key + ' ' + amount);
  redirectWith(res, '/admin/interests/' + encodeURIComponent(uid), 'ok', '兴趣权重已更新');
});

app.post('/admin/interests/:uid/clear', auth.requireRole('admin'), (req, res) => {
  const uid = String(req.params.uid);
  engine.clearProfile(uid);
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
  const request = String(req.query.request || '').trim().slice(0, 64);
  const traffic = ['simulation','live','test','sample'].includes(req.query.traffic) ? req.query.traffic : (request||req.query.traffic===''?'':'live');
  const rows = stats.ledgerRows(30, request, traffic);
  await renderPage(req, res, 'admin/ledger', { active: 'ledger', title: '结算流水', rows, request, traffic });
}));

// ---------- Advertiser ----------
app.get('/advertiser', auth.requireRole('advertiser'), asyncHandler(async (req, res) => {
  const member = memberOf(req.user);
  const summary = stats.advertiserSummary(member.id,req.query.traffic);
  await renderPage(req, res, 'advertiser/dashboard', {
    active: 'dashboard', title: '投放总览', member, ...summary,
  });
}));

app.get('/advertiser/campaigns', auth.requireRole('advertiser'), asyncHandler(async (req, res) => {
  const member = memberOf(req.user);
  const summary = stats.advertiserSummary(member.id,req.query.traffic);
  await renderPage(req, res, 'advertiser/campaigns', {
    active: 'campaigns', title: '广告计划', member, campaigns: summary.campaigns,
  });
}));

app.post('/advertiser/campaigns', auth.requireRole('advertiser'), (req, res) => {
  const member = memberOf(req.user);
  const name = String(req.body.name || '').trim();
  const budget = yuanToCents(req.body.budget_yuan);
  const daily = yuanToCents(req.body.daily_yuan);
  if (req.body.daily_yuan && (!daily || daily > budget)) {
    return redirectWith(res, '/advertiser/campaigns', 'err', '日预算应大于零且不能超过总预算');
  }
  if (!name || budget < 100 || budget > 1000000000) return redirectWith(res, '/advertiser/campaigns', 'err', '请填写计划名称和有效预算，最低 1 元');
  const window = campaignWindow(req.body.start_at, req.body.end_at);
  if (!window) return redirectWith(res, '/advertiser/campaigns', 'err', '请检查投放时间，结束时间必须晚于开始时间');
  db.prepare(`
    INSERT INTO campaigns (member_id, name, budget_cents, daily_budget_cents, spent_micros, status, start_at, end_at, created_at)
    VALUES (?, ?, ?, ?, 0, 'active', ?, ?, ?)
  `).run(member.id, name, budget, daily, window.from, window.to, new Date().toISOString());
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
  const summary = stats.advertiserSummary(member.id,req.query.traffic);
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
  if (campaign.daily_budget_cents && bid * (billing==='cpm'?10:10000) > campaign.daily_budget_cents * 10000) {
    return redirectWith(res,'/advertiser/ads/new','err','单次费用不能高于计划日预算');
  }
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
  const summary = stats.publisherSummary(member.id,req.query.traffic);
  await renderPage(req, res, 'publisher/dashboard', {
    active: 'dashboard', title: '媒体收益', member, ...summary,
  });
}));

app.get('/publisher/slots', auth.requireRole('publisher'), asyncHandler(async (req, res) => {
  const member = memberOf(req.user);
  const summary = stats.publisherSummary(member.id,req.query.traffic);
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
  if (!floor && !/^0(?:\.0{1,2})?$/.test(req.body.floor_yuan)) {
    return redirectWith(res, '/publisher/slots', 'err', '请输入有效底价，最多保留两位小数');
  }
  db.prepare('UPDATE slots SET floor_cents = ? WHERE id = ?').run(floor, slot.id);
  redirectWith(res, '/publisher/slots', 'ok', '底价已更新');
});

app.get('/publisher/revenue', auth.requireRole('publisher'), asyncHandler(async (req, res) => {
  const member = memberOf(req.user);
  const summary = stats.publisherSummary(member.id,req.query.traffic);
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
  res.status(500).render('error', { title: '服务异常', message: site.errorMessage(err), user: req.user, fmt });
});

module.exports = app.listen(config.port, config.host, () => {
  console.log(`[adplatform] http://127.0.0.1:${config.port}`);
});