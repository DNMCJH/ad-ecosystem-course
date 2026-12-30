const test = require('node:test');
const assert = require('node:assert/strict');
require('../apps/adplatform/config').dbFile = ':memory:';
require('../apps/adplatform/seed');
const db = require('../apps/adplatform/db');
const engine = require('../apps/adplatform/lib/engine');
const stats = require('../apps/adplatform/lib/stats');
const slot = db.prepare('SELECT * FROM slots WHERE id=1').get();
const send = (uid, at, exclude = []) => engine.pickAd({uid, slot, siteMemberId:5, exclude}, at);
const see = (row, at) => engine.recordImpression(row.request_id, 5, at);
const now = new Date().toISOString();
const preview = uid => engine.compareAds(uid,[slot.code])[0].personalized.id;

test('two confirmed views cap a creative for 24 hours at the same placement', () => {
  const first = send('cap', now);
  assert.equal(first.ad.id, 2);
  assert.equal(preview('cap'),2);
  see(first,now);
  see(first,now);
  assert.equal(db.prepare("SELECT count(*) n FROM ad_requests WHERE uid='cap' AND impressed_at IS NOT NULL").get().n,1);
  const otherIds = [1,3,4,5,6];
  const second = send('cap',now,otherIds);
  assert.equal(second.ad.id,2);
  see(second,now);
  assert.equal(send('cap',now,otherIds),null);
  assert.notEqual(preview('cap'),2);
  assert.equal(send('cap',new Date(Date.parse(now)+86400000).toISOString(),otherIds).ad.id,2);
});
test('cold visitor gets variety after a confirmed impression, previews stay read-only', () => {
  const first=send('fresh',now);
  assert.equal(preview('fresh'),first.ad.id);
  see(first,now);
  const next=preview('fresh');
  assert.notEqual(next,first.ad.id);
  assert.equal(send('fresh',now).ad.id,next);
});
test('rotate sister creatives only after visible exposure, never repeat a landing on one page', () => {
  db.exec("INSERT INTO ads(id,campaign_id,member_id,headline,landing_url,category,tags,billing_mode,bid_cents,status,created_at,updated_at) SELECT 77,campaign_id,member_id,'第二套素材',landing_url,category,tags,billing_mode,bid_cents,status,created_at,updated_at FROM ads WHERE id=1");
  // The request is evaluated at the fixed test clock. The view must already exist then.
  engine.recordView({uid:'photo',category:'数码',tags:'摄影,相机,微单',event_id:'d1'},now);
  const first = send('photo',now);
  assert.equal(first.ad.id,1);
  assert.equal(preview('photo'),1);
  assert.notEqual(send('photo',now,[1]).ad.landing_url,first.ad.landing_url);
  see(first,now);
  assert.equal(preview('photo'),77);
  assert.equal(send('photo',now).ad.id,77);
});
test('hourly pacing blocks new delivery and stale callbacks cannot overspend', () => {
  const at='2032-05-01T16:05:00.000Z';
  db.exec("UPDATE campaigns SET daily_budget_cents=24,start_at=NULL,end_at=NULL WHERE id=4");
  const a=send('day',at), b=send('day',at);
  assert.equal(a.ad.id,4);
  assert.equal(see(a,at).cost_micros,6000);
  assert.equal(see(b,at).cost_micros,0);
  assert.equal(send('day',at),null);
  assert.equal(send('another',at),null);
  assert.equal(send('day','2032-05-01T17:00:00.000Z'),null);
  assert.equal(send('another','2032-05-01T17:00:00.000Z').ad.id,4);
  assert.equal(send('day','2032-05-02T16:00:00.000Z'),null);
  assert.equal(send('another','2032-05-02T16:00:00.000Z').ad.id,4);
  assert.equal(send('day','2032-05-02T16:05:00.000Z').ad.id,4);
});
test('replay flags cannot be supplied by browser payloads or inflate live metrics', () => {
  const before = stats.adminSummary().live.requests;
  send('simulated',now);
  const r=engine.pickAd({uid:'sim_0001',slot,siteMemberId:5},now,'simulation');
  see(r,now);
  assert.equal(stats.adminSummary().live.requests,before+1);
});
