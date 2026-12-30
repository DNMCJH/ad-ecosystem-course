'use strict';
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const site=process.env.COURSE_SITE;
const run=file=>execFileSync(process.execPath,[file],{stdio:'inherit'});
if(!['adplatform','shop','social','news','talent'].includes(site))throw Error('No site selected');
const dir=path.join(__dirname,'apps',site);
process.chdir(dir);
if(site!=='talent'){
  const config=require(path.join(dir,'config'));
  const ready=path.join(process.env.STATE_DIRECTORY,'.ready');
  if(!fs.existsSync(ready)){
    const marker=path.join(process.env.STATE_DIRECTORY,'.initializing');
    if(fs.existsSync(config.dbFile)&&!fs.existsSync(marker))throw Error('Unrecognized existing data directory');
    fs.writeFileSync(marker,'initializing');
    run('seed.js');
    if(['shop','adplatform'].includes(site)){
      execFileSync(process.execPath,[path.join(__dirname,'scripts/expand-demo.js'),site,process.env.COURSE_ANCHOR],{stdio:'inherit'});
    }
    fs.renameSync(marker,ready);
  }
}
require(path.join(dir,'server'));
