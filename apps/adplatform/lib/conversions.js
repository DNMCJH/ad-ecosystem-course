'use strict';
const {createHash} = require('node:crypto');
const {source} = require('./traffic');

const labels = {live:'现场投放', test:'验收测试', simulation:'模拟回放', sample:'初始样例'};
const windowMs = 7 * 86400000;
const key = /^[a-zA-Z0-9_-]{1,100}$/;
const positive = n => Number.isSafeInteger(n) && n>0;
function reject(status, message) {
  throw Object.assign(new Error(message), {status});
}

function validate(input) {
  const {order_id,uid,traffic,occurred_at,items} = input || {};
  if (![order_id,uid].every(k=>typeof k==='string' && key.test(k)) ||
      uid.startsWith('sim_') || !['test','live'].includes(traffic) ||
      traffic!==source(uid)) reject(400,'Invalid order identity');
  const when=typeof occurred_at==='string' ? Date.parse(occurred_at) : NaN;
  if (!Number.isFinite(when) || new Date(when).toISOString()!==occurred_at ||
      when>Date.now()+30000) reject(400,'Invalid order time');
  if (!Array.isArray(items) || !items.length || items.length>12) reject(400,'Invalid order size');
  const lines=items.map(line=>{
    const {product_id,quantity,amount_cents}=line || {};
    if (![product_id,quantity,amount_cents].every(positive) || quantity>99 ||
        amount_cents>9999999999*quantity) reject(400,'Invalid order item');
    return {product_id,quantity,amount_cents};
  }).sort((a,b)=>a.product_id-b.product_id);
  if (new Set(lines.map(line=>line.product_id)).size!==lines.length) reject(400,'Duplicate product');
  const fingerprint=createHash('sha256').update(JSON.stringify([uid,traffic,occurred_at,lines])).digest('hex');
  return {order_id,uid,traffic,occurred_at,lines,fingerprint};
}

function landingMatcher(shopUrl,micId) {
  const shop=new URL(shopUrl);
  const origins=new Set([shop.origin]);
  if (['https://projfit.top','https://ad.vcbrief.site'].includes(shop.origin)) {
    origins.add('https://projfit.top');
    origins.add('https://ad.vcbrief.site');
  }
  const prefix=shop.pathname.replace(/\/$/,'')+'/product/';
  return value=>{
    let url;
    try { url=new URL(value); } catch { return null; }
    if (url.username || url.password || !origins.has(url.origin) || !url.pathname.startsWith(prefix)) return null;
    const slug=url.pathname.slice(prefix.length);
    if (slug==='xinghai-m1') return micId;
    return /^[1-9][0-9]*$/.test(slug) ? Number(slug) : null;
  };
}

