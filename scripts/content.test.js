'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {createContent,rankContent}=require('../shared/content');

function fixture(site='social'){
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE articles(id INTEGER PRIMARY KEY,slug TEXT); INSERT INTO articles VALUES(1,'night-watch-8439-frames')");
  db.exec("CREATE TABLE posts(id INTEGER PRIMARY KEY,tag TEXT,likes INTEGER); INSERT INTO posts VALUES(1,'跑步',3),(2,'摄影',0)");
  db.exec("CREATE TABLE post_likes(post_id INTEGER,uid TEXT,PRIMARY KEY(post_id,uid))");
  let now=Date.parse('2026-12-28T00:00:00Z');
  const sent=[], queries=[];
  const platform={
    allowed:true,
    async contentProfile(uid){queries.push(uid);return {allowed:this.allowed,topics:[]};},
    async reportInterest(event){sent.push(event);return true;},
  };
  const content=createContent({db,site,platform,secret:'fixture-key',clock:()=>now});
  const card=(uid,id=1)=>content.decorate(uid,[{id,tag:'跑步'}])[0];
  return {db,content,card,sent,queries,platform,advance:t=>{now+=t;}};
}

test('recommendation follows interests while latest and revoked profiles retain publication order',()=>{
  const rows=[{id:3,tag:'科技'},{id:2,tag:'跑步'},{id:1,tag:'摄影'}];
  const profile={allowed:true,topics:[{topic:'数码',score:1.2},{topic:'运动',score:2.8},{topic:'摄影',score:2}]};
  const order=(mode='recommended')=>rankContent(rows,profile,mode).map(item=>item.id);
  assert.deepEqual(order(),[1,2,3]);
  assert.deepEqual(order('latest'),[3,2,1]);
  profile.topics[2].score=-1;
  assert.deepEqual(order(),[2,3,1]);
  profile.allowed=false;
  assert.deepEqual(order(),[3,2,1]);
  assert.deepEqual(rankContent([{id:3,saved:5},{id:2},{id:1,saved:10}],profile,'saved').map(r=>r.id),[1,3]);
});

test('anonymous bookmarks stay within one media identity; no profile lookup or transmission',async()=>{
  const {card,content,queries,sent}=fixture();
  const guest='guest_social_123';
  assert.equal((await content.act(guest,1,'save',card(guest).proof)).saved,true);
  assert.equal(Boolean(card(guest).saved),true);
  assert.equal(Boolean(card('guest_social_234').saved),false);
  assert.deepEqual(queries,[]);
  assert.deepEqual(sent,[]);
});

test('proof binds visitor, article and issue time, visible dwell emits only once per day',async()=>{
  const {card,content,sent,advance}=fixture('news');
  const uid='anon_qa_123',token=card(uid).proof;
  advance(7999);
  assert.equal((await content.act(uid,1,'read',token)).status,422);
  advance(1);
  assert.equal((await content.act('anon_qa_other',1,'read',token)).status,403);
  assert.equal((await content.act(uid,1,'read',token)).synced,true);
  await content.act(uid,1,'read',token);
  assert.equal(sent.length,1);
  assert.deepEqual(Object.keys(sent[0]).sort(),['event_id','item_id','kind','topic','uid']);
  assert.equal(sent[0].topic,'摄影');
  assert.equal(sent[0].item_id,'article-1');
  advance(86400001);
  assert.equal((await content.act(uid,1,'read',token)).status,403);
});

test('likes, saves, negative feedback and undo are idempotent and never disclose raw posts',async()=>{
  const {card,content,sent,db}=fixture();
  const uid='u_member',token=card(uid).proof;
  assert.equal((await content.act(uid,2,'save',token)).status,403);
  for(const kind of ['like','like','save','save','less','less','unlike','unlike','unsave','unsave']){
    await content.act(uid,1,kind,token);
  }
  assert.deepEqual(sent.map(e=>e.kind),['like','save','less','unlike','unsave']);
  assert.equal(new Set(sent.map(e=>e.event_id)).size,5);
  assert.ok(sent.every(e=>e.item_id==='post-1' && e.topic==='跑步'));
  assert.equal(db.prepare('SELECT likes FROM posts WHERE id=1').get().likes,3);
  assert.equal(card(uid).saved,0);
});

test('revoking authorization between render and action blocks new interest signals',async()=>{
  const {card,content,sent,platform,advance}=fixture();
  const uid='u_member',token=card(uid).proof;
  platform.allowed=false;
  advance(9000);
  for(const kind of ['save','read','less','like']) {
    assert.equal((await content.act(uid,1,kind,token)).synced,false);
  }
  assert.deepEqual(sent,[]);
});

test('QA likes are visible only to the tester and never inflate public counts',async()=>{
  const {card,content,db}=fixture();
  const uid='anon_qa_0011223344556677';
  const result=await content.act(uid,1,'like',card(uid).proof);
  assert.equal(result.likes,4);
  assert.equal(db.prepare('SELECT likes FROM posts WHERE id=1').get().likes,3);
});

test('a rejected read is not retained and can be reported after consent',async()=>{
  const {card,content,sent,platform,advance}=fixture();
  const uid='u_member',token=card(uid).proof;
  advance(9000);
  platform.allowed=false;
  await content.act(uid,1,'read',token);
  platform.allowed=true;
  await content.act(uid,1,'read',token);
  assert.equal(sent.length,1);
});
