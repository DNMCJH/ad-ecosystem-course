const { existsSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const config = require('./config');

if (!existsSync(config.dbFile)) {
  const seed = spawnSync(process.execPath, ['seed.js'], { stdio: 'inherit' });
  if (seed.status !== 0) {
    console.error('Database initialization failed. Inspect the service volume before restarting.');
    process.exit(seed.status || 1);
  }
}

require('./server');
