'use strict';
const normalize=s=>String(s??'').normalize('NFKC').toLowerCase().trim();
const groups=['耳机 头戴式 headset headphones','相机 微单 摄影 camera','跑鞋 跑步 鞋子 sneakers','麦克风 话筒 mic microphone 麦克','咖啡 手冲 coffee','露营 帐篷 营地','抱枕 靠垫','毯子 盖毯','背包 双肩包','鼠标 mouse','键盘 keyboard'].map(g=>g.split(' '));
function search(products,query,sort,history=[]) {
  const tokens=[...new Set(normalize(query).split(/\s+/).filter(Boolean))].slice(0,10);
  const interests=new Map(history.map(row=>[row.category,row.days]));
  const results=[];
  for(const p of products){
    const fields=[p.name,p.brand,p.tags,p.category,p.subtitle,p.description].map(normalize);
    let score=0,related=false;
    const matched=tokens.every(q=>{
      let i=fields.findIndex(s=>s.includes(q));
      if(i>=0){ score+=[12,8,7,5,3,1][i]+(fields[0]===q?10:0);return true; }
      const aliases=groups.find(g=>g.includes(q));
      if(!aliases||!aliases.some(t=>t!==q && fields.some(s=>s.includes(t))))return false;
      related=true;
      score+=.65;return true;
    });
    if(matched) results.push({...p,related,score:score+Math.min(1.5,(interests.get(p.category)||0)*.25)});
  }
  const compare=sort==='price'?(a,b)=>a.price_cents-b.price_cents:sort==='rating'?
    (a,b)=>b.rating-a.rating||b.reviews-a.reviews:(a,b)=>Number(a.related)-Number(b.related)||b.score-a.score;
  return results.sort((a,b)=>compare(a,b)||a.id-b.id);
}
module.exports=search;
