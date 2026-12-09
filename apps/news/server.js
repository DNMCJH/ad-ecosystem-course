const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const ejs = require('ejs');
const db = require('./db');
const config = require('./config');
const identity = require('./lib/identity');
const platform = require('./lib/platform');

require('./lib/publish-readings')(db);

const app = express();
app.disable('x-powered-by');
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: false }));

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

app.use((req, res, next) => {
  req.viewer = identity.ensureViewer(req, res);
  res.locals.viewer = req.viewer;
  res.locals.currentPath = req.path;
  res.locals.flash = { ok: req.query.ok || '', err: req.query.err || '' };
  res.locals.formatDate = (value) => new Date(value).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
  res.locals.formatTime = (value) => new Date(value).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  next();
});

function redirectWith(res, path, type, message) {
  res.redirect(path + (path.includes('?') ? '&' : '?') + type + '=' + encodeURIComponent(message));
}

const editorialPhotos = new Map([
  ['/img/news/city-night.svg', '/img/news/city-night.webp'],
  ['/img/news/edge-ai.svg', '/img/news/technology.webp'],
  ['/img/news/museum.svg', '/img/news/museum.webp'],
  ['/img/news/coffee.svg', '/img/news/coffee.webp'],
  ['/img/news/hiking.svg', '/img/news/hiking.webp'],
  ['/img/news/old-camera.svg', '/img/news/old-camera.webp'],
]);

async function renderPage(req, res, view, data = {}) {
  const locals = {
    title: '晨报',
    active: '',
    viewer: req.viewer,
    flash: res.locals.flash,
    formatDate: res.locals.formatDate,
    formatTime: res.locals.formatTime,
    shopUrl: config.shopUrl,
    platformUrl: config.platformUrl,
    socialUrl: config.socialUrl,
    editorialImage: (source) => editorialPhotos.get(source) || source,
    ...data,
  };
  const body = await ejs.renderFile(path.join(__dirname, 'views', view + '.ejs'), locals);
  res.render('layout', { ...locals, body });
}

