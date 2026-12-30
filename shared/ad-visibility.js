(() => {
  if (!('IntersectionObserver' in window)) return;

  const states = new Map();
  async function send(card, state) {
    state.attempts++;
    try {
      const response = await fetch(card.dataset.impression, { cache: 'no-store', keepalive: true });
      if (response.ok) {
        card.dataset.exposure = 'confirmed';
        return;
      }
      if (response.status < 500) return;
    } catch { /* A transient connection failure can be retried with the same request ID. */ }
    if (state.attempts < 3) setTimeout(() => send(card, state), 600 * state.attempts);
    else card.dataset.exposure = 'failed';
  }

  const reportWhenVisible = (card, state) => {
    clearTimeout(state.timer);
    if (state.sent || !state.inView || document.hidden || !card.isConnected) return;
    const image=card.querySelector('img');
    if(image && (!image.complete || !image.naturalWidth)) return;
    state.timer = setTimeout(() => {
      if (document.hidden || !state.inView || !card.isConnected) return;
      state.sent = true;
      observer.unobserve(card);
      send(card, state);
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
    card.querySelector('img')?.addEventListener('load',()=>{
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
    document.querySelectorAll('[data-impression]').forEach(observe);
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
