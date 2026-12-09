const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const apps = ['adplatform', 'shop', 'news', 'social'];

for (const app of apps) {
  const dataDir = path.join(root, 'apps', app, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  for (const file of fs.readdirSync(dataDir)) {
    if (file.endsWith('.db') || file.endsWith('.db-wal') || file.endsWith('.db-shm')) {
      fs.rmSync(path.join(dataDir, file), { force: true });
    }
  }
}

for (const app of apps) {
  const cwd = path.join(root, 'apps', app);
  const result = spawnSync(process.execPath, ['seed.js'], {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, NODE_NO_WARNINGS: '1' },
  });
  if (result.status !== 0) {
    console.error('seed failed:', app);
    process.exit(result.status || 1);
  }
}
console.log('\nAll four databases seeded independently.');
