// Read-only leave-last-out check. Only synthetic browsing histories are used.
// Intent probe: predict the next view immediately after the penultimate view.
// Use the same fixed catalogue and no exposure records for all policies.
const assert = require('node:assert/strict');
const path = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const {buildProfile} = require('../apps/adplatform/lib/preferences');
const {rank} = require('../apps/adplatform/lib/ranking');
const folder=process.argv.includes('--demo-five')?'demo-five':'demo';
function readSite(site,sql) {
  const file=path.join(__dirname,'..','apps',site,'data',folder,site+'.db');
  const db=new DatabaseSync(file,{readOnly:true});
  try {return db.prepare(sql).all();} finally {db.close();}
}
const views=readSite('shop',`SELECT uid, product_id,category,tags,created_at,id seq FROM browse_events
  WHERE event_id GLOB 'edition_sim_*' AND uid GLOB 'sim_*' ORDER BY created_at,id`);
const ads=readSite('adplatform',`SELECT id,category,tags,billing_mode,bid_cents,member_id,landing_url
  FROM ads WHERE image_url GLOB '/assets/edition/*' AND status='approved'`);
const catalog = new Map(ads.map(a=>[Number(new URL(a.landing_url).pathname.split('/').pop()),a.category]));
assert.equal(catalog.size,80,'requires the complete classroom inventory');
function count(events,key){
  const counts=new Map();
  for (const e of events) counts.set(e[key],(counts.get(e[key])||0)+1);
  return events.toReversed().sort((a,b)=>counts.get(b[key])-counts.get(a[key]))[0][key];
}
function evaluate(name,cohort,expected=600) {
  const results = ['last','frequency','profile'].map(policy=>({policy,n:0,category:0,product:0}));
  for (const history of Map.groupBy(cohort,e=>e.uid).values()) {
    assert.ok(history.length>=2);
    const target=history.at(-1), input=history.slice(0,-1), last=input.at(-1);
    const controls=new Map();
    const events=input.map(({seq,created_at,category,tags})=>{
      for(const key of [category,...tags.split(',').map(tag=>'tag:'+tag)])controls.set(key,{cutoff:0,delta:0});
      return {seq,created_at,payload:JSON.stringify({category,tags})};
    });
    const profile=buildProfile(events,controls,last.created_at);
    const ad=rank(ads,0,profile,[],[]).winner.ad;
    const product=Number(new URL(ad.landing_url).pathname.split('/').pop());
    const choices=[[last.category,last.product_id],[count(input,'category'),count(input,'product_id')],[ad.category,product]];
    choices.forEach(([category,item],i)=>{
      results[i].n++;
      if(category===target.category)results[i].category++;
      if(item===target.product_id)results[i].product++;
    });
  }
  assert.equal(results[0].n,expected);
  console.log(name);
  console.table(results);
}
evaluate('Classroom replay (development set)',views);

// Independent stress test. Twelve daily observations and a held-out next day.
// Both streams share the same draws, with a 25% random catalogue detour.
// In the second stream, the preferred category changes after day eight.
const {products}=require('./edition');
const byCategory=Map.groupBy(products,p=>p.category);
const categories=[...byCategory.keys()];
function cohort(shift,seed=531079) {
  const prefix=seed+"-";
  const draw=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const rows=[];
  for (let uid=0;uid<600;uid++) {
    const start=uid%categories.length;
    const end=(start+1+Math.floor(draw()*(categories.length-1)))%categories.length;
    for(let day=1;day<=13;day++) {
      const topic=categories[shift && day>8 ? end : start];
      const pool=draw()<0.25 ? products : byCategory.get(topic);
      const {id,category,tags}=pool[Math.floor(draw()*pool.length)];
      rows.push({uid:prefix+uid,seq:day,created_at:new Date(Date.UTC(2026,9,day)).toISOString(),product_id:id,category,tags});
    }
  }
  return rows;
}
const seeds = [737821,104729,982451,831017,423719];
for (const shift of [false,true]) {
  const label = shift ? 'Changed topic after day eight' : 'Stable topic';
  evaluate(label+' (development set)',cohort(shift));
  evaluate(label+' (five fresh seeds)',seeds.flatMap(seed=>cohort(shift,seed)),600*seeds.length);
}
