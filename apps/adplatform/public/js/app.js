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

const creative = document.querySelector('form[action$="/advertiser/ads"]');
if (creative) {
  const preview = document.querySelector('.ad-preview');
  const title = preview.querySelector('h3');
  const copy = preview.querySelector('p');
  const image = preview.querySelector('img');
  const prefix = document.body.dataset.sitePath;
  const fallback = prefix + '/assets/ads/placeholder.svg';
  image.src = fallback;
  creative.addEventListener('input', () => {
    title.textContent = creative.elements.headline.value || '广告标题';
    copy.textContent = creative.elements.description.value || '填写描述后在这里预览。';
  });
  image.addEventListener('error', () => {
    if (image.getAttribute('src') !== fallback) image.src = fallback;
  });
  creative.elements.image_url.addEventListener('change', event => {
    const path = event.target.value.trim();
    image.src = /^(?:\/(?!\/)|https?:\/\/)/i.test(path) ? (path.startsWith('/') ? prefix + path : path) : fallback;
  });
}

const trend = document.querySelector('.trend-picker');
if (trend) {
  trend.addEventListener('click', event => {
    const key = event.target.dataset.metric;
    if (!key) return;
    for (const button of trend.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.metric === key));
    }
    for (const plot of document.querySelectorAll('[data-series]')) plot.hidden = plot.dataset.series !== key;
  });
}

const toggle = document.querySelector('.toggle-nav');
const rail = document.querySelector('.sidebar');
const shade = document.querySelector('.nav-shade');
const sites = document.querySelector('.site-picker');
if (toggle && rail && shade) {
  const mobile = matchMedia('(max-width:960px)');
  const content = document.querySelector('.main-wrap');
  document.documentElement.classList.add('has-nav');
  function setNavigation(open) {
    toggle.setAttribute('aria-expanded', String(open));
    rail.classList.toggle('open', open);
    shade.hidden = !open;
    content.inert = open;
    if (open) rail.querySelector('[aria-current],a')?.focus();
  }
  toggle.addEventListener('click', () => setNavigation(shade.hidden));
  shade.addEventListener('click', () => setNavigation(false));
  mobile.addEventListener('change', () => setNavigation(false));
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (sites?.open) {
      sites.open = false;
      sites.querySelector('summary').focus();
    } else if (!shade.hidden) {
      setNavigation(false);
      toggle.focus();
    }
  });
}
document.addEventListener('click', event => {
  if (sites?.open && !sites.contains(event.target)) sites.open = false;
});

const library = document.querySelector('.library-grid');
const viewPicker = document.querySelector('.view-picker');
if (library && viewPicker) {
  const key = 'tide.library.view';
  function setView(view) {
    library.dataset.view = view === 'list' ? 'list' : 'grid';
    for (const button of viewPicker.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.libraryView === library.dataset.view));
    }
  }
  viewPicker.hidden = false;
  try { setView(localStorage.getItem(key)); } catch { /* Storage is optional. */ }
  viewPicker.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    setView(button.dataset.libraryView);
    try { localStorage.setItem(key, library.dataset.view); } catch { /* Keep the view for this page. */ }
  });
}

for (const plot of document.querySelectorAll('.plot ol')) {
  plot.addEventListener('keydown', event => {
    const focus = event.target;
    const next = { ArrowLeft:focus.previousElementSibling, ArrowRight:focus.nextElementSibling,
      Home:plot.firstElementChild, End:plot.lastElementChild }[event.key];
    if (!next) return;
    event.preventDefault();
    focus.tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  });
}

// Only enhance simple tables. Grouped headers and custom report tables keep their own layout.
for (const table of document.querySelectorAll('.data-table:not(.outcome-table,.preference-summary table)')) {
  const headings = table.tHead?.rows[0]?.cells;
  const rows = Array.from(table.tBodies[0]?.rows || []);
  if (!headings || !rows.length || rows.some(row => row.cells.length !== headings.length)) continue;
  for (const row of rows) {
    Array.from(row.cells).forEach((cell, i) => {
      cell.dataset.label = headings[i].textContent.trim();
    });
  }
  table.classList.add('compact-table');
}
