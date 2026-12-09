const productPhotos = new Set([
  'x1-camera', 'yunbu-run', 'senyu-diffuser', 'aurora-headphone', 'chenlu-serum', 'yunjing-tent',
]);

function creativeImage(source) {
  if (typeof source !== 'string') return source;
  const match = /^\/assets\/ads\/([a-z0-9-]+)\.svg$/.exec(source);
  if (!match || !productPhotos.has(match[1])) return source;
  return source.slice(0, -4) + '.webp';
}

module.exports = creativeImage;
