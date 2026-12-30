'use strict';

const {createHmac, randomUUID, timingSafeEqual}=require('node:crypto');
const topics={
  '摄影':['数码','相机','镜头','旅行'], '科技':['数码','办公','耳机','麦克风'],
  '跑步':['运动','跑鞋'], '露营':['户外','旅行','运动'], '咖啡':['家居','食品'],
  '生活':['家居','宠物','美妆','食品'], '城市':['旅行','摄影'], '旅行':['城市','户外','露营'],
  '阅读':['图书','办公'], '户外':['露营','运动','旅行'],
};
const articleTopics=new Map([
  ['us-solar-outlook-2027','科技'], ['nasa-global-temperature-2025','户外'],
  ['webb-toi-421-b','科技'], ['london-rail-station-counts','城市'],
  ['internet-use-and-the-cost-of-a-lesson','科技'], ['great-smoky-mountains-visitor-economy','旅行'],
  ['night-watch-8439-frames','摄影'], ['city-night-pulse','城市'], ['edge-ai-small-devices','科技'],
  ['museum-slow-looking','阅读'], ['coffee-price-war','咖啡'], ['climate-city-ready','城市'],
  ['weekend-wild','户外'], ['old-camera-again','摄影'], ['photo-book-editing','摄影'],
]);
function topicOf(row){
  if(row.slug) return articleTopics.get(row.slug) || '阅读';
  return Object.hasOwn(topics,row.tag) ? row.tag : null;
}

// Only apply positive evidence when opted in. Negative signals win over broad matches.
function rankContent(rows,profile,mode) {
  const weights=new Map();
  if(profile?.allowed) for(const item of profile.topics || []){
    if(Number.isFinite(item.score)) weights.set(item.topic,item.score);
  }
  const candidates=rows.map((row,index)=>{
    const topic=topicOf(row);
    const direct=weights.get(topic)||0;
    let score=direct, matched=topic;
    if(direct>=0) for(const parent of topics[topic]||[]){
      const related=(weights.get(parent)||0)*0.4;
      if(related>score || (!direct && related<0 && score===0)){
        score=related;
        matched=parent;
      }
    }
    // A broad category can support several topics; keep their specific evidence.
    if(direct>0 && score>direct) score+=direct;
    return {...row,topicKey:topic,matched,score,index};
  });
  if(mode==='saved') return candidates.filter(row=>row.saved).sort((a,b)=>b.saved-a.saved);
  if(mode==='latest' || !profile?.allowed) return candidates;
  const ordered=candidates.sort((a,b)=>b.score-a.score || a.index-b.index);
  // At most two adjacent stories on one topic when another relevant story is available.
  const result=[];
  // Only diversify the leading choices. Preserve O(n log n) work on full feeds.
  while(ordered.length && result.length<12){
    let index=0;
    if(result.length>=2 && ordered[0].score>0 && result.at(-1).topicKey===ordered[0].topicKey &&
        result.at(-2).topicKey===ordered[0].topicKey){
      const alt=ordered.findIndex(row=>row.topicKey!==ordered[0].topicKey && row.score>=0);
      if(alt>=0) index=alt;
    }
    result.push(ordered.splice(index,1)[0]);
  }
  return result.concat(ordered);
}

