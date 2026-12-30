const db = require('./db');
const { hashPassword } = require('./lib/auth');

const now = new Date();
const iso = (d) => d.toISOString();
const daysAgo = (n, hour = 10) => {
  const d = new Date(now);
  d.setDate(d.getDate() - n);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};

db.exec('BEGIN IMMEDIATE');
try {
  for(const name of ['cart_items', 'order_items', 'orders', 'privacy_choices']) {
    if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)) db.exec('DELETE FROM '+name);
  }
  for (const table of ['browse_events', 'ad_submissions', 'products', 'categories', 'users']) {
    db.exec(`DELETE FROM ${table}`);
  }
  db.exec('DELETE FROM sqlite_sequence');
} catch (err) {
  db.exec('ROLLBACK');
  throw err;
}
db.exec('COMMIT');

const insertUser = db.prepare(`
  INSERT INTO users (id, username, password_hash, display_name, role, platform_uid, member_id, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`);
const insertCategory = db.prepare('INSERT INTO categories (id, name, slug, tagline) VALUES (?, ?, ?, ?)');
const insertProduct = db.prepare(`
  INSERT INTO products (id, merchant_id, brand, name, subtitle, description, price_cents, original_price_cents,
    category, tags, image, stock, rating, reviews, badge, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const users = [
  [1, 'merchant', hashPassword('demo123'), '星海商城 · 商家中心', 'merchant', 'u_merchant', 1, daysAgo(60)],
  [2, 'alice', hashPassword('demo123'), 'alice', 'consumer', 'u_alice', null, daysAgo(45)],
  [3, 'bob', hashPassword('demo123'), 'bob', 'consumer', 'u_bob', null, daysAgo(40)],
  [4, 'carol', hashPassword('demo123'), 'carol', 'consumer', 'u_carol', null, daysAgo(35)],
];
for (const u of users) insertUser.run(...u);

const categories = [
  [1, '数码', 'digital', '相机、耳机与随身设备'],
  [2, '运动', 'sports', '跑步、露营与轻户外'],
  [3, '家居', 'living', '让房间慢下来'],
  [4, '美妆', 'beauty', '成分与肤感都重要'],
  [5, '图书', 'books', '纸上的城市与远方'],
];
for (const c of categories) insertCategory.run(...c);

const products = [
  [1, 1, '星海 XINGHAI', '星海 X1 微单相机', '轻至 399g 的全画幅随身机',
    'X1 把五轴防抖、4K 60p 与一块可翻转屏放进 399g 的机身。配 35mm 定焦，出门不必再背一整套器材。',
    499900, 569900, '数码', '摄影,旅行,相机,微单', '/img/products/x1-camera.svg', 32, 4.9, 1286, '编辑推荐', daysAgo(20)],
  [2, 1, '云步 YUNBU', '云步 Air 轻量跑鞋', '单只 186g，城市路跑的回弹答案',
    '超临界发泡中底加一片碳纤维推进板，落地软、起步快。鞋面用单层工程网布，夏天也不闷。',
    69900, 79900, '运动', '跑步,轻量,运动,跑鞋', '/img/products/yunbu-run.svg', 120, 4.8, 942, '热卖', daysAgo(18)],
  [3, 1, '森屿 SENYU', '森屿 香薰机', '把睡眠调成静音的冷雾香薰',
    '超声波冷雾不打湿桌面，三档定时与夜间低噪模式。搭配雪松或薰衣草精油，适合卧室与书房。',
    29900, 35900, '家居', '香薰,助眠,家居,生活', '/img/products/senyu-diffuser.svg', 86, 4.7, 517, '', daysAgo(16)],
  [4, 1, '星海 XINGHAI', '极光 降噪耳机', '42dB 深度降噪，通勤只剩音乐',
    '双馈降噪针对地铁与机舱低频优化，单次续航 38 小时。支持多设备无缝切换，摘戴自动暂停。',
    129900, 149900, '数码', '耳机,通勤,音乐,降噪', '/img/products/aurora-headphone.svg', 64, 4.9, 2031, '新品', daysAgo(14)],
  [5, 1, '晨露 CHENLU', '晨露 修护精华', '5% 泛醇与神经酰胺的换季方案',
    '无香精、无酒精，质地偏水感。适合刷酸后、换季泛红与屏障受损时使用，早晚两泵即可。',
    39900, 45900, '美妆', '护肤,保湿,敏感肌,精华', '/img/products/chenlu-serum.svg', 150, 4.8, 764, '', daysAgo(12)],
  [6, 1, '纸间 ZHIJIAN', '纸间 城市摄影集', '12 座城市，12 种光线',
    '收录 2019—2025 年间拍摄的 148 张城市照片，裸脊装帧可 180 度平摊。附一张可装框的签名海报。',
    16800, 19800, '图书', '摄影,艺术,图书,城市', '/img/products/zhijian-book.svg', 45, 4.9, 208, '限量', daysAgo(10)],
  [7, 1, '野径 YEJING', '野径 轻量帐篷', '2.1kg，三分钟搭好的周末山野',
    '双人三季帐，铝合金帐杆与 20D 硅涂面料。收纳后只有一瓶矿泉水大小，适合自驾与轻徒步。',
    89900, 99900, '运动', '露营,户外,运动,帐篷', '/img/products/yunjing-tent.svg', 28, 4.7, 331, '', daysAgo(8)],
  [8, 1, '暖白 WARMWHITE', '暖白 手冲咖啡壶', '细口控流，把早晨冲得慢一点',
    '304 不锈钢壶身，鹅颈细口与防烫木柄。600ml 容量，适配 V60 与蛋糕杯。',
    25900, 29900, '家居', '咖啡,家居,手冲,生活', '/img/products/warmwhite-kettle.svg', 73, 4.8, 452, '', daysAgo(6)],
];
for (const p of products) insertProduct.run(...p);

const insertEvent = db.prepare(`
  INSERT INTO browse_events (uid, product_id, category, tags, event_id, synced, created_at)
  VALUES (?, ?, ?, ?, ?, 1, ?)
`);
const seededEvents = [
  ['u_alice', 1, '数码', '摄影,旅行,相机,微单', 'seed_shop_alice_1', daysAgo(2, 20)],
  ['u_alice', 4, '数码', '耳机,通勤,音乐,降噪', 'seed_shop_alice_2', daysAgo(2, 20)],
  ['u_alice', 2, '运动', '跑步,轻量,运动,跑鞋', 'seed_shop_alice_3', daysAgo(1, 18)],
  ['u_alice', 7, '运动', '露营,户外,运动,帐篷', 'seed_shop_alice_4', daysAgo(1, 18)],
  ['u_bob', 5, '美妆', '护肤,保湿,敏感肌,精华', 'seed_shop_bob_1', daysAgo(1, 11)],
  ['u_bob', 3, '家居', '香薰,助眠,家居,生活', 'seed_shop_bob_2', daysAgo(2, 14)],
  ['u_carol', 6, '图书', '摄影,艺术,图书,城市', 'seed_shop_carol_1', daysAgo(3, 10)],
];
for (const e of seededEvents) insertEvent.run(...e);

db.prepare(`
  INSERT INTO ad_submissions (merchant_id, product_id, campaign_id, ad_id, headline, status, created_at)
  VALUES (1, 1, 7, 7, '新年礼盒，把影像送给他', 'pending', ?)
`).run(daysAgo(1, 15));

const counts = {
  users: db.prepare('SELECT COUNT(*) n FROM users').get().n,
  products: db.prepare('SELECT COUNT(*) n FROM products').get().n,
  events: db.prepare('SELECT COUNT(*) n FROM browse_events').get().n,
  submissions: db.prepare('SELECT COUNT(*) n FROM ad_submissions').get().n,
};
console.log('shop seeded', JSON.stringify(counts));