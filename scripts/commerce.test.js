'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const commerce=require('../apps/shop/lib/commerce');

function fixture(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE products(id INTEGER PRIMARY KEY,name TEXT,brand TEXT,image TEXT,price_cents INTEGER,stock INTEGER);
    INSERT INTO products VALUES (1,'镜头','镜头厂','/1',11355,2),(2,'耳机','耳机厂','/2',19900,5),(3,'缺货','A','/3',100,0);
  `);
  const routes=new Map(), calls=[];
  const backend={
    app:{get:(path,fn)=>routes.set('GET '+path,fn),post:(path,fn)=>routes.set('POST '+path,fn),use:()=>{}},
    config:{baseUrl:'http://localhost:3001'}, db,
    isAllowed:()=>true, revokedAt:()=>0, renderPage:(_req,_res,_page,data)=>data,
    platform:{async convert(payload) {
      calls.push(payload);
      return {ok:true,data:{ok:true,attributed:[{product_id:1,ad_id:88,request_id:'ad123'}]}};
    }},
    now:()=>Date.parse('2026-01-01T00:00:00.000Z'), startWorker:false,
  };
  return {db,calls,routes,backend,install:()=>commerce(backend)};
}

test('checkout locks the reviewed price and cart, snapshots prices, deduplicates a second submit and isolates buyers',t=>{
  const {db,install}=fixture(t);
  const model=install();
  model.add('a',1);
  model.add('a',1);
  model.add('b',1);
  const saved=model.cart('a');
  assert.equal(saved.items.length,1);
  assert.equal(saved.items[0].quantity,1);
  assert.throws(()=>model.checkout('b',saved.checkoutId,true,'live'));
  model.update('a',1,2,saved.items[0].version);
  assert.throws(()=>model.update('a',1,0,saved.items[0].version));
  assert.throws(()=>model.checkout('a',saved.checkoutId,true,'live'));
  const revised=model.cart('a');
  db.exec('UPDATE products SET price_cents=10001 WHERE id=1');
  assert.throws(()=>model.checkout('a',revised.checkoutId,true,'live'));
  model.add('a',2);
  const token=model.cart('a').checkoutId;
  const id=model.checkout('a',token,true,'live');
  db.exec('UPDATE products SET price_cents=77 WHERE id=1');
  model.add('a',2);
  assert.equal(model.checkout('a',token,true,'live'),id);
  assert.equal(model.cart('a').items[0].product_id,2);
  assert.equal(model.cart('b').items[0].product_id,1);
  assert.equal(model.order('b',id),null);
  assert.equal(model.order('a',id).total_cents,39902);
  assert.equal(model.order('a',id).items[0].unit_cents,10001);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,1);
  assert.equal(db.prepare('SELECT stock FROM products WHERE id=1').get().stock,2);
  assert.throws(()=>model.add('a',1));
  assert.equal(model.cart('b').items[0].available,2);
});

test('invalid quantity, a concurrent stock change or a failed line insert cannot partially consume a basket',t=>{
  const {db,install}=fixture(t);
  const model=install();
  for (const product of [0,-1,1.5,99,3]) assert.throws(()=>model.add('u',product));
  model.add('u',1);model.add('u',2);
  const {items,checkoutId}=model.cart('u');
  for (const n of [-1,1.5,100,3,NaN]) assert.throws(()=>model.update('u',1,n,items[0].version));
  db.exec('UPDATE products SET stock=0 WHERE id=2');
  assert.throws(()=>model.checkout('u',checkoutId,true,'live'));
  db.exec("UPDATE products SET stock=5 WHERE id=2; CREATE TEMP TRIGGER stop BEFORE INSERT ON order_items WHEN NEW.product_id=2 BEGIN SELECT RAISE(ABORT,'line failed'); END;");
  assert.throws(()=>model.checkout('u',checkoutId,true,'live'),/line failed/);
  for (const table of ['orders','order_items']) assert.equal(db.prepare('SELECT COUNT(*) n FROM '+table).get().n,0);
  assert.equal(model.cart('u').items.length,2);
  model.update('u',1,0,items[0].version);
  assert.equal(model.cart('u').items.length,1);
});

test('conversion delivery survives a restart and lost reply, with one attempt per lease and immutable amounts',async t=>{
  const {db,backend,install}=fixture(t);
  const attempts=[];
  backend.platform.convert=async data=>{
    attempts.push(data);
    if(attempts.length===1) throw Error('lost acknowledgement');
    return {ok:true,data:{ok:true,attributed:[{product_id:1,ad_id:88,request_id:'abc'}]}};
  };
  const first=install();
  first.add('u',1);
  first.update('u',1,2,first.cart('u').items[0].version);
  const orderId=first.checkout('u',first.cart('u').checkoutId,true,'test');
  await first.drain();
  db.exec('UPDATE products SET price_cents=777 WHERE id=1');
  assert.equal(first.order('u',orderId).sync_state,'pending');
  await install().drain();
  assert.equal(attempts.length,1);
  backend.now=()=>Date.parse('2026-01-01T00:01:00.000Z');
  const second=install();
  await Promise.all([second.drain(),install().drain()]);
  assert.equal(attempts.length,2);
  assert.deepEqual(attempts[0],attempts[1]);
  assert.deepEqual(attempts[1],{order_id:orderId,uid:'u',traffic:'test',occurred_at:'2026-01-01T00:00:00.000Z',
    items:[{product_id:1,amount_cents:22710,quantity:2}]});
  assert.equal(second.order('u',orderId).sync_state,'synced');
  assert.equal(second.order('u',orderId).items[0].request_id,'abc');
});

test('an opt-out and an old order after revocation never send purchase events',async t=>{
  const {calls,backend,install}=fixture(t);
  const a=install();
  for(const uid of ['private','revoked','disabled']) {
    a.add(uid,1);
    a.checkout(uid,a.cart(uid).checkoutId,uid!=='private','live');
  }
  backend.revokedAt=uid=>uid==='revoked'?Date.parse('2026-01-01T00:00:10.000Z'):0;
  backend.isAllowed=uid=>uid!=='disabled';
  await install().drain();
  assert.equal(calls.length,0);
});

test('a rejected order requires an explicit retry by its owner',async t=>{
  const {backend,install,calls}=fixture(t);
  backend.platform.convert=async payload=>{calls.push(payload);return {ok:false,status:400};};
  const model=install();
  model.add('u',1);
  const id=model.checkout('u',model.cart('u').checkoutId,true,'live');
  await model.drain();await model.drain();
  assert.equal(calls.length,1);
  assert.equal(model.order('u',id).sync_state,'failed');
  assert.throws(()=>model.retry('other',id));
  model.retry('u',id);
  await model.drain();
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0],calls[1]);
});
