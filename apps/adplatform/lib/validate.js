function isHttpUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function isSafeImage(value) {
  const text = String(value || '').trim();
  if (!text) return true;
  if (text.startsWith('/')) return true;
  return isHttpUrl(text);
}

// HTML datetime-local has no offset. Both course forms use China Standard Time.
function campaignWindow(start, end) {
  function parse(value) {
    const text = String(value).trim();
    const local = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?$/.test(text);
    if (!local && !/(?:Z|[+-]\d\d:\d\d)$/.test(text)) return null;
    const ms = Date.parse(local ? text + '+08:00' : text);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  const from = start ? parse(start) : new Date().toISOString();
  const to = end ? parse(end) : null;
  if (!from || (end && (!to || to <= from))) return null;
  return { from, to };
}

module.exports = { isHttpUrl, isSafeImage, campaignWindow };
