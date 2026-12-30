const path = require('node:path');
const express = require('express');
const ejs = require('ejs');
const db = require('./db');
const config = require('./config');
const identity = require('./lib/identity');
const platform = require('./lib/platform');

const dateFormat=new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
const dispatches=require('./lib/dispatches')(db);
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
app.get(['/', '/bridge', '/logout-identity', '/ad/impression/:id', '/ad/click/:id', '/topic/:tag'], (req, res, next) => {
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
  res.locals.timeAgo = (value) => {
    const diff = Math.max(0, Date.now() - new Date(value).getTime());
    const min = Math.floor(diff / 60000);
    if (min < 1) return '刚刚';
    if (min < 60) return min + ' 分钟前';
    const hour = Math.floor(min / 60);
    if (hour < 24) return hour + ' 小时前';
    return Math.floor(hour / 24) + ' 天前';
  };
  res.locals.formatDate = (value) => dateFormat.format(new Date(value));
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
    publicDemo:Boolean(process.env.PUBLIC_PATH), modeIsSaved:data.mode==='saved',
    dispatches,
    editorialImage: (source) => editorialPhotos.get(source) || source,
    ...data,
  };
  return renderView(res, view, locals);
}

const {createContent,rankContent,modeOf}=require('../../shared/content');
const content=createContent({db,site:'social',platform,secret:config.siteSecret});
app.post('/content/feedback',content.handle);

const chooseAd=require('../../shared/media')(app,db,platform,'social');

function arrange(posts,first) {
  const feed=[];
  // Keep some organic content after the final placement as the feed grows.
  const slots=Math.min(5,1+Math.floor((posts.length-3)/6));
  const positions=new Set();
  for(let n=1;n<slots;n++) positions.add(Math.round(n*(posts.length-1)/(slots-0.5)));
  for(const [i,post] of posts.entries()) {
    feed.push({type:'post',post});
    if(i===0 && first) feed.push({type:'ad',ad:first});
    if(positions.has(i) && posts.length-i>2) feed.push({type:'break',topic:post.tag});
  }
  return feed;
}

function viewerPosts(uid, tag = null) {
  return db.prepare(`
    SELECT p.*, l.uid IS NOT NULL liked FROM posts p
    LEFT JOIN post_likes l ON l.post_id=p.id AND l.uid=?
    WHERE ? IS NULL OR p.tag=? ORDER BY p.created_at DESC, p.id DESC
  `).all(uid, tag, tag).map(row=>{
    if(uid.startsWith('anon_qa_') && row.liked) row.likes++;
    return row;
  });
}

function trends() {
  return db.prepare('SELECT tag, COUNT(*) n FROM posts WHERE tag <> \'\' GROUP BY tag ORDER BY n DESC, tag LIMIT 6').all();
}

app.get('/health', (req, res) => res.json({ ok: true, app: 'social', db: path.basename(config.dbFile) }));

app.get('/', async (req, res, next) => {
  try {
    const mode=modeOf(req.query.sort);
    const {uid}=req.viewer;
    const [profile,first]=await Promise.all([
      mode==='recommended'?content.preferences(uid):null,
      mode==='saved'?null:chooseAd('social_feed_1',uid),
    ]);
    const posts=rankContent(content.decorate(uid,viewerPosts(uid)),profile,mode);
    const feed=mode==='saved'?posts.map(post=>({type:'post',post})):arrange(posts,first);
    await renderPage(req, res, 'home', {
      title: '微光 · 记录正在发生的小事', active: 'home', mode,profile,feed,trends: trends(), postCount: posts.length,
    });
  } catch (err) { next(err); }
});

app.get('/topic/:tag', async (req, res, next) => {
  try {
    const tag = String(req.params.tag);
    const posts = viewerPosts(req.viewer.uid, tag);
    if (!posts.length) return res.status(404).render('error', { title: '话题不存在', message: '这个话题还没有内容', viewer: req.viewer });
    const first=posts.length>=3 ? await chooseAd('social_feed_1',req.viewer.uid,[],tag) : null;
    const feed=arrange(content.decorate(req.viewer.uid,posts),first);
    await renderPage(req, res, 'topic', {
      title: '#' + tag + ' · 微光', active: 'topic', tag, feed, trends: trends(), count: posts.length,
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

app.post('/post/:id/like',content.handle);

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
  res.redirect(result.data?.landing_url || config.shopUrl);
});

app.get('/about', (req, res, next) => {
  renderPage(req, res, 'about', { title: '关于微光 · 广告如何找到你', active: 'about', trends: trends() }).catch(next);
});

app.use((req, res) => res.status(404).render('error', { title: '页面不存在', message: '没有找到这个页面', viewer: req.viewer }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', { title: '服务异常', message: site.errorMessage(err), viewer: req.viewer });
});

app.listen(config.port, config.host, () => console.log(`[social] http://127.0.0.1:${config.port}`));