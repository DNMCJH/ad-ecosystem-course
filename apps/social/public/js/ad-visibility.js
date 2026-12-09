(() => {
  if (!('IntersectionObserver' in window)) return;

  const states = new Map();
  const reportWhenVisible = (card, state) => {
    clearTimeout(state.timer);
    if (state.sent || !state.inView || document.hidden) return;
    state.timer = setTimeout(() => {
      if (document.hidden || !state.inView) return;
      state.sent = true;
      observer.unobserve(card);
      fetch(card.dataset.impression, { cache: 'no-store', keepalive: true }).catch(() => {
        // A click can still report an impression if this request was lost.
      });
    }, 1000);
  };

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const state = states.get(entry.target);
      state.inView = entry.isIntersecting && entry.intersectionRatio >= 0.5;
      reportWhenVisible(entry.target, state);
    }
  }, { threshold: 0.5 });

  for (const card of document.querySelectorAll('[data-impression]')) {
    states.set(card, { inView: false, sent: false, timer: null });
    observer.observe(card);
  }

  document.addEventListener('visibilitychange', () => {
    for (const [card, state] of states) reportWhenVisible(card, state);
  });
})();
