const composer = document.querySelector('.composer textarea');
if (composer) {
  composer.addEventListener('input', () => {
    document.querySelector('#post-count').textContent = composer.value.length + ' / 500';
  });
  const shortcut = document.querySelector('.compose-btn');
  shortcut.addEventListener('click', event => {
    event.preventDefault();
    composer.closest('section').scrollIntoView({ block:'center' });
    composer.focus({ preventScroll:true });
  });
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(([entry]) => {
      shortcut.hidden = entry.isIntersecting;
    }, { rootMargin:'-58px 0px 0px 0px' });
    observer.observe(composer.form.querySelector('button'));
  } else shortcut.hidden = false;
}

// An interaction inside the feed must not request another page of ads.
for (const form of document.querySelectorAll('.post-actions form')) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    if (button.disabled) return;
    button.disabled = true;
    try {
      const response = await fetch(form.action, {
        method: 'POST', body: new URLSearchParams(new FormData(form)),
        headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error('Like failed');
      const { liked, likes } = await response.json();
      form.elements.liked.value = liked ? '0' : '1';
      button.setAttribute('aria-pressed', String(liked));
      button.setAttribute('aria-label', '点赞 ' + likes);
      button.querySelector('output').textContent = likes;
    } catch {
      button.setAttribute('aria-label', '点赞失败，重试');
      button.querySelector('output').textContent = '重试';
    } finally { button.disabled = false; }
  });
}

// Deep links use the public chronological feed, never a private saved-items URL.
if (navigator.clipboard?.writeText) {
  for (const button of document.querySelectorAll('.copy-link')) {
    button.hidden=false;
    button.addEventListener('click',async()=>{
      const card=button.closest('[data-content-id]');
      const status=card.querySelector('[data-feedback-status]');
      const target=new URL(document.querySelector('.brand').href);
      target.search='?sort=latest';
      target.hash=card.id;
      try {
        await navigator.clipboard.writeText(target.href);
        status.textContent='动态链接已复制。';
      } catch {
        status.textContent='请手动复制链接 '+target.href;
      }
    });
  }
}

const menus=[...document.querySelectorAll('.identity-card,.feed-explain')];
document.addEventListener('click',event=>{
  for(const menu of menus) if(!menu.contains(event.target)) menu.open=false;
});
document.addEventListener('keydown',event=>{
  if(event.key!=='Escape') return;
  for(const menu of menus) if(menu.open) {
    menu.open=false;
    menu.querySelector('summary').focus();
  }
});
