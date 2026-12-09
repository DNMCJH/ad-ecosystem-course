const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const apps = [
  { name: 'shop', dir: 'shop', port: 3001 },
  { name: 'adplatform', dir: 'adplatform', port: 3002 },
  { name: 'news', dir: 'news', port: 3003 },
  { name: 'social', dir: 'social', port: 3004 },
];

const children = [];
const colors = { shop: '\x1b[33m', adplatform: '\x1b[34m', news: '\x1b[31m', social: '\x1b[35m' };
const reset = '\x1b[0m';

for (const app of apps) {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.join(root, 'apps', app.dir),
    env: { ...process.env, NODE_NO_WARNINGS: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  const prefix = colors[app.name] + '[' + app.name + ']' + reset + ' ';
  child.stdout.on('data', (data) => process.stdout.write(prefix + data.toString()));
  child.stderr.on('data', (data) => process.stderr.write(prefix + data.toString()));
  child.on('exit', (code) => {
    if (code && code !== 0) console.error(prefix + 'exited with code ' + code);
  });
}

console.log('\n四站已启动：');
console.log('  星海商城      http://127.0.0.1:3001');
console.log('  潮汐广告平台  http://127.0.0.1:3002');
console.log('  晨报          http://127.0.0.1:3003');
console.log('  微光          http://127.0.0.1:3004\n');
console.log('按 Ctrl+C 停止全部站点。\n');

function shutdown() {
  for (const child of children) {
    if (!child.killed) child.kill();
  }
  setTimeout(() => process.exit(0), 300);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
