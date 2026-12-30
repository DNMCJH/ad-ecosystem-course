'use strict';
const {randomUUID,createHash}=require('node:crypto');
const MAX_LINES=12, MAX_UNITS=99, MAX_PRICE=9999999999;
const LEASE_MS=15000, MAX_ATTEMPTS=8;

class BasketError extends Error {}
function check(valid,message) {
  if(!valid) throw new BasketError(message);
}

module.exports=function commerce({app,db,platform,renderPage,isAllowed,revokedAt,now=Date.now,startWorker=true}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cart_items(
      uid TEXT NOT NULL, product_id INTEGER NOT NULL, quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 99),
      version TEXT NOT NULL, PRIMARY KEY(uid,product_id)
    );
    CREATE TABLE IF NOT EXISTS orders(
      order_id TEXT PRIMARY KEY, uid TEXT NOT NULL, checkout_id TEXT NOT NULL UNIQUE,
      total_cents INTEGER NOT NULL CHECK(total_cents>0), occurred_at TEXT NOT NULL,
      traffic TEXT NOT NULL CHECK(traffic IN ('live','test')),
      sync_state TEXT NOT NULL CHECK(sync_state IN ('pending','synced','private','failed')),
      attempts INTEGER NOT NULL DEFAULT 0, retry_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS order_items(
      order_id TEXT NOT NULL REFERENCES orders(order_id), product_id INTEGER NOT NULL,
      name TEXT NOT NULL, image TEXT NOT NULL, unit_cents INTEGER NOT NULL CHECK(unit_cents>0),
      quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 99),
      ad_id INTEGER, request_id TEXT, PRIMARY KEY(order_id,product_id)
    );
    CREATE INDEX IF NOT EXISTS idx_orders_owner ON orders(uid,occurred_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_due ON orders(retry_at) WHERE sync_state='pending';
  `);

  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result=fn();
      db.exec('COMMIT');
      return result;
    } catch(error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  // Each visitor consumes a personal demo allowance. Public users cannot exhaust
  // the inventory of other students. Checkout serializes the availability check.
  const bought=db.prepare(`SELECT COALESCE(SUM(i.quantity),0) n FROM orders o
    JOIN order_items i ON o.order_id=i.order_id WHERE o.uid=? AND i.product_id=?`);
  const available=(uid,id,stock)=>Number.isSafeInteger(stock)?Math.max(0,stock-bought.get(uid,id).n):0;
  const count=db.prepare('SELECT count(*) lines,COALESCE(SUM(quantity),0) units FROM cart_items WHERE uid=?');
  const contents=db.prepare(`SELECT c.product_id,c.quantity,c.version,p.name,p.image,p.price_cents,p.stock
    FROM cart_items c LEFT JOIN products p ON p.id=c.product_id WHERE c.uid=? ORDER BY c.product_id`);
  const validPrice=cents=>Number.isSafeInteger(cents) && cents>0 && cents<=MAX_PRICE;
  function cart(uid) {
    const items=contents.all(uid).map(item=>({...item,
      available:available(uid,item.product_id,item.stock), valid:validPrice(item.price_cents)}));
    const total=items.reduce((sum,i)=>sum+(i.valid?i.quantity*i.price_cents:0),0);
    // A random per-line version changes on mutation, including remove + re-add.
    // A checkout also becomes stale if the merchant edits the product or price.
    const snapshot=items.map(i=>[i.product_id,i.version,i.quantity,i.name,i.price_cents]);
    const checkoutId=createHash('sha256').update(JSON.stringify([uid,snapshot])).digest('hex');
    return {items,total,checkoutId,ready:items.length>0 && items.every(i=>i.valid && i.quantity<=i.available)};
  }

  function add(uid,id) {
    transaction(()=>{
      check(Number.isSafeInteger(id) && id>0,'商品编号无效');
      const product=db.prepare('SELECT stock,price_cents FROM products WHERE id=?').get(id);
      check(product && validPrice(product.price_cents),'该商品暂时无法购买');
      check(available(uid,id,product.stock)>0,'该商品已售罄');
      if(db.prepare('SELECT 1 FROM cart_items WHERE uid=? AND product_id=?').get(uid,id)) return;
      check(count.get(uid).lines<MAX_LINES,'每单最多 12 种商品，请先结算。');
      db.prepare('INSERT INTO cart_items(uid,product_id,quantity,version) VALUES(?,?,1,?)').run(uid,id,randomUUID());
    });
  }

  function update(uid,id,quantity,version) {
    transaction(()=>{
      check(Number.isSafeInteger(quantity) && quantity>=0 && quantity<=MAX_UNITS,'数量无效');
      const line=cart(uid).items.find(i=>i.product_id===id);
      check(line && line.version===version,'购物车已更新，请核对数量后再试。');
      if (!quantity) {
        db.prepare('DELETE FROM cart_items WHERE uid=? AND product_id=?').run(uid,id);
      } else {
        check(quantity<=line.available,'超出当前可购买数量。');
        db.prepare('UPDATE cart_items SET quantity=?,version=? WHERE uid=? AND product_id=?')
          .run(quantity,randomUUID(),uid,id);
      }
    });
  }

  function checkout(uid,token,consent,traffic) {
    return transaction(()=>{
      check(typeof token==='string' && /^[0-9a-f]{64}$/.test(token),'结算凭证无效，请重新核对购物车。');
      const existing=db.prepare('SELECT order_id FROM orders WHERE uid=? AND checkout_id=?').get(uid,token);
      if (existing) return existing.order_id;
      const basket=cart(uid);
      check(basket.checkoutId===token,'商品或购物车已变化，请核对当前价格和数量后重新下单。');
      check(basket.ready,'请检查购物车内商品的库存和数量。');
      const id=randomUUID(),time=now();
      const send=consent && isAllowed(uid) && time>revokedAt(uid);
      db.prepare(`INSERT INTO orders(order_id,uid,checkout_id,total_cents,occurred_at,traffic,sync_state,retry_at)
        VALUES(?,?,?,?,?,?,?,?)`).run(id,uid,token,basket.total,new Date(time).toISOString(),traffic,
          send?'pending':'private',send?time:null);
      const item=db.prepare(`INSERT INTO order_items(order_id,product_id,name,image,unit_cents,quantity)
        VALUES(?,?,?,?,?,?)`);
      for (const p of basket.items) item.run(id,p.product_id,p.name,p.image||'',p.price_cents,p.quantity);
      db.prepare('DELETE FROM cart_items WHERE uid=?').run(uid);
      return id;
    });
  }

  const lines=db.prepare('SELECT * FROM order_items WHERE order_id=? ORDER BY product_id');
  function order(uid,id) {
    const row=db.prepare('SELECT * FROM orders WHERE uid=? AND order_id=?').get(uid,id);
    return row ? {...row,items:lines.all(id)} : null;
  }

  // Claim one bounded lease, release the database lock, then contact the platform.
  // A lost acknowledgement reuses the same order ID, timestamp and price snapshot.
  const claim=db.prepare(`UPDATE orders SET retry_at=?, attempts=attempts+1
    WHERE sync_state='pending' AND order_id=? AND retry_at<=? RETURNING *`);
  const finish=db.prepare(`UPDATE orders SET retry_at=?,sync_state=?
    WHERE order_id=? AND sync_state='pending' AND attempts=?`);
  const mark=db.prepare('UPDATE order_items SET ad_id=?,request_id=? WHERE order_id=? AND product_id=?');
  function revoked(row) {
    return !isAllowed(row.uid) || Date.parse(row.occurred_at)<=revokedAt(row.uid);
  }
  async function deliver(id) {
    const time=now();
    const row=claim.get(time+LEASE_MS,id,time);
    if (!row) return;
    const n=row.attempts;
    if (revoked(row)) return finish.run(null,'private',id,n);
    if (n>MAX_ATTEMPTS) return finish.run(null,'failed',id,n);
    const items=lines.all(id).map(({product_id,quantity,unit_cents})=>({product_id,quantity,amount_cents:unit_cents*quantity}));
    let result;
    try {
      result=await platform.convert({order_id:id,uid:row.uid,occurred_at:row.occurred_at,traffic:row.traffic,items});
    } catch { result={ok:false,status:0}; }
    const matches=result?.data?.attributed;
    const valid=result?.ok && result.data?.ok===true && Array.isArray(matches) &&
      matches.every(m=>items.some(i=>i.product_id===m.product_id) && Number.isSafeInteger(m.ad_id) && typeof m.request_id==='string');
    if(revoked(row) || (valid && result.data.ignored)) return finish.run(null,'private',id,n);
    if(!valid) {
      const status=result?.status;
      const retry=n<MAX_ATTEMPTS && (!status || status<300 || status>=500 || [408,429].includes(status));
      return finish.run(retry ? now()+5000*2**(n-1) : null,retry?'pending':'failed',id,n);
    }
    transaction(()=>{
      if(!finish.run(null,'synced',id,n).changes) return;
      for(const m of matches) mark.run(m.ad_id,m.request_id,id,m.product_id);
    });
  }
  function retry(uid,id) {
    const result=db.prepare(`UPDATE orders SET retry_at=?,attempts=0,sync_state='pending'
      WHERE uid=? AND order_id=? AND sync_state='failed'`).run(now(),uid,id);
    check(result.changes===1,'该订单无法重新同步。');
  }

  let working=false;
  async function drain() {
    if(working) return;
    working=true;
    try {
      const due=db.prepare(`SELECT order_id FROM orders WHERE sync_state='pending' AND retry_at<=?
        ORDER BY retry_at LIMIT 4`).all(now());
      await Promise.all(due.map(row=>deliver(row.order_id)));
    } finally { working=false; }
  }
  if(startWorker) {
    const tick=()=>drain().catch(err=>console.error('[orders] retry queue',err.code));
    setInterval(tick,3000).unref();
    tick();
  }

  function wrap(fn) {
    return async (req,res,next)=>{
      try {
        if(req.method==='POST' && req.get('Sec-Fetch-Site') && req.get('Sec-Fetch-Site')!=='same-origin') return res.sendStatus(403);
        await fn(req,res,req.viewer.uid);
      } catch(error) {
        if(error instanceof BasketError) {
          const dest=req.path==='/orders/retry'?'/orders':'/cart';
          return res.redirect(303,dest+'?err='+encodeURIComponent(error.message));
        }
        next(error);
      }
    };
  }
  const integer=value=>typeof value==='string' && /^(0|[1-9]\d*)$/.test(value)?Number(value):NaN;
  app.use((req,res,next)=>{
    res.locals.cartCount=count.get(req.viewer.uid).units;
    res.locals.commerceAvailable=(id,stock)=>available(req.viewer.uid,id,stock);
    next();
  });
  app.get('/cart',wrap((req,res,uid)=>renderPage(req,res,'cart',{
    title:'购物车 · 星海商城',active:'cart',basket:cart(uid),tracking:req.personalized,
  })));
  app.post('/cart/add',wrap((req,res,uid)=>{
    add(uid,integer(req.body.product_id));
    res.redirect(303,'/cart');
  }));
  app.post('/cart/update',wrap((req,res,uid)=>{
    update(uid,integer(req.body.product_id),integer(req.body.quantity),req.body.version);
    res.redirect(303,'/cart');
  }));
  app.post('/orders/checkout',wrap(async(req,res,uid)=>{
    const id=checkout(uid,req.body.checkout_id,req.personalized,req.traffic);
    await deliver(id);
    res.redirect(303,'/orders/'+id);
  }));
  app.post('/orders/retry',wrap(async(req,res,uid)=>{
    const id=String(req.body.order_id||'');
    retry(uid,id);
    await deliver(id);
    res.redirect(303,'/orders/'+id);
  }));
  app.get('/orders',wrap((req,res,uid)=>{
    const page=Math.max(1,Math.min(integer(req.query.page)||1,1000000));
    const rows=db.prepare(`SELECT * FROM orders WHERE uid=? ORDER BY occurred_at DESC,rowid DESC LIMIT 11 OFFSET ?`)
      .all(uid,(page-1)*10);
    return renderPage(req,res,'orders',{title:'我的订单 · 星海商城',active:'orders',page,more:rows.length>10,
      orders:rows.slice(0,10).map(o=>({...o,items:lines.all(o.order_id)}))});
  }));
  app.get('/orders/:id',wrap((req,res,uid)=>{
    const data=order(uid,req.params.id);
    if(!data) return res.status(404).send('未找到当前访客的订单。');
    return renderPage(req,res,'order',{title:'模拟订单 · 星海商城',active:'orders',order:data});
  }));
  return {add,update,cart,order,checkout,drain,retry};
};
