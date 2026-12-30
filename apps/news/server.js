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
const site = require('../../shared/site');
const renderView = site.configureSite(app, __dirname, ejs);
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders(res, file) {
    if (/\.(webp|svg)$/i.test(file)) res.setHeader('Cache-Control', 'public, max-age=86400');
  },
}));
app.use(express.urlencoded({ extended: false }));

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

// Suppress speculative page requests and tracking before creating a viewer.
app.get(['/', '/bridge', '/logout-identity', '/ad/impression/:id', '/ad/click/:id', '/article/:slug', '/category/:name'], (req, res, next) => {
  res.set('Cache-Control','private, no-store');
  const purpose = [req.get('Sec-Purpose'), req.get('Purpose'), req.get('X-Moz')].join(' ');
  if (req.method === 'HEAD' || /\b(prefetch|prerender)\b/i.test(purpose)) return res.status(204).end();
  next();
});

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
    publicDemo:Boolean(process.env.PUBLIC_PATH),
    platformUrl: config.platformUrl,
    socialUrl: config.socialUrl,
    editorialImage: (source) => editorialPhotos.get(source) || source,
    ...data,
  };
  return renderView(res, view, locals);
}

const {createContent,rankContent,modeOf}=require('../../shared/content');
const content=createContent({db,site:'news',platform,secret:config.siteSecret});
app.post('/content/feedback',content.handle);

const chooseAd=require('../../shared/media')(app,db,platform,'news');

app.get('/health', (req, res) => res.json({ ok: true, app: 'news', db: path.basename(config.dbFile) }));

app.get('/', async (req, res, next) => {
  try {
    const mode=modeOf(req.query.sort);
    const {uid}=req.viewer;
    const [profile,topAd]=await Promise.all([
      mode==='recommended'?content.preferences(uid):null,
      mode==='saved'?null:chooseAd('news_home_top',uid),
    ]);
    const articles = db.prepare(`
      SELECT a.id,a.title,a.dek,a.slug,a.image,
        json_extract(r.content,'$.topic') topic,json_extract(r.content,'$.shortSource') shortSource,
        json_extract(r.content,'$.date') date,json_extract(r.content,'$.englishTitle') englishTitle,
        json_extract(r.content,'$.alt') alt FROM articles a
      LEFT JOIN article_readings r ON r.article_id = a.id
      WHERE r.article_id IS NOT NULL OR ?=1 ORDER BY a.published_at DESC
    `).all(Number(mode==='saved')).map(row => ({ ...row, reading: row.topic?row:null }));
    const [featured,...rest]=rankContent(content.decorate(uid,articles),profile,mode);
    await renderPage(req, res, 'home', {
      title: '晨报 · 外刊精读', active: 'home', mode,profile,topAd,featured,rest,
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
    const related = db.prepare('SELECT * FROM articles WHERE category = ? AND id <> ? ORDER BY published_at DESC LIMIT 3').all(article.category, article.id);
    const popular = db.prepare('SELECT * FROM articles ORDER BY published_at DESC LIMIT 5').all();
    const reading = article.content ? JSON.parse(article.content) : null;
    const mode = ['en', 'both', 'zh'].includes(req.query.lang) ? req.query.lang : 'en';
    await renderPage(req, res, reading ? 'reading' : 'article', {
      title: article.title + ' · 晨报', active: 'article', article:content.decorate(req.viewer.uid,[article])[0], reading, mode, related, popular,
    });
  } catch (err) { next(err); }
});

app.get('/category/:name', async (req, res, next) => {
  try {
    const name = String(req.params.name);
    const articles = db.prepare('SELECT * FROM articles WHERE category = ? ORDER BY published_at DESC').all(name);
    if (!articles.length) return res.status(404).render('error', { title: '栏目不存在', message: '没有找到这个栏目', viewer: req.viewer });
    const topAd=await chooseAd('news_home_top',req.viewer.uid);
    await renderPage(req, res, 'category', {
      title: name + ' · 晨报', active: name, category: name, articles, topAd,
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

// The request ID is a lookup key. Only the viewer who received it can report it.
app.get(['/ad/impression/:id','/ad/click/:id'], (req,res,next) => {
  const origin=req.get('Sec-Fetch-Site');
  if (origin && !['same-origin','none'].includes(origin)) return res.sendStatus(403);
  const row=db.prepare('SELECT * FROM ad_requests WHERE request_id=? AND uid=?')
    .get(req.params.id,req.viewer.uid);
  if (!row) return res.sendStatus(404);
  req.delivery=row;
  next();
});

app.get('/ad/impression/:id', async (req, res) => {
  const requestId = String(req.params.id || '');
  const row = req.delivery;
  const result = await platform.reportImpression(requestId);
  db.prepare(`
    INSERT INTO ad_events (request_id, event_type, uid, ad_id, platform_ok, detail, created_at)
    VALUES (?, 'impression', ?, ?, ?, ?, ?)
    ON CONFLICT(request_id,event_type) DO UPDATE SET platform_ok=1, detail='', created_at=excluded.created_at
    WHERE ad_events.platform_ok=0 AND excluded.platform_ok=1
  `).run(requestId, row.uid, row.ad_id, result.ok ? 1 : 0, result.error || result.data?.error || '', new Date().toISOString());
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  if (!result.ok) return res.sendStatus(503);
  res.type('gif').send(GIF);
});

app.get('/ad/click/:id', async (req, res) => {
  const requestId = String(req.params.id || '');
  const row = req.delivery;
  const result = await platform.reportClick(requestId);
  db.prepare(`
    INSERT INTO ad_events (request_id, event_type, uid, ad_id, platform_ok, detail, created_at)
    VALUES (?, 'click', ?, ?, ?, ?, ?)
    ON CONFLICT(request_id,event_type) DO UPDATE SET platform_ok=1, detail='', created_at=excluded.created_at
    WHERE ad_events.platform_ok=0 AND excluded.platform_ok=1
  `).run(requestId, row.uid, row.ad_id, result.ok ? 1 : 0, result.error || result.data?.error || '', new Date().toISOString());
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
  res.status(500).render('error', { title: '服务异常', message: site.errorMessage(err), viewer: req.viewer });
});

app.listen(config.port, config.host, () => console.log(`[news] http://127.0.0.1:${config.port}`));