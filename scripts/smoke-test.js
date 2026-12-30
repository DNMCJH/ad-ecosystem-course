const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { verifyIsolation } = require('./verify-isolation');

const root = path.resolve(__dirname, '..');
const portBase = Number(process.env.SMOKE_PORT_BASE || 3000);
if (!Number.isInteger(portBase) || portBase < 1024 || portBase > 65531) throw new Error('Invalid test port range');
const serverDirs = ['shop','platform','news','social'].map((name,index) => ({
  name, dir:'apps/' + (name==='platform' ? 'adplatform' : name), port:portBase+index+1,
}));
const base = Object.fromEntries(serverDirs.map(app => [app.name,'http://127.0.0.1:'+app.port]));

class CookieJar {
  constructor() { this.cookies = new Map(); }
  store(res) {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of list) {
      const first = String(raw).split(';')[0];
      const eq = first.indexOf('=');
      if (eq === -1) continue;
      const name = first.slice(0, eq).trim();
      const value = first.slice(eq + 1).trim();
      if (/max-age=0/i.test(raw) || !value) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  header() {
    return [...this.cookies.entries()].map(([k, v]) => k + '=' + v).join('; ');
  }
}

async function request(jar, url, options = {}) {
  let current = url;
  let opts = { ...options };
  for (let i = 0; i < 8; i += 1) {
    const headers = { ...(opts.headers || {}) };
    const cookie = jar.header();
    if (cookie) headers.cookie = cookie;
    const res = await fetch(current, { ...opts, headers, redirect: 'manual' });
    jar.store(res);
    const location = res.headers.get('location');
    if ([301, 302, 303, 307, 308].includes(res.status) && location) {
      const next = new URL(location, current).href;
      const method = String(opts.method || 'GET').toUpperCase();
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        opts = { ...opts, method: 'GET', body: undefined };
        if (opts.headers) {
          delete opts.headers['content-type'];
          delete opts.headers['Content-Type'];
        }
      }
      current = next;
      continue;
    }
    const text = await res.text();
    return { res, text, url: current };
  }
  throw new Error('too many redirects: ' + url);
}

async function health(url) {
  try {
    const res = await fetch(url + '/health', { signal: AbortSignal.timeout(1200) });
    return res.ok;
  } catch { return false; }
}

