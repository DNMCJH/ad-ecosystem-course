const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const ejs = require('ejs');
const db = require('./db');
const config = require('./config');
const auth = require('./lib/auth');
const platform = require('./lib/platform');
const productImage = require('./lib/product-image');
const talentDemo = require('./lib/talent-demo')(db, config);

const app = express();
const site = require('../../shared/site');
const renderView = site.configureSite(app, __dirname, ejs);
app.get('/img/products/:asset', (req, res, next) => {
  const image = productImage(req.path);
  if (image === req.path) return next();
  res.redirect(image);
});
app.use('/campaigns/responsive', express.static(path.join(__dirname, '../../shared/campaigns'), {maxAge:'1d', index:false, redirect:false}));
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders(res, file) {
    if (/\.(webp|svg)$/i.test(file)) res.setHeader('Cache-Control', 'public, max-age=86400');
  },
}));
app.use(express.urlencoded({ extended: false }));
app.use(express.json());

app.use((req, res, next) => {
  req.user = auth.loadUser(req, db);
  req.viewer = auth.ensureViewer(req, res, db);
  res.locals.user = req.user;
  res.locals.viewer = req.viewer;
  res.locals.currentPath = req.path;
  res.locals.flash = { ok: req.query.ok || '', err: req.query.err || '' };
  res.locals.money = (cents) => '¥' + (Number(cents || 0) / 100).toFixed(2);
  res.locals.moneyNoDecimals = (cents) => '¥' + (Number(cents || 0) / 100).toFixed(0);
  res.locals.formatDate = (value) => {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value || '');
    return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  };
  res.locals.categories = db.prepare('SELECT * FROM categories ORDER BY id').all();
  next();
});

function redirectWith(res, path, type, message) {
  const sep = path.includes('?') ? '&' : '?';
  res.redirect(path + sep + type + '=' + encodeURIComponent(message));
}

async function renderPage(req, res, view, data = {}) {
  const locals = {
    title: '星海商城',
    personalized:req.personalized,traffic:req.traffic,commerceAvailable:res.locals.commerceAvailable,
    cartCount:res.locals.cartCount,
    siteUrls: config,
    productImage,
    active: '',
    user: req.user,
    viewer: req.viewer,
    flash: res.locals.flash,
    money: res.locals.money,
    moneyNoDecimals: res.locals.moneyNoDecimals,
    formatDate: res.locals.formatDate,
    categories: res.locals.categories,
    talentDemo,
    ...data,
  };
  return renderView(res, view, locals);
}

function yuanToCents(value) {
  const text = String(value ?? '').trim();
  if (!/^(?:\d{1,8}(?:\.\d{0,2})?|\.\d{1,2})$/.test(text)) return 0;
  return Math.round(Number(text) * 100);
}

const {isAllowed,revokedAt}=require('./lib/privacy')({app,db,platform,auth,renderPage,config});
require('./lib/commerce')({app,db,platform,renderPage,config,talentDemo,isAllowed,revokedAt});
const viewQueue=require('./lib/view-queue').createQueue(db,view=>
  isAllowed(view.viewer.uid) ? platform.trackView(view) : {ok:false,status:403,error:'未授权'});
const search=require('./lib/search');

function findProduct(id) {
  return db.prepare('SELECT * FROM products WHERE id = ?').get(Number(id));
}

// ---------- Pages ----------
app.get('/health', (req, res) => res.json({ ok: true, app: 'shop', db: path.basename(config.dbFile) }));

app.get('/', (req, res, next) => {
  Promise.resolve().then(async () => {
    const products = db.prepare('SELECT * FROM products ORDER BY id').all();
    const history = !req.personalized ? [] : db.prepare(`
      SELECT p.*, MAX(b.created_at) AS viewed_at, COUNT(*) AS views
      FROM browse_events b JOIN products p ON p.id = b.product_id
      WHERE b.uid = ? GROUP BY p.id ORDER BY viewed_at DESC LIMIT 4
    `).all(req.viewer.uid);
    await renderPage(req, res, 'home', {
      title: '星海商城 · 数码、运动与生活选物',
      active: 'home',
      products,
      history,
    });
  }).catch(next);
});

