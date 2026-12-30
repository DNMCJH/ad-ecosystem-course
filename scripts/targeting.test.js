// Exercise the production engine with disposable, independently labelled fixtures.
const test = require('node:test');
const assert = require('node:assert/strict');
require('../apps/adplatform/config').dbFile = ':memory:';
require('../apps/adplatform/seed');
const db = require('../apps/adplatform/db');
const engine = require('../apps/adplatform/lib/engine');
const stats = require('../apps/adplatform/lib/stats');
const fmt = require('../apps/adplatform/lib/format');
const codes = ['news_home_top', 'social_feed_1'];
const products = [
  ['数码', '耳机,音乐,降噪', 2], ['数码', '摄影,相机,微单', 1],
  ['运动', '轻量,运动,跑鞋', 3], ['运动', '户外,运动,帐篷', 6],
  ['家居', '助眠,香薰', 4], ['美妆', '护肤,精华', 5],
];
let serial = 0;
function view(uid, [category, tags]) {
  engine.recordView({ uid, category, tags, event_id: 'event' + ++serial });
}
function deliver(uid) {
  const slot = db.prepare('SELECT * FROM slots WHERE code = ?').get(codes[0]);
  return engine.pickAd({ siteMemberId: slot.member_id, slot, uid });
}

test('cold tie after collapsing two back-to-back refreshes: latest distinct view wins all ordered pairs', () => {
  let correct = 0, ordinary = 0;
  const wrong = [];
  for (const first of products) for (const last of products) {
    const uid = 'pair' + serial;
    view(uid, first);
    view(uid, first);
    view(uid, last);
    for (const row of engine.compareAds(uid, codes)) {
      if (row.personalized?.id === last[2]) correct++;
      else wrong.push([first[2], last[2], row.personalized?.id]);
      if (row.ordinary?.id === last[2]) ordinary++;
    }
  }
  console.log({correct, ordinary, cases: 72, firstMiss: wrong[0]});
  assert.equal(correct, 72);
  assert.equal(ordinary, 12);
});
test('expired intent falls back to profile, clearing interests cannot resurrect tracking history', () => {
  view('old', products[0]);
  view('old', products[0]);
  view('old', products[1]);
  db.exec("UPDATE track_events SET created_at='2000-01-01T00:00:00.000Z' WHERE uid='old'");
  assert.equal(deliver('old').ad.id, 2);
  db.exec("DELETE FROM user_interest WHERE uid='old'");
  assert.equal(deliver('old').match, 'fallback');
});
test('comparison excludes disabled slots and high floors, no tracking writes', () => {
  const before = db.prepare('SELECT count(*) n FROM ad_requests').get();
  db.exec('SAVEPOINT sandbox');
  try {
    db.exec("UPDATE slots SET status='paused' WHERE code='news_home_top'; UPDATE slots SET floor_cents=999999 WHERE code='social_feed_1'");
    const [off, high] = engine.compareAds('pair0', codes);
    assert.equal(off.available, false);
    assert.equal(high.personalized, null);
    assert.deepEqual(db.prepare('SELECT count(*) n FROM ad_requests').get(), before);
  } finally { db.exec('ROLLBACK TO sandbox; RELEASE sandbox'); }
});
test('live ranking and accounting exclude historical fixtures and distinguish same-winner matches', () => {
  db.exec('DELETE FROM ad_requests WHERE request_id NOT LIKE \'seed_req_%\'');
  deliver('fresh');
  view('fresh', products[0]);
  deliver('fresh');
  view('fresh', products[1]);
  const result = deliver('fresh');
  assert.equal(result.ad.id, 1);
  engine.recordClick(result.request_id, 5);
  engine.recordImpression(result.request_id, 5);
  const { live } = stats.adminSummary();
  assert.deepEqual([live.requests, live.matches, live.switches, live.impressions, live.clicks], [3,2,1,1,1]);
  assert.deepEqual([live.spend, live.publisher, live.platform], [12000,8400,3600]);
  assert.equal(live.discrepancies, 0);
  assert.equal(stats.ledgerRows(1).length, 3);
  const entries = stats.ledgerRows(30, result.request_id.slice(0,8));
  assert.deepEqual(entries.map(e => e.amount_micros), [12000,8400,3600]);
  db.prepare("DELETE FROM ledger WHERE request_id=? AND entry_type='publisher_credit'").run(result.request_id);
  assert.equal(stats.adminSummary().live.discrepancies, 1);
});
test('small balances and undefined rates stay distinguishable', () => {
  assert.equal(fmt.moneyFromMicros(2850), '¥0.00285');
  assert.equal(fmt.moneyFromMicros(0), '¥0.00');
  assert.equal(fmt.percent(0,0), '—');
});
test('business days use Shanghai midnight and count only eligible inventory', () => {
  assert.deepEqual(stats.dayKeys(2, new Date('2026-12-31T16:00:00Z')), ['2026-12-31','2027-01-01']);
  db.exec('SAVEPOINT inventory');
  try {
    db.exec("UPDATE campaigns SET end_at='1999-01-01' WHERE id=2; UPDATE members SET status='suspended' WHERE id=2");
    assert.equal(stats.adminSummary().eligible, 3);
  } finally { db.exec('ROLLBACK TO inventory; RELEASE inventory'); }
});

