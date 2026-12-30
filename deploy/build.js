'use strict';
// Stage only course source, never local site databases, credentials or Next development output.
const fs=require('node:fs'), path=require('node:path');
const root=path.join(__dirname,'..');
const [target,ta]=process.argv.slice(2,4).map(s=>path.resolve(s));
const get=p=>fs.readFileSync(p,'utf8').replace(/\r\n/g,'\n');
function write(file,body){
  const p=path.join(target,file);
  fs.mkdirSync(path.dirname(p),{recursive:true});
  fs.writeFileSync(p,body);
}
const sites=['shop','adplatform','news','social'];
if(!path.isAbsolute(target)||target===root||!fs.existsSync(path.join(target,'package-lock.json')))throw Error('Use a separate package staging directory');
function stage(relative) {
  const source = path.join(root,relative);
  const entry = fs.lstatSync(source);
  if(entry.isDirectory()){
    for (const name of fs.readdirSync(source)) stage(path.join(relative,name));
  } else if(entry.isFile()) write(relative,fs.readFileSync(source));
  else throw Error('Unsupported source '+source);
}
stage('shared');
if (!process.argv.includes('--preview')) for (const name of ['headers','routes']) {
  write('alias-'+name+'.inc',get(path.join(__dirname,name+'.inc'))
    .replaceAll('projfit.top','ad.vcbrief.site')
    .replaceAll('/current/headers.inc','/current/alias-headers.inc'));
}
for(const site of sites){
  const dir='apps/'+site+'/';
  for(const item of ['server.js','seed.js','db.js','config.js','lib','public','views','package.json']){
    stage(dir+item);
  }
  write(dir+'public/confirm.js',get(path.join(__dirname,'confirm.js')));
}
for (const file of ['edition.js','expand-demo.js']) write('scripts/'+file,get(path.join(root,'scripts',file)));
for (const file of ['public.js','start.js']) write(file,get(path.join(__dirname,file)));
// Compile the same typed view and loader that Next uses. The host supplies
// cookies and the exposure marker; the component owns all page markup.
const {buildSync,transformSync}=require('esbuild');
const interview=path.join(ta,'src/app/interview-demo');
const opts={
  platform:'node', target:'node22', format:'cjs', bundle:true, jsx:'automatic',
  tsconfig:path.join(ta,'tsconfig.json'), external:['react','react-dom'],
  mainFields:['module','main'], minify:true, legalComments:'eof',
};
const out=name=>path.join(target,'apps/talent',name);
fs.mkdirSync(path.dirname(out('page.js')),{recursive:true});
buildSync({...opts,
  stdin:{
    contents:'export { InterviewDesk } from "./interview-desk"; export { loadPlacement } from "./placement";',
    resolveDir:interview,loader:'ts',
  },
  outfile:out('page.js'),
});
buildSync({...opts,entryPoints:[path.join(ta,'src/lib/interview-demo-ads.ts')],outfile:out('sdk.js')});
const css='html,body{margin:0}button,input,textarea{font:inherit}svg{display:block}'+get(path.join(interview,'practice.css'));
write('apps/talent/site.css',transformSync(css,{loader:'css',minify:true}).code);
write('apps/talent/practice.js',get(path.join(ta,'public/interview-demo/practice.js')));
write('apps/talent/server.js',get(path.join(__dirname,'talent.js')));
write('apps/talent/exposure.js',get(path.join(root,'shared/ad-visibility.js')));
