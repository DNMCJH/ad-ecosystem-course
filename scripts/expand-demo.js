// Each process initializes one site's fixtures. Neither site reads the other's database.
const { randomBytes } = require('node:crypto');
const { categories, products, brands } = require('./edition');
const [site, stamp] = process.argv.slice(2);
const anchor = Number(stamp);
if (!['1','5'].includes(process.env.COURSE_DEMO) || !['shop','adplatform'].includes(site) ||
    !Number.isSafeInteger(anchor)) throw new Error('Run via npm run demo or demo:five');
const config = require('../apps/' + site + '/config');
const db = require('../apps/' + site + '/db');
const five = process.env.COURSE_DEMO === '5';
const day = 86400000;
const iso = t => new Date(t).toISOString();
const created = iso(anchor-32*day);
const today = Math.floor((anchor + 8*3600000) / day)*day - 8*3600000;
const start = today - (anchor-today > 3600000 ? 29 : 30)*day;
const batch = 'catalog-2026-v1';
const GROUP_SIZE = 600;
const hashPassword = require('../apps/' + site + '/lib/auth').hashPassword;

function randomSource(seed) {
  let x = seed;
  return () => {
    x = (Math.imul(x,1664525)+1013904223) >>> 0;
    return x/4294967296;
  };
}

// Both fixtures reproduce the same anonymous browse stream from this static seed.
function visits() {
  const random = randomSource(122705);
  const events=[];
  const byCategory = Map.groupBy(products, p=>p.category);
  const pick = list => list[Math.floor(random()*list.length)];
  for (let i=0;i<GROUP_SIZE;i++) {
    const uid = 'sim_' + String(i+1).padStart(4,'0');
    const favorite = products[i%products.length];
    const count = 4 + Math.floor(random()*10);
    const hours = [8,10,12,14,17,19,20,21,22];
    for (let n=0;n<count;n++) {
      const roll=random();
      const product = n===0 || roll<.29 ? favorite : roll<.78 ? pick(byCategory.get(favorite.category)) : pick(products);
      const date=Math.floor(random()*30);
      const length = Math.min(day,anchor-600000-start-date*day);
      const t = start+date*day+Math.floor((pick(hours)+random())*length/24);
      events.push({uid, product, t, event_id:'edition_'+uid+'_'+n});
    }
  }
  return events.sort((a,b)=>a.t-b.t);
}

