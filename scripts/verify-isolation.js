const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const root = path.resolve(__dirname, '..');
const specs = {
  shop: {
    file: path.join(root, 'apps/shop/data/shop.db'),
    required: ['users', 'categories', 'products', 'browse_events', 'ad_submissions'],
    forbidden: ['ads', 'members', 'articles', 'article_readings', 'posts', 'ad_requests', 'ledger'],
  },
  adplatform: {
    file: path.join(root, 'apps/adplatform/data/adplatform.db'),
    required: ['members', 'users', 'campaigns', 'ads', 'slots', 'user_interest', 'user_profiles', 'track_events', 'ad_requests', 'ledger'],
    forbidden: ['products', 'browse_events', 'articles', 'article_readings', 'posts'],
  },
  news: {
    file: path.join(root, 'apps/news/data/news.db'),
    required: ['articles', 'article_readings', 'ad_requests', 'ad_events'],
    forbidden: ['products', 'users', 'members', 'ads', 'posts', 'ledger'],
  },
  social: {
    file: path.join(root, 'apps/social/data/social.db'),
    required: ['posts', 'ad_requests', 'ad_events'],
    forbidden: ['products', 'users', 'members', 'ads', 'articles', 'article_readings', 'ledger'],
  },
};

function verifyIsolation({ quiet = false } = {}) {
  const results = [];
  const paths = new Set();
  const folder = process.argv.includes('--demo-five') ? 'demo-five' : process.argv.includes('--demo') ? 'demo' : '';
  for (const [name, site] of Object.entries(specs)) {
    const spec = { ...site, file: path.join(path.dirname(site.file), folder, path.basename(site.file)) };
    if (!fs.existsSync(spec.file)) throw new Error(name + ' database missing: ' + spec.file);
    const db = new DatabaseSync(spec.file);
    const info = db.prepare('PRAGMA database_list').all();
    const file = info.find((row) => row.name === 'main')?.file;
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((row) => row.name);
    db.close();
    if (!file || path.resolve(file) !== path.resolve(spec.file)) throw new Error(name + ' opened an unexpected database file');
    if (paths.has(path.resolve(file))) throw new Error('two sites share the same database file: ' + file);
    paths.add(path.resolve(file));
    for (const table of spec.required) {
      if (!tables.includes(table)) throw new Error(name + ' missing table ' + table);
    }
    for (const table of spec.forbidden) {
      if (tables.includes(table)) throw new Error(name + ' must not contain other site table ' + table);
    }
    results.push({ site: name, file, tables });
  }
  if (!quiet) {
    for (const row of results) {
      console.log('PASS ' + row.site.padEnd(12) + ' ' + path.basename(row.file).padEnd(16) + row.tables.join(', '));
    }
    console.log('PASS 四个站点使用四个不同的数据库文件，未发现跨站表。');
  }
  return results;
}

if (require.main === module) {
  try {
    verifyIsolation();
  } catch (err) {
    console.error('FAIL ' + err.message);
    process.exit(1);
  }
}

module.exports = { verifyIsolation, specs };