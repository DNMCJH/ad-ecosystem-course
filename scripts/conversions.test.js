'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const install = require('../apps/adplatform/lib/conversions');

const day = 86400000;
const epoch = Date.parse('2026-01-20T12:00:00.000Z');
const at = offset => new Date(epoch + offset).toISOString();
const config = { shopUrl:'https://projfit.top/ad-demo/shop', shopMemberId:1 };
const testUid = 'anon_qa_0123456789abcdef';
const item = (product_id, amount_cents=1000, quantity=1) => ({product_id,amount_cents,quantity});
const order = (order_id, items=[item(1)], overrides={}) => ({
  order_id, items, traffic:'live', uid:'buyer', occurred_at:at(0), ...overrides,
});

function fixture(t, allowedAt=()=>true) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`
    CREATE TABLE ads(id INTEGER PRIMARY KEY,member_id INTEGER,headline TEXT);
    CREATE TABLE members(id INTEGER PRIMARY KEY,name TEXT);
    CREATE TABLE ad_requests(request_id TEXT PRIMARY KEY,uid TEXT,traffic TEXT,ad_id INTEGER,
      site_member_id INTEGER,landing_url TEXT,created_at TEXT,impressed_at TEXT,clicked_at TEXT,cost_micros INTEGER);
    INSERT INTO members VALUES (1,'星海'),(2,'云步'),(5,'晨报'),(6,'微光');
    INSERT INTO ads VALUES (1,1,'相机'),(2,2,'跑鞋'),(3,1,'麦克风');
  `);
  const click = (id, age, path='1', uid='buyer', traffic='live', ad=1, site=5, cost=1000000) => {
    const url = path.startsWith('https') ? path : config.shopUrl+'/product/'+path;
    db.prepare('INSERT INTO ad_requests VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(id,uid,traffic,ad,site,url,at(-age-1000),at(-age-500),at(-age),cost);
  };
  const routes = new Map();
  const app = {post:(path,fn)=>routes.set(path,fn),get:(path,auth,fn)=>routes.set(path,fn)};
  const service = install({app,db,config,micId:9,allowedAt,auth:{requireRole:r=>r},
    asyncHandler:fn=>fn,apiAuth:req=>req.member,renderPage:(_req,_res,_page,locals)=>locals});
  return {db,click,routes,...service};
}

test('last same-item click across publishers, including mic alias, without double charging', t=>{
  const {db,click,record,report}=fixture(t);
  click('first',day);
  click('last',2500,'https://ad.vcbrief.site/ad-demo/shop/product/1','buyer','live',1,6);
  click('other-user',500,'1','other');
  click('mic',4000,'xinghai-m1','buyer','live',3);
  click('other-product',600,'2','buyer','live',2);
  click('external',500,'https://elsewhere.example/ad-demo/shop/product/1');
  click('future',-200);
  const charges=()=>db.prepare('SELECT sum(cost_micros) n FROM ad_requests').get().n;
  const before=charges();
  const request=order('o1',[item(9),item(1,4400,2),item(7)]);
  const expected=[{product_id:1,ad_id:1,request_id:'last'},{product_id:9,ad_id:3,request_id:'mic'}];
  assert.deepEqual(record(request).attributed,expected);
  assert.deepEqual(record({...request,items:request.items.toReversed()}).attributed,expected);
  assert.throws(()=>record(order('o1',[item(1,9000)])),{status:409});
  assert.deepEqual(record(order('o2')).attributed,[],'never go back to an older click when latest was consumed');
  assert.equal(charges(),before);
  const data=report('live',1);
  assert.equal(data.total.orders,1);
  assert.equal(data.total.conversions,2);
  assert.equal(data.total.buyers,1);
  assert.equal(data.total.sales_cents,5400);
  assert.equal(data.total.spend_micros,6000000);
  assert.equal(data.media.length,2);
  assert.equal(data.ads.length,2);
  assert.equal(data.receipts.length,2);
});

test('exact attribution boundary, organic orders and revocation cutoff',t=>{
  const {click,record,db}=fixture(t,(uid,time)=>uid!=='revoked' && !(uid==='rejoined' && time<at(-500)));
  click('inclusive',7*day);
  click('too-old',7*day+1,'2');
  click('previous-consent',700,'1','rejoined');
  click('blocked',500,'1','revoked');
  assert.deepEqual(record(order('age',[item(1),item(2)])).attributed,[{product_id:1,ad_id:1,request_id:'inclusive'}]);
  assert.deepEqual(record(order('fresh',[item(1)],{uid:'rejoined'})).attributed,[]);
  assert.equal(record(order('skip',[item(1)],{uid:'revoked'})).ignored,true);
  assert.equal(db.prepare('SELECT count(*) n FROM conversion_orders').get().n,2);
});

test('traffic and advertiser boundaries hold for amounts, orders, receipts and authorization',t=>{
  const {click,record,report,routes}=fixture(t);
  click('qa',1000,'1',testUid,'test');
  click('sim',1500,'1','buyer','simulation');
  click('live',600,'2','buyer','live',2);
  record(order('test-order',[item(1)],{uid:testUid,traffic:'test'}));
  record(order('live-order',[item(1),item(2,3400)]));
  assert.equal(report('test',1).total.sales_cents,1000);
  assert.equal(report('live',1).total.orders,0);
  assert.equal(report('live',2).total.sales_cents,3400);
  assert.equal(report('simulation').total.conversions,0);
  assert.equal(report('live').organic.lines,1);
  assert.equal(report('live',2).organic,null);
  assert.ok(!JSON.stringify(report('live',1)).includes('live-order'));
  assert.throws(()=>record(order('cross',[item(1)],{uid:testUid})),{status:400});
  const response={status(n){this.code=n;return this;},json(d){this.data=d;},set(){return this;}};
  routes.get('/api/partner/conversions')({member:{id:2},body:order('foreign')},response);
  assert.equal(response.code,403);
});

test('malformed rows fail closed and a mid-order storage failure rolls back all items', t=>{
  const {record,db}=fixture(t);
  for (const lines of [[],[item(1),item(1)],[item(1,-1)],[item(0)],[item(1,1,0.5)],[item(1,2**54)]]) {
    assert.throws(()=>record(order('invalid',lines)),{status:400});
  }
  assert.throws(()=>record(order('invalid',[item(1)],{occurred_at:'2026-02-31'})),{status:400});
  db.exec("CREATE TEMP TRIGGER fault BEFORE INSERT ON conversion_items WHEN NEW.product_id=2 BEGIN SELECT RAISE(ABORT,'line failed'); END");
  assert.throws(()=>record(order('retry',[item(1),item(2)])),/line failed/);
  for(const table of ['conversion_orders','conversion_items']) {
    assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0);
  }
  db.exec('DROP TRIGGER fault');
  assert.deepEqual(record(order('retry',[item(1),item(2)])).attributed,[]);
});
