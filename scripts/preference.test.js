const test = require('node:test');
const assert = require('node:assert/strict');
require('../apps/adplatform/config').dbFile = ':memory:';
require('../apps/adplatform/seed');
const db = require('../apps/adplatform/db');
const engine = require('../apps/adplatform/lib/engine');
const now = Date.now();
const ago = minutes => new Date(now - minutes * 60000).toISOString();
const slots = ['news_home_top','social_feed_1'];
const news = db.prepare('SELECT * FROM slots WHERE code=?').get(slots[0]);
const goods = [
  ['数码','相机,微单,摄影',1], ['数码','耳机,通勤,音乐',2],
  ['运动','跑鞋,运动,跑步',3], ['家居','香薰,助眠,生活',4],
  ['美妆','护肤,保湿,精华',5], ['运动','户外,露营,帐篷',6],
];
let serial = 0;
function browse(uid, [category,tags], minutes, event_id='pref-'+(++serial)) {
  return engine.recordView({uid,category,tags,event_id}, ago(minutes));
}
const preview = uid => engine.compareAds(uid,slots,ago(0));
const winner = uid => preview(uid)[0].personalized;
const serve = uid => engine.pickAd({siteMemberId:news.member_id,slot:news,uid},ago(0));

test('four separate days outweigh one detour, then sustained change wins across both sites', () => {
  let stable=0, shifted=0;
  for (const a of goods) for (const b of goods) {
    if (a===b) continue;
    const uid='days'+a[2]+'-'+b[2];
    const before = uid+'-noise';
    for (const day of [4,3,2,1]) browse(before,a,day*1440);
    browse(before,b,0);
    for (const row of preview(before)) if (row.personalized.id===a[2]) stable++;
    for (const day of [7,6,5,4]) browse(uid,a,day*1440);
    for (const day of [3,2,1,0]) browse(uid,b,day*1440);
    for (const row of preview(uid)) if(row.personalized.id===b[2]) shifted++;
  }
  console.log({stable,shifted,cases:60});
  assert.equal(stable,60);
  assert.equal(shifted,60);
});

test('a sustained new topic survives an unrelated last click after a longer habit', () => {
  for(const [old,current,noise] of [[0,2,3],[2,4,1],[4,3,5],[3,0,2],[0,1,4]]) {
    const uid='drift'+old+'-'+current;
    for(let day=12;day>=4;day--) browse(uid,goods[old],day*1440);
    for(const d of [3,2,1]) browse(uid,goods[current],d*1440);
    browse(uid,goods[noise],0);
    assert.equal(engine.describeProfile(uid,ago(0)).trendAdjusted,true);
    for (const row of preview(uid)) assert.equal(row.personalized.id,goods[current][2],uid);
  }
});

test('two equally recurring topics keep their history, despite the last click', () => {
  for(const d of [9,8,7,6,5,4,3,1]) browse('balanced',goods[0],d*1440);
  for(const d of [2,0]) browse('balanced',goods[2],d*1440);
  assert.equal(engine.describeProfile('balanced',ago(0)).trendAdjusted,false);
  assert.equal(winner('balanced').id,1);
});

test('one noisy view does not erase a history, including same-category alternatives', () => {
  for(const [old,accidental] of [[0,1],[0,3],[2,5],[3,4]]) {
    const uid='noise'+old+accidental;
    for(const d of [4,3,2,1]) browse(uid,goods[old],1440*d);
    browse(uid,goods[accidental],0);
    assert.equal(winner(uid).id,goods[old][2],uid);
    assert.equal(serve(uid).ad.id,goods[old][2]);
  }
});

test('browsing several camera accessories beats an isolated blanket, with no exact SKU required', () => {
  for(const [i,tag] of ['三脚架','定焦镜头','相机包'].entries()) browse('mix',['数码',tag+',摄影'],4-i);
  browse('mix',['家居','针织盖毯,织物,家居'],0);
  assert.equal(winner('mix').id,1);
  assert.match(winner('mix').reason,/摄影/);
});

test('burst refresh, tag order, event retries and padding do not manufacture a durable preference', () => {
  const uid='burst';
  for (const d of [3,2,1]) browse(uid,goods[0],d*1440);
  for (let i=0;i<40;i++) browse(uid,['运动',i%2?'跑步,跑鞋,运动':'运动,跑鞋,跑步,跑步'],2-i/30);
  browse(uid,goods[2],0,'retry');
  assert.equal(browse(uid,goods[2],0,'retry').duplicate,true);
  assert.equal(winner(uid).id,1);
  const summary=engine.describeProfile(uid,ago(0));
  assert.equal(summary.evidence,4);
  assert.equal(summary.top[0].category,'数码');
  assert.equal(summary.top[0].days,3);
  assert.equal(summary.top[1].days,1);
});

test('old activity fades, future activity cannot leak, visitors remain independent', () => {
  browse('past',goods[0],91*1440);
  browse('past',goods[2],-60);
  assert.equal(winner('past').matched,false);
  assert.equal(winner('past').id,2);
  browse('other',goods[4],1);
  assert.equal(winner('past').matched,false);
  assert.equal(winner('other').id,5);
});
test('same-page variety is relevant even when a different brand would be unrelated', () => {
  browse('second',goods[0],0);
  const second=engine.pickAd({siteMemberId:news.member_id,slot:news,uid:'second',exclude:[1]},ago(0));
  assert.equal(second.ad.id,2);
});

