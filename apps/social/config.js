const { databaseFile } = require('../../shared/site');
const port = Number(process.env.PORT || 3004);
module.exports = {
  port,
  host: process.env.BIND_HOST || '127.0.0.1',
  baseUrl: process.env.SOCIAL_URL || `http://127.0.0.1:${port}`,
  platformApiUrl: process.env.PLATFORM_INTERNAL_URL || process.env.ADPLATFORM_URL || 'http://127.0.0.1:3002',
  platformUrl: process.env.ADPLATFORM_URL || 'http://127.0.0.1:3002',
  shopUrl: process.env.SHOP_URL || 'http://127.0.0.1:3001',
  newsUrl: process.env.NEWS_URL || 'http://127.0.0.1:3003',
  siteKey: process.env.SOCIAL_SITE_KEY || 'site_social_demo',
  siteSecret: process.env.SOCIAL_SITE_SECRET || 'social_secret_demo_9d5b3a',
  identitySecret: process.env.IDENTITY_SECRET || 'identity_demo_2f8c7a4e',
  dbFile: databaseFile(__dirname),
};
