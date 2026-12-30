'use strict';
const { buildProfile, splitTags } = require('./preferences');

// This clock changes only the ages of in-memory events. Inventory, pacing and
// billing clocks are never supplied by the caller.
function replayProfile(input, now) {
  const { days, wait } = input || {};
  if (!Array.isArray(days) || !days.length || days.length>14 || ![0,30,91].includes(wait)) {
    throw new RangeError('Invalid replay window');
  }
  const controls=new Map();
  const events=days.map((day,index)=>{
    const {category,tags}=day || {};
    if (typeof category!=='string' || !category.trim() || category.startsWith('tag:') ||
        category.length>60 || typeof tags!=='string' || tags.length>1200) {
      throw new RangeError('Invalid replay entry');
    }
    const keys=splitTags(tags).slice(0,20).map(t=>t.slice(0,60));
    for (const key of [category,...keys.map(t=>'tag:'+t)]) controls.set(key,{cutoff:0,delta:0});
    const age=days.length-1-index+wait;
    return {seq:index+1,created_at:new Date(Date.parse(now)-age*86400000).toISOString(),
      payload:JSON.stringify({category,tags:keys})};
  });
  return buildProfile(events,controls,now);
}
module.exports = { replayProfile };
