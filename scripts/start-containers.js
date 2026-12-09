const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const source = path.resolve(__dirname, '..');
const project = process.argv[2] || 'ad-ecosystem';
if (!/^[a-z0-9][a-z0-9_-]*$/.test(project)) {
  console.error('Use a lowercase Compose project name.');
  process.exit(1);
}

function compose(cwd, args) {
  const result = spawnSync('docker', ['compose', '-p', project, ...args], { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

// Docker Buildx on Windows uses the project path in an ASCII-only gRPC header.
function buildOnWindows() {
  const tempRoot = fs.realpathSync(os.tmpdir());
  const staging = fs.mkdtempSync(path.join(tempRoot, 'ad-ecosystem-build-'));
  try {
    for (const file of ['Dockerfile', 'compose.yaml', '.dockerignore', 'package.json', 'package-lock.json']) {
      fs.copyFileSync(path.join(source, file), path.join(staging, file));
    }
    fs.cpSync(path.join(source, 'apps'), path.join(staging, 'apps'), {
      recursive: true,
      filter: file => !['data', 'node_modules'].includes(path.basename(file)) &&
        !path.basename(file).startsWith('.env'),
    });
    fs.mkdirSync(path.join(staging, 'scripts'));
    fs.copyFileSync(path.join(__dirname, 'container-entry.js'), path.join(staging, 'scripts', 'container-entry.js'));
    // Compose reads local port settings here too, without including them in the image.
    const environmentFile = path.join(source, '.env');
    if (fs.existsSync(environmentFile)) fs.copyFileSync(environmentFile, path.join(staging, '.env'));
    return compose(staging, ['build']);
  } finally {
    const target = fs.realpathSync(staging);
    if (path.dirname(target) === tempRoot && path.basename(target).startsWith('ad-ecosystem-build-')) {
      fs.rmSync(target, { recursive: true, force: true });
    }
  }
}

if (process.platform === 'win32' && /[^\x20-\x7e]/.test(source)) {
  const status = buildOnWindows();
  if (status !== 0) process.exit(status);
  process.exit(compose(source, ['up', '--no-build', '-d', '--wait']));
}
process.exit(compose(source, ['up', '--build', '-d', '--wait']));