function storefront() {
  const merchant=db.prepare("SELECT id FROM users WHERE username='merchant' AND role='merchant'").get();
  if (!merchant) throw new Error('Missing demo merchant');
  const category = db.prepare('INSERT INTO categories(name,slug,tagline) VALUES(?,?,?)');
  for (const c of categories) category.run(...c);
  const insert = db.prepare(`INSERT INTO products(id,merchant_id,brand,name,subtitle,description,price_cents,
    original_price_cents,category,tags,image,stock,rating,reviews,badge,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const random=randomSource(947);
  for (const p of products) {
    insert.run(p.id,merchant.id,p.brand,p.brand+' '+p.name,p.subtitle,
      p.headline+'。'+p.name+'，'+p.subtitle+'。',p.price,p.price,p.category,p.tags,
      '/img/edition/'+p.id+'.webp',15+Math.floor(random()*165),Math.round(45+random()*5)/10,
      25+Math.floor(random()*580),p.alternate?'精选':'',created);
  }
  const browse=db.prepare(`INSERT INTO browse_events(uid,product_id,category,tags,event_id,synced,created_at)
    VALUES(?,?,?,?,?,1,?)`);
  for(const e of visits()) browse.run(e.uid,e.product.id,e.product.category,e.product.tags,e.event_id,iso(e.t));
}

function advertisers() {
  const ids=new Map();
  const find=db.prepare("SELECT id FROM members WHERE type='advertiser' AND name=?");
  const insert=db.prepare(`INSERT INTO members(type,name,status,site_url,site_key,site_secret,created_at)
    VALUES('advertiser',?,'active',?,?,?,?)`);
  const login=db.prepare(`INSERT INTO users(member_id,username,password_hash,display_name,role,created_at)
    VALUES(?,?,?,?,'advertiser',?)`);
  for (const [i,brand] of brands.entries()) {
    const existing=find.get(brand);
    if(existing && ![1,2,3,4].includes(existing.id)) throw new Error('Brand already exists: '+brand);
    const id=existing?.id ?? Number(insert.run(brand,config.shopUrl,'edition_brand_'+i,randomBytes(32).toString('hex'),created).lastInsertRowid);
    if(!db.prepare("SELECT 1 FROM users WHERE role='advertiser' AND member_id=?").get(id)) {
      login.run(id,'brand_'+String(i+1).padStart(2,'0'),hashPassword('demo123'),brand+' · 运营',created);
    }
    ids.set(brand,id);
  }
  return ids;
}

function inventory() {
  const ids = advertisers();
  const plan = db.prepare(`INSERT INTO campaigns(member_id,name,budget_cents,daily_budget_cents,status,start_at,created_at)
    VALUES(?,?,?,?,'active',?,?)`);
  const ad = db.prepare(`INSERT INTO ads(campaign_id,member_id,headline,description,image_url,landing_url,
    category,tags,billing_mode,bid_cents,status,reviewed_by,reviewed_at,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,'approved',1,?,?,?)`);
  const pool = new Set();
  for(const p of products) {
    const owner=ids.get(p.brand);
    const cpc = p.id%3===0;
    const bid=cpc ? 28+p.id*37%98 : 680+p.id*83%1340;
    const daily=cpc ? 600+p.id%7*125 : 60+p.id%8*20;
    const id=Number(plan.run(owner,p.name+' · 常规推广',daily*45,daily,created,created).lastInsertRowid);
    pool.add(id);
    for (const title of [p.headline,p.alternate].filter(Boolean)) {
      ad.run(id,owner,title,p.brand+' '+p.name+'，'+p.subtitle+'。','/assets/edition/'+p.id+'.webp',
        config.shopUrl+'/product/'+p.id,p.category,p.tags,cpc?'cpc':'cpm',bid,created,created,created);
    }
  }
  // Add copy variants under the same plans, without touching existing spend or approvals.
  const variants = [
    ['把春天装进取景框','从第一束晨光拍到日落'],
    ['通勤路上，只剩音乐','把车厢留在旋律之外'],
    ['今晚，去跑一条新路线','穿上云步，去跑五公里'],
    ['远程面试，从清晰收音开始','会议开场，让每句话都清楚'],
  ];
  for(const [original,title] of variants) {
    db.prepare(`INSERT INTO ads(campaign_id,member_id,headline,description,image_url,landing_url,category,tags,
      billing_mode,bid_cents,status,reviewed_by,reviewed_at,created_at,updated_at)
      SELECT campaign_id,member_id,?,description,image_url,landing_url,category,tags,billing_mode,bid_cents,
        'approved',1,?,?,? FROM ads WHERE headline=? AND status='approved' ORDER BY id LIMIT 1`)
      .run(title,iso(anchor),iso(anchor),iso(anchor),original);
  }
  for(const [id,member,title,description,category,tags,image] of [
    [6,ids.get('纸间'),'翻过十二座城市的光影','纸间城市摄影集，裸脊装帧，支持平摊阅读。','图书','摄影,艺术,图书,城市','zhijian-book'],
    [8,ids.get('暖白'),'给早晨留一壶手冲','暖白细口咖啡壶，轻松控制注水节奏。','家居','咖啡,家居,手冲,生活','warmwhite-kettle'],
  ]) {
    const planId = Number(plan.run(member,title,15000,350,created,created).lastInsertRowid);
    ad.run(planId,member,title,description,config.shopUrl+'/img/products/'+image+'.webp',
      config.shopUrl+'/product/'+id,category,tags,'cpm',950,created,created,created);
  }
  return pool;
}

function replay(pool) {
  const engine = require('../apps/adplatform/lib/engine');
  const random=randomSource(2536);
  const slots=db.prepare("SELECT * FROM slots WHERE status='active' ORDER BY id").all();
  const byCode=new Map(slots.map(s=>[s.code,s]));
  const pages = [['news_home_top','news_sidebar'], ['social_feed_1','social_sidebar'],
    ['news_article_inline'], ['social_feed_1'], ['news_home_top']];
  if(five) pages.push(['talent_interview_demo']);
  const timeline = [];
  for (const visit of visits()) {
    timeline.push({ ...visit, type:'view' });
    const delay = random()<.84 ? 5000 + random()*90000 : 150000+random()*120000;
    const page = pages[Math.floor(random()*pages.length)];
    const at = Math.floor(visit.t+delay);
    // Some readers return to the same placement in a short session.
    for (const t of random()<.18 ? [at,at+105000] : [at]) {
      timeline.push({ ...visit, t, type:'page', page });
    }
  }
  let sent=0;
  const callbacks=[];
  const apply = event => {
    const fn = event.click ? engine.recordClick : engine.recordImpression;
    const result=fn(event.id,event.site,iso(event.t));
    if (!result.ok) throw new Error(result.error);
  };
  for (const {uid,t,product,event_id,type,page} of timeline.sort((a,b)=>a.t-b.t)) {
    callbacks.sort((a,b)=>a.t-b.t);
    while(callbacks.length && callbacks[0].t<=t) apply(callbacks.shift());
    if(type==='view') {
      engine.recordView({uid,event_id,tags:product.tags,category:product.category},iso(t));
      continue;
    }
    const exclude=[];
    for(const code of page) {
      const slot=byCode.get(code);
      if(!slot) continue;
      const site=slot.member_id;
      const result=engine.pickAd({uid,slot,siteMemberId:site,exclude},iso(t),'simulation',pool);
      if(!result) continue;
      sent++;
      exclude.push(result.ad.id);
      const shown=random() < (code.includes('sidebar') ? .53 : code.includes('feed') ? .74 : .88);
      if(!shown) continue;
      const id=result.request_id;
      callbacks.push({id,site,t:t+1600});
      const exact=result.ad.landing_url.endsWith('/product/'+product.id);
      if(random() < (exact ? .052 : result.match==='interest' ? .025 : .009)) {
        callbacks.push({id,site,t:t+4200+Math.floor(random()*26000),click:true});
      }
    }
  }
  callbacks.sort((a,b)=>a.t-b.t).forEach(apply);
  if(!sent) throw new Error('No replay deliveries');
  console.log('Replay:',sent,'deliveries for',GROUP_SIZE,'simulated viewers');
}

if(five) require('../apps/'+site+'/lib/talent-demo')(db,config);
db.exec('CREATE TABLE IF NOT EXISTS demo_batches (name TEXT PRIMARY KEY,created_at TEXT NOT NULL)');
db.exec('BEGIN IMMEDIATE');
try {
  if (!db.prepare('SELECT 1 FROM demo_batches WHERE name=?').get(batch)) {
    console.log('Initializing',site,batch);
    if(site==='shop') storefront();
    else replay(inventory());
    db.prepare('INSERT INTO demo_batches VALUES(?,?)').run(batch,iso(anchor));
  }
  db.exec('COMMIT');
} catch(error) {
  db.exec('ROLLBACK');
  throw error;
} finally { db.close(); }
