const path = require('node:path');

const port = Number(process.env.PORT || 3002);

module.exports = {
  port,
  host: process.env.BIND_HOST || '127.0.0.1',
  baseUrl: process.env.ADPLATFORM_URL || `http://127.0.0.1:${port}`,
  shopUrl: process.env.SHOP_URL || 'http://127.0.0.1:3001',
  newsUrl: process.env.NEWS_URL || 'http://127.0.0.1:3003',
  socialUrl: process.env.SOCIAL_URL || 'http://127.0.0.1:3004',
  sessionSecret: process.env.PLATFORM_SESSION_SECRET || 'platform_session_demo_7d4b1f9c',
  dbFile: path.join(__dirname, 'data', 'adplatform.db'),
  publisherShare: 0.70,
  shopMemberId: Number(process.env.SHOP_MEMBER_ID || 1),
  talentDemoUrl: process.env.TALENT_DEMO_URL || '',
  talentSiteKey: process.env.TALENT_AD_SITE_KEY || '',
  talentSiteSecret: process.env.TALENT_AD_SITE_SECRET || '',
  talentPublisherPassword: process.env.TALENT_PUBLISHER_PASSWORD || '',
  demoPassword: 'demo123',
};