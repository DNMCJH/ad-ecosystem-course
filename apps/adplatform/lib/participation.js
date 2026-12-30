'use strict';
const db=require('../db');
const {source}=require('./traffic');
const transaction=require('./transaction');
const {aliases}=require('./signals');
const day=86400000;
const topics=new Set('运动 跑步 摄影 露营 咖啡 数码 家居 户外 阅读 旅行 办公 音乐 宠物 美妆 食品 科技 城市 生活'.split(' '));
const weights={read:.13,like:.32,save:.6,less:-1.6,unsave:0,unlike:0};
const consent=uid=>db.prepare('SELECT * FROM permissions WHERE uid=?').get(uid);
function allowedAt(uid,at=new Date().toISOString()) {
  const row=consent(uid);
  return Boolean(row?.enabled && row.changed_at<=at);
}

function change(uid,enabled,at) {
  if(typeof uid!=='string'||!/^(?:anon_(?:qa_)?[a-f0-9]{16}|u_[a-z0-9_-]{1,96})$/i.test(uid)||
     typeof enabled!=='boolean'||!Number.isFinite(Date.parse(at))||new Date(at).toISOString()!==at||
     Date.parse(at)>Date.now()+30000) throw new RangeError('Invalid privacy request');
  const tx=transaction();
  try {
    const prev=consent(uid);
    if(!prev||prev.changed_at<at){
      db.prepare('INSERT OR REPLACE INTO permissions(uid,enabled,changed_at) VALUES(?,?,?)').run(uid,+enabled,at);
      if(!enabled) require('./profiles').clearProfile(uid);
    }
    const result=consent(uid);
    tx.commit();
    return result;
  } catch(err){ tx.rollback();throw err; }
}

function receive(member,event) {
  const {uid,kind,event_id,topic,item_id}=event;
  if(typeof uid!=='string'||!allowedAt(uid)) return {ok:false,error:'No active permission'};
  if(!Object.hasOwn(weights,kind)||!topics.has(topic)||typeof event_id!=='string'||
    !/^[a-zA-Z0-9_-]{1,120}$/.test(event_id)||typeof item_id!=='string'||!item_id.length||item_id.length>128) {
    throw new RangeError('Invalid topic event');
  }
  const now=new Date().toISOString();
  const group=({unsave:'save',unlike:'like'})[kind]||kind;
  const tx=transaction();
  try{
    const inserted=db.prepare('INSERT OR IGNORE INTO interaction_ids(member_id,event_id,uid,created_at) VALUES(?,?,?,?)').run(member,event_id,uid,now);
    if(inserted.changes){
      db.prepare(`INSERT INTO interests_media(uid,member_id,item,kind,topic,weight,updated_at)
        VALUES(?,?,?,?,?,?,?) ON CONFLICT(uid,member_id,item,kind) DO UPDATE SET
        topic=excluded.topic,weight=excluded.weight,updated_at=excluded.updated_at`)
        .run(uid,member,item_id,group,topic,weights[kind],now);
    }
    tx.commit();
    return {ok:true,duplicate:!inserted.changes};
  }catch(e){tx.rollback();throw e;}
}

function mediaTopics(uid,at) {
  if(!allowedAt(uid,at)) return new Map();
  const now=Date.parse(at);
  const rows=db.prepare('SELECT topic,weight,updated_at FROM interests_media WHERE uid=? AND updated_at>? AND updated_at<=? AND weight<>0')
    .all(uid,new Date(now-30*day).toISOString(),at);
  const scores=new Map();
  for (const row of rows) {
    const delta=row.weight*2**(-(now-Date.parse(row.updated_at))/(7*day));
    scores.set(row.topic,(scores.get(row.topic)||0)+delta);
  }
  return new Map([...scores].map(([key,n])=>[key,Math.min(1.4,Math.max(-2,n))]));
}
function content(uid) {
  if(!allowedAt(uid))return {ok:true,allowed:false,topics:[]};
  const profile=require('./profiles').loadProfile(uid,new Date().toISOString());
  const scores=[];
  for(const topic of topics) {
    const interest=key=>profile.signals.get(key)?.value||0;
    const feedback=profile.media.get(topic)||0;
    const score=feedback<0 ? feedback : interest(topic)+interest('tag:'+topic)+.24*interest(aliases[topic])+feedback;
    if(Math.abs(score)>.001)scores.push({topic,score:Math.round(score*1000)/1000});
  }
  return {ok:true,allowed:true,topics:scores.sort((a,b)=>b.score-a.score)};
}
function install(app,apiAuth,config) {
  app.post('/api/partner/privacy',(req,res)=>{
    const m=apiAuth(req,res,'advertiser');
    if(!m)return;
    if(m.id!==config.shopMemberId)return res.sendStatus(403);
    try {
      const {uid,enabled,changed_at}=req.body;
      const state=change(uid,enabled,changed_at);
      res.json({ok:true,enabled:!!state.enabled,changed_at:state.changed_at});
    }catch(err){if(err instanceof RangeError)return res.sendStatus(400);throw err;}
  });
  app.post('/api/events/interest',(req,res)=>{
    const m=apiAuth(req,res,'publisher'); if(!m)return;
    try {
      const outcome=receive(m.id,req.body);
      res.status(outcome.ok?200:403).json(outcome);
    }catch(err){if(err instanceof RangeError)return res.status(400).json({ok:false,error:err.message});throw err;}
  });
  app.get('/api/partner/content',(req,res)=>{
    const m=apiAuth(req,res,'publisher');if(!m)return;
    if(typeof req.query.uid!=='string')return res.sendStatus(400);
    res.set('Cache-Control','private, no-store').json(content(req.query.uid));
  });
}
module.exports={install,change,receive,mediaTopics,allowedAt,content,source};
