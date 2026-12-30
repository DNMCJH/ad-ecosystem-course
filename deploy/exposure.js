(() => {
  const card=document.querySelector('aside[data-ad-request]');
  if(!card || !('IntersectionObserver' in window))return;
  const form=card.querySelector('form');
  const image=card.querySelector('img');
  let timer,visible=false,sent=false;
  const check=()=>{
    clearTimeout(timer);
    if(sent||document.hidden||!visible)return;
    if(image && (!image.complete || !image.naturalWidth))return;
    timer=setTimeout(async()=>{
      if(sent||document.hidden||!visible)return;
      sent=true;
      observer.disconnect();
      for(let i=0;i<3;i++){
        try{
          const r=await fetch(form.action.replace(/\/click$/,'/impression'),{
            method:'POST',body:new URLSearchParams(new FormData(form)),keepalive:true,credentials:'same-origin',
          });
          if(r.ok||r.status<500)return;
        }catch{}
        await new Promise(resolve=>setTimeout(resolve,700*(i+1)));
      }
    },1000);
  };
  const observer=new IntersectionObserver(([entry])=>{
    visible=entry.isIntersecting && entry.intersectionRatio>=0.5;
    check();
  },{threshold:.5});
  if(image)image.addEventListener('load',check,{once:true});
  observer.observe(card);
  document.addEventListener('visibilitychange',check);
})();