const day=86400000;
const linked=uid=>!uid.startsWith('guest_');
function createContent({db,site,platform,secret,clock=Date.now}){
  const news=site==='news';
  db.exec(`CREATE TABLE IF NOT EXISTS content_feedback(
    uid TEXT NOT NULL, item_id INTEGER NOT NULL, saved INTEGER NOT NULL DEFAULT 0,
    read_at INTEGER NOT NULL DEFAULT 0, less_at INTEGER NOT NULL DEFAULT 0,
    action_day INTEGER NOT NULL DEFAULT 0, actions INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (uid,item_id)
  )`);
  const find=db.prepare(news?'SELECT id,slug FROM articles WHERE id=?':'SELECT id,tag FROM posts WHERE id=?');
  const state=db.prepare('SELECT * FROM content_feedback WHERE uid=? AND item_id=?');
  const change=db.prepare(`INSERT INTO content_feedback(uid,item_id,saved,read_at,less_at,action_day,actions)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(uid,item_id) DO UPDATE SET saved=excluded.saved,read_at=excluded.read_at,
    less_at=excluded.less_at,action_day=excluded.action_day,actions=excluded.actions`);
  function sign(uid,id,issued) {
    return createHmac('sha256',secret).update(JSON.stringify([site,uid,id,issued])).digest('hex');
  }
  function decorate(uid,rows) {
    const now=clock();
    const all=db.prepare('SELECT * FROM content_feedback WHERE uid=?').all(uid);
    const saved=new Map(all.map(item=>[item.item_id,item]));
    return rows.map(row=>({
      ...row, saved:saved.get(row.id)?.saved || 0,
      canRead:linked(uid) && Boolean(topicOf(row)) && now-(saved.get(row.id)?.read_at || 0)>=day,
      proof:now+'.'+sign(uid,row.id,now),
    }));
  }
  async function preferences(uid){
    if(!linked(uid)) return {allowed:false,guest:true,topics:[]};
    return platform.contentProfile(uid);
  }

  async function act(uid,id,kind,proof) {
    const item=find.get(id);
    if(!item) return {status:404};
    if(!['read','save','unsave','less',...(news?[]:['like','unlike'])].includes(kind)) return {status:400};
    const now=clock();
    const [stamp,sig]=String(proof||'').split('.');
    const issued=Number(stamp);
    if(!Number.isSafeInteger(issued) || !/^[a-f0-9]{64}$/.test(sig) ||
      now<issued || now-issued>day || !timingSafeEqual(Buffer.from(sig),Buffer.from(sign(uid,id,issued)))) return {status:403};
    if(kind==='read' && now-issued<8000) return {status:422};
    const topic=topicOf(item);
    const passive=kind==='read'||kind==='less';
    if(passive && (!linked(uid)||!topic)) return {status:200,synced:false};
    const permission=passive?await preferences(uid):null;
    if(passive && !permission.allowed) return {status:200,synced:false};
    const itemId=(news?'article-':'post-')+id;
    const today=Math.floor((now+8*3600000)/day);
    let changed=false, liked, likes, record;
    db.exec('BEGIN IMMEDIATE');
    try {
      record=state.get(uid,id) || {saved:0,read_at:0,less_at:0};
      const count=record.action_day===today ? record.actions : 0;
      if(count>=24){
        db.exec('ROLLBACK');
        return {status:429};
      }
      if(kind==='like'||kind==='unlike'){
        liked=kind==='like';
        changed=Boolean((liked?db.prepare('INSERT OR IGNORE INTO post_likes(post_id,uid) VALUES(?,?)')
          :db.prepare('DELETE FROM post_likes WHERE post_id=? AND uid=?')).run(id,uid).changes);
        const test=uid.startsWith('anon_qa_');
        if(changed && !test) db.prepare('UPDATE posts SET likes=max(0,likes+?) WHERE id=?').run(liked?1:-1,id);
        likes=db.prepare('SELECT likes FROM posts WHERE id=?').get(id).likes+Number(test && liked);
      } else if(kind==='save'||kind==='unsave'){
        changed=Boolean(record.saved)!==(kind==='save');
        if(changed) record.saved=kind==='save'?now:0;
      } else {
        const field=kind==='read'?'read_at':'less_at';
        changed=!record[field] || now-record[field]>=day;
        if(changed) record[field]=now;
      }
      if(changed) change.run(uid,id,record.saved,record.read_at,record.less_at,today,count+1);
      db.exec('COMMIT');
    } catch(error){db.exec('ROLLBACK');throw error;}
    const result={status:200,saved:Boolean(record.saved),liked,likes,changed,synced:false};
    if(!changed || !linked(uid) || !topic) return result;
    const profile=permission||await preferences(uid);
    if (!profile.allowed) return result;
    const event={uid,kind,topic,item_id:itemId,event_id:site+'_'+randomUUID()};
    result.synced=await platform.reportInterest(event);
    if(!result.synced && passive){
      const key=kind==='read'?'read_at':'less_at';
      db.prepare('UPDATE content_feedback SET '+key+'=0 WHERE uid=? AND item_id=? AND '+key+'=?').run(uid,id,now);
    }
    return result;
  }
  function handle(req,res,next){
    const origin=req.get('sec-fetch-site');
    if(origin && origin!=='same-origin') return res.sendStatus(403);
    if(!req.is('application/x-www-form-urlencoded')) return res.sendStatus(415);
    const id=Number(req.params.id || req.body?.id);
    if(!Number.isSafeInteger(id)||id<=0) return res.sendStatus(400);
    const kind=req.params.id ? (req.body.liked==='0'?'unlike':'like') : req.body?.kind;
    if(!req.params.id && !['save','unsave','less','read'].includes(kind)) return res.sendStatus(400);
    act(req.viewer.uid,id,kind,req.body?.proof).then(({status,...data})=>{
      if(status!==200) return res.sendStatus(status);
      if(req.params.id && req.get('Accept')!=='application/json') return res.redirect(303,'/#post-'+id);
      res.set('Cache-Control','private, no-store').json(data);
    }).catch(next);
  }
  return {decorate,preferences,act,handle};
}
function modeOf(value) {
  return ['latest','saved'].includes(value)?value:'recommended';
}
module.exports={createContent,rankContent,modeOf,topicOf};