async function ensureServers() {
  const started = [];
  for (const app of serverDirs) {
    if (await health(base[app.name])) {
      if (process.env.SMOKE_PORT_BASE) throw new Error('Test port already in use: '+app.port);
      continue;
    }
    const child = spawn(process.execPath, ['server.js'], {
      cwd: path.join(root, app.dir),
      env: { ...process.env, NODE_NO_WARNINGS:'1', PORT:String(app.port),
        SHOP_URL:base.shop, ADPLATFORM_URL:base.platform, NEWS_URL:base.news, SOCIAL_URL:base.social },
      stdio: 'ignore',
    });
    started.push(child);
  }
  const deadline = Date.now() + 25000;
  for (const app of serverDirs) {
    while (!(await health(base[app.name]))) {
      if (Date.now() > deadline) throw new Error(app.name + ' did not become healthy');
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  return started;
}

function stopServers(children) {
  for (const child of children) {
    if (!child.killed) child.kill();
  }
}

function platformDb() {
  return new DatabaseSync(path.join(root, 'apps/adplatform/data/adplatform.db'));
}

function shopDb() {
  return new DatabaseSync(path.join(root, 'apps/shop/data/shop.db'));
}

async function signedFetch({ key, secret, method = 'GET', apiPath, body }) {
  const ts = String(Date.now());
  const raw = body ? JSON.stringify(body) : '';
  const canonical = method === 'GET'
    ? 'GET\n' + apiPath + '\n' + ts
    : method + '\n' + apiPath + '\n' + ts + '\n' + raw;
  const headers = {
    'x-timestamp': ts,
    'x-signature': crypto.createHmac('sha256', secret).update(canonical).digest('hex'),
  };
  headers[key.startsWith('site_') ? 'x-site-key' : 'x-partner-key'] = key;
  if (body) headers['content-type'] = 'application/json';
  const res = await fetch(base.platform + apiPath, { method, headers, body: body ? raw : undefined });
  const data = await res.json();
  return { res, data };
}

const passed = [];
function pass(name) {
  passed.push(name);
  console.log('PASS ' + name);
}

(async () => {
  const started = await ensureServers();
  try {
    const jar = new CookieJar();
    let r = await request(jar, base.shop + '/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: 'alice', password: 'demo123' }).toString(),
    });
    assert.equal(r.res.status, 200);
    assert.ok(r.text.includes('alice'), 'shop login did not render alice');
    pass('商城消费者 alice 登录');
    const enable=await request(jar,base.shop+'/privacy',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'choice=allow'});
    assert.ok(enable.text.includes('个性化已开启'));

    r = await request(jar, base.shop + '/product/1');
    assert.equal(r.res.status, 200);
    assert.ok(r.text.includes('浏览已实时同步到广告平台'), 'browse event not synced');
    assert.ok(r.text.includes('u_alice'), 'viewer uid missing on product page');
    const p1 = platformDb();
    const interest = p1.prepare("SELECT weight FROM user_interest WHERE uid = 'u_alice' AND category = '数码'").get();
    p1.close();
    assert.ok(interest && interest.weight > 0, 'platform interest weight missing');
    pass('商品浏览写入 shop.db 并实时上报平台');

    r = await request(jar, base.shop + '/go/news');
    assert.equal(r.res.status, 200);
    assert.ok(r.text.includes('u_alice'), 'news page did not receive alice uid');
    assert.ok(r.text.includes('alice'), 'news page did not receive alice name');
    assert.ok(r.text.includes('为什么看到这条'), 'ad reason missing on news');
    const digital = ['把春天装进取景框', '通勤路上，只剩音乐'].some((headline) => r.text.includes(headline));
    assert.ok(digital, 'news did not serve a digital-interest ad');
    const impressionPath = (r.text.match(/\/ad\/impression\/([a-f0-9-]+)/i) || [])[0];
    const clickPath = (r.text.match(/\/ad\/click\/([a-f0-9-]+)/i) || [])[0];
    assert.ok(impressionPath, 'impression path missing');
    assert.ok(clickPath, 'click path missing');
    const requestId = impressionPath.split('/').pop();
    pass('商城身份令牌 -> 晨报，兴趣定向广告');

    const impression = await fetch(base.news + impressionPath, { headers: { cookie: jar.header() } });
    assert.equal(impression.status, 200);
    const p2 = platformDb();
    const served = p2.prepare('SELECT * FROM ad_requests WHERE request_id = ?').get(requestId);
    p2.close();
    assert.ok(served, 'platform request row missing');
    assert.ok(served.impressed_at, 'platform did not record impression');
    const newsDb = new DatabaseSync(path.join(root, 'apps/news/data/news.db'));
    const newsEvent = newsDb.prepare("SELECT * FROM ad_events WHERE request_id = ? AND event_type = 'impression'").get(requestId);
    newsDb.close();
    assert.ok(newsEvent && newsEvent.platform_ok === 1, 'news did not persist impression report');

    const click = await request(jar, base.news + clickPath);
    assert.equal(click.res.status, 200);
    assert.ok(click.url.includes('/product/'), 'click did not land on shop product');
    const p3 = platformDb();
    const clicked = p3.prepare('SELECT * FROM ad_requests WHERE request_id = ?').get(requestId);
    p3.close();
    assert.ok(clicked.clicked_at, 'platform did not record click');
    assert.ok(clicked.cost_micros > 0, 'platform did not charge for the impression/click');

    const impressionAgain = await fetch(base.news + impressionPath, { headers: { cookie: jar.header() } });
    assert.equal(impressionAgain.status, 200);
    const clickAgain = await request(jar, base.news + clickPath);
    assert.equal(clickAgain.res.status, 200);
    const pd = platformDb();
    const afterDuplicate = pd.prepare('SELECT * FROM ad_requests WHERE request_id = ?').get(requestId);
    pd.close();
    assert.equal(afterDuplicate.cost_micros, clicked.cost_micros, 'duplicate events double-charged');
    pass('媒体曝光 / 点击回传与 CPM/CPC 扣费（重复事件不重复计费）');

    const duplicateEventId = 'smoke_dup_' + Date.now();
    const duplicateBody = {
      uid: 'u_alice', display_name: 'alice', event_id: duplicateEventId,
      product_id: 1, product_name: '星海 X1 微单相机', category: '数码',
      tags: '摄影,旅行,相机', price_cents: 499900,
    };
    const dup1 = await signedFetch({ key: 'partner_shop_demo', secret: 'shop_secret_demo_5f3c9a', method: 'POST', apiPath: '/api/track/view', body: duplicateBody });
    const dup2 = await signedFetch({ key: 'partner_shop_demo', secret: 'shop_secret_demo_5f3c9a', method: 'POST', apiPath: '/api/track/view', body: duplicateBody });
    assert.equal(dup1.res.status, 200);
    assert.equal(dup2.res.status, 200);
    assert.equal(dup2.data.duplicate, true, 'duplicate view was not idempotent');
    pass('同一 event_id 重复上报只记一次权重');

    const otherAdvertiser = await signedFetch({
      key: 'partner_yunbu_demo', secret: 'yunbu_secret_demo_2a7d4e',
      method: 'POST', apiPath: '/api/track/view', body: { ...duplicateBody, event_id: duplicateEventId + '_other' },
    });
    assert.equal(otherAdvertiser.res.status, 403, 'non-shop advertiser was allowed to write interest');
    pass('只有电商会员可以上报浏览事件');

    const cpcReq = await signedFetch({
      key: 'site_news_demo', secret: 'news_secret_demo_6c2e8f',
      apiPath: '/api/ads/request?site=news&slot=news_home_top&uid=u_alice&exclude=1,3,4,5,6',
    });
    assert.equal(cpcReq.res.status, 200);
    assert.ok(cpcReq.data.ad && cpcReq.data.ad.id === 2, 'CPC test did not select ad 2');
    assert.equal(cpcReq.data.ad.billing_mode, 'cpc');
    const cpcId = cpcReq.data.request_id;
    const cpcImp = await signedFetch({ key: 'site_news_demo', secret: 'news_secret_demo_6c2e8f', method: 'POST', apiPath: '/api/events/impression', body: { request_id: cpcId } });
    const cpcClick = await signedFetch({ key: 'site_news_demo', secret: 'news_secret_demo_6c2e8f', method: 'POST', apiPath: '/api/events/click', body: { request_id: cpcId } });
    assert.equal(cpcImp.res.status, 200);
    assert.equal(cpcClick.res.status, 200);
    assert.equal(cpcClick.data.cost_micros, 1800000, 'CPC cost mismatch');
    const pcp = platformDb();
    const cpcRow = pcp.prepare('SELECT * FROM ad_requests WHERE request_id = ?').get(cpcId);
    pcp.close();
    assert.equal(cpcRow.cost_micros, 1800000);
    assert.equal(cpcRow.publisher_micros, 1260000);
    assert.equal(cpcRow.platform_micros, 540000);
    pass('CPC 点击计费 1,800,000 micros，70/30 分账正确');

    r = await request(jar, base.shop + '/go/social');
    assert.equal(r.res.status, 200);
    assert.ok(r.text.includes('u_alice'), 'social page did not receive alice uid');
    const socialDigital = ['把春天装进取景框', '通勤路上，只剩音乐'].some((headline) => r.text.includes(headline));
    assert.ok(socialDigital, 'social did not serve a digital-interest ad');
    pass('同一身份进入第二个媒体站，广告仍匹配');

    function previewIds(html, mode) {
      const pattern = new RegExp('data-preview-mode="' + mode + '"[^>]*data-preview-ad="(\\d+)"', 'g');
      return Array.from(html.matchAll(pattern), (match) => Number(match[1]));
    }

    const replayPath = '/api/partner/replay';
    const anonymous = await fetch(base.platform+replayPath,{method:'POST'});
    assert.equal(anonymous.status,401);
    const replayStore=shopDb(), replayPlatform=platformDb();
    function counts() {
      return [replayStore.prepare('SELECT COUNT(*) n FROM browse_events').get().n,
        ...['track_events','ad_requests','ledger','user_profiles'].map(name=>
          replayPlatform.prepare('SELECT COUNT(*) n FROM '+name).get().n)];
    }
    const initial=counts();
    try {
      for(const [query,expected] of [['1.1.1.1',1],['1.1.1.1.2',1],['1.1.1.1.2.2.2.2',3],
          ['1.1.1.1.2.2.2.2&wait=91',2],['2.2.2.2.1',3],['4',2]]) {
        const r=await request(jar,base.shop+'/demo/replay?days='+query);
        assert.equal(r.res.status,200);
        assert.equal(Number(r.text.match(/data-replay-ad="(\d+)"/)?.[1]),expected,query);
      }
      for (const invalid of ['1.-3','999999','1&wait=-1','1&wait=4','1.'.repeat(20)+'2']) {
        assert.equal((await request(jar,base.shop+'/demo/replay?days='+invalid)).res.status,400);
      }
      assert.deepEqual(counts(),initial,'replay cannot write real visits or deliveries');
      pass('模拟多日偏好、一次误点、持续转向、历史过期和反向例子，全程无写入');
    } finally {replayStore.close();replayPlatform.close();}

    const comparePath = '/api/partner/ad-comparison?uid=anon_test';
    assert.equal((await fetch(base.platform + comparePath)).status, 401);

    for (const [productId, expectedHeadline] of [
      [1, '把春天装进取景框'],
      [2, '今晚，去跑一条新路线'],
    ]) {
      const guestJar = new CookieJar();
      const fresh = await request(guestJar, base.shop + '/demo/start', { method: 'POST' });
      assert.equal(fresh.res.status, 200);
      const uid = fresh.text.match(/data-demo-uid>(anon_[a-f0-9]+)</)?.[1];
      assert.ok(uid, 'fresh comparison identity missing');
      const baselineIds = previewIds(fresh.text, 'ordinary');
      assert.equal(baselineIds.length, 2);
      assert.deepEqual(previewIds(fresh.text, 'personalized'), baselineIds);
      for (const site of ['news', 'social']) {
        const before = await request(guestJar, base.shop + '/go/' + site);
        assert.equal(before.res.status, 200);
        assert.equal(before.text.match(/data-ad-match="([^"]+)"/)?.[1], 'fallback');
      }
      for (const options of [{method:'HEAD'},{headers:{Purpose:'prefetch'}},{headers:{'Sec-Purpose':'prefetch;prerender'}}]) {
        await request(guestJar, base.shop + '/product/3', options);
      }
      for (const [open,table] of [[shopDb,'browse_events'],[platformDb,'track_events']]) {
        const db = open();
        try {
          assert.equal(db.prepare('SELECT COUNT(*) n FROM '+table+' WHERE uid=?').get(uid).n,
            0,table+' must ignore HEAD and speculative product loads');
        } finally { db.close(); }
      }
      pass('探测与预加载不写入两站浏览记录');
      const viewed = await request(guestJar, base.shop + '/product/' + productId + '?from=demo');
      assert.ok(viewed.text.includes('浏览已实时同步到广告平台'));

      const previewDb = platformDb();
      const count = previewDb.prepare('SELECT (SELECT COUNT(*) FROM ad_requests) AS requests, (SELECT COUNT(*) FROM ledger) AS entries');
      const beforePreview = count.get();
      const compared = await request(guestJar, base.shop + '/demo');
      assert.equal(compared.res.status, 200);
      assert.deepEqual(previewIds(compared.text, 'ordinary'), baselineIds);
      const personalizedIds = previewIds(compared.text, 'personalized');
      assert.equal(personalizedIds.length, 2);
      assert.ok(personalizedIds.every((id, index) => id !== baselineIds[index]));
      assert.deepEqual(count.get(), beforePreview, 'ad preview must not create deliveries or ledger entries');
      previewDb.close();

      const sites = ['news', 'social'];
      for (const [index, site] of sites.entries()) {
        const after = await request(guestJar, base.shop + '/go/' + site);
        assert.equal(after.res.status, 200);
        const primary = after.text.match(/data-impression="\/ad\/impression\/([a-f0-9-]+)" data-ad-match="interest"/)?.[1];
        assert.ok(primary, site + ' did not serve an interest ad');
        const db = platformDb();
        const delivery = db.prepare(`
          SELECT r.uid, r.ad_id, a.headline, s.code
          FROM ad_requests r JOIN ads a ON a.id = r.ad_id JOIN slots s ON s.id = r.slot_id
          WHERE r.request_id = ?
        `).get(primary);
        db.close();
        assert.equal(delivery.uid, uid);
        assert.equal(delivery.code, site === 'news' ? 'news_home_top' : 'social_feed_1');
        assert.equal(delivery.headline, expectedHeadline);
        assert.equal(delivery.ad_id, personalizedIds[index]);
      }
      pass('新访客从普通广告切换为「' + expectedHeadline + '」，两家媒体一致');
    }

    const merchantJar = new CookieJar();
    r = await request(merchantJar, base.shop + '/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: 'merchant', password: 'demo123' }).toString(),
    });
    assert.equal(r.res.status, 200);
    r = await request(merchantJar, base.shop + '/merchant/ads/new?product=8');
    assert.equal(r.res.status, 200);
    assert.ok(r.text.includes('提交一条广告'));
    r = await request(merchantJar, base.shop + '/merchant/ads', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        product_id: '8', headline: '自动化验收广告', description: '验证商城到平台的广告提交流程。',
        campaign_name: '验收计划', budget_yuan: '1.00', billing_mode: 'cpm', bid_yuan: '500',
      }).toString(),
    });
    assert.equal(r.res.status, 200);
    assert.ok(r.text.includes('广告已提交平台审核'), 'merchant submission did not flash success');

    const sdb = shopDb();
    const submission = sdb.prepare('SELECT * FROM ad_submissions ORDER BY id DESC LIMIT 1').get();
    sdb.close();
    assert.ok(submission && submission.headline === '自动化验收广告', 'shop did not persist submission');
    const p4 = platformDb();
    const pendingAd = p4.prepare('SELECT * FROM ads WHERE id = ?').get(submission.ad_id);
    p4.close();
    assert.ok(pendingAd && pendingAd.status === 'pending', 'platform ad is not pending');
    pass('商家从商城提交广告，平台状态为待审核');

    const buyer = new CookieJar();
    await request(buyer,base.shop+'/demo/start',{method:'POST'});
    const buyerPage = await request(buyer, base.shop + '/product/8');
    assert.ok(buyerPage.text.includes('浏览已实时同步到广告平台'));
    const track = platformDb();
    const lastView = track.prepare("SELECT uid, payload FROM track_events ORDER BY rowid DESC LIMIT 1").get();
    track.close();
    assert.deepEqual(Object.keys(JSON.parse(lastView.payload)).sort(), ['category', 'tags']);
    assert.equal(JSON.parse(lastView.payload).category, '家居');
    for (const site of ['news', 'social']) {
      const before = await request(buyer, base.shop + '/go/' + site);
      assert.ok(!before.text.includes('自动化验收广告'));
    }
    pass('浏览同步只保留投放所需字段，两家媒体均不投放待审广告');

    const adminJar = new CookieJar();
    r = await request(adminJar, base.platform + '/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: 'admin', password: 'admin123' }).toString(),
    });
    assert.equal(r.res.status, 200);
    r = await request(adminJar, base.platform + '/admin/review');
    assert.equal(r.res.status, 200);
    assert.ok(r.text.includes('自动化验收广告'), 'review queue missing submitted ad');
    r = await request(adminJar, base.platform + '/admin/review/' + pendingAd.id, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ action: 'approve' }).toString(),
    });
    assert.equal(r.res.status, 200);
    assert.ok(r.text.includes('广告已通过审核'), 'approve flash missing');
    const p5 = platformDb();
    const approvedAd = p5.prepare('SELECT * FROM ads WHERE id = ?').get(pendingAd.id);
    p5.close();
    assert.equal(approvedAd.status, 'approved');
    pass('管理员审核通过广告');

    const billedIds = [];
    for (const site of ['news', 'social']) {
      const after = await request(buyer, base.shop + '/go/' + site);
      assert.ok(after.text.includes('自动化验收广告'), site + ' must show the newly approved ad');
      const impression = after.text.match(/data-impression="(\/ad\/impression\/[a-f0-9-]+)" data-ad-match="interest"/)?.[1];
      assert.ok(impression, 'new ad impression path missing');
      const requestId = impression.split('/').pop();
      billedIds.push(requestId);
      for (const endpoint of [impression,'/ad/click/'+requestId]) {
        const stranger = await fetch(base[site]+endpoint,{redirect:'manual'});
        assert.equal(stranger.status,404,site+' must reject another viewer before reporting');
        const cross = await fetch(base[site]+endpoint,{redirect:'manual',headers:{
          cookie:buyer.header(),'Sec-Fetch-Site':'cross-site'}});
        assert.equal(cross.status,403,site+' must reject a cross-site trigger');
      }
      for (const endpoint of [impression, '/ad/click/'+requestId]) {
        for (const options of [{method:'HEAD'},{headers:{Purpose:'prefetch'}}]) {
          await fetch(base[site]+endpoint,{...options,redirect:'manual',headers:{...options.headers,cookie:buyer.header()}});
        }
      }
      const check=platformDb();
      try {
        const row=check.prepare('SELECT * FROM ad_requests WHERE request_id=?').get(requestId);
        assert.deepEqual([row.impressed_at,row.clicked_at,row.cost_micros],[null,null,0],
          site+' must not bill speculative requests');
      } finally { check.close(); }
      pass(site+' 广告探测和预加载不产生曝光、点击或扣费');
      assert.equal((await fetch(base[site] + impression, { headers: { cookie: buyer.header() } })).status, 200);
      const click = await request(buyer, base[site] + '/ad/click/' + requestId);
      assert.equal(click.url, base.shop + '/product/8');
    }
    const proof = platformDb();
    const check = proof.prepare('SELECT * FROM ad_requests WHERE request_id = ?');
    const entries = proof.prepare('SELECT entry_type, amount_micros FROM ledger WHERE request_id = ?');
    const plan = proof.prepare('SELECT status, spent_micros FROM campaigns WHERE id = ?').get(pendingAd.campaign_id);
    for (const id of billedIds) {
      const requestRow = check.get(id);
      assert.equal(requestRow.ad_id, pendingAd.id);
      assert.equal(requestRow.uid, lastView.uid);
      assert.ok(requestRow.impressed_at && requestRow.clicked_at);
      assert.deepEqual(Object.fromEntries(entries.all(id).map(entry => [entry.entry_type, entry.amount_micros])),
        { advertiser_debit: 500000, publisher_credit: 350000, platform_credit: 150000 });
    }
    proof.close();
    assert.equal(plan.status, 'ended');
    assert.equal(plan.spent_micros, 1000000);
    const afterBudget = await request(buyer, base.shop + '/go/news');
    assert.ok(!afterBudget.text.includes('自动化验收广告'));
    pass('同一条新广告在两家媒体实际投放、点击落地、70/30 分账，预算用尽即停投');

    const trace = await request(adminJar, base.platform + '/admin/ad-traces/' + pendingAd.id);
    assert.equal(trace.res.status, 200);
    assert.ok(billedIds.every(id => trace.text.includes('data-chain-request="' + id + '"')));
    assert.ok(trace.text.includes('¥0.350000') && trace.text.includes('¥0.150000'));
    const advertiserJar = new CookieJar();
    await request(advertiserJar, base.platform + '/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: 'advertiser', password: 'demo123' }).toString(),
    });
    const mine = await request(advertiserJar, base.platform + '/advertiser/ads/' + pendingAd.id + '/trace');
    assert.equal(mine.res.status, 200);
    assert.ok(mine.text.includes('自动化验收广告') && !mine.text.includes(lastView.uid) && !mine.text.includes('data-chain-request'));
    assert.equal((await request(advertiserJar, base.platform + '/advertiser/ads/3/trace')).res.status, 404);
    assert.equal((await request(advertiserJar, base.platform + '/admin/ad-traces/' + pendingAd.id)).res.status, 403);
    pass('管理员可对账，广告主只能读取自家广告汇总');

    const p6 = platformDb();
    for (const id of billedIds) p6.prepare('DELETE FROM ledger WHERE request_id = ?').run(id);
    p6.prepare('DELETE FROM ad_requests WHERE ad_id = ?').run(pendingAd.id);
    for (const site of ['news', 'social']) {
      const media = new DatabaseSync(path.join(root, 'apps', site, 'data', site + '.db'));
      for (const id of billedIds) {
        media.prepare('DELETE FROM ad_events WHERE request_id = ?').run(id);
        media.prepare('DELETE FROM ad_requests WHERE request_id = ?').run(id);
      }
      media.close();
    }
    p6.prepare('DELETE FROM ads WHERE id = ?').run(pendingAd.id);
    const spent = p6.prepare('SELECT sum(amount_micros) total FROM campaign_spend WHERE campaign_id=?').get(pendingAd.campaign_id);
    assert.equal(spent.total,1000000,'daily spend must include both 0.50 charges exactly once');
    p6.prepare('DELETE FROM campaign_spend WHERE campaign_id=?').run(pendingAd.campaign_id);
    p6.prepare('DELETE FROM campaigns WHERE id = ?').run(pendingAd.campaign_id);
    assert.deepEqual(p6.prepare('PRAGMA foreign_key_check').all(),[]);
    p6.close();
    const s6 = shopDb();
    s6.prepare('DELETE FROM ad_submissions WHERE ad_id = ?').run(pendingAd.id);
    s6.close();
    pass('清理验收广告数据');

    verifyIsolation({ quiet: true });
    pass('四套数据库隔离校验');

    console.log('\nSMOKE PASSED: ' + passed.length + ' checks');
  } catch (err) {
    console.error('\nSMOKE FAILED: ' + err.message);
    if (err.stack) console.error(err.stack.split('\n').slice(0, 4).join('\n'));
    process.exitCode = 1;
  } finally {
    stopServers(started);
  }
})();