app.get('/demo/replay', async (req,res,next) => {
  res.set('Cache-Control','private, no-store');
  try {
    const products=db.prepare('SELECT id,name,category,tags,image FROM products ORDER BY category,id').all();
    const scenario=require('./lib/replay').parseReplay(req.query,products);
    if (!scenario) return res.status(400).send('模拟记录无效，请返回投放对照重新开始。');
    const response=await platform.replay(scenario);
    if (!response.ok) res.status(503);
    await renderPage(req,res,'replay',{
      active:'demo', title:'偏好回放 · 星海商城', products, ...scenario,
      result:response.ok ? response.data : null,
    });
  } catch (error) { next(error); }
});

app.get('/demo', async (req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const sampleIds = [1, 2, 4, 8];
    if (talentDemo) sampleIds.push(talentDemo.productId);
    const products = db.prepare('SELECT * FROM products WHERE id IN (?, ?, ?, ?, ?) ORDER BY id')
      .all(sampleIds[0], sampleIds[1], sampleIds[2], sampleIds[3], sampleIds[4] ?? null);
    const directory = db.prepare('SELECT id, name, category FROM products ORDER BY category,id').all();
    const views = !req.personalized ? [] : db.prepare(`
      SELECT p.name, b.product_id, b.synced, b.created_at
      FROM browse_events b JOIN products p ON p.id = b.product_id
      WHERE b.uid = ? ORDER BY b.created_at DESC, b.rowid DESC LIMIT 4
    `).all(req.viewer.uid);
    const comparison = await platform.compareAds(req.personalized ? req.viewer.uid : 'private_preview');
    const tracePath = '/admin/interests/' + encodeURIComponent(req.viewer.uid);
    await renderPage(req, res, 'demo', {
      comparison: comparison.ok ? comparison.data.slots : null,
      preference: comparison.ok ? comparison.data.preference : null,
      title: '投放对照 · 星海商城', active: 'demo', replayAvailable:true, products, views, directory,
      traceUrl: config.platformUrl + '/login?next=' + encodeURIComponent(tracePath),
    });
  } catch (err) { next(err); }
});

app.get('/demo/product', (req,res) => {
  const id = Number(req.query.id);
  if (!Number.isSafeInteger(id) || !findProduct(id)) return redirectWith(res,'/demo','err','请选择在售商品');
  res.redirect('/product/' + id + '?from=demo');
});

app.get('/product/:id', (req, res, next) => {
  Promise.resolve().then(async () => {
    const productId = req.params.id === 'xinghai-m1'
      ? talentDemo?.productId ?? db.prepare('SELECT id FROM products WHERE image = ? ORDER BY id LIMIT 1').get('/img/products/xinghai-mic.webp')?.id
      : req.params.id;
    const product = productId === undefined ? null : findProduct(productId);
    if (!product) return res.status(404).render('error', { title: '商品不存在', message: '这件商品可能已经下架', user: req.user, viewer: req.viewer, categories: res.locals.categories, money: res.locals.money });
    // Express also routes HEAD through GET. Speculative fetches carry no user intent.
    res.set('Cache-Control','private, no-store');
    if (req.method === 'HEAD') return res.status(200).end();
    const purpose = [req.get('Sec-Purpose'), req.get('Purpose'), req.get('X-Moz')].join(' ');
    if (/\b(prefetch|prerender)\b/i.test(purpose)) return res.status(204).end();
    const sync = req.personalized ? await viewQueue.record(req.viewer,product) : {ok:false,private:true};
    const related = db.prepare('SELECT * FROM products WHERE category = ? AND id <> ? ORDER BY id LIMIT 3').all(product.category, product.id);
    await renderPage(req, res, 'product', {
      title: product.name + ' · 星海商城',
      active: 'product',
      product,
      related,
      sync,
      fromDemo: req.query.from === 'demo',
    });
  }).catch(next);
});

const catalogOrders = new Map([
  ['default', 'id'],
  ['price', 'price_cents, id'],
  ['rating', 'rating DESC, reviews DESC, id'],
]);

function catalogSort(value) {
  return catalogOrders.has(value) ? value : 'default';
}

app.get('/category/:slug', (req, res, next) => {
  Promise.resolve().then(async () => {
    const category = db.prepare('SELECT * FROM categories WHERE slug = ?').get(req.params.slug);
    if (!category) return res.status(404).render('error', { title: '类目不存在', message: '没有找到这个类目', user: req.user, viewer: req.viewer, categories: res.locals.categories, money: res.locals.money });
    const sort = catalogSort(req.query.sort);
    const products = db.prepare('SELECT * FROM products WHERE category = ? ORDER BY ' + catalogOrders.get(sort)).all(category.name);
    await renderPage(req, res, 'catalog', {
      title: category.name + ' · 星海商城', active: category.slug, category, products, query: '', sort,
    });
  }).catch(next);
});