test('an impression diversifies a balanced set across media, preview does not spend or rotate', () => {
  browse('cross',goods[0],2);
  browse('cross',goods[2],1);
  const first=winner('cross');
  assert.equal(first.id,3);
  assert.deepEqual(winner('cross'),first);
  const row=serve('cross');
  assert.equal(row.ad.id,first.id);
  assert.equal(winner('cross').id,first.id);
  engine.recordImpression(row.request_id,news.member_id,ago(0));
  assert.equal(preview('cross')[1].personalized.id,1);
  const receipt=db.prepare('SELECT decision_json FROM ad_requests WHERE request_id=?').get(row.request_id);
  assert.equal(JSON.parse(receipt.decision_json).controlId,2);
  assert.equal(JSON.parse(receipt.decision_json).version,'profile-v2.1');
});


test('manual adjustments apply once. A clear is durable and old retries cannot repopulate it', () => {
  for(const d of [6,5,4,3,2,1]) browse('forget',goods[0],d*1440,'clear-'+d);
  assert.equal(winner('forget').id,1);
  engine.adjustInterest('forget','运动',18,'guest');
  assert.equal(winner('forget').category,'运动');
  engine.adjustInterest('forget','运动',-18,'guest');
  assert.equal(winner('forget').id,1);
  engine.clearProfile('forget');
  assert.equal(winner('forget').matched,false);
  assert.equal(browse('forget',goods[0],0,'clear-2').duplicate,true);
  assert.equal(engine.getProfile('forget').profile,null);
  browse('forget',goods[0],0);
  assert.equal(engine.describeProfile('forget').evidence,1);
  assert.equal(engine.describeProfile('forget').days,1);
});
test('a bounded number of new choices can outweigh an older habit', () => {
  for(let d=1;d<=14;d++) browse('drift',goods[0],d*1440);
  browse('drift',goods[2],12);
  assert.equal(winner('drift').id,1);
  for (const [i,word] of ['轻量','运动','城市','马拉松'].entries()) browse('drift',['运动','跑鞋,跑步,'+word],6-i);
  assert.equal(winner('drift').id,3);
});
test('repeated refreshes across Shanghai midnight are not two days of corroboration', () => {
  const t='2026-12-26T16:01:00.000Z';
  for(const [index,at] of ['2026-12-26T15:59:00.000Z',t].entries()) {
    engine.recordView({uid:'midnight',category:'数码',tags:'摄影,微单',event_id:'mid'+index},at);
  }
  assert.equal(engine.describeProfile('midnight',t).days,1);
});

test('click-first billing rolls back the inferred impression on a failed click write', () => {
  browse('atomic',goods[0],1);
  const req=serve('atomic');
  assert.equal(req.ad.id,1);
  const amount=db.prepare('SELECT spent_micros FROM campaigns WHERE id=1');
  const before=amount.get().spent_micros;
  db.exec(`CREATE TEMP TRIGGER reject_click BEFORE UPDATE OF clicked_at ON ad_requests
    WHEN NEW.clicked_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'test write failure'); END`);
  try {
    assert.throws(()=>engine.recordClick(req.request_id,news.member_id,ago(0)),/test write failure/);
  } finally {db.exec('DROP TRIGGER reject_click');}
  const record=db.prepare('SELECT * FROM ad_requests WHERE request_id=?').get(req.request_id);
  assert.equal(record.impressed_at,null);
  assert.equal(record.clicked_at,null);
  assert.equal(record.cost_micros,0);
  assert.equal(amount.get().spent_micros,before);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ledger WHERE request_id=?').get(req.request_id).n,0);
  assert.equal(engine.recordClick(req.request_id,news.member_id,ago(0)).ok,true);
  assert.equal(amount.get().spent_micros,before+12000);
});

test('failure on the third receipt leaves no partial cost, credit or daily spend', () => {
  const row=serve('cpc-atomic');
  assert.equal(row.ad.billing_mode,'cpc');
  const spent = db.prepare('SELECT COALESCE(sum(amount_micros),0) n FROM campaign_spend WHERE campaign_id=2');
  const before=spent.get().n;
  db.exec(`CREATE TEMP TRIGGER fail_third BEFORE INSERT ON ledger WHEN NEW.entry_type='platform_credit'
    BEGIN SELECT RAISE(ABORT,'ledger test'); END`);
  try {
    assert.throws(()=>engine.recordClick(row.request_id,news.member_id,ago(0)),/ledger test/);
  } finally {db.exec('DROP TRIGGER fail_third');}
  assert.equal(spent.get().n,before);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ledger WHERE request_id=?').get(row.request_id).n,0);
  assert.equal(db.prepare('SELECT status FROM ad_requests WHERE request_id=?').get(row.request_id).status,'served');
  assert.equal(engine.recordClick(row.request_id,news.member_id,ago(0)).cost_micros,1800000);
  assert.equal(engine.recordClick(row.request_id,news.member_id,ago(0)).cost_micros,0);
});
