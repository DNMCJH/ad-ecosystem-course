const path = require('node:path');
const fs = require('node:fs');
const { spawn, execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const apps = [
  { name: 'shop', dir: 'shop', port: 3001 },
  { name: 'adplatform', dir: 'adplatform', port: 3002 },
  { name: 'news', dir: 'news', port: 3003 },
  { name: 'social', dir: 'social', port: 3004 },
];

const withTalent = process.argv.includes('--talent');
const overrides = {};
if (withTalent) {
  const { generateKeyPairSync, randomBytes } = require('node:crypto');
  const frontend = process.argv[process.argv.indexOf('--talent') + 1];
  if (!frontend || !fs.existsSync(path.join(frontend, 'src/app/interview-demo/page.tsx'))) {
    throw new Error('Use npm run demo:five -- <Talent Agent frontend directory>');
  }
  const cwd = path.resolve(frontend);
  const command = require.resolve('next/dist/bin/next', { paths: [cwd] });
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const url = 'http://localhost:14105/interview-demo';
  const media = {
    TALENT_DEMO_URL: url,
    TALENT_AD_SITE_KEY: 'talent_local_course',
    TALENT_AD_SITE_SECRET: randomBytes(32).toString('hex'),
  };
  overrides.shop = {
    TALENT_DEMO_URL: url,
    TALENT_SIGNING_KEY: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
  };
  overrides.adplatform = { ...media, TALENT_PUBLISHER_PASSWORD: 'demo123' };
  overrides.talent = {
    ...media, TALENT_AD_PLATFORM_URL: 'http://127.0.0.1:3002',
    TALENT_SHOP_VERIFY_KEY: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    AUTH_SECRET: randomBytes(32).toString('base64'), AUTH_TRUST_HOST: 'true',
    NEXT_TELEMETRY_DISABLED: '1', TALENT_DEMO_DIST_DIR: '.next-course-demo',
  };
  apps.push({ name:'talent', cwd, args:[command,'dev','--hostname','127.0.0.1','--port','14105'] });
}

if (process.argv.includes('--demo')) {
  process.env.COURSE_DEMO = withTalent ? '5' : '1';
  const folder = withTalent ? 'demo-five' : 'demo';
  for (const { dir } of apps.filter(app => app.dir)) {
    const cwd = path.join(root, 'apps', dir);
    const { dbFile } = require(path.join(cwd, 'config'));
    if (path.dirname(dbFile) !== path.join(cwd, 'data', folder)) throw new Error('Unexpected demo path');
    if (!fs.existsSync(dbFile)) execFileSync(process.execPath, ['seed.js'], { cwd, stdio: 'inherit' });
  }
  const anchor = String(Date.now());
  for (const site of ['shop','adplatform']) {
    execFileSync(process.execPath, [path.join(__dirname,'expand-demo.js'), site, anchor], {
      cwd:root, env:{...process.env, ...overrides[site], NODE_NO_WARNINGS:'1'}, stdio:'inherit',
    });
  }
  console.log('独立演示库 · http://127.0.0.1:3001/demo');
  if (withTalent) console.log('Talent Agent · ' + overrides.talent.TALENT_DEMO_URL);
}

let stopping = false;
const children = [];
const colors = { talent: '\x1b[36m', shop: '\x1b[33m', adplatform: '\x1b[34m', news: '\x1b[31m', social: '\x1b[35m' };
const reset = '\x1b[0m';

for (const app of apps) {
  const child = spawn(process.execPath, app.args || ['server.js'], {
    cwd: app.cwd || path.join(root, 'apps', app.dir),
    env: { ...process.env, ...overrides[app.name], NODE_NO_WARNINGS: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  const prefix = colors[app.name] + '[' + app.name + ']' + reset + ' ';
  const log = data => prefix + data.toString().replace(/([?&]grant=)[^\s&]+/g, '$1[redacted]');
  child.stdout.on('data', data => process.stdout.write(log(data)));
  child.stderr.on('data', data => process.stderr.write(log(data)));
  child.on('exit', (code) => {
    if (!stopping) {
      console.error(prefix + 'exited with code ' + code);
      shutdown(1);
    }
  });
}

console.log('\n本机站点启动中');
console.log('  星海商城      http://127.0.0.1:3001');
console.log('  潮汐广告平台  http://127.0.0.1:3002');
console.log('  晨报          http://127.0.0.1:3003');
console.log('  微光          http://127.0.0.1:3004\n');
console.log('按 Ctrl+C 停止全部站点。\n');

function shutdown(exitCode = 0) {
  stopping = true;
  for (const child of children) {
    if (!child.killed) child.kill();
  }
  setTimeout(() => process.exit(exitCode), 500);
}
process.on('SIGINT', () => shutdown());
process.on('SIGTERM', () => shutdown());
