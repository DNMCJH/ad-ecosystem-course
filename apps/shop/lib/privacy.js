'use strict';

module.exports=function install({app,db,platform,auth,renderPage,config}) {
  db.exec(`CREATE TABLE IF NOT EXISTS privacy_choices(uid TEXT PRIMARY KEY,enabled INTEGER NOT NULL,
    changed_at TEXT NOT NULL,revoked_at INTEGER NOT NULL DEFAULT 0,pending INTEGER NOT NULL DEFAULT 1)`);
  const state=db.prepare('SELECT * FROM privacy_choices WHERE uid=?');
  function isAllowed(uid){
    const row=state.get(uid);
    return !!row?.enabled && !row.pending;
  }
  const revokedAt=uid=>state.get(uid)?.revoked_at||0;
  async function send(row) {
    const {uid,enabled,changed_at}=row;
    const result=await platform.setPrivacy({uid,enabled:!!enabled,changed_at});
    if(!result.ok || result.data?.enabled!==!!enabled || result.data?.changed_at!==changed_at) return false;
    return !!db.prepare('UPDATE privacy_choices SET pending=0 WHERE uid=? AND changed_at=?').run(uid,changed_at).changes;
  }
  async function update(uid,enabled){
    const old=state.get(uid);
    if(old && enabled===!!old.enabled) return !old.pending||send(old);
    const now=Math.max(Date.now(),(Date.parse(old?.changed_at)||0)+1);
    const changed=new Date(now).toISOString();
    db.prepare('INSERT OR REPLACE INTO privacy_choices VALUES(?,?,?,?,1)')
      .run(uid,+enabled,changed,enabled?(old?.revoked_at||0):now);
    if(!enabled) {
      db.prepare('DELETE FROM browse_events WHERE uid=?').run(uid);
    }
    return send(state.get(uid));
  }
  let busy=false;
  setInterval(async()=>{
    if(busy)return;
    busy=true;
    try {
      const queue=db.prepare('SELECT * FROM privacy_choices WHERE pending=1 ORDER BY changed_at LIMIT 10').all();
      await Promise.all(queue.map(send));
    }catch(e){console.error('privacy sync failed',e.code);}
    finally{busy=false;}
  },10000).unref();
  app.use((req,res,next)=>{
    req.personalized=isAllowed(req.viewer.uid);
    req.traffic=req.viewer.uid.startsWith('anon_qa_')?'test':'live';
    res.locals.personalized=req.personalized;
    res.locals.traffic=req.traffic;
    if(req.method==='POST' && req.get('origin') && req.get('origin')!==(req.courseOrigin||new URL(config.baseUrl).origin))
      return res.sendStatus(403);
    next();
  });
  app.get('/privacy',(req,res,next)=>{
    const permission=state.get(req.viewer.uid);
    renderPage(req,res,'privacy',{active:'privacy',title:'个性化设置 · 星海商城',permission}).catch(next);
  });
  app.post('/privacy',async(req,res,next)=>{
    try {
      if(!['allow','revoke'].includes(req.body.choice))return res.sendStatus(400);
      const allow=req.body.choice==='allow';
      const synced=await update(req.viewer.uid,allow);
      res.redirect(303,synced && allow?'/demo':'/privacy');
    }catch(error){next(error);}
  });
  app.post(['/demo/start','/demo/test'],async(req,res,next)=>{
    try {
      if(req.user)return res.redirect(303,'/demo?err='+encodeURIComponent('请先退出商城账号'));
      const test=req.path==='/demo/test';
      const visitor=auth.newGuest(res,test?'验收访客':'体验访客',test);
      const ok=await update(visitor.uid,true);
      res.redirect(303,ok?'/demo':'/privacy');
    }catch(error){next(error);}
  });
  return {isAllowed,revokedAt};
};
