'use strict';
// Render the actual Talent Agent interview component and SDK without loading
// the production application's account, resume, model or database services.
const express=require('express');
const {renderToStaticMarkup}=require('react-dom/server');
const sdk=require('./sdk');
const {createElement}=require('react');
const {gzipSync}=require('node:zlib');
const {InterviewDesk,loadPlacement}=require('./page');
const config=sdk.adConfig();
if (!config) throw Error('Missing interview configuration');
const app=express();
app.disable('x-powered-by');
app.use(express.urlencoded({extended:false,limit:'2kb'}));
app.use((req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
const base=config.demoUrl.pathname;
const origin=req=>req.get('host')==='ad.vcbrief.site' ? 'https://ad.vcbrief.site' : config.demoUrl.origin;
const local=(req,url)=>url.startsWith(config.demoUrl.origin+'/') ? origin(req)+url.slice(config.demoUrl.origin.length) : url;
const fs=require('node:fs');
const styles=fs.readFileSync(__dirname+'/site.css','utf8');
const version=file=>require('node:crypto').createHash('sha256').update(fs.readFileSync(__dirname+'/'+file)).digest('hex').slice(0,12);
const practice=version('practice.js'), exposure=version('exposure.js');
app.get(base+'/site.css',(req,res)=>res.sendFile(__dirname+'/site.css'));
app.get(base+'/practice.js',(req,res)=>res.sendFile(__dirname+'/practice.js',{maxAge:req.query.v===practice?'1y':0}));
app.get(base+'/exposure.js',(req,res)=>res.sendFile(__dirname+'/exposure.js',{maxAge:req.query.v===exposure?'1y':0}));
app.get(base+'/bridge',(req,res)=>{
  const grant=req.query.grant;
  const user=typeof grant==='string' && sdk.verifyShopGrant(config,grant);
  const options={path:base,httpOnly:true,secure:true,sameSite:'lax'};
  if(user)res.cookie(sdk.GRANT_COOKIE,grant,{...options,maxAge:user.ttl*1000});
  else res.clearCookie(sdk.GRANT_COOKIE,options);
  res.redirect(303,local(req,config.demoUrl.href)+(user?'':'?mode=ordinary'));
});
app.get(base,async(req,res)=>{
  const grant=(req.headers.cookie||'').split(/;\s*/).find(pair=>pair.startsWith(sdk.GRANT_COOKIE+'='))?.slice(sdk.GRANT_COOKIE.length+1);
  const placement=await loadPlacement(req.query.mode==='ordinary'?undefined:grant);
  if(placement?.image) placement.image=local(req,placement.image);
  const html=renderToStaticMarkup(createElement(InterviewDesk,{
    placement, home:config.demoUrl.origin, demoOnly:config.demoUrl.hostname==='127.0.0.1', script:base+'/practice.js?v='+practice,
    impression:placement ? createElement('span',{hidden:true,'data-observe':'true'}) : null,
  }));
  const content='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>模拟面试练习 · Talent Agent</title><style>'+styles+'</style><script defer src="'+base+'/exposure.js?v='+exposure+'"></script></head><body>'+html+'</body></html>';
  res.type('html').set('Cache-Control','private, no-store').vary('Accept-Encoding');
  if(req.acceptsEncodings('gzip','identity')==='gzip') return res.set('Content-Encoding','gzip').send(gzipSync(content,{level:3}));
  res.send(content);
});
app.post(base+'/ads/:id/:action',async(req,res)=>{
  const {id,action}=req.params;
  if(req.get('origin')!==origin(req) || !['impression','click'].includes(action) ||
      !sdk.validateEventProof(config,id,req.body?.proof))return res.sendStatus(403);
  const start=performance.now();
  const result=await sdk.reportAdEvent(config,action,id);
  res.set('Server-Timing','ack;dur='+(performance.now()-start).toFixed(1));
  if(!result)return res.sendStatus(503);
  if(action==='impression')return res.sendStatus(204);
  const url=sdk.httpUrl(result.landing_url);
  if(!url || !url.startsWith(process.env.SHOP_URL+'/'))return res.sendStatus(400);
  res.redirect(303,local(req,url));
});
app.get('/health',(req,res)=>res.json({app:'talent',ok:true}));
app.listen(Number(process.env.PORT),'127.0.0.1');
