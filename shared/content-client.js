(() => {
  const endpoint=new URL('../content/feedback',document.currentScript.src);
  async function send(item,kind) {
    const {contentId:id,contentProof:proof}=item.dataset;
    const response=await fetch(endpoint,{
      method:'POST',credentials:'same-origin',headers:{Accept:'application/json'},
      body:new URLSearchParams({id,proof,kind}),signal:AbortSignal.timeout(3000),
    });
    if(!response.ok) throw Error('Feedback unavailable');
    return response.json();
  }

  document.addEventListener('click',async event=>{
    const button=event.target.closest('[data-content-action]');
    if(!button || button.disabled) return;
    const item=button.closest('[data-content-id]');
    const status=item.querySelector('[data-feedback-status]');
    const kind=button.dataset.contentAction;
    button.disabled=true;
    try {
      const result=await send(item,kind);
      if(kind==='less'){
        if(result.synced || result.changed===false){
          button.textContent='已减少';
          status.textContent='刷新推荐页后，此主题将降低排序。';
        } else {
          status.textContent='未同步。请检查商城授权后重试。';
        }
      } else {
        button.setAttribute('aria-pressed',String(result.saved));
        button.dataset.contentAction=result.saved?'unsave':'save';
        button.textContent=result.saved?'已收藏':'收藏';
        status.textContent=(result.saved?'已收藏':'已取消收藏')+(result.synced?'，已同步兴趣。':'，仅在本站生效。');
      }
    } catch {
      status.textContent='操作未完成，请刷新页面后重试。';
    } finally { button.disabled=false; }
  });

  // Count only continuous foreground reading. Prefetched documents are never observed.
  let items=[],timer;
  function leave(){
    clearInterval(timer);
    items=[];
  }
  function enter(){
    leave();
    items=[...document.querySelectorAll('[data-content-read]')].map(node=>({node,start:0}));
    if(!items.length || document.hidden) return;
    timer=setInterval(()=>{
      const now=performance.now();
      items=items.filter(item=>{
        if(!item.node.isConnected) return false;
        const box=item.node.getBoundingClientRect();
        const visible=Math.min(box.bottom,innerHeight)-Math.max(0,box.top);
        if(document.hidden || visible<Math.min(innerHeight,box.height)*0.55 || box.height<1){
          item.start=0;
          return true;
        }
        if(!item.start) item.start=now;
        if(now-item.start<8000) return true;
        item.node.removeAttribute('data-content-read');
        send(item.node,'read').catch(()=>{});
        return false;
      });
      if(!items.length) leave();
    },250);
  }
  document.addEventListener('reader:open',enter);
  document.addEventListener('reader:leave',leave);
  document.addEventListener('visibilitychange',()=>document.hidden ? leave() : enter());
  window.addEventListener('pagehide',leave);
  window.addEventListener('pageshow',enter);
  enter();
})();