app.get('/search', (req, res, next) => {
  Promise.resolve().then(async () => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const sort = catalogSort(req.query.sort);
    const history=req.personalized ? db.prepare(`SELECT category,count(DISTINCT date(created_at,'+8 hours')) days
      FROM browse_events WHERE uid=? AND created_at>? GROUP BY category`).all(req.viewer.uid,new Date(Date.now()-90*86400000).toISOString()) : [];
    const products=search(db.prepare('SELECT * FROM products').all(),query,sort,history);
    await renderPage(req, res, 'catalog', {
      title: (query ? '搜索 ' + query : '全部商品') + ' · 星海商城', active: '', category: null, products, query, sort,
    });
  }).catch(next);
});

// ---------- Auth ----------
app.get('/login', (req, res, next) => {
  Promise.resolve().then(async () => {
    if (req.user) return res.redirect(req.user.role === 'merchant' ? '/merchant' : '/');
    await renderPage(req, res, 'login', { title: '登录 · 星海商城', active: '', err: req.query.err || '' });
  }).catch(next);
});

app.post('/login', (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user || !auth.verifyPassword(password, user.password_hash)) return redirectWith(res, '/login', 'err', '账号或密码不正确');
  auth.setSession(res, user);
  res.redirect(user.role === 'merchant' ? '/merchant' : '/');
});

app.get('/register', (req, res, next) => {
  Promise.resolve().then(async () => {
    if (req.user) return res.redirect('/');
    await renderPage(req, res, 'register', { title: '注册 · 星海商城', active: '', err: req.query.err || '' });
  }).catch(next);
});

app.post('/register', (req, res) => {
  const username = String(req.body.username || '').trim();
  const displayName = String(req.body.display_name || '').trim() || username;
  const password = String(req.body.password || '');
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) return redirectWith(res, '/register', 'err', '账号需为 3-20 位字母、数字或下划线');
  if (password.length < 6) return redirectWith(res, '/register', 'err', '密码至少 6 位');
  const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (exists) return redirectWith(res, '/register', 'err', '这个账号已经被使用');
  let uid = 'u_' + username.toLowerCase();
  while (db.prepare('SELECT id FROM users WHERE platform_uid = ?').get(uid)) uid = 'u_' + crypto.randomBytes(3).toString('hex');
  const result = db.prepare(`
    INSERT INTO users (username, password_hash, display_name, role, platform_uid, member_id, created_at)
    VALUES (?, ?, ?, 'consumer', ?, NULL, ?)
  `).run(username, auth.hashPassword(password), displayName, uid, new Date().toISOString());
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(result.lastInsertRowid));
  auth.setSession(res, user);
  redirectWith(res, '/', 'ok', '欢迎加入星海商城');
});

app.post('/logout', (req, res) => {
  auth.clearSession(res);
  res.redirect('/');
});

// ---------- Merchant ----------
app.get('/merchant', auth.requireRole('merchant'), (req, res, next) => {
  Promise.resolve().then(async () => {
    const products = db.prepare('SELECT * FROM products WHERE merchant_id = ? ORDER BY id').all(req.user.id);
    const localSubs = db.prepare(`
      SELECT s.*, p.name AS product_name, p.image AS product_image
      FROM ad_submissions s LEFT JOIN products p ON p.id = s.product_id
      WHERE s.merchant_id = ? ORDER BY s.created_at DESC
    `).all(req.user.id);
    const remote = await platform.listPlatformAds();
    const remoteMap = new Map((remote.data?.ads || []).map((ad) => [Number(ad.id), ad]));
    const submissions = localSubs.map((s) => {
      const r = remoteMap.get(Number(s.ad_id));
      return { ...s, status: r ? r.status : s.status, reject_reason: r?.reject_reason || '', remote: r || null };
    });
    const synced = db.prepare("SELECT COUNT(*) n FROM browse_events WHERE synced = 1 AND uid NOT GLOB 'sim_*'").get().n;
    const totalEvents = db.prepare("SELECT COUNT(*) n FROM browse_events WHERE uid NOT GLOB 'sim_*'").get().n;
    const retrying=db.prepare('SELECT COUNT(*) n FROM browse_events WHERE synced=0 AND retry_at IS NOT NULL').get().n;
    const todayEvents = db.prepare("SELECT COUNT(*) n FROM browse_events WHERE uid NOT GLOB 'sim_*' AND date(created_at,'+8 hours') = date('now','+8 hours')").get().n;
    await renderPage(req, res, 'merchant/dashboard', {
      title: '商家中心 · 星海商城',
      active: 'merchant',
      products,
      submissions,
      stats: { synced, totalEvents, todayEvents, retrying, pending: submissions.filter((s) => s.status === 'pending').length },
      platformOnline: remote.ok,
    });
  }).catch(next);
});

