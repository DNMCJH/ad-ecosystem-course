const db = require('./db');
const now = new Date();
const hoursAgo = (n) => new Date(now.getTime() - n * 3600 * 1000).toISOString();

db.exec('BEGIN IMMEDIATE');
try {
  db.exec('DELETE FROM ad_events; DELETE FROM ad_requests; DELETE FROM post_likes; DELETE FROM posts; DELETE FROM sqlite_sequence;');
} catch (err) {
  db.exec('ROLLBACK');
  throw err;
}
db.exec('COMMIT');

const posts = [
  ['阿澈', '@ache', '#d9e8e2', '把周末交给了山里。信号不好，反而把手机放下了。回来以后发现，原来一天可以这么长。', '/img/social/trail.svg', '露营', 128, 23, 11, hoursAgo(1)],
  ['小满', '@xiaoman', '#efe0d0', '最近在练习用相机而不是手机拍照。开机、对焦、按快门，每一步都慢一点，反而更记得当时的光。', '/img/social/camera.svg', '摄影', 342, 41, 28, hoursAgo(2)],
  ['Lin', '@linworks', '#dde3f0', '端侧模型真正有意思的地方，不是参数变小，而是它开始出现在相机、车机和耳机里。设备自己变聪明了。', '', '科技', 89, 17, 6, hoursAgo(3)],
  ['Momo', '@momo_home', '#f0e3df', '把书桌挪到窗边以后，每天下午四点的光都刚好落在键盘上。房间不需要很大，有一块光是自己的就好。', '/img/social/desk.svg', '生活', 215, 19, 9, hoursAgo(4)],
  ['老周', '@laozhou', '#e6e0d4', '手冲第三年，终于不再执着于参数。豆子新鲜、水温和时间差不多，剩下的就是坐下来喝。', '/img/social/coffee.svg', '咖啡', 176, 14, 4, hoursAgo(5)],
  ['Nana', '@nana_runs', '#dce8e0', '今晚跑了 8 公里，最后一公里突然下雨。没有躲，反而跑得更快。城市在雨里像换了一套滤镜。', '', '跑步', 98, 8, 3, hoursAgo(7)],
  ['拾光', '@shiguang', '#e8e1ec', '整理旧照片，发现 2019 年在同一家咖啡馆拍过一张几乎一样的构图。城市变了，坐的位置没变。', '', '城市', 63, 6, 2, hoursAgo(9)],
  ['阿澈', '@ache', '#d9e8e2', '帐篷收起来只有一瓶水大小。买的时候觉得贵，用了三次以后觉得值。装备的意义是让你更愿意出门。', '/img/social/tent.svg', '露营', 144, 21, 7, hoursAgo(12)],
];

const insert = db.prepare(`
  INSERT INTO posts (author, handle, avatar_color, content, image, tag, likes, comments, reposts, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
for (const p of posts) insert.run(...p);
console.log('social seeded', JSON.stringify({ posts: db.prepare('SELECT COUNT(*) n FROM posts').get().n }));
