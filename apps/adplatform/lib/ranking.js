'use strict';
const { POLICY, scoreAd, round, splitTags } = require('./preferences');
const {contextScore}=require('./signals');
const CAP = 2;

function ecpmRank(ad) {
  return ad.billing_mode === 'cpm' ? ad.bid_cents : ad.bid_cents * 25;
}

function compareBid(a,b) {
  return ecpmRank(b)-ecpmRank(a) || a.id-b.id;
}

function compareRotation(a,b) {
  return a.sameBrand-b.sameBrand || a.views-b.views || a.brandViews-b.brandViews || compareBid(a.ad,b.ad);
}

function compareScore(a,b) {
  const diff = b.value-a.value;
  if (Math.abs(diff)>1e-9) return diff;
  return b.last-a.last || a.sameBrand-b.sameBrand || a.views-b.views || a.brandViews-b.brandViews ||
    (b.ad.forecast?.ready?b.ad.forecast.expected:ecpmRank(b.ad))-
    (a.ad.forecast?.ready?a.ad.forecast.expected:ecpmRank(a.ad)) || compareBid(a.ad,b.ad);
}

// Pure decision. All three controls use exactly the same eligible pool.
function rank(inventory, floor, profile, exposures, served, topic='') {
  const seen = new Map(), brand = new Map(), landings = new Map();
  const increment = (map,key,n) => map.set(key,(map.get(key)||0)+n);
  for (const row of exposures) {
    increment(landings,row.landing_url,row.n);
    if (row.local) {
      increment(seen,row.ad_id,row.n);
      increment(brand,row.member_id,row.n);
    }
  }
  const excluded = new Set(served.map(a=>a.landing_url));
  const usedBrands = new Set(served.map(a=>a.member_id));
  let winner=null, control=null, topBid=null, count=0;
  for (const ad of inventory) {
    const views=seen.get(ad.id)||0;
    if (excluded.has(ad.landing_url) || ecpmRank(ad)<floor || views>=CAP) continue;
    count++;
    const sameBrand = Number(usedBrands.has(ad.member_id));
    const brandViews = brand.get(ad.member_id)||0;
    const repeated = landings.get(ad.landing_url)||0;
    const match = scoreAd(ad,profile);
    // Reduce repeated destinations across placements when there is more than
    // one interest to serve. One clear first view still works at all three sites.
    const fatigue = profile.summary.evidence>1 ? 0.8**Math.min(repeated,4) : 1;
    const factor = (ad.forecast?.rate||1) * fatigue * (sameBrand ? 0.85 : 1) * (views ? 0.9 : 1);
    // Only the page topic is contextual. It never becomes a stored user interest.
    const context = topic && (ad.category===topic || splitTags(ad.tags).includes(topic)) ? 0.18 : 0;
    const feedback=contextScore(ad,profile);
    const candidate={ad,...match,views,brandViews,sameBrand,factor,context,feedback:feedback.value,
      value:(match.affinity+context+feedback.value)*factor};
    if(feedback.value>0) {
      candidate.reason=(match.tier ? match.reason+' · ' : '')+'媒体兴趣 · '+feedback.topic;
      candidate.tier=match.tier||1;
    }
    if (!topBid || compareBid(ad,topBid)<0) topBid=ad;
    if (!control || compareRotation(candidate,control)<0) control=candidate;
    if (!winner || compareScore(candidate,winner)<0) winner=candidate;
  }
  if(!winner) return {count:0,winner:null,baseline:null};
  if(!winner.tier && winner.ad.id!==topBid.id) winner.reason='没有匹配兴趣，按曝光次数和预估千次收益选择。';
  if (winner.context) winner.reason=winner.tier ? winner.reason+' · 与本页主题相关' : '与当前页面的「'+topic+'」主题相关，不计入个人偏好。';
  const decision={
    version:POLICY.version, trendAdjusted:profile.summary.trendAdjusted, controlId:control.ad.id, context:winner.context, contextApplied:Boolean(topic), evidence:profile.summary.evidence,
    feedback:round(winner.feedback),forecast:winner.ad.forecast,
    days:profile.summary.days, history:round(winner.history), session:round(winner.session),
    manual:round(winner.manual), factor:round(winner.factor), score:round(winner.value),
  };
  return {baseline:{ad:topBid,tier:0,reason:'按等效出价排序'}, winner, decision, count};
}
module.exports = { rank, ecpmRank };
