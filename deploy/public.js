'use strict';
const crypto = require('node:crypto');
const express = require('express');
const env = process.env;
const site = env.COURSE_SITE;
const alias='https://ad.vcbrief.site';
const publicOrigin=req=>req.get('host')==='ad.vcbrief.site' ? alias : env.COURSE_ORIGIN;
const forOrigin=(url,origin)=>url.startsWith(env.COURSE_ORIGIN+'/') ? origin+url.slice(env.COURSE_ORIGIN.length) : url;
const base = env.PUBLIC_PATH;
const access = '/ad-demo/shop/manage';
const safePosts = new Set(['/login','/logout','/demo/start','/go/talent']);
const mac = value => crypto.createHmac('sha256',env.COURSE_EDIT_KEY).update(value).digest('hex');
const gate = (active,err='') => [
  '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
  '<title>课程演示管理权限</title><style>body{max-width:430px;margin:10vh auto;padding:22px;color:#252421;background:#f8f7f4;font:16px/1.7 system-ui}h1{font-size:25px}button,input{box-sizing:border-box;width:100%;border:1px solid #d3cfc6;border-radius:7px;padding:12px;font:inherit;margin:6px 0 12px}button{color:white;background:#954129;cursor:pointer}a{color:#7d3020}strong{color:#982e20}</style>',
  '<h1>课程演示管理权限</h1>',
  active ? '<p>当前浏览器已获管理权限。返回各站后，仍需登录相应角色。权限四小时后失效。</p>' : '<p>公开演示可浏览商品、体验投放、查看报表。提交、审核和数据修改仅对演示负责人开放。</p>',
  '<strong>'+err+'</strong><form method="post" action="'+access+'">',
  active ? '<button name="lock" value="1">退出管理模式</button>' : '<label>管理口令<input type="password" name="code" autocomplete="off" required></label><button>解锁管理操作</button>',
  '</form><a href="/ad-demo/shop/demo">投放对照</a>　<a href="/ad-demo/platform/login">广告后台</a>　<a href="/ad-demo/shop/login">商城登录</a></html>'
].join('');

module.exports = function install(app) {
  if(!base || !env.COURSE_EDIT_KEY || !env.COURSE_ORIGIN) throw Error('Incomplete public course configuration');
  app.use((req,res,next)=>{
    if (req.method==='POST' && req.get('origin')!==publicOrigin(req) && !req.path.startsWith('/api/')) return res.sendStatus(403);
    if(req.get('x-course-public')==='1' && /^\/api(?:\/|$)/i.test(req.path)) return res.sendStatus(404);
    const auth = (req.headers.cookie||'').match(/(?:^|;\s*)course_edit=(\d{13})\.([a-f0-9]{64})(?:;|$)/);
    req.editor = Boolean(auth && Number(auth[1])>Date.now() && crypto.timingSafeEqual(Buffer.from(mac(auth[1])),Buffer.from(auth[2])));
    res.set('Cache-Control','private, no-store');
    next();
  });
  if(site==='shop') {
    app.get('/manage',(req,res)=>res.send(gate(req.editor)));
    app.post('/manage',express.urlencoded({extended:false,limit:'2kb'}),(req,res)=>{
      const cookie={secure:true,httpOnly:true,sameSite:'strict',path:'/ad-demo/'};
      if(req.body?.lock) {
        res.clearCookie('course_edit',cookie);
      } else {
        const digest=crypto.createHash('sha256').update(String(req.body?.code||'')).digest('hex');
        if(!crypto.timingSafeEqual(Buffer.from(digest),Buffer.from(env.COURSE_EDIT_DIGEST))) {
          return res.status(403).send(gate(false,'管理口令不正确'));
        }
        const until=String(Date.now()+14400000);
        res.cookie('course_edit',until+'.'+mac(until),{...cookie,maxAge:14400000});
      }
      res.redirect(303,access);
    });
  }
  app.use((req,res,next)=>{
    const internal = site==='adplatform' && req.path.startsWith('/api/') && req.get('x-course-public')!=='1';
    if(internal) return next();
    if(!['GET','HEAD','POST'].includes(req.method)) return res.sendStatus(405);
    const personal = (site==='shop' && ['/privacy','/demo/test','/cart/add','/cart/update','/orders/checkout','/orders/retry'].includes(req.path))
      || (['news','social'].includes(site) && req.path==='/content/feedback')
      || (site==='social' && /^\/post\/[1-9]\d*\/like$/.test(req.path));
    if(req.method==='POST' && !safePosts.has(req.path) && !personal && !req.editor) {
      return res.status(403).send(gate(false));
    }
    const locate=res.location.bind(res);
    const origin=publicOrigin(req);
    req.courseOrigin=origin;
    if (!req.editor && (site === 'adplatform' || (site === 'shop' && /^\/(merchant|register)/.test(req.path)))) {
      res.locals.manageUrl = origin + access;
    }
    res.location=url=>locate(url.startsWith('/') ? base+url : forOrigin(url,origin));
    const send=res.send.bind(res);
    res.send=body=>{
      if(typeof body==='string' && (/<!doctype html/i.test(body) || req.path==='/ad/next')) {
        body=body.replace(/(\s(?:src|href|action|data-photo|data-image|data-impression)=")\/(?!\/)/g,'$1'+base+'/');
        if (origin!==env.COURSE_ORIGIN) {
          body=body.replace(/(\ssrcset=")([^"]+)"/g, (_,attr,set)=>attr+set.replaceAll(env.COURSE_ORIGIN+'/',origin+'/')+'"');
          body=body.replace(/(\s(?:src|href|action|data-photo|data-image)=")(https:\/\/[^"]+)"/g,
            (_,attr,url)=>attr+forOrigin(url,origin)+'"');
        }
        body=body.replace(/onsubmit="return confirm\('([^']+)'\)"/g,'data-ask="$1"');
        if(body.includes('data-ask=')) body=body.replace('</body>','<script src="'+base+'/confirm.js"></script></body>');
      }
      return send(body);
    };
    next();
  });
};
