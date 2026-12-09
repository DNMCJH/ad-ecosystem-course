const path = require('node:path');
const express = require('express');
const ejs = require('ejs');
const db = require('./db');
const config = require('./config');
const identity = require('./lib/identity');
const platform = require('./lib/platform');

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
  res.locals.timeAgo = (value) => {
    const diff = Math.max(0, Date.now() - new Date(value).getTime());
    const min = Math.floor(diff / 60000);
    if (min < 1) return '刚刚';
    if (min < 60) return min + ' 分钟前';
    const hour = Math.floor(min / 60);
    if (hour < 24) return hour + ' 小时前';
    return Math.floor(hour / 24) + ' 天前';
  };
  res.locals.formatDate = (value) => new Date(value).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  next();
});

function redirectWith(res, path, type, message) {
  res.redirect(path + (path.includes('?') ? '&' : '?') + type + '=' + encodeURIComponent(message));
}

const editorialPhotos = new Map([
  ['/img/social/trail.svg', '/img/social/trail.webp'],
  ['/img/social/camera.svg', '/img/social/camera.webp'],
  ['/img/social/coffee.svg', '/img/social/coffee.webp'],
  ['/img/social/tent.svg', '/img/social/tent.webp'],
]);

async function renderPage(req, res, view, data = {}) {
  const locals = {
    title: '微光',
    active: '',
    viewer: req.viewer,
    flash: res.locals.flash,
    timeAgo: res.locals.timeAgo,
    formatDate: res.locals.formatDate,
    shopUrl: config.shopUrl,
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

function trends() {
  return db.prepare('SELECT tag, COUNT(*) n FROM posts WHERE tag <> \'\' GROUP BY tag ORDER BY n DESC, tag LIMIT 6').all();
}

app.get('/health', (req, res) => res.json({ ok: true, app: 'social', db: path.basename(config.dbFile) }));

app.get('/', async (req, res, next) => {
  try {
    const ads = await loadAds(['social_feed_1', 'social_sidebar'], req.viewer.uid);
    const posts = db.prepare('SELECT * FROM posts ORDER BY created_at DESC').all();
    const feed = posts.map((post) => ({ type: 'post', post }));
    if (ads[0].ok) feed.splice(Math.min(1, feed.length), 0, { type: 'ad', ad: ads[0] });
    await renderPage(req, res, 'home', {
      title: '微光 · 记录正在发生的小事', active: 'home', feed, feedAd: ads[0], sideAd: ads[1], trends: trends(), postCount: posts.length,
    });
  } catch (err) { next(err); }
});

app.get('/topic/:tag', async (req, res, next) => {
  try {
    const tag = String(req.params.tag);
    const posts = db.prepare('SELECT * FROM posts WHERE tag = ? ORDER BY created_at DESC').all(tag);
    if (!posts.length) return res.status(404).render('error', { title: '话题不存在', message: '这个话题还没有内容', viewer: req.viewer });
    const ads = await loadAds(['social_feed_1', 'social_sidebar'], req.viewer.uid);
    const feed = posts.map((post) => ({ type: 'post', post }));
    if (ads[0].ok) feed.splice(Math.min(1, feed.length), 0, { type: 'ad', ad: ads[0] });
    await renderPage(req, res, 'topic', {
      title: '#' + tag + ' · 微光', active: 'topic', tag, feed, sideAd: ads[1], trends: trends(), count: posts.length,
    });
  } catch (err) { next(err); }
});

app.post('/post', (req, res) => {
  const content = String(req.body.content || '').trim();
  if (!content) return redirectWith(res, '/', 'err', '写点什么再发吧');
  if (content.length > 500) return redirectWith(res, '/', 'err', '内容不要超过 500 字');
  const handle = '@' + req.viewer.uid.replace(/^u_/, '').slice(0, 18);
  db.prepare(`
    INSERT INTO posts (author, handle, avatar_color, content, image, tag, likes, comments, reposts, created_at)
    VALUES (?, ?, '#e8e2d8', ?, '', '', 0, 0, 0, ?)
  `).run(req.viewer.name, handle, content, new Date().toISOString());
  redirectWith(res, '/', 'ok', '已发布到微光');
});

app.post('/post/:id/like', (req, res) => {
  const id = Number(req.params.id);
  db.prepare('UPDATE posts SET likes = likes + 1 WHERE id = ?').run(id);
  res.redirect('/#post-' + id);
});

app.get('/bridge', (req, res) => {
  const data = identity.verifyToken(String(req.query.token || ''), 'social');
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
  res.redirect(result.data?.landing_url || config.shopUrl);
});

app.get('/about', (req, res, next) => {
  renderPage(req, res, 'about', { title: '关于微光 · 广告如何找到你', active: 'about', trends: trends() }).catch(next);
});

app.use((req, res) => res.status(404).render('error', { title: '页面不存在', message: '没有找到这个页面', viewer: req.viewer }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', { title: '服务异常', message: err.message || '服务器内部错误', viewer: req.viewer });
});

app.listen(config.port, config.host, () => console.log(`[social] http://127.0.0.1:${config.port}`));