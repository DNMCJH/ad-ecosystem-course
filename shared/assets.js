'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {gzipSync}=require('node:zlib');

// Register before the public-path adapter so this sees the final HTML, including its prefix.
module.exports=function assets(app,base) {
  const root=path.join(base,'public');
  const css=new Map(), scripts=new Map();
  function register(file,url) {
    cacheScript(url, fs.readFileSync(file));
  }
  function cacheScript(url,bytes) {
    scripts.set(url,{bytes,gzip:gzipSync(bytes),id:createHash('sha256').update(bytes).digest('hex').slice(0,12)});
  }
  for(const file of fs.readdirSync(path.join(root,'css'))) {
    if(file.endsWith('.css')) css.set(file,fs.readFileSync(path.join(root,'css',file),'utf8'));
  }
  for(const file of fs.readdirSync(path.join(root,'js'))) {
    if(file.endsWith('.js')) register(path.join(root,'js',file),'/js/'+file);
  }
  if (['news','social'].includes(path.basename(base))) {
    for (const file of ['stream.js','content-client.js','ad-visibility.js']) register(path.join(__dirname,file), '/js/'+file);
  }
  if(['news','shop'].includes(path.basename(base))) register(path.join(__dirname,'instant.js'),'/js/instant.js');
  const site = path.basename(base);
  // All of these are classic scripts that resolve their endpoints relative to /js/.
  // Keep measurement independent from optional navigation and feedback code.
  const groups = {
    news: ['instant', 'reading-mode', 'content-client', 'stream'],
    social: ['feed', 'content-client', 'stream'],
    shop: ['instant', 'replay', 'shop'],
  };
  const parts = groups[site];
  if (parts) {
    const bundle = parts.map(name => scripts.get('/js/'+name+'.js').bytes.toString('utf8')).join('\n;\n');
    cacheScript('/js/page.js', Buffer.from(bundle));
  }
  app.use((req,res,next)=>{
    const source=scripts.get(req.path);
    if(source && ['GET','HEAD'].includes(req.method)) {
      res.type('js').vary('Accept-Encoding');
      res.set('Cache-Control',req.query.v===source.id ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate');
      if(req.acceptsEncodings('gzip','identity')==='gzip') {
        res.set('Content-Encoding','gzip');
        return res.send(source.gzip);
      }
      return res.send(source.bytes);
    }
    const send=res.send.bind(res);
    res.send=body=>{
      if(typeof body!=='string'||!/^<!doctype html/i.test(body.trimStart())) return send(body);
      res.type('html').set('Cache-Control','private, no-store');
      // Inline the page's local styles, eliminating render-blocking round trips on a cold connection.
      body=body.replace(/<link rel="stylesheet" href="([^"]*)\/css\/([\w.-]+\.css)">/g,(full,prefix,file)=>{
        const sheet=css.get(file);
        if(!sheet) return full;
        return '<style>'+sheet.replace(/url\('\.\.\/(tide-coast(?:-screen)?\.webp)'\)/g, "url('"+prefix+"/$1')")+'</style>';
      }).replace(/(<script[^>]* src="[^"]*?)(\/js\/[\w.-]+\.js)"/g,(all,before,url)=>{
        const item=scripts.get(url);
        return item ? before+url+'?v='+item.id+'"' : all;
      });
      res.vary('Accept-Encoding');
      if(body.length>2048 && req.acceptsEncodings('gzip','identity')==='gzip') {
        res.set('Content-Encoding','gzip');
        return send(gzipSync(body,{level:3}));
      }
      return send(body);
    };
    next();
  });
};
