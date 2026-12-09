(function () {
  document.querySelectorAll('[data-copy]').forEach(function (button) {
    button.addEventListener('click', async function () {
      const text = button.getAttribute('data-copy') || '';
      try {
        await navigator.clipboard.writeText(text);
        const old = button.textContent;
        button.textContent = '已复制';
        setTimeout(function () { button.textContent = old; }, 1200);
      } catch (err) {
        button.textContent = '复制失败';
      }
    });
  });

  document.querySelectorAll('.flash').forEach(function (flash) {
    setTimeout(function () {
      flash.style.transition = 'opacity .35s ease, transform .35s ease';
      flash.style.opacity = '0';
      flash.style.transform = 'translateY(-4px)';
      setTimeout(function () { flash.remove(); }, 380);
    }, 4200);
  });

  document.querySelectorAll('form[data-confirm]').forEach(function (form) {
    form.addEventListener('submit', function (event) {
      if (!window.confirm(form.getAttribute('data-confirm'))) event.preventDefault();
    });
  });
})();