async function loadAds(slots, uid) {
  const out = [];
  const exclude = [];
  for (const slot of slots) {
    const result = await platform.getAd(slot, uid, exclude);
    if (result.ok) {
      const data = result.data;
      db.prepare(`
        INSERT OR REPLACE INTO ad_requests (request_id, slot, uid, ad_id, headline, reason, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(data.request_id, slot, uid, data.ad.id, data.ad.headline, data.reason, new Date().toISOString());
      exclude.push(data.ad.id);
      out.push({ ...data, slot, ok: true });
    } else {
      out.push({ slot, ok: false, error: result.error, ad: null, reason: result.error });
    }
  }
  return out;
}

app.get('/health', (req, res) => res.json({ ok: true, app: 'news', db: path.basename(config.dbFile) }));

app.get('/', async (req, res, next) => {
  try {
    const ads = await loadAds(['news_home_top', 'news_sidebar'], req.viewer.uid);
    const articles = db.prepare(`
      SELECT a.*, r.content FROM articles a
      JOIN article_readings r ON r.article_id = a.id ORDER BY a.published_at DESC
    `).all().map(row => ({ ...row, reading: JSON.parse(row.content) }));
    const [featured, ...rest] = articles;
    await renderPage(req, res, 'home', {
      title: '晨报 · 外刊精读', active: 'home', topAd: ads[0], sideAd: ads[1], featured, rest,
    });
  } catch (err) { next(err); }
});

app.get('/article/:slug', async (req, res, next) => {
  try {
    const article = db.prepare(`
      SELECT a.*, r.content FROM articles a
      LEFT JOIN article_readings r ON r.article_id = a.id WHERE a.slug = ?
    `).get(req.params.slug);
    if (!article) return res.status(404).render('error', { title: '文章不存在', message: '这篇文章可能已经下线', viewer: req.viewer });
    const ads = await loadAds(['news_article_inline', 'news_sidebar'], req.viewer.uid);
    const related = db.prepare('SELECT * FROM articles WHERE category = ? AND id <> ? ORDER BY published_at DESC LIMIT 3').all(article.category, article.id);
    const popular = db.prepare('SELECT * FROM articles ORDER BY published_at DESC LIMIT 5').all();
    const reading = article.content ? JSON.parse(article.content) : null;
    const mode = ['en', 'both', 'zh'].includes(req.query.lang) ? req.query.lang : 'en';
    await renderPage(req, res, reading ? 'reading' : 'article', {
      title: article.title + ' · 晨报', active: 'article', article, reading, mode, inlineAd: ads[0], sideAd: ads[1], related, popular,
    });
  } catch (err) { next(err); }
});

app.get('/category/:name', async (req, res, next) => {
  try {
    const name = String(req.params.name);
    const articles = db.prepare('SELECT * FROM articles WHERE category = ? ORDER BY published_at DESC').all(name);
    if (!articles.length) return res.status(404).render('error', { title: '栏目不存在', message: '没有找到这个栏目', viewer: req.viewer });
    const ads = await loadAds(['news_home_top', 'news_sidebar'], req.viewer.uid);
    await renderPage(req, res, 'category', {
      title: name + ' · 晨报', active: name, category: name, articles, topAd: ads[0], sideAd: ads[1],
    });
  } catch (err) { next(err); }
});

app.get('/bridge', (req, res) => {
  const data = identity.verifyToken(String(req.query.token || ''), 'news');
  if (!data) return redirectWith(res, '/', 'err', '身份令牌无效或已过期，请从商城重新进入');
  identity.setViewer(res, data);
  const next = String(req.query.next || '/');
  res.redirect(next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/');
});

app.get('/logout-identity', (req, res) => {
  identity.clearViewer(res);
  res.redirect('/');
});

app.get('/ad/impression/:id', async (req, res) => {
  const requestId = String(req.params.id || '');
  const row = db.prepare('SELECT * FROM ad_requests WHERE request_id = ?').get(requestId);
  const result = row ? await platform.reportImpression(requestId) : { ok: false, error: 'unknown request' };
  if (row) {
    db.prepare(`
      INSERT OR IGNORE INTO ad_events (request_id, event_type, uid, ad_id, platform_ok, detail, created_at)
      VALUES (?, 'impression', ?, ?, ?, ?, ?)
    `).run(requestId, row.uid, row.ad_id, result.ok ? 1 : 0, result.error || '', new Date().toISOString());
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.type('gif').send(GIF);
});

app.get('/ad/click/:id', async (req, res) => {
  const requestId = String(req.params.id || '');
  const row = db.prepare('SELECT * FROM ad_requests WHERE request_id = ?').get(requestId);
  const result = row ? await platform.reportClick(requestId) : { ok: false, error: 'unknown request' };
  if (row) {
    db.prepare(`
      INSERT OR IGNORE INTO ad_events (request_id, event_type, uid, ad_id, platform_ok, detail, created_at)
      VALUES (?, 'click', ?, ?, ?, ?, ?)
    `).run(requestId, row.uid, row.ad_id, result.ok ? 1 : 0, result.error || '', new Date().toISOString());
  }
  const landing = result.data?.landing_url || config.shopUrl;
  res.redirect(landing);
});

app.get('/about', (req, res, next) => {
  renderPage(req, res, 'about', { title: '关于晨报 · 广告如何找到你', active: 'about' }).catch(next);
});

app.use((req, res) => {
  res.status(404).render('error', { title: '页面不存在', message: '没有找到这个页面', viewer: req.viewer });
});
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', { title: '服务异常', message: err.message || '服务器内部错误', viewer: req.viewer });
});

app.listen(config.port, config.host, () => console.log(`[news] http://127.0.0.1:${config.port}`));