'use strict';
const {splitTags}=require('./preferences');
const aliases={摄影:'数码',音乐:'耳机',科技:'数码',跑步:'运动',露营:'户外',阅读:'图书',生活:'家居',咖啡:'家居'};
function contextScore(ad,profile) {
  if(!profile.media?.size) return {value:0};
  const terms=new Set([ad.category,...splitTags(ad.tags)]);
  let value=0,topic;
  for(const [key,n] of profile.media) {
    const score=terms.has(key)?n:terms.has(aliases[key])?n*.32:0;
    if(Math.abs(score)>Math.abs(value)) {value=score;topic=key;}
  }
  return {value,topic};
}
module.exports={aliases,contextScore};