app.get('/merchant/products/new', auth.requireRole('merchant'), (req, res, next) => {
  Promise.resolve().then(async () => {
    await renderPage(req, res, 'merchant/product-form', { title: '新建商品 · 商家中心', active: 'merchant', product: null });
  }).catch(next);
});

app.post('/merchant/products', auth.requireRole('merchant'), (req, res) => {
  const name = String(req.body.name || '').trim();
  const brand = String(req.body.brand || '').trim();
  const category = String(req.body.category || '').trim();
  const price = yuanToCents(req.body.price_yuan);
  if (!name || !brand || !category || price <= 0) return redirectWith(res, '/merchant/products/new', 'err', '请完整填写商品名称、品牌、类目和价格');
  db.prepare(`
    INSERT INTO products (merchant_id, brand, name, subtitle, description, price_cents, original_price_cents,
      category, tags, image, stock, rating, reviews, badge, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 4.8, 0, '', ?)
  `).run(req.user.id, brand, name, String(req.body.subtitle || ''), String(req.body.description || ''), price,
    yuanToCents(req.body.original_price_yuan) || price, category, String(req.body.tags || ''),
    String(req.body.image || '/img/products/placeholder.svg'), Number(req.body.stock || 100), new Date().toISOString());
  redirectWith(res, '/merchant', 'ok', '商品已上架');
});

app.get('/merchant/products/:id/edit', auth.requireRole('merchant'), (req, res, next) => {
  Promise.resolve().then(async () => {
    const product = db.prepare('SELECT * FROM products WHERE id = ? AND merchant_id = ?').get(Number(req.params.id), req.user.id);
    if (!product) return redirectWith(res, '/merchant', 'err', '商品不存在');
    await renderPage(req, res, 'merchant/product-form', { title: '编辑商品 · 商家中心', active: 'merchant', product });
  }).catch(next);
});

app.post('/merchant/products/:id', auth.requireRole('merchant'), (req, res) => {
  const product = db.prepare('SELECT * FROM products WHERE id = ? AND merchant_id = ?').get(Number(req.params.id), req.user.id);
  if (!product) return redirectWith(res, '/merchant', 'err', '商品不存在');
  const price = yuanToCents(req.body.price_yuan);
  db.prepare(`
    UPDATE products SET brand = ?, name = ?, subtitle = ?, description = ?, price_cents = ?,
      original_price_cents = ?, category = ?, tags = ?, image = ?, stock = ? WHERE id = ?
  `).run(String(req.body.brand || '').trim(), String(req.body.name || '').trim(), String(req.body.subtitle || ''),
    String(req.body.description || ''), price, yuanToCents(req.body.original_price_yuan) || price,
    String(req.body.category || '').trim(), String(req.body.tags || ''), String(req.body.image || product.image),
    Number(req.body.stock || 0), product.id);
  redirectWith(res, '/merchant', 'ok', '商品已更新');
});

app.post('/merchant/products/:id/delete', auth.requireRole('merchant'), (req, res) => {
  const product = db.prepare('SELECT * FROM products WHERE id = ? AND merchant_id = ?').get(Number(req.params.id), req.user.id);
  if (!product) return redirectWith(res, '/merchant', 'err', '商品不存在');
  db.prepare('UPDATE ad_submissions SET product_id = NULL WHERE product_id = ?').run(product.id);
  db.prepare('DELETE FROM browse_events WHERE product_id = ?').run(product.id);
  db.prepare('DELETE FROM products WHERE id = ?').run(product.id);
  redirectWith(res, '/merchant', 'ok', '商品已删除');
});

