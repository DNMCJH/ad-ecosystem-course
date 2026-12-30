'use strict';

// These are transparent classroom policy choices, not learned probabilities.
const DAY = 86400000;
const POLICY = Object.freeze({
  version: 'profile-v2.1', trendWindow: 4, trendMinimum: 3, olderShare: 0.25, horizonDays: 90, halfLifeDays: 30,
  sessionMinutes: 120, halfLifeMinutes: 30, singleBoost: 0.25, sessionBoost: 0.8,
  distinctPerDay: 1.5, historyCap: 3.5, sessionCap: 2.4, categoryShare: 0.65,
});

function splitTags(value) {
  return [...new Set(String(value || '').split(/[,，]/).map(v => v.trim()).filter(Boolean))];
}

function label(category, tags) {
  return JSON.stringify([category, tags]);
}

function signal() {
  return { history:0, session:0, manual:0, last:0, older:0, days:new Set() };
}

function add(map, key, part, weight, day, order, older=false) {
  if (!map.has(key)) map.set(key, signal());
  const item = map.get(key);
  item[part] += weight;
  if (older && part==='history') item.older += weight;
  if (day != null) item.days.add(day);
  item.last = Math.max(order,item.last);
}

// A persistent shift can outweigh older habits. Compare categories with
// categories and tags with tags, so a broad category cannot erase a niche tag.
function applyTrend(signals, window) {
  if (window.length < POLICY.trendWindow) return false;
  let adjusted=false;
  for (const tags of [false,true]) {
    const group = [...signals].filter(([key])=>key.startsWith('tag:')===tags)
      .map(([,s])=>({signal:s,days:window.filter(day=>s.days.has(day)).length}));
    if (!group.some(row=>row.days>=POLICY.trendMinimum)) continue;
    for (const {signal,days} of group) {
      if (days>1 || signal.days.size===days) continue;
      signal.history -= signal.older * (1-POLICY.olderShare);
      adjusted=true;
    }
  }
  return adjusted;
}

// Events arrive in ascending (created_at,rowid) order. No SKU or product name
// is needed: items with identical category + tag sets are indistinguishable.
function buildProfile(events, controls, at) {
  const now = Date.parse(at);
  const samples = new Map(), previous = new Map();
  const allowed = (key, id) => controls.has(key) && id > controls.get(key).cutoff;
  let order=0;
  for (const event of events) {
    const time = Date.parse(event.created_at);
    if (!(time <= now && time > now - DAY * POLICY.horizonDays)) continue;
    const { category, tags } = JSON.parse(event.payload);
    if (!category) continue;
    const keys = splitTags(tags).filter(t => t !== category && allowed('tag:'+t,event.seq)).sort();
    const active = allowed(category,event.seq);
    if (!active && !keys.length) continue;
    const day = Math.floor((time + 8*3600000)/DAY);
    const fingerprint = label(category, keys);
    const prior = previous.get(fingerprint);
    // Merge a burst across midnight as well as duplicate refreshes on one day.
    if (prior && time-prior.time < 30*60000) samples.delete(prior.key);
    const key = day + ':' + fingerprint;
    samples.set(key,{ category, active, keys, day, time, order:++order });
    previous.set(fingerprint,{ key, time });
  }

  const activeDays = new Set([...samples.values()].map(s=>s.day));
  const recentDays = [...activeDays].sort((a,b)=>b-a).slice(0,POLICY.trendWindow);
  const daily = new Map(), totals = new Map(), signals = new Map(), recent = new Map();
  for (const sample of samples.values()) {
    const key = sample.day+':'+sample.category;
    daily.set(key,(daily.get(key)||0)+1);
    if (now-sample.time < POLICY.sessionMinutes*60000) {
      recent.set(sample.category,(recent.get(sample.category)||0)+1);
    }
  }
  // Cap by topic before distributing a visit between category and tags.
  // Twenty tags cannot buy more influence than two.
  for (const sample of samples.values()) {
    const age = now-sample.time;
    const n = daily.get(sample.day+':'+sample.category);
    sample.history = Math.min(1,POLICY.distinctPerDay/n) * 2**(-age/(DAY*POLICY.halfLifeDays));
    // A single detour is weak. Multiple recent signals in one topic can establish a new intent.
    const boost = recent.get(sample.category)>1 ? POLICY.sessionBoost : POLICY.singleBoost;
    sample.session = age < POLICY.sessionMinutes*60000
      ? boost * 2**(-age/(60000*POLICY.halfLifeMinutes)) : 0;
    if (!totals.has(sample.category)) totals.set(sample.category,{history:0,session:0});
    const total = totals.get(sample.category);
    total.history += sample.history;
    total.session += sample.session;
  }
  for (const sample of samples.values()) {
    const {category,active,keys,day,order} = sample;
    const total = totals.get(category);
    const older = day < recentDays.at(-1);
    for (const part of ['history','session']) {
      const cap = part==='history' ? POLICY.historyCap : POLICY.sessionCap;
      const weight = sample[part] * cap / Math.max(cap,total[part]);
      if (!weight) continue;
      if (active) add(signals,category,part,weight*POLICY.categoryShare,day,order,older);
      for (const tag of keys) add(signals,'tag:'+tag,part,weight*(1-POLICY.categoryShare)/keys.length,day,order,older);
    }
  }
  const trendAdjusted = applyTrend(signals,recentDays);
  for (const [key,ctl] of controls) {
    if (ctl.delta) add(signals,key,'manual',Math.max(-4,Math.min(4,ctl.delta*(key.startsWith('tag:') ? .35 : .65/3))),null,0);
  }
  for(const [key,s] of signals) {
    s.value = Math.max(0,s.history+s.session+s.manual);
    if (!s.value) signals.delete(key);
  }
  const top = [...signals].filter(([key])=>!key.startsWith('tag:'))
    .sort((a,b)=>b[1].value-a[1].value || b[1].last-a[1].last)
    .map(([category,s])=>({category,days:s.days.size,history:round(s.history),session:round(s.session),
      manual:round(s.manual),score:round(s.value)}));
  const summary = {version:POLICY.version, evidence:samples.size,
    days:activeDays.size,trendAdjusted,top:top.slice(0,4)};
  return { signals, summary };
}

const round = n => Math.round(n*1000)/1000;

function scoreAd(ad, profile) {
  const cat = profile.signals.get(ad.category);
  const matched = splitTags(ad.tags).filter(tag=>tag!==ad.category)
    .map(tag=>({tag,signal:profile.signals.get('tag:'+tag)})).filter(t=>t.signal)
    .sort((a,b)=>b.signal.value-a.signal.value || b.signal.last-a.signal.last).slice(0,4);
  const parts = [cat,...matched.map(t=>t.signal)].filter(Boolean);
  const sum = part => parts.reduce((total,s)=>total+s[part],0);
  const days = cat?.days.size || matched[0]?.signal.days.size || 0;
  const tier = cat ? 2 : matched.length ? 1 : 0;
  const signals = [cat && ad.category,...matched.map(t=>t.tag)].filter(Boolean).slice(0,3);
  const kind = days>=2 ? '多日偏好' : sum('session')>0 ? '近期兴趣' : days ? '历史兴趣' : '档案调整';
  return {
    tier, affinity:sum('value'), history:sum('history'), session:sum('session'), manual:sum('manual'),
    last:Math.max(0,...matched.map(t=>t.signal.last)) || cat?.last || 0,
    reason:tier ? kind+' · '+signals.join(' / ') : '无匹配兴趣，按出价和已看次数展示。',
  };
}

module.exports = { POLICY, splitTags, buildProfile, scoreAd, round };
