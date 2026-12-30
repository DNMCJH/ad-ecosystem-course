const { databaseFile } = require('../../shared/site');
const port = Number(process.env.PORT || 3003);
module.exports = {
  port,
  host: process.env.BIND_HOST || '127.0.0.1',
  baseUrl: process.env.NEWS_URL || `http://127.0.0.1:${port}`,
  platformApiUrl: process.env.PLATFORM_INTERNAL_URL || process.env.ADPLATFORM_URL || 'http://127.0.0.1:3002',
  platformUrl: process.env.ADPLATFORM_URL || 'http://127.0.0.1:3002',
  shopUrl: process.env.SHOP_URL || 'http://127.0.0.1:3001',
  socialUrl: process.env.SOCIAL_URL || 'http://127.0.0.1:3004',
  siteKey: process.env.NEWS_SITE_KEY || 'site_news_demo',
  siteSecret: process.env.NEWS_SITE_SECRET || 'news_secret_demo_6c2e8f',
  identitySecret: process.env.IDENTITY_SECRET || 'identity_demo_2f8c7a4e',
  dbFile: databaseFile(__dirname),
};
