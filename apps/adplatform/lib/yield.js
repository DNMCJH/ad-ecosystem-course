'use strict';
// Beta-binomial smoothing keeps small samples from dominating a recommendation.
// Rates are descriptive priors from the live channel, never simulated visitors.
function estimate({n=0, clicks=0, orders=0}={},ad) {
  const ctr=(clicks+2.5)/(n+100);
  const cvr=(orders+1)/(clicks+25);
  const expected=ad.billing_mode==='cpm'?ad.bid_cents:1000*ad.bid_cents*ctr;
  const ready=n>=30;
  const rate=ready ? Math.max(.85,Math.min(1.15,
    1+.055*Math.log(ctr/.025)+.045*Math.log(cvr/.04)+.025*Math.log(Math.max(1,expected)/1000))) : 1;
  return {ctr,cvr,n,ready,expected,rate};
}

function learn(db,inventory,now) {
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='conversion_items'").get())return;
  const start=new Date(Date.parse(now)-30*86400000).toISOString();
  const counts=db.prepare(`SELECT r.ad_id,COUNT(*) n,COUNT(r.clicked_at) clicks,COUNT(i.request_id) orders
    FROM ad_requests r LEFT JOIN conversion_items i ON i.request_id=r.request_id
    WHERE r.traffic='live' AND r.impressed_at BETWEEN ? AND ?
    GROUP BY r.ad_id`).all(start,now);
  const stats=new Map(counts.map(row=>[row.ad_id,row]));
  for(const ad of inventory) ad.forecast=estimate(stats.get(ad.id),ad);
}
module.exports={estimate,learn};