app.get('/merchant/ads/new', auth.requireRole('merchant'), (req, res, next) => {
  Promise.resolve().then(async () => {
    const products = db.prepare('SELECT * FROM products WHERE merchant_id = ? ORDER BY id').all(req.user.id);
    const selected = products.find((p) => String(p.id) === String(req.query.product)) || products[0];
    await renderPage(req, res, 'merchant/ad-form', {
      title: '提交广告 · 商家中心', active: 'merchant', products, selected,
    });
  }).catch(next);
});

app.post('/merchant/ads', auth.requireRole('merchant'), (req, res, next) => {
  Promise.resolve().then(async () => {
    const product = db.prepare('SELECT * FROM products WHERE id = ? AND merchant_id = ?').get(Number(req.body.product_id), req.user.id);
    if (!product) return redirectWith(res, '/merchant/ads/new', 'err', '请选择自己的商品');
    const budget = yuanToCents(req.body.budget_yuan);
    const bid = yuanToCents(req.body.bid_yuan);
    const headline = String(req.body.headline || '').trim() || product.name;
    if (budget <= 0 || bid <= 0) return redirectWith(res, '/merchant/ads/new?product=' + product.id, 'err', '预算与出价必须大于 0');
    const payload = {
      campaign_name: String(req.body.campaign_name || '').trim() || product.name + ' · 商城投放',
      headline,
      description: String(req.body.description || '').trim() || product.subtitle,
      image_url: site.siteUrl(config.baseUrl, productImage(product.image)),
      landing_url: config.baseUrl + '/product/' + product.id,
      category: product.category,
      tags: product.tags,
      billing_mode: req.body.billing_mode === 'cpc' ? 'cpc' : 'cpm',
      bid_cents: bid,
      budget_cents: budget,
      start_at: new Date().toISOString(),
      end_at: req.body.end_at || null,
    };
    const result = await platform.submitAd(payload);
    if (!result.ok) return redirectWith(res, '/merchant/ads/new?product=' + product.id, 'err', '平台提交失败：' + (result.error || '请检查广告平台是否运行'));
    db.prepare(`
      INSERT INTO ad_submissions (merchant_id, product_id, campaign_id, ad_id, headline, status, created_at)
      VALUES (?, ?, ?, ?, ?, 'pending', ?)
    `).run(req.user.id, product.id, result.data.campaign_id, result.data.ad_id, headline, new Date().toISOString());
    redirectWith(res, '/merchant', 'ok', '广告已提交平台审核，审核通过后开始投放');
  }).catch(next);
});

// ---------- Identity bridge ----------
app.post('/go/talent', (req, res) => {
  if (!talentDemo) return res.sendStatus(404);
  if (req.get('origin') !== (req.courseOrigin || new URL(config.baseUrl).origin)) return res.sendStatus(403);
  if(!req.personalized) return res.redirect(303,'/privacy');
  if (!/^anon_(?:qa_)?[a-f0-9]{16}$/.test(req.viewer.uid)) {
    return redirectWith(res, '/demo', 'err', '请用新访客开启 Talent Agent 投放体验。');
  }
  res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' });
  res.redirect(303, talentDemo.authorize(req.viewer.uid));
});

app.get('/go/:site', (req, res) => {
  const target = req.params.site === 'news' ? config.newsUrl : req.params.site === 'social' ? config.socialUrl : null;
  if (!target) return res.redirect('/');
  if(!req.personalized) return res.redirect(target+'/logout-identity');
  const token = auth.createIdentityToken(req.viewer.uid, req.viewer.name, req.params.site);
  res.redirect(target + '/bridge?token=' + encodeURIComponent(token) + '&next=/');
});

// ---------- Errors ----------
app.use((req, res) => {
  res.status(404).render('error', {
    title: '页面不存在', message: '没有找到这个页面', user: req.user, viewer: req.viewer,
    categories: res.locals.categories, money: res.locals.money,
  });
});
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', {
    title: '服务异常', message: site.errorMessage(err), user: req.user, viewer: req.viewer,
    categories: res.locals.categories, money: res.locals.money,
  });
});

app.listen(config.port, config.host, () => {
  const drain=()=>viewQueue.drain().catch(err=>console.error('[shop] retry queue',err.message));
  drain();
  setInterval(drain,3000).unref();
  console.log(`[shop] http://127.0.0.1:${config.port}`);
});