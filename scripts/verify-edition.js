// Read-only, offline audit of the local classroom fixtures and replay.
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const root = path.join(__dirname, '..', 'apps');
const folder = process.argv.includes('--demo-five') ? 'demo-five' : 'demo';
const read = site => new DatabaseSync(path.join(root,site,'data',folder,site+'.db'),{readOnly:true});
const shop=read('shop'), db=read('adplatform');
const scalar = sql => Object.values(db.prepare(sql).get())[0];
const products = shop.prepare('SELECT id,image FROM products').all();
const ads = db.prepare('SELECT id,headline,landing_url,image_url FROM ads').all();
const replay = db.prepare(`SELECT count(*) requests, count(impressed_at) impressions, count(clicked_at) clicks,
  count(distinct uid) viewers, count(distinct date(created_at,'+8 hours')) days,
  count(distinct ad_id) creatives, sum(cost_micros) debit, sum(publisher_micros) media,
  sum(platform_micros) fee FROM ad_requests WHERE traffic='simulation'`).get();
assert.equal(replay.viewers,600);
assert.equal(replay.days,30);
assert.ok(replay.creatives>=80);
assert.equal(replay.debit,replay.media+replay.fee);
assert.ok(products.length>=80 && ads.length>=90);
assert.ok(scalar('SELECT COUNT(DISTINCT member_id) FROM ads')>=15);
const browsed = shop.prepare("SELECT event_id,uid,category,tags FROM browse_events WHERE uid GLOB 'sim_*'").all();
const tracked = db.prepare("SELECT event_id,uid,payload FROM track_events WHERE uid GLOB 'sim_*'").all();
const byId = new Map(tracked.map(e=>[e.event_id,e]));
assert.equal(tracked.length,browsed.length);
assert.ok(tracked.length>=600);
for(const e of browsed) {
  const row=byId.get(e.event_id);
  assert.equal(row.uid,e.uid);
  assert.deepEqual(JSON.parse(row.payload),{category:e.category,tags:e.tags.split(',')});
}
for(let id=1001;id<=1080;id++) {
  const p=products.find(row=>row.id===id);
  assert.ok(p);
  const linked=ads.filter(a=>a.landing_url.endsWith('/product/'+id));
  assert.ok(linked.length>0);
  assert.ok(fs.existsSync(path.join(root,'shop','public',p.image)));
  for(const ad of linked) assert.ok(fs.existsSync(path.join(root,'adplatform','public',ad.image_url)));
}
const checks = {
  'orphan ledger entries': 'SELECT count(*) FROM ledger l LEFT JOIN ad_requests r USING(request_id) WHERE r.request_id IS NULL',
  'inconsistent receipts': `SELECT count(*) FROM (
      SELECT r.*,a.member_id owner, count(l.id) entries,
        SUM(CASE WHEN l.entry_type='advertiser_debit' AND l.member_id=a.member_id THEN l.amount_micros ELSE 0 END) debit,
        SUM(CASE WHEN l.entry_type='publisher_credit' AND l.member_id=r.site_member_id THEN l.amount_micros ELSE 0 END) media,
        SUM(CASE WHEN l.entry_type='platform_credit' AND l.member_id IS NULL THEN l.amount_micros ELSE 0 END) fee
      FROM ad_requests r JOIN ads a ON r.ad_id=a.id LEFT JOIN ledger l USING(request_id)
      GROUP BY r.request_id
    ) WHERE cost_micros<>debit OR publisher_micros<>media OR platform_micros<>fee OR debit<>media+fee
      OR media<>CAST(debit*7/10 AS INTEGER) OR entries<>CASE WHEN debit=0 THEN 0 ELSE 3 END`,
  'invalid simulation event time or charge': `SELECT count(*) FROM ad_requests r JOIN ads a ON a.id=r.ad_id
    WHERE r.traffic='simulation' AND (r.impressed_at<r.created_at OR r.clicked_at<r.impressed_at
      OR (r.clicked_at IS NOT NULL AND r.impressed_at IS NULL)
      OR r.cost_micros<> CASE WHEN a.billing_mode='cpm' AND r.impressed_at IS NOT NULL THEN a.bid_cents*10
        WHEN a.billing_mode='cpc' AND r.clicked_at IS NOT NULL THEN a.bid_cents*10000 ELSE 0 END)`,
  'budget drift': `SELECT count(*) FROM campaigns c WHERE spent_micros>budget_cents*10000
    OR spent_micros<>(SELECT coalesce(sum(cost_micros),0) FROM ad_requests WHERE campaign_id=c.id AND traffic<>'test')`,
  'pacing violation': `SELECT count(*) FROM (
    SELECT c.daily_budget_cents,d.day,d.amount_micros, SUM(l.amount_micros) OVER
      (PARTITION BY c.id,d.day ORDER BY l.created_at,l.id) running,
      CAST(strftime('%H',l.created_at,'+8 hours') AS INTEGER)+1 hours
    FROM ledger l JOIN ad_requests r USING(request_id) JOIN campaigns c ON r.campaign_id=c.id
    LEFT JOIN campaign_spend d ON d.campaign_id=c.id AND d.day=date(l.created_at,'+8 hours')
    WHERE l.entry_type='advertiser_debit' AND r.traffic<>'test' AND c.daily_budget_cents>0
  ) WHERE amount_micros IS NULL OR running>amount_micros OR running>daily_budget_cents*10000*hours/24`,
  'replay cap violation': `SELECT COUNT(*) FROM (
    SELECT impressed_at,created_at,lag(impressed_at,2) OVER (PARTITION BY uid,ad_id,slot_id ORDER BY impressed_at) prior
    FROM ad_requests WHERE traffic='simulation' AND impressed_at IS NOT NULL
  ) WHERE unixepoch(created_at,'subsec')-unixepoch(prior,'subsec')<86400`,
  'leaked traffic': "SELECT count(*) FROM ad_requests WHERE (traffic='simulation')<>(uid GLOB 'sim_*')",
};
for(const [name,sql] of Object.entries(checks)) assert.equal(scalar(sql),0,name);
for(const site of [db,shop]) {
  assert.equal(site.prepare('PRAGMA quick_check').get().quick_check,'ok');
  assert.deepEqual(site.prepare('PRAGMA foreign_key_check').all(),[]);
  site.close();
}
console.log('PASS', {products:products.length,ads:ads.length,views:browsed.length,...replay});
