const identity = document.querySelector('.identity');
document.addEventListener('click',event=>{
  if (identity?.open && !identity.contains(event.target)) identity.open=false;
});
document.addEventListener('keydown',event=>{
  if (event.key!=='Escape' || !identity?.open) return;
  identity.open=false;
  identity.querySelector('summary').focus();
});

function bindReading(){
  // Instant navigation swaps <main>, keeping the masthead in place.
  const section = document.querySelector('main [data-section]')?.dataset.section;
  if (section) {
    for(const link of document.querySelectorAll('.issue-navigation a')){
      if(link.textContent===section) link.setAttribute('aria-current','page');
      else link.removeAttribute('aria-current');
    }
  }

  const reading = document.querySelector('[data-reading]');
  if (!reading) return;
  const modes = [...reading.querySelectorAll('[data-reading-mode]')];
  const passages = reading.querySelectorAll('[data-passage-lang]');

  for (const link of modes) {
    link.addEventListener('click', (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      const mode = link.dataset.readingMode;
      for (const paragraph of passages) {
        paragraph.hidden = mode !== 'both' && mode !== paragraph.dataset.passageLang;
      }
      for (const option of modes) {
        if (option === link) option.setAttribute('aria-current', 'page');
        else option.removeAttribute('aria-current');
      }
      history.replaceState(null, '', link.href);
      document.dispatchEvent(new Event('reading:mode'));
    });
  }
}
document.addEventListener('reader:open',bindReading);
bindReading();
