'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');

test('100 simultaneous publisher callbacks share a ten-click budget without double billing', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'ad-budget-'));
  const config = require('../apps/adplatform/config');
  Object.assign(config, { host: '127.0.0.1', port: 0, dbFile: join(dir,'test.db') });
  require('../apps/adplatform/seed');
  const db = require('../apps/adplatform/db');
  const server = require('../apps/adplatform/server');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    db.close();
    rmSync(dir, {recursive:true});
  });
  await once(server, 'listening');
  const slot = db.prepare("SELECT * FROM slots WHERE code='news_home_top'").get();
  const site = db.prepare('SELECT * FROM members WHERE id=?').get(slot.member_id);
  Object.assign(require('../apps/news/config'), {
    platformApiUrl: 'http://127.0.0.1:' + server.address().port,
    siteKey: site.site_key, siteSecret: site.site_secret,
  });
  const { reportClick } = require('../apps/news/lib/platform');
  const { pickAd } = require('../apps/adplatform/lib/engine');
  const {campaign_id: campaign} = db.prepare('SELECT campaign_id FROM ads WHERE id=2').get();
  db.prepare("UPDATE campaigns SET spent_micros=0, budget_cents=1800, daily_budget_cents=0, status='active' WHERE id=?").run(campaign);
  const ids = Array.from({length:50}, (_, i) => {
    const r = pickAd({uid:'viewer_' + i, siteMemberId:slot.member_id, slot});
    assert.equal(r.ad.id, 2);
    assert.equal(r.ad.bid_cents, 180);
    return r.request_id;
  });
  const replies = await Promise.all([...ids, ...ids].map(reportClick));
  assert.equal(replies.filter(r => r.ok).length, 100);
  assert.equal(replies.filter(r => r.data.duplicate).length, 50);
  assert.equal(replies.filter(r => r.data.cost_micros === 1800000).length, 10);
  const state = db.prepare('SELECT spent_micros, status FROM campaigns WHERE id=?').get(campaign);
  assert.equal(state.spent_micros, 18000000);
  assert.equal(state.status, 'ended');
  const entries = db.prepare(`SELECT entry_type, amount_micros FROM ledger
    WHERE request_id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(ids));
  assert.equal(entries.length, 30);
  for (const [type, amount] of Object.entries({advertiser_debit:1800000, publisher_credit:1260000, platform_credit:540000})) {
    assert.equal(entries.filter(e => e.entry_type === type && e.amount_micros === amount).length, 10);
  }
});
