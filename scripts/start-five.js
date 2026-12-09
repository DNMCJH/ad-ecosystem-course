const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { generateKeyPairSync, randomBytes } = require('node:crypto');
const { parseEnv } = require('node:util');

const root = path.resolve(__dirname, '..');
const frontend = process.argv[2];
if (!frontend) {
  console.error('Usage: node scripts/start-five.js <Talent Agent frontend directory>');
  process.exit(1);
}

const project = process.argv[3] || 'ad-ecosystem-course';
if (!/^[a-z0-9][a-z0-9_-]*$/.test(project)) {
  console.error('Use a lowercase Compose project name.');
  process.exit(1);
}
const source = path.resolve(frontend);
if (!fs.existsSync(path.join(source, 'src/app/interview-demo/page.tsx'))) {
  throw new Error('Talent Agent frontend does not contain the interview demo.');
}
const next = require.resolve('next/dist/bin/next', { paths: [source] });
const file = path.join(root, '.env');
const previous = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
const saved = parseEnv(previous);
const localPorts = {
  SHOP_PORT: '14101',
  ADPLATFORM_PORT: '14102',
  NEWS_PORT: '14103',
  SOCIAL_PORT: '14104',
  TALENT_PORT: '14105',
};
for (const key of Object.keys(localPorts)) {
  localPorts[key] = saved[key] || process.env[key] || localPorts[key];
  if (!/^\d+$/.test(localPorts[key]) || Number(localPorts[key]) < 1024 || Number(localPorts[key]) > 65535) {
    throw new Error(key + ' must be a valid local port.');
  }
}
if (new Set(Object.values(localPorts)).size !== Object.keys(localPorts).length) {
  throw new Error('Each website requires a distinct port.');
}

const localShop = 'http://127.0.0.1:' + localPorts.SHOP_PORT;
const localPlatform = 'http://127.0.0.1:' + localPorts.ADPLATFORM_PORT;
const localTalent = 'http://localhost:' + localPorts.TALENT_PORT + '/interview-demo';
const localUrls = {
  SHOP_URL: localShop,
  ADPLATFORM_URL: localPlatform,
  NEWS_URL: 'http://127.0.0.1:' + localPorts.NEWS_PORT,
  SOCIAL_URL: 'http://127.0.0.1:' + localPorts.SOCIAL_PORT,
  TALENT_DEMO_URL: localTalent,
};

const credentials = ['TALENT_SIGNING_KEY', 'TALENT_SHOP_VERIFY_KEY', 'TALENT_AD_SITE_KEY', 'TALENT_AD_SITE_SECRET'];
const present = credentials.filter(key => saved[key]);
if (present.length && present.length !== credentials.length) {
  throw new Error('The existing .env contains incomplete Talent Agent credentials.');
}
const settings = { ...localPorts, ...localUrls };
for (const [key, value] of Object.entries(localUrls)) {
  if (saved[key] && saved[key] !== value) throw new Error('start-five.js uses local URLs. Review ' + key + ' in .env.');
}
if (!present.length) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  Object.assign(settings, {
    TALENT_SIGNING_KEY: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    TALENT_SHOP_VERIFY_KEY: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    TALENT_AD_SITE_KEY: 'site_talent_' + randomBytes(12).toString('hex'),
    TALENT_AD_SITE_SECRET: randomBytes(32).toString('hex'),
  });
}
settings.TALENT_PUBLISHER_PASSWORD = saved.TALENT_PUBLISHER_PASSWORD || 'demo123';
const additions = Object.entries(settings).filter(([key]) => !saved[key])
  .map(([key, value]) => key + '=' + value);
if (additions.length) {
  fs.writeFileSync(file, previous.trimEnd() + (previous.trim() ? '\n' : '') + additions.join('\n') + '\n', { mode: 0o600 });
}
const config = { ...saved, ...settings };

const result = spawnSync(process.execPath, [path.join(__dirname, 'start-containers.js'), project], {
  cwd: root,
  env: { ...process.env, ...config },
  stdio: 'inherit',
});
if (result.status !== 0) process.exit(result.status ?? 1);

console.log('Shop: ' + localShop);
console.log('Comparison: ' + localShop + '/demo');
console.log('Talent Agent: ' + localTalent);

const talentEnv = {
  ...process.env,
  TALENT_DEMO_URL: localTalent,
  TALENT_AD_PLATFORM_URL: localPlatform,
  TALENT_AD_SITE_KEY: config.TALENT_AD_SITE_KEY,
  TALENT_AD_SITE_SECRET: config.TALENT_AD_SITE_SECRET,
  TALENT_SHOP_VERIFY_KEY: config.TALENT_SHOP_VERIFY_KEY,
  AUTH_SECRET: randomBytes(32).toString('base64'),
  AUTH_TRUST_HOST: 'true',
  NEXT_TELEMETRY_DISABLED: '1',
  TALENT_DEMO_DIST_DIR: '.next-course-demo',
};
delete talentEnv.TALENT_SIGNING_KEY;
delete talentEnv.TALENT_PUBLISHER_PASSWORD;
const child = spawn(process.execPath, [next, 'dev', '--hostname', '127.0.0.1', '--port', localPorts.TALENT_PORT], {
  cwd: source,
  env: talentEnv,
  stdio: 'inherit',
  windowsHide: true,
});
for (const event of ['SIGINT', 'SIGTERM']) process.on(event, () => {
  if (!child.killed) child.kill();
});
child.on('exit', code => process.exit(code ?? 0));