function install({app,db,config,apiAuth,auth,renderPage,asyncHandler,micId,allowedAt}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS conversion_orders (
      order_id TEXT PRIMARY KEY, traffic TEXT NOT NULL CHECK(traffic IN ('live','test')),
      occurred_at TEXT NOT NULL, fingerprint TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS conversion_items (
      order_id TEXT NOT NULL REFERENCES conversion_orders(order_id),
      product_id INTEGER NOT NULL CHECK(product_id>0), amount_cents INTEGER NOT NULL CHECK(amount_cents>0),
      quantity INTEGER NOT NULL CHECK(quantity>0), request_id TEXT UNIQUE REFERENCES ad_requests(request_id),
      PRIMARY KEY(order_id,product_id)
    );
    CREATE INDEX IF NOT EXISTS idx_order_source ON conversion_orders(traffic,occurred_at);
    CREATE INDEX IF NOT EXISTS idx_click_attribution ON ad_requests(uid,traffic,clicked_at)
      WHERE clicked_at IS NOT NULL;
  `);
  const productOf=landingMatcher(config.shopUrl,micId);
  const clicks=db.prepare(`
    SELECT r.request_id,r.clicked_at,r.landing_url,i.order_id AS consumed_by
    FROM ad_requests r LEFT JOIN conversion_items i ON i.request_id=r.request_id
    WHERE r.uid=? AND r.traffic=? AND r.impressed_at IS NOT NULL AND r.impressed_at<=r.clicked_at
      AND r.created_at<=r.clicked_at AND r.clicked_at BETWEEN ? AND ?
    ORDER BY r.clicked_at DESC,r.rowid DESC
  `);
  const find=db.prepare('SELECT fingerprint FROM conversion_orders WHERE order_id=?');
  const add=db.prepare('INSERT INTO conversion_orders(order_id,traffic,occurred_at,fingerprint) VALUES(?,?,?,?)');
  const line=db.prepare('INSERT INTO conversion_items(order_id,product_id,amount_cents,quantity,request_id) VALUES(?,?,?,?,?)');
  const linked=db.prepare(`
    SELECT i.product_id,r.ad_id,r.request_id FROM conversion_items i JOIN ad_requests r USING(request_id)
    WHERE i.order_id=? ORDER BY i.product_id
  `);

  function record(input) {
    const {order_id,uid,traffic,occurred_at,lines,fingerprint}=validate(input);
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!allowedAt(uid,occurred_at)) {
        db.exec('ROLLBACK');
        return {ok:true,ignored:true,attributed:[]};
      }
      const existing=find.get(order_id);
      if (existing && existing.fingerprint!==fingerprint) reject(409,'Order already recorded with different data');
      if (!existing) {
        const since=new Date(Date.parse(occurred_at)-windowMs).toISOString();
        const latest=new Map();
        for (const row of clicks.iterate(uid,traffic,since,occurred_at)) {
          const id=productOf(row.landing_url);
          if (!id || latest.has(id)) continue;
          // Never fall back to an older click if the latest click is spent or revoked.
          latest.set(id,!row.consumed_by && allowedAt(uid,row.clicked_at) ? row.request_id : null);
        }
        add.run(order_id,traffic,occurred_at,fingerprint);
        for (const item of lines) line.run(order_id,item.product_id,item.amount_cents,item.quantity,latest.get(item.product_id)??null);
      }
      const attributed=linked.all(order_id).map(row=>({...row}));
      db.exec('COMMIT');
      return {ok:true,attributed};
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  // At most one item may reference a request, so a join never multiplies spend.
  function report(traffic,owner=null) {
    if (!Object.hasOwn(labels,traffic) || (owner!==null && !positive(owner))) reject(400,'Invalid report scope');
    const args=owner===null ? [traffic] : [traffic,owner];
    const scope=`
      FROM ad_requests r JOIN ads a ON a.id=r.ad_id
      JOIN members m ON m.id=r.site_member_id
      LEFT JOIN conversion_items i ON i.request_id=r.request_id
      LEFT JOIN conversion_orders o ON o.order_id=i.order_id
      WHERE r.traffic=? ${owner===null?'':'AND a.member_id=?'}`;
    const counts=`
      count(r.impressed_at) impressions, count(r.clicked_at) clicks, coalesce(sum(r.cost_micros),0) spend_micros,
      count(i.request_id) conversions, count(DISTINCT i.order_id) orders,
      count(DISTINCT CASE WHEN i.request_id IS NOT NULL THEN r.uid END) buyers,
      coalesce(sum(i.amount_cents),0) sales_cents`;
    const total=db.prepare('SELECT '+counts+scope).get(...args);
    const grouped=(id,name)=>db.prepare(
      'SELECT '+id+' id, '+name+' name, '+counts+scope+
      ' GROUP BY '+id+' ORDER BY sales_cents DESC,spend_micros DESC,clicks DESC,id'
    ).all(...args);
    const media=grouped('m.id','m.name');
    const ads=grouped('a.id','a.headline');
    const receipts=db.prepare(`
      SELECT i.order_id,i.quantity,i.product_id,i.amount_cents,o.occurred_at,
        r.request_id,r.ad_id,r.clicked_at,r.site_member_id,a.headline,m.name AS media
      ${scope} AND i.request_id IS NOT NULL
      ORDER BY o.occurred_at DESC,r.request_id LIMIT 30`).all(...args);
    const organic=owner===null ? db.prepare(`
      SELECT count(*) AS lines,coalesce(sum(i.amount_cents),0) AS cents
      FROM conversion_items i JOIN conversion_orders o USING(order_id)
      WHERE o.traffic=? AND i.request_id IS NULL`).get(traffic) : null;
    return {traffic,total,media,ads,receipts,organic};
  }

  app.post('/api/partner/conversions',(req,res)=>{
    res.set('Cache-Control','private, no-store');
    const member=apiAuth(req,res,'advertiser');
    if (!member) return;
    if (member.id!==config.shopMemberId) return res.status(403).json({ok:false,error:'Only the shop can report purchases'});
    try { return res.json(record(req.body)); }
    catch (error) {
      if ([400,409].includes(error.status)) return res.status(error.status).json({ok:false,error:error.message});
      console.error('[conversions] write failed',error.code);
      return res.status(503).json({ok:false,error:'Conversion storage unavailable'});
    }
  });

  for (const role of ['admin','advertiser']) {
    app.get('/'+role+'/outcomes',auth.requireRole(role),asyncHandler(async (req,res)=>{
      const owner=role==='admin' ? null : req.user.member_id;
      if (role==='advertiser' && !positive(owner)) return res.sendStatus(403);
      const traffic=typeof req.query.traffic==='string' && Object.hasOwn(labels,req.query.traffic) ? req.query.traffic : 'live';
      const data=report(traffic,owner);
      const pages=Math.max(1,Math.ceil(data.ads.length/12));
      const page=Math.min(pages,Math.max(1,Number.parseInt(req.query.page,10)||1));
      res.set('Cache-Control','private, no-store');
      return renderPage(req,res,'outcomes',{
        active:'outcomes',title:'转化效果',labels,role,page,pages,...data,
        ads:data.ads.slice((page-1)*12,page*12),
      });
    }));
  }
  return {record,report};
}

module.exports=install;
