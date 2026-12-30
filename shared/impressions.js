'use strict';
// The caller has already verified the site's visitor and request ownership.
function impressions(app, db, platform) {
  const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
  const confirmed = db.prepare("SELECT 1 FROM ad_events WHERE request_id=? AND event_type='impression' AND platform_ok=1");
  const store = db.prepare(`
    INSERT INTO ad_events (request_id, event_type, uid, ad_id, platform_ok, detail, created_at)
    VALUES (?, 'impression', ?, ?, ?, ?, ?)
    ON CONFLICT(request_id,event_type) DO UPDATE SET platform_ok=1, detail='', created_at=excluded.created_at
    WHERE ad_events.platform_ok=0 AND excluded.platform_ok=1
  `);
  const pending = new Map();
  async function report(id, row) {
    const result = await platform.reportImpression(id);
    store.run(id, row.uid, row.ad_id, result.ok ? 1 : 0, result.error || result.data?.error || '', new Date().toISOString());
    return result.ok;
  }
  app.get('/ad/impression/:id', async (req, res) => {
    const start = performance.now();
    const id = req.params.id;
    res.set('Cache-Control', 'private, no-store');
    if (!confirmed.get(id)) {
      if (!pending.has(id)) {
        pending.set(id, report(id, req.delivery).finally(() => pending.delete(id)));
      }
      if (!await pending.get(id)) return res.sendStatus(503);
    }
    res.set('Server-Timing', 'ack;dur=' + (performance.now() - start).toFixed(1));
    res.type('gif').send(gif);
  });
}

module.exports = impressions;
