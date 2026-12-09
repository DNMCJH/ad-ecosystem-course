const { createPrivateKey, sign } = require('node:crypto');

const image = '/img/products/xinghai-mic.webp';

module.exports = function configureTalentDemo(db, config) {
  if (!config.talentDemoUrl && !config.talentSigningKey) return null;
  if (!config.talentDemoUrl || !config.talentSigningKey) {
    throw new Error('Set both TALENT_DEMO_URL and TALENT_SIGNING_KEY to enable Talent Agent.');
  }

  const url = new URL(config.talentDemoUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('TALENT_DEMO_URL must be an HTTP(S) page URL.');
  }
  const demoUrl = url.href.replace(/\/$/, '');
  const key = createPrivateKey({
    key: Buffer.from(config.talentSigningKey, 'base64'),
    format: 'der',
    type: 'pkcs8',
  });
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('TALENT_SIGNING_KEY must be an Ed25519 private key.');

  const name = '星海 M1 USB 麦克风';
  db.prepare("INSERT OR IGNORE INTO categories (name, slug, tagline) VALUES ('数码', 'digital', '相机、耳机与录音设备')").run();
  db.prepare(`
    INSERT INTO products (merchant_id, brand, name, subtitle, description, price_cents,
      original_price_cents, category, tags, image, stock, reviews, created_at)
    SELECT id, '星海 XINGHAI', ?, '桌面收音，USB 即插即用',
      '为远程面试和线上会议准备的桌面麦克风。支持心形指向、耳机监听和一键静音。',
      32900, 39900, '数码', '麦克风,收音,远程面试', ?, 48, 0, ?
    FROM users WHERE role = 'merchant'
      AND NOT EXISTS (SELECT 1 FROM products WHERE image = ? AND name = ?)
    ORDER BY id LIMIT 1
  `).run(name, image, new Date().toISOString(), image, name);
  const product = db.prepare('SELECT id FROM products WHERE image = ? AND name = ? ORDER BY id LIMIT 1').get(image, name);
  if (!product) throw new Error('Initialize the shop database with the demo merchant first.');

  return {
    url: demoUrl,
    productId: product.id,
    authorize(uid) {
      const payload = Buffer.from(JSON.stringify({ uid, aud: 'talent-interview', exp: Date.now() + 120000 })).toString('base64url');
      const signature = sign(null, Buffer.from(payload), key).toString('base64url');
      const target = new URL(demoUrl + '/bridge');
      target.searchParams.set('grant', payload + '.' + signature);
      return target.href;
    },
  };
};
