(() => {
  if (!('IntersectionObserver' in window)) return;
  const endpoint = new URL('../ad/next',document.currentScript.src);
  let breaks=[],generation=0;
  const cards = () => [...document.querySelectorAll('[data-impression]')];
  let loading=false;
  const viewport = () => Math.max(document.documentElement.clientHeight,window.innerHeight);
  // Use measured spacing. A short translation can be much smaller than the bilingual article.
  function clearSpace(el) {
    const rect=el.getBoundingClientRect();
    return cards().every(card=>{
      if(el.contains(card) || !card.getClientRects().length) return true;
      const other=card.getBoundingClientRect();
      return rect.top-other.bottom>=viewport() || other.top-rect.bottom>=viewport();
    });
  }
  function reflow(){
    for(const el of breaks) {
      if(!el.firstElementChild) continue;
      el.hidden=false;
      el.hidden=!clearSpace(el);
    }
  }
  async function fill(){
    if(loading || document.hidden || cards().length>=5 || !breaks.length) return;
    const el=breaks.find(node=>{
      if(node.dataset.requested || node.hidden) return false;
      const box=node.getBoundingClientRect();
      return box.bottom>=0 && box.top<=viewport()+(window.scrollY>0 ? 480 : 0) && clearSpace(node);
    });
    if(!el) return;
    loading=true;
    const current=generation;
    el.dataset.requested='1';
    const url=new URL(endpoint);
    url.searchParams.set('previous',cards().map(c=>c.dataset.impression.split('/').pop()).join(','));
    if(el.dataset.topic) url.searchParams.set('topic',el.dataset.topic);
    try {
      const result=await fetch(url,{headers:{'X-Placement':'stream'},cache:'no-store',signal:AbortSignal.timeout(2200)});
      if(result.status!==200) return;
      const template=document.createElement('template');
      template.innerHTML=await result.text();
      const card=template.content.firstElementChild;
      if(current!==generation || !card?.dataset.impression || !clearSpace(el)) return;
      el.replaceChildren(card);
      document.dispatchEvent(new CustomEvent('ad:mounted',{detail:card}));
    } catch { /* Editorial content remains usable if the ad service is down. */ }
    finally {
      loading=false;
      if(!el.firstElementChild) el.hidden=true;
      schedule();
    }
  }
  let ticket=0;
  function schedule(){
    if(!ticket) ticket=requestAnimationFrame(()=>{ticket=0;fill();});
  }
  const proximity=new IntersectionObserver(schedule,{rootMargin:'480px 0px'});
  function enter(){
    generation++;
    proximity.disconnect();
    breaks=[...document.querySelectorAll('[data-ad-break]')];
    for(const el of breaks) proximity.observe(el);
    window.addEventListener('scroll',schedule,{once:true,passive:true});
    schedule();
  }
  document.addEventListener('reader:open',enter);
  enter();
  window.addEventListener('resize',()=>{reflow();schedule();});
  document.addEventListener('reading:mode',()=>{reflow();schedule();});
  document.addEventListener('visibilitychange',schedule);
  document.addEventListener('toggle',()=>{reflow();schedule();},true);
  schedule();
})();
