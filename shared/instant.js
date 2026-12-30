(() => {
  // Only read-only articles and simulated previews are eligible. No product,
  // media landing page, callback, identity bridge or account request can enter.
  if (!window.fetch || navigator.connection?.saveData) return;
  const news=Boolean(document.querySelector('.issue-masthead'));
  const valid=news ? /^(?:\/ad-demo\/news)?\/article\/[a-z0-9-]+$/ : /^(?:\/ad-demo\/shop)?\/demo\/replay$/;
  const allowed=url=>url.origin===location.origin && valid.test(url.pathname);
  const cache=new Map();
  let page=location.pathname+location.search, running=0,hover;
  function get(url) {
    const key=url.pathname+url.search;
    const prior=cache.get(key);
    if(prior && prior.until>Date.now()) return prior.promise;
    if(cache.size>=3) cache.delete(cache.keys().next().value);
    const promise=fetch(key,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(3500)})
      .then(async res=>{
        if (!res.ok || !res.headers.get('content-type')?.startsWith('text/html')) return;
        const html=await res.text();
        const doc=new DOMParser().parseFromString(html,'text/html');
        if(!doc.querySelector(news?'main [data-reading],main .article-shell':'main .replay')) return;
        const main=doc.querySelector('main');
        main.querySelectorAll('script').forEach(s=>s.remove());
        return {main,title:doc.title};
      }).catch(()=>undefined);
    cache.set(key,{until:Date.now()+(news?45000:10000),promise});
    return promise;
  }
  function anchor(event) {
    const a=event.target.closest('a[href]');
    if(!a || a.target || a.hasAttribute('download') || a.hash || !allowed(new URL(a.href))) return;
    if(a.pathname===location.pathname && (news || a.search===location.search)) return;
    return a;
  }
  function prepare(event) {
    clearTimeout(hover);
    const a=anchor(event);
    if(a) hover=setTimeout(()=>get(new URL(a.href)),event.type==='pointerover'?65:0);
  }
  document.addEventListener('pointerover',prepare);
  document.addEventListener('pointerdown',prepare);
  document.addEventListener('focusin',prepare);
  async function visit(url){
    const token=++running;
    const data=await get(url);
    if(token!==running) return;
    if(!data) return location.assign(url.href);
    document.dispatchEvent(new Event('reader:leave'));
    history.pushState(null,'',url);
    page=url.pathname+url.search;
    document.title=data.title;
    const content=document.importNode(data.main,true);
    document.querySelector('main').replaceWith(content);
    window.scrollTo({top:0,behavior:'instant'});
    content.tabIndex=-1;
    content.focus({preventScroll:true});
    document.dispatchEvent(new Event('reader:open'));
  }
  document.addEventListener('click',event=>{
    if(event.defaultPrevented||event.button!==0||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey) return;
    const a=anchor(event);
    if(!a) return;
    event.preventDefault();
    visit(new URL(a.href));
  });
  document.addEventListener('reader:prepare',event=>{if(allowed(event.detail)) get(event.detail);});
  document.addEventListener('reader:visit',event=>{
    if(!allowed(event.detail)) return;
    event.preventDefault();
    visit(event.detail);
  });
  window.addEventListener('popstate',()=>{
    running++;
    if(page!==location.pathname+location.search) location.reload();
  });
  window.addEventListener('pagehide',()=>{running++;cache.clear();});
})();
