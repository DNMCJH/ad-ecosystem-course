const crypto = require('node:crypto');
const config = require('../config');

function hmac(data) {
  return crypto.createHmac('sha256', config.siteSecret).update(data).digest('hex');
}

async function getAd(slot, uid, exclude = [], topic = '') {
  const query = new URLSearchParams({ site: 'news', slot, uid });
  if (['运动','跑步','摄影','露营','咖啡','数码','家居','户外','阅读','旅行'].includes(topic)) query.set('topic',topic);
  if (exclude.length) query.set('exclude', exclude.join(','));
  const path = '/api/ads/request?' + query.toString();
  const ts = String(Date.now());
  try {
    const res = await fetch(config.platformApiUrl + path, {
      headers: { 'x-site-key': config.siteKey, 'x-timestamp': ts, 'x-signature': hmac('GET\n' + path + '\n' + ts) },
      signal: AbortSignal.timeout(550),
    });
    const data = await res.json();
    if (!res.ok || !data.ok || !data.ad) return { ok: false, error: data.error || '暂无可用广告', data };
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err.name === 'TimeoutError' ? '广告平台响应超时' : err.message };
  }
}

async function postEvent(path, requestId) {
  return post(path,{request_id:requestId});
}

async function contentProfile(uid) {
  const path='/api/partner/content?'+new URLSearchParams({uid});
  const ts=String(Date.now());
  try {
    const res=await fetch(config.platformApiUrl+path,{
      headers:{'x-site-key':config.siteKey,'x-timestamp':ts,'x-signature':hmac('GET\n'+path+'\n'+ts)},
      signal:AbortSignal.timeout(350),
    });
    const data=await res.json();
    if(res.ok && data.ok && typeof data.allowed==='boolean' && Array.isArray(data.topics)) return data;
  } catch { /* Fall back to recent content on unavailable profiles. */ }
  return {allowed:false,unavailable:true,topics:[]};
}

async function reportInterest(event){
  const result=await post('/api/events/interest',event,1000);
  return Boolean(result.ok && !result.data?.ignored && result.data?.allowed!==false);
}

async function post(path,body,timeout=2500) {
  const raw = JSON.stringify(body);
  const ts = String(Date.now());
  try {
    const res = await fetch(config.platformApiUrl + path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-site-key': config.siteKey,
        'x-timestamp': ts,
        'x-signature': hmac('POST\n' + path + '\n' + ts + '\n' + raw),
      },
      body: raw,
      signal: AbortSignal.timeout(timeout),
    });
    const data = await res.json();
    return { ok: res.ok && data.ok !== false, data };
  } catch (err) {
    return { ok: false, error: err.message, data: null };
  }
}

function reportImpression(requestId) { return postEvent('/api/events/impression', requestId); }
function reportClick(requestId) { return postEvent('/api/events/click', requestId); }

module.exports = { contentProfile, reportInterest, getAd, reportImpression, reportClick };
