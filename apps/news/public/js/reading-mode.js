const reading = document.querySelector('[data-reading]');

if (reading) {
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
    });
  }
}
