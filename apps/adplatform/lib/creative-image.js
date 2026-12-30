const productPhotos = new Set([
  'x1-camera', 'yunbu-run', 'senyu-diffuser', 'aurora-headphone', 'chenlu-serum', 'yunjing-tent',
]);

function creativeImage(source) {
  if (typeof source !== 'string') return source;
  const match = /^\/assets\/ads\/([a-z0-9-]+)\.svg$/.exec(source);
  if (!match || !productPhotos.has(match[1])) return source;
  return source.slice(0, -4) + '.webp';
}

// Wide artwork is only approved for the original course creatives.
const spreads = new Map([
  ['把春天装进取景框', 'x1-camera'],
  ['通勤路上，只剩音乐', 'aurora-headphone'],
  ['今晚，去跑一条新路线', 'yunbu-run'],
  ['远程面试，从清晰收音开始', 'xinghai-mic'],
]);

creativeImage.spread = function spread(ad) {
  const key = spreads.get(ad.headline);
  if (!key || creativeImage(ad.image_url) !== '/assets/ads/' + key + '.webp') return null;
  return '/campaigns/' + key + '.webp';
};

module.exports = creativeImage;
