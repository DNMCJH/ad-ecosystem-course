'use strict';

// This module is packaged separately into each site. Only the local DB is injected.
module.exports = function placements(app, db, platform, site) {
  const save=db.prepare('INSERT INTO ad_requests (request_id,slot,uid,ad_id,headline,reason,created_at) VALUES(?,?,?,?,?,?,?)');
  async function choose(slot,uid,exclude=[],topic='') {
    const response=await platform.getAd(slot,uid,exclude,topic);
    if (!response.ok) return null;
    const data=response.data;
    save.run(data.request_id,slot,uid,data.ad.id,data.ad.headline,data.reason,new Date().toISOString());
    return {...data,slot,ok:true};
  }

  const earlier=db.prepare('SELECT ad_id FROM ad_requests WHERE uid=? AND request_id IN (SELECT value FROM json_each(?))');
  app.get('/ad/next',async (req,res,next)=>{
    try {
      res.set('Cache-Control','private, no-store');
      if(req.method!=='GET' || req.get('X-Placement')!=='stream' ||
        (req.get('Sec-Fetch-Site') && req.get('Sec-Fetch-Site')!=='same-origin')) return res.sendStatus(403);
      const uid=req.viewer.uid;
      const ids=String(req.query.previous||'').split(',').filter(Boolean);
      if(ids.length>=5 || ids.some(id=>!/^[a-f0-9-]{36}$/.test(id))) return res.sendStatus(400);
      const seen=earlier.all(uid,JSON.stringify(ids));
      if(seen.length!==ids.length) return res.sendStatus(404);
      const social=site==='social';
      const ad=await choose(social?'social_feed_1':'news_article_inline',uid,
        seen.map(row=>row.ad_id),String(req.query.topic||''));
      if(!ad) return res.status(204).end();
      res.render('partials/ad',{ad,variant:social?'feed':'inline'});
    } catch(error){ next(error); }
  });
  return choose;
};
