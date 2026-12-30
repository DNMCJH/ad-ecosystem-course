const { databaseFile } = require('../../shared/site');
const port = Number(process.env.PORT || 3001);

module.exports = {
  port,
  host: process.env.BIND_HOST || '127.0.0.1',
  baseUrl: process.env.SHOP_URL || `http://127.0.0.1:${port}`,
  platformApiUrl: process.env.PLATFORM_INTERNAL_URL || process.env.ADPLATFORM_URL || 'http://127.0.0.1:3002',
  platformUrl: process.env.ADPLATFORM_URL || 'http://127.0.0.1:3002',
  newsUrl: process.env.NEWS_URL || 'http://127.0.0.1:3003',
  socialUrl: process.env.SOCIAL_URL || 'http://127.0.0.1:3004',
  partnerKey: process.env.SHOP_PARTNER_KEY || 'partner_shop_demo',
  partnerSecret: process.env.SHOP_PARTNER_SECRET || 'shop_secret_demo_5f3c9a',
  identitySecret: process.env.IDENTITY_SECRET || 'identity_demo_2f8c7a4e',
  sessionSecret: process.env.SHOP_SESSION_SECRET || 'shop_session_demo_8b3d6c',
  talentDemoUrl: process.env.TALENT_DEMO_URL || '',
  talentSigningKey: process.env.TALENT_SIGNING_KEY || '',
  dbFile: databaseFile(__dirname),
  demoPassword: 'demo123',
};
