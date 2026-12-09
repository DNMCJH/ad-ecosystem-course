const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const project = process.argv[2] || 'ad-ecosystem';
const sites = ['shop', 'adplatform', 'news', 'social'];
const volumes = new Set();
const networksBySite = {
  shop: ['merchant_api'],
  adplatform: ['merchant_api', 'news_api', 'social_api'],
  news: ['news_api'],
  social: ['social_api'],
};

function docker(...args) {
  return execFileSync('docker', args, { encoding: 'utf8' }).trim();
}

for (const site of sites) {
  const name = project + '-' + site + '-1';
  const [container] = JSON.parse(docker('inspect', name));
  const destination = '/opt/ecosystem/apps/' + site + '/data';
  const [mount] = container.Mounts;
  assert.equal(container.State.Health.Status, 'healthy');
  assert.equal(container.Config.User, 'node');
  assert.equal(container.HostConfig.ReadonlyRootfs, true);
  assert.equal(container.Mounts.length, 1);
  assert.equal(mount.Type, 'volume');
  assert.equal(mount.Destination, destination);
  assert.ok(!volumes.has(mount.Name));
  volumes.add(mount.Name);
  assert.deepEqual(Object.keys(container.NetworkSettings.Networks).sort(),
    networksBySite[site].map(network => project + '_' + network).sort());

  const files = docker('exec', name, 'node', '-e',
    "const fs = require('node:fs'); console.log(JSON.stringify({ sites: fs.readdirSync('/opt/ecosystem/apps'), databases: fs.readdirSync('data').filter(file=>file.endsWith('.db')) }));");
  assert.deepEqual(JSON.parse(files), { sites: [site], databases: [site + '.db'] });
  console.log('PASS ' + site + ' -> ' + mount.Name + ' -> ' + site + '.db' + ' | ' + networksBySite[site].join(', '));
}
console.log('PASS four containers, four independent volumes, non-root processes and read-only root filesystems.');