const draft = {
  headline:'Time boundary', category:'数码', landing_url:'http://127.0.0.1:3001/product/1',
  bid_cents:100, budget_cents:100, start_at:'2030-01-01T00:15', end_at:'2030-01-01T01:15',
};
test('partner form times are compared as instants across the Shanghai date boundary', () => {
  const created = engine.createPartnerAd({ member:{id:1}, payload:draft });
  const plan = db.prepare('SELECT start_at,end_at FROM campaigns WHERE id=?').get(created.campaign_id);
  assert.equal(plan.start_at,'2029-12-31T16:15:00.000Z');
  assert.equal(plan.end_at,'2029-12-31T17:15:00.000Z');
});
test('invalid windows and bids fail without creating drafts or mutating budget', () => {
  const count = db.prepare('SELECT COUNT(*) n FROM campaigns');
  const before = count.get();
  for (const change of [{end_at:draft.start_at},{end_at:'bad'},{bid_cents:-1},{budget_cents:1},{budget_cents:100.5}]) {
    const result = engine.createPartnerAd({member:{id:1}, payload:{...draft,...change}});
    assert.ok(result.error, JSON.stringify(change));
  }
  assert.deepEqual(count.get(),before);
});

test('a floor applies to one placement only, including exact equality and stable ties', () => {
  view('cutoff', products[1]);
  db.exec('SAVEPOINT cutoff');
  try {
    db.exec("UPDATE slots SET floor_cents=1200 WHERE code='news_home_top'; UPDATE slots SET floor_cents=1201 WHERE code='social_feed_1'");
    const [news, social] = engine.compareAds('cutoff',codes);
    assert.deepEqual([news.personalized.id,social.personalized.id], [1,2]);
    assert.equal(deliver('cutoff').ad.id, 1);
    db.exec("UPDATE ads SET bid_cents=4500 WHERE id=1");
    assert.equal(deliver('cold').ad.id,1);
  } finally { db.exec('ROLLBACK TO cutoff; RELEASE cutoff'); }
});

test('campaign artwork only accompanies the matching course creative', () => {
  const image = require('../apps/adplatform/lib/creative-image');
  const original = {headline:'把春天装进取景框', image_url:'/assets/ads/x1-camera.svg'};
  assert.equal(image.spread(original), '/campaigns/x1-camera.webp');
  assert.equal(image.spread({...original, headline:'Custom campaign'}), null);
  assert.equal(image.spread({...original, image_url:'https://example.org/assets/ads/x1-camera.webp'}), null);
});
