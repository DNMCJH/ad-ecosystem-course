const crypto = require('node:crypto');
const config = require('../config');

function hmac(data) {
  return crypto.createHmac('sha256', config.partnerSecret).update(data).digest('hex');
}

async function postJson(path, body) {
  const raw = JSON.stringify(body);
  const ts = String(Date.now());
  const signature = hmac('POST\n' + path + '\n' + ts + '\n' + raw);
  try {
    const res = await fetch(config.platformApiUrl + path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-partner-key': config.partnerKey,
        'x-timestamp': ts,
        'x-signature': signature,
      },
      body: raw,
      signal: AbortSignal.timeout(2500),
    });
    const data = await res.json();
    return { ok: res.ok && data.ok !== false, status: res.status, data, error: data.error || '' };
  } catch (err) {
    return { ok: false, status: 0, data: null, error: err.name === 'TimeoutError' ? '广告平台响应超时' : err.message };
  }
}

async function getJson(pathWithQuery) {
  const ts = String(Date.now());
  const signature = hmac('GET\n' + pathWithQuery + '\n' + ts);
  try {
    const res = await fetch(config.platformApiUrl + pathWithQuery, {
      headers: { 'x-partner-key': config.partnerKey, 'x-timestamp': ts, 'x-signature': signature },
      signal: AbortSignal.timeout(2500),
    });
    const data = await res.json();
    return { ok: res.ok && data.ok !== false, status: res.status, data, error: data.error || '' };
  } catch (err) {
    return { ok: false, status: 0, data: null, error: err.message };
  }
}

async function trackView({ viewer, product, eventId, createdAt }) {
  const response=await postJson('/api/track/view', {
    uid: viewer.uid,
    event_id: eventId,
    occurred_at: createdAt,
    category: product.category,
    tags: product.tags,
  });
  if (response.ok && response.data?.ok!==true) return {ok:false,status:502,error:'缺少同步确认'};
  return response;
}

function submitAd(payload) {
  return postJson('/api/partner/ads', { ...payload, member_id: 1 });
}

function replay({timeline,wait}) {
  return postJson('/api/partner/replay',{days:timeline.map(({category,tags})=>({category,tags})),wait});
}

function compareAds(uid) {
  return getJson('/api/partner/ad-comparison?' + new URLSearchParams({ uid }));
}

function listPlatformAds() {
  return getJson('/api/partner/ads?member_id=1');
}

const setPrivacy=body=>postJson('/api/partner/privacy',body);
const convert=body=>postJson('/api/partner/conversions',body);
module.exports = { convert,setPrivacy,trackView, submitAd, listPlatformAds, compareAds, replay };
