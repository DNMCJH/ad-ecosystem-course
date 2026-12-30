(() => {
  if (!('IntersectionObserver' in window)) return;

  const states = new Map();
  // Only an acknowledged event counts as confirmed. Reuse the same URL and
  // signed body if the platform committed but the browser missed the response.
  function receipt(card) {
    if (card.dataset.impression) return {url:card.dataset.impression, options:{}};
    const form = card.querySelector('form');
    return {
      url:form.action.replace(/\/click$/, '/impression'),
      options:{method:'POST', body:new URLSearchParams(new FormData(form))},
    };
  }

  async function send(card, state, request) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    delete card.dataset.exposureStage;
    card.dataset.exposure = 'pending';
    card.dataset.exposureAttempts = String(++state.attempts);
    let wait = 300 * state.attempts;
    try {
      const response = await fetch(request.url, {
        ...request.options, signal:controller.signal, cache:'no-store',
        credentials:'same-origin', keepalive:true, redirect:'error', priority:'high',
      });
      const ack = card.dataset.impression
        ? response.status === 200 && response.headers.get('content-type')?.split(';')[0] === 'image/gif'
        : response.status === 204;
      if (ack) {
        card.dataset.exposure = 'confirmed';
        return;
      }
      if (response.status < 500 && ![408,429].includes(response.status)) {
        card.dataset.exposure = 'rejected';
        return;
      }
      const after = response.headers.get('retry-after');
      if (after) {
        const delay = /^\d+$/.test(after) ? Number(after)*1000 : Date.parse(after)-Date.now();
        // Respect longer server backoffs without keeping a retry queue alive.
        if (delay > 900) { card.dataset.exposure='failed'; return; }
        if (delay > wait) wait = delay;
      }
    } catch { /* Network error or expired per-attempt deadline. */ }
    finally { clearTimeout(timeout); }
    if (state.attempts >= 3) { card.dataset.exposure='failed'; return; }
    card.dataset.exposure = 'retrying';
    setTimeout(() => send(card, state, request), wait);
  }

  const reportWhenVisible = (card, state) => {
    clearTimeout(state.timer);
    if (state.sent || !state.inView || !card.isConnected) return;
    if (document.hidden) { card.dataset.exposureStage='hidden'; return; }
    const image=card.querySelector('img');
    if (image && (!image.complete || !image.naturalWidth)) {
      card.dataset.exposureStage = image.complete ? 'image-error' : 'loading';
      return;
    }
    card.dataset.exposureStage = 'qualifying';
    state.timer = setTimeout(() => {
      if (document.hidden || !state.inView || !card.isConnected || state.sent) return;
      if (image && (!image.complete || !image.naturalWidth)) return;
      state.sent = true;
      observer.unobserve(card);
      send(card, state, receipt(card));
    }, 1000);
  };

  // A header can be sticky for only part of a page. A card underneath it
  // must clear the same 50% threshold as one at the bottom of the viewport.
  let observer, bars = [], inset = -1;
  function measure() {
    const height = Math.ceil(bars.reduce((h, bar) => h + bar.getBoundingClientRect().height, 0));
    if (height === inset) return;
    inset = height;
    observer?.disconnect();
    observer = new IntersectionObserver((entries, source) => {
      if (source !== observer) return;
      for (const entry of entries) {
        const state = states.get(entry.target);
        if (!state) continue;
        state.inView = entry.isIntersecting && entry.intersectionRatio >= 0.5;
        if (!state.inView && !state.sent) entry.target.dataset.exposureStage = 'waiting';
        reportWhenVisible(entry.target, state);
      }
    }, {threshold: 0.5, rootMargin: '-' + height + 'px 0px 0px 0px'});
    for (const [card, state] of states) {
      clearTimeout(state.timer);
      state.inView = false;
      if (!state.sent) observer.observe(card);
    }
  }

  function observe(card) {
    if (states.has(card)) return;
    states.set(card, { inView: false, sent: false, attempts: 0, timer: null });
    const image = card.querySelector('img');
    image?.addEventListener('error', () => {
      const state = states.get(card);
      if (state && !state.sent) { clearTimeout(state.timer); card.dataset.exposureStage = 'image-error'; }
    }, {once:true});
    image?.addEventListener('load',()=>{
      const state=states.get(card);
      if(state) reportWhenVisible(card,state);
    },{once:true});
    observer.observe(card);
  }

  const resize = window.ResizeObserver && new ResizeObserver(measure);
  function enter() {
    bars = [...document.querySelectorAll('[data-ad-occluder]')];
    measure();
    for (const bar of bars) resize?.observe(bar);
    document.querySelectorAll('[data-impression], aside[data-ad-request]').forEach(observe);
  }
  document.addEventListener('reader:leave',()=>{
    resize?.disconnect();
    bars = [];
    inset = -1;
    for(const state of states.values()) clearTimeout(state.timer);
    observer.disconnect();
    states.clear();
  });
  document.addEventListener('reader:open', enter);
  enter();
  document.addEventListener('ad:mounted',event=>observe(event.detail));
  document.addEventListener('visibilitychange', () => {
    for (const [card, state] of states) reportWhenVisible(card, state);
  });
})();
