'use strict';
// Exercise the actual public release under one local origin and disposable state.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { tmpdir } = require('node:os');
const { execFileSync, spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const root = path.resolve(__dirname, '..');
const frontend = path.resolve(process.argv[2] || path.join(root, 'integrations', 'talent'));
if (!fs.existsSync(path.join(frontend, 'src/app/interview-demo/interview-desk.tsx'))) {
  throw Error('Usage: npm run preview:five -- <Talent Agent frontend directory>');
}
const temp = fs.mkdtempSync(path.join(tmpdir(), 'ad-preview-'));
const stage = path.join(temp, 'release');
const conf = path.join(temp, 'conf');
const host = '127.0.0.1';
const ports = { shop:15901, adplatform:15902, news:15903, social:15904, talent:15905 };
const children = [];
let closing = false;
const gateway = http.createServer((req, res) => {
  if (req.url === '/') return res.writeHead(302, {Location:'/ad-demo/shop/demo'}).end();
  const match = req.url.match(/^\/ad-demo\/(shop|platform|news|social)(\/.*)$/);
  if (req.url === '/favicon.ico') return res.writeHead(204).end();
  if (!match && !/^\/interview-demo(?:[/?]|$)/.test(req.url)) return res.writeHead(404).end();
  const site = match ? (match[1] === 'platform' ? 'adplatform' : match[1]) : 'talent';
  const upstream = http.request({
    hostname:host, port:ports[site], method:req.method, path:match ? match[2] : req.url,
    headers:{...req.headers, 'x-course-public':'1'},
  }, reply => {
    res.writeHead(reply.statusCode, reply.headers);
    reply.pipe(res);
  });
  upstream.on('error', () => res.writeHead(503).end());
  req.pipe(upstream);
});

function stop(code) {
  if (closing) return;
  closing = true;
  process.exitCode = code;
  gateway.close();
  gateway.closeAllConnections();
  for (const child of children) child.kill();
}
process.once('exit', () => {
  if (children.every(c => c.exitCode !== null || c.signalCode)) fs.rmSync(temp, {recursive:true, force:true});
});
process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));
gateway.on('error', error => { console.error(error.message); stop(1); });

async function ready(site) {
  const deadline = Date.now() + 180000;
  while (!closing && Date.now() < deadline) {
    try {
      const response = await fetch('http://' + host + ':' + ports[site] + '/health', {signal:AbortSignal.timeout(1200)});
      const health = await response.json();
      if (response.ok && health.ok && health.app === site) return;
    } catch { /* Initial seeding may take several seconds. */ }
    await delay(250);
  }
  if (!closing) throw Error(site + ' did not become ready');
}

async function main() {
  fs.mkdirSync(stage);
  fs.mkdirSync(conf);
  for (const file of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(root, file), path.join(stage, file));
  const run = (file, ...args) => execFileSync(process.execPath, [path.join(root,'deploy',file), ...args], {stdio:'inherit'});
  run('build.js', stage, frontend, '--preview');
  const digest = path.join(temp, 'digest');
  fs.writeFileSync(digest, require('node:crypto').randomBytes(32).toString('hex'));
  run('provision.js', conf, digest, '--preview');
  const NODE_PATH = [frontend,root].map(p => path.join(p,'node_modules')).join(path.delimiter);
  for (const [site, port] of Object.entries(ports)) {
    const env = require('node:util').parseEnv(fs.readFileSync(path.join(conf, site + '.env'), 'utf8'));
    const state = path.join(temp, site);
    fs.mkdirSync(state);
    const child = spawn(process.execPath, ['start.js'], {
      cwd:stage, stdio:'inherit', env:{...process.env, ...env, NODE_PATH, PORT:String(port), STATE_DIRECTORY:state},
    });
    children.push(child);
    child.once('error', error => { console.error(error.message); stop(1); });
    child.once('exit', () => { if (!closing) stop(1); });
  }
  await Promise.all(Object.keys(ports).map(ready));
  if (!closing) gateway.listen(15900, host, () => console.log('五站已就绪 · http://127.0.0.1:15900/ · Ctrl+C 停止并清除本次预览数据'));
}

main().catch(error => { console.error(error.message); stop(1); });
