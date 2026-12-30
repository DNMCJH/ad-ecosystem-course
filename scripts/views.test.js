'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { icon } = require('../shared/views');
const { databaseFile, siteUrl } = require('../shared/site');

test('SVG helpers only render known icons at valid sizes', () => {
  assert.match(icon('search', 17), /width="17".*aria-hidden="true"/);
  for (const bad of ['__proto__', 'toString', '<img>']) assert.throws(() => icon(bad));
  for (const bad of [0, -1, 129, 1.5, '17']) assert.throws(() => icon('search',bad));
});

test('nested deployments retain the site base for landing pages and artwork', () => {
  const base = 'https://demo.example/ad-demo/shop';
  assert.equal(siteUrl(base + '/', '/product/4'), base + '/product/4');
  assert.equal(siteUrl(base, 'img/item.svg'), base + '/img/item.svg');
  assert.equal(siteUrl('http://localhost:3001', '/product/4'), 'http://localhost:3001/product/4');
  const cdn = 'https://cdn.example/ad.png';
  assert.equal(siteUrl(base, cdn), cdn);
});

test('demo data is isolated and a packaged site cannot fall back to local state', () => {
  const root = path.resolve('apps', 'news');
  const folder = path.resolve('sandbox');
  assert.equal(databaseFile(root, {}), path.join(root, 'data', 'news.db'));
  assert.equal(databaseFile(root,{COURSE_DEMO:'5'}), path.join(root, 'data', 'demo-five', 'news.db'));
  assert.equal(databaseFile(root,{COURSE_SITE:'news',STATE_DIRECTORY:folder}),path.join(folder,'news.db'));
  assert.throws(() => databaseFile(root,{COURSE_SITE:'news'}));
  assert.throws(() => databaseFile(root,{COURSE_SITE:'shop',STATE_DIRECTORY:folder}));
});

test('sticky bars reduce the observable area and a resize cancels an unfinished impression', () => {
  const { readFileSync } = require('node:fs');
  const { runInNewContext } = require('node:vm');
  const handlers = {};
  let observer, pending, resize, heights = [62, 58];
  const card = {dataset:{}, isConnected:true, querySelector:() => null};
  const document = {
    addEventListener:(name,fn) => { handlers[name] = fn; },
    querySelectorAll:selector => selector.includes('[data-impression]') ? [card]
      : heights.map((_, i) => ({getBoundingClientRect:() => ({height:heights[i]})})),
  };
  class IntersectionObserver {
    constructor(cb, options) { observer = this; this.options = options; this.cb = cb; }
    show(ratio) { this.cb([{target:card,isIntersecting:true,intersectionRatio:ratio}],this); }
    observe() {}
    disconnect() {}
  }
  class ResizeObserver {
    constructor(callback) { resize = callback; }
    observe() {}
    disconnect() {}
  }
  const context = {document, IntersectionObserver, ResizeObserver,
    setTimeout:(_,delay) => pending = delay, clearTimeout:() => { pending = null; }};
  context.window = context;
  runInNewContext(readFileSync(path.join(__dirname,'../shared/ad-visibility.js'),'utf8'), context);
  assert.equal(observer.options.rootMargin, '-120px 0px 0px 0px');
  assert.equal(observer.options.threshold, .5);
  observer.show(.49);
  assert.equal(card.dataset.exposure, undefined);
  assert.equal(pending, null);
  observer.show(.5);
  assert.equal(pending, 1000);
  const old = observer;
  heights[1] = 72;
  resize();
  assert.equal(observer.options.rootMargin, '-134px 0px 0px 0px');
  old.show(.9);
  assert.equal(pending,null);
  handlers['reader:leave']();
  heights = [54];
  handlers['reader:open']();
  assert.equal(observer.options.rootMargin, '-54px 0px 0px 0px');
});

function exposureFixture(statuses, talent=false) {
  const requests = [], timers = new Map();
  let id = 0, observer;
  const form = {action:'https://demo.test/interview-demo/ads/abc/click'};
  const card = {
    dataset:talent ? {adRequest:'abc'} : {impression:'/ad/impression/abc'},
    isConnected:true,
    querySelector:name => name==='form' ? form : null,
  };
  const document = {
    addEventListener() {},
    querySelectorAll:s => s.includes('impression') ? [card] : [],
  };
  class IntersectionObserver {
    constructor(fn) { observer=this; this.callback=fn; }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  const context = {document, IntersectionObserver, AbortController, URLSearchParams,
    FormData:class { *[Symbol.iterator](){yield ['proof','abc-proof'];} },
    setTimeout(fn, ms) { timers.set(++id,{fn,ms}); return id; },
    clearTimeout(t) { timers.delete(t); },
    fetch(url,options) {
      requests.push({url,options});
      const status=statuses.shift();
      if (status==='stall') return new Promise((_,reject) => {
        options.signal?.addEventListener('abort',()=>reject(new Error('timeout')));
      });
      return Promise.resolve({ok:status>=200 && status<300, status,
        headers:{get:name => name==='content-type' ? 'image/gif' : null}});
    },
  };
  context.window=context;
  require('node:vm').runInNewContext(require('node:fs').readFileSync(path.join(__dirname,'../shared/ad-visibility.js'),'utf8'),context);
  observer.callback([{target:card,isIntersecting:true,intersectionRatio:0.5}],observer);
  async function run() {
    let elapsed=0;
    while(timers.size) {
      const [key,{fn,ms}]=timers.entries().next().value;
      timers.delete(key);
      elapsed+=ms;
      assert.ok(elapsed<=12000,'confirmation exceeded the original 12 second gate');
      fn();
      await new Promise(resolve=>setImmediate(resolve));
    }
  }
  return {card,requests,run};
}

test('a stalled acknowledgement is retried with the original impression ID and proof',async()=>{
  for (const talent of [false,true]) {
    const {run,requests,card}=exposureFixture(['stall',talent?204:200],talent);
    await run();
    assert.equal(requests.length,2);
    assert.equal(requests[0].url,requests[1].url);
    assert.equal(requests[0].options.signal.aborted,true);
    assert.equal(card.dataset.exposure,'confirmed');
    if(talent) {
      assert.match(requests[1].url,/ads\/abc\/impression$/);
      assert.equal(requests[1].options.method,'POST');
      assert.equal(String(requests[1].options.body),'proof=abc-proof');
    }
  }
});
test('a rejected impression never confirms or loops, and transient failures have a bound', async()=>{
  for (const [sequence,count,result] of [
    [[403],1,'rejected'], [[503,200],2,'confirmed'], [['stall','stall','stall'],3,'failed'],
    [[503,503,503],3,'failed'],
  ]) {
    const {run,requests,card}=exposureFixture(sequence);
    await run();
    assert.equal(requests.length,count);
    assert.equal(card.dataset.exposure,result);
  }
});