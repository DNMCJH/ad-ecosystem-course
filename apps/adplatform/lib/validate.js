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

module.exports = { isHttpUrl, isSafeImage };
