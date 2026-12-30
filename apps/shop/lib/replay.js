'use strict';
const stages=[
  ['形成偏好','1.1.1.1',0,'连续四天看相机'],
  ['偶尔误点','1.1.1.1.2',0,'第五天点了一次跑鞋'],
  ['兴趣转移','1.1.1.1.2.2.2.2',0,'连续四天改看跑鞋'],
  ['兴趣消退','1.1.1.1.2.2.2.2',91,'此后 91 天没有浏览'],
].map(([title,days,wait,description])=>({title,days,wait,description}));

function parseReplay(query,products) {
  const {days=stages[0].days, wait='0', add}=query;
  if (typeof days!=='string' || !/^[1-9][0-9]{0,8}(?:\.[1-9][0-9]{0,8}){0,13}$/.test(days) ||
      !['0','30','91'].includes(wait)) return null;
  const ids=days.split('.');
  if (add!==undefined) {
    if (wait!=='0' || ids.length>=14 || typeof add!=='string' || !/^[1-9][0-9]{0,8}$/.test(add)) return null;
    ids.push(add);
  }
  const byId=new Map(products.map(p=>[String(p.id),p]));
  const timeline=ids.map(id=>byId.get(id));
  if (timeline.some(p=>!p)) return null;
  const key=ids.join('.');
  return {timeline,key,wait:Number(wait),stages,
    stage:stages.findIndex(item=>item.days===key && item.wait===Number(wait))};
}
module.exports = {parseReplay};
