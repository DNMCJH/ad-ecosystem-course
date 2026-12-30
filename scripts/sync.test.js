'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
require('../apps/shop/config').dbFile=':memory:';
require('../apps/adplatform/config').dbFile=':memory:';
require('../apps/shop/seed');
require('../apps/adplatform/seed');
const store=require('../apps/shop/db');
const ads=require('../apps/adplatform/db');
const profiles=require('../apps/adplatform/lib/profiles');
const product=store.prepare('SELECT * FROM products WHERE id=1').get();
const event=id=>store.prepare('SELECT * FROM browse_events WHERE event_id=?').get(id);
const queue=(send,clock)=>require('../apps/shop/lib/view-queue').createQueue(store,send,clock);
const payload=(uid,eventId,createdAt)=>({uid,event_id:eventId,category:'数码',tags:'摄影',occurred_at:createdAt});

test('delayed delivery preserves event time and never revives a cleared profile',()=>{
  const now=Date.now(), past=new Date(now-60000).toISOString();
  profiles.clearProfile('removed');
  profiles.recordView(payload('removed','delayed-clear',past));
  assert.equal(profiles.getProfile('removed').profile,null);
  profiles.recordView(payload('late','late-time',past));
  assert.equal(ads.prepare('SELECT created_at FROM track_events WHERE event_id=?').get('late-time').created_at,past);
  for(const stamp of ['invalid',new Date(now+60000).toISOString(),new Date(now-90000000).toISOString()]) {
    assert.throws(()=>profiles.recordView(payload('invalid','bad-'+stamp,stamp)),RangeError);
  }
  assert.equal(profiles.getProfile('invalid').profile,null);
});

test('restart and concurrent workers recover a lost acknowledgement exactly once',async()=>{
  let now=Date.now()-40000;
  const clock=()=>now;
  const attempts=[];
  async function send({viewer,eventId,createdAt}) {
    attempts.push(eventId);
    const result=profiles.recordView(payload(viewer.uid,eventId,createdAt));
    if(attempts.length===1) throw Error('response lost');
    assert.equal(result.duplicate,true);
    return {ok:true,status:200};
  }
  const first=await queue(send,clock).record({uid:'resend'},product);
  assert.ok(first.retrying);
  assert.equal(event(first.eventId).synced,0);
  await queue(send,clock).drain();
  assert.equal(attempts.length,1);
  now+=30000;
  await Promise.all([queue(send,clock).drain(),queue(send,clock).drain()]);
  assert.deepEqual(attempts,[first.eventId,first.eventId]);
  assert.equal(event(first.eventId).synced,1);
  assert.equal(event(first.eventId).retry_at,null);
  assert.equal(profiles.getProfile('resend').profile.total_events,1);
  assert.equal(profiles.getProfile('resend').categories[0].weight,3);
});

test('permanent rejection and eight failed attempts stop retrying',async()=>{
  for(const [status,expected] of [[400,1],[503,8]]) {
    let now=Date.now(),calls=0;
    const worker=queue(async()=>{calls++;return {ok:false,status,error:'failed'};},()=>now);
    const result=await worker.record({uid:'failed'+status},product);
    for(let i=0;i<10;i++) {now+=3600000;await worker.drain();}
    assert.equal(calls,expected);
    const row=event(result.eventId);
    assert.equal(row.synced,0);
    assert.equal(row.retry_at,null);
    assert.equal(row.sync_attempts,expected);
    assert.equal(row.sync_error,'failed');
  }
});

test('a crashed sender leaves a recoverable lease, but old fixtures are not replayed',async()=>{
  let now=Date.now(),sent=[];
  const worker=queue(async({eventId})=>{sent.push(eventId);return {ok:true};},()=>now);
  const insert=store.prepare("INSERT INTO browse_events (event_id,uid,product_id,category,created_at,retry_at) VALUES(?,'crash',1,'数码',?,?)");
  insert.run('leased',new Date(now).toISOString(),now+10000);
  insert.run('old-fixture',new Date(now).toISOString(),null);
  await worker.drain();
  assert.deepEqual(sent,[]);
  now+=11000;
  await worker.drain();
  assert.deepEqual(sent,['leased']);
});
