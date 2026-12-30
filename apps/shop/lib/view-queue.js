'use strict';
const {randomUUID} = require('node:crypto');
const MAX_ATTEMPTS=8;
const LEASE_MS=15000;
const MAX_AGE_MS=86400000;

// The browse row and its retry state are committed in one write. Never keep
// a DB transaction open while waiting for the remote acknowledgement.
function createQueue(db,send,clock=Date.now) {
  const insert=db.prepare(`
    INSERT INTO browse_events (event_id,uid,product_id,category,tags,created_at,retry_at)
    VALUES (?,?,?,?,?,?,?)
  `);
  const claim=db.prepare(`
    UPDATE browse_events SET sync_attempts=sync_attempts+1,retry_at=?
    WHERE event_id=? AND synced=0 AND retry_at<=?
    RETURNING uid,event_id,category,tags,created_at,sync_attempts
  `);
  const finish=db.prepare(`
    UPDATE browse_events SET synced=?,sync_error=?,retry_at=?
    WHERE event_id=? AND synced=0 AND sync_attempts=?
  `);
  const due=db.prepare(`
    SELECT event_id FROM browse_events WHERE synced=0 AND retry_at<=?
    ORDER BY retry_at,id LIMIT 6
  `);
  async function deliver(eventId) {
    const now=clock();
    const row=claim.get(now+LEASE_MS,eventId,now);
    if (!row) return;
    const n=row.sync_attempts;
    let result;
    if (now-Date.parse(row.created_at)>=MAX_AGE_MS || n>MAX_ATTEMPTS) {
      result={ok:false,status:410,error:'超过同步期限或重试上限'};
    } else {
      try {
        result=await send({viewer:{uid:row.uid},product:{category:row.category,tags:row.tags},
          eventId,createdAt:row.created_at});
      } catch {
        result={ok:false,status:0,error:'平台连接中断'};
      }
    }
    const transient=!result.status || [408,429].includes(result.status) || result.status>=500;
    const retrying=!result.ok && transient && n<MAX_ATTEMPTS;
    const retryAt=retrying ? clock()+5000*2**(n-1) : null;
    const error=result.ok?'':String(result.error||'同步失败').slice(0,180);
    finish.run(result.ok?1:0,error,retryAt,eventId,n);
    return {eventId,ok:result.ok,error,retrying};
  }

  async function record(viewer,product) {
    const eventId='shop_'+randomUUID();
    const now=clock();
    insert.run(eventId,viewer.uid,product.id,product.category,product.tags,new Date(now).toISOString(),now);
    return await deliver(eventId) || {eventId,ok:false,retrying:true};
  }

  let working=false;
  async function drain() {
    if (working) return;
    working=true;
    try { await Promise.all(due.all(clock()).map(row=>deliver(row.event_id))); }
    finally { working=false; }
  }
  return {record,drain};
}
module.exports={createQueue};
