const db = require('../db');
const eventTransaction = require('./transaction');
const {pacing,released,billable} = require('./budget');

function splitCost(costMicros) {
  const publisher = Math.floor((costMicros * 7) / 10);
  return { publisher, platform: costMicros - publisher };
}

function insertLedger(requestId, eventType, memberId, cost, createdAt) {
  if (cost <= 0) return;
  const split = splitCost(cost);
  const rows = [
    ['advertiser_debit', memberId.advertiser, cost],
    ['publisher_credit', memberId.publisher, split.publisher],
    ['platform_credit', null, split.platform],
  ];
  const stmt = db.prepare(
    'INSERT INTO ledger (request_id, event_type, entry_type, member_id, amount_micros, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  for (const [entryType, mid, amount] of rows) {
    if (amount > 0) stmt.run(requestId, eventType, entryType, mid, amount, createdAt);
  }
  return split;
}

function settlementAd(id, at) {
  const { day, hours } = pacing(at);
  const ad = db.prepare(`
    SELECT a.*, c.budget_cents,c.spent_micros,c.status campaign_status,c.daily_budget_cents,
      COALESCE(d.amount_micros,0) day_spent FROM ads a JOIN campaigns c ON c.id=a.campaign_id
      LEFT JOIN campaign_spend d ON d.campaign_id=c.id AND d.day=? WHERE a.id=?
  `).get(day,id);
  if (ad) ad.charge = ad.campaign_status==='active' && released(ad,hours) ? billable(ad) : 0;
  return ad;
}

function spend(campaignId, cost, at) {
  db.prepare(`INSERT INTO campaign_spend(campaign_id,day,amount_micros) VALUES(?,?,?)
    ON CONFLICT(campaign_id,day) DO UPDATE SET amount_micros=amount_micros+excluded.amount_micros`)
    .run(campaignId,pacing(at).day,cost);
  db.prepare(`UPDATE campaigns SET spent_micros=spent_micros+?,
    status=CASE WHEN spent_micros+?>=budget_cents*10000 THEN 'ended' ELSE status END WHERE id=?`)
    .run(cost,cost,campaignId);
}

// A click arriving before the visibility callback supplies the missing impression.
// Both timestamps, the budget debit and all three ledger entries commit together.
function settle(requestId, siteMemberId, at, click) {
  const tx = eventTransaction();
  try {
    const row = db.prepare('SELECT * FROM ad_requests WHERE request_id=?').get(requestId);
    if (!row || row.site_member_id!==siteMemberId || Date.parse(at)-Date.parse(row.created_at)>7200000) {
      tx.rollback();
      if (!row) return {ok:false,status:404,error:'request not found'};
      if (row.site_member_id!==siteMemberId) return {ok:false,status:403,error:'request belongs to another site'};
      return {ok:false,status:410,error:'request expired'};
    }
    const response = click ? {landing_url:row.landing_url} : {status:'impressed'};
    if (click ? row.clicked_at : row.impressed_at) {
      tx.commit();
      return {ok:true,duplicate:true,...response,cost_micros:0};
    }
    const ad = settlementAd(row.ad_id,at);
    if (!ad) {
      tx.rollback();
      return {ok:false,status:404,error:'ad not found'};
    }
    const cpm = ad.billing_mode==='cpm';
    const charge = cpm ? !row.impressed_at : click;
    const cost = charge ? ad.charge : 0;
    const split = splitCost(cost);
    db.prepare(`
      UPDATE ad_requests SET status=?, impressed_at=COALESCE(impressed_at,?),clicked_at=?,
        cost_micros=cost_micros+?,publisher_micros=publisher_micros+?,platform_micros=platform_micros+?
      WHERE request_id=?
    `).run(click?'clicked':'impressed',at,click?at:null,cost,split.publisher,split.platform,requestId);
    if (cost>0) {
      if(row.traffic!=='test') spend(row.campaign_id,cost,at);
      insertLedger(requestId,cpm?'impression':'click',{advertiser:ad.member_id,publisher:siteMemberId},cost,at);
    }
    tx.commit();
    // The click response reports click cost only, even if it supplied an impression.
    if (click && cpm) return {ok:true,duplicate:false,...response,cost_micros:0,split:splitCost(0)};
    return {ok:true,duplicate:false,...response,cost_micros:cost,split};
  } catch(error) {
    tx.rollback();
    throw error;
  }
}

function recordImpression(id,site,at=new Date().toISOString()) { return settle(id,site,at,false); }
function recordClick(id,site,at=new Date().toISOString()) { return settle(id,site,at,true); }

module.exports = { recordImpression, recordClick, splitCost };
