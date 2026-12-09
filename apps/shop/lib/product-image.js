const fixtureImages = new Set([
  'x1-camera', 'yunbu-run', 'senyu-diffuser', 'aurora-headphone',
  'chenlu-serum', 'zhijian-book', 'yunjing-tent', 'warmwhite-kettle',
]);

function productImage(source) {
  if (typeof source !== 'string') return source;
  const match = /^\/img\/products\/([a-z0-9-]+)\.svg$/.exec(source);
  if (!match || !fixtureImages.has(match[1])) return source;
  return source.slice(0, -4) + '.webp';
}

module.exports = productImage;
