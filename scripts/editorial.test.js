'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
for(const name of ['news','social','adplatform']) require('../apps/'+name+'/config').dbFile=':memory:';
const news=require('../apps/news/db');
const social=require('../apps/social/db');
const publish=require('../apps/news/lib/publish-readings');
const dispatches=require('../apps/social/lib/dispatches');

test('an existing three-paragraph reading upgrades in place and all seven have verifiable sources',()=>{
  const id=news.prepare("INSERT INTO articles(slug,title,category,body,published_at,author) VALUES(?,?,'外刊精读',?,?,'NASA')")
    .run('nasa-global-temperature-2025','old','a b c','2025-12-01').lastInsertRowid;
  news.prepare("INSERT INTO article_readings VALUES(?,?)").run(id,JSON.stringify({passages:[1,2,3]}));
  publish(news);publish(news);
  const articles=news.prepare('SELECT a.id,a.slug,a.image,r.content FROM articles a JOIN article_readings r ON a.id=r.article_id').all();
  assert.equal(articles.length,7);
  assert.equal(articles.find(a=>a.slug==='nasa-global-temperature-2025').id,id);
  for(const row of articles) {
    const {passages,links,facts,sections}=JSON.parse(row.content);
    assert.ok(passages.length>=10);
    assert.ok(passages.map(p=>p[0]).join(' ').trim().split(/\s+/).length>=420);
    assert.ok(passages.map(p=>p[1]).join('').length>700);
    assert.ok(links.length>=2 && links.every(l=>new URL(l.url).protocol==='https:'));
    assert.equal(facts.length,3);
    assert.ok(Object.keys(sections).length>=3);
    assert.ok(fs.existsSync(path.join(__dirname,'../apps/news/public',row.image)));
  }
});

test('community publishing preserves existing likes and user content across restarts',()=>{
  social.prepare("INSERT INTO posts(author,handle,content,likes,created_at) VALUES('A','@a','visitor post',9,'2026-01-02')").run();
  dispatches(social);
  social.exec("UPDATE posts SET likes=7 WHERE sample_key='moon'");
  const meta=dispatches(social);
  assert.equal(social.prepare('SELECT COUNT(*) n FROM posts').get().n,29);
  assert.equal(social.prepare("SELECT likes FROM posts WHERE sample_key='moon'").get().likes,7);
  assert.equal(social.prepare("SELECT likes FROM posts WHERE content='visitor post'").get().likes,9);
  assert.ok([...meta.values()].filter(s=>s.url).length>=5);
});

test('page context is transient and cannot overwhelm established interests or override exclusions',()=>{
  require('../apps/adplatform/seed');
  const db=require('../apps/adplatform/db');
  const engine=require('../apps/adplatform/lib/engine');
  const slot=db.prepare("SELECT * FROM slots WHERE code='social_feed_1'").get();
  const uid='reader-test',input={uid,slot,siteMemberId:slot.member_id,topic:'跑步'};
  const choice=engine.pickAd(input);
  assert.equal(choice.ad.id,3);
  assert.equal(choice.match,'fallback');
  assert.equal(engine.describeProfile(uid).evidence,0);
  assert.equal(engine.pickAd({...input,topic:''}).ad.id,2);
  assert.notEqual(engine.pickAd({...input,exclude:[3]}).ad.id,3);
  for (let i=1;i<5;i++) engine.recordView({uid,category:'数码',tags:'相机,摄影',event_id:'r'+i},new Date(Date.now()-86400000*i).toISOString());
  assert.equal(engine.pickAd(input).ad.id,1);
  assert.equal(engine.describeProfile(uid).evidence,4);
});
