function bindReplay() {
  const controller=new AbortController();
  const button = document.querySelector('[data-play-replay]');
  if (!button) return;
  const next = document.querySelector('.play-next');
  let timer;
  const {signal}=controller;
  function pause() {
    clearInterval(timer);
    timer = undefined;
    if (location.hash === '#play') history.replaceState(null, '', location.pathname + location.search);
    button.textContent = '自动演示';
    button.setAttribute('aria-pressed','false');
  }
  function play() {
    if (timer || document.hidden) return;
    document.dispatchEvent(new CustomEvent('reader:prepare',{detail:new URL(next.href)}));
    let left = 6;
    const update = () => { button.textContent = '暂停 · ' + left + ' 秒'; };
    button.setAttribute('aria-pressed','true');
    update();
    timer = setInterval(() => {
      if (--left > 0) return update();
      pause();
      const target = new URL(next.href);
      if (button.dataset.playReplay !== '2') target.hash='play';
      const move=new CustomEvent('reader:visit',{cancelable:true,detail:target});
      if(document.dispatchEvent(move)) location.assign(target);
    }, 1000);
  }
  button.hidden=false;
  button.addEventListener('click', () => timer ? pause() : play());
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); },{signal});
  document.addEventListener('keydown', event => { if (event.key==='Escape') pause(); },{signal});
  document.addEventListener('pointerdown', event => { if (!button.contains(event.target)) pause(); },{signal});
  document.addEventListener('focusin',event => { if (!button.contains(event.target)) pause(); },{signal});
  window.addEventListener('pagehide', pause,{signal});
  document.addEventListener('reader:leave',()=>{pause();controller.abort();},{once:true});
  if (location.hash==='#play') play();
}
document.addEventListener('reader:open',bindReplay);
bindReplay();
