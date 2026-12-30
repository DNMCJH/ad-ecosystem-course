(function () {
  if (document.querySelector('[data-demo-uid]')) {
    window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
  }
  const selectedCategory = document.querySelector('.category-strip [aria-current]');
  if (selectedCategory) {
    const strip = selectedCategory.parentElement;
    const { left, width } = selectedCategory.getBoundingClientRect();
    if (left + width > strip.getBoundingClientRect().right) {
      strip.scrollLeft = left - strip.getBoundingClientRect().left - (strip.clientWidth - width) / 2;
    }
  }

  const gallery = document.querySelector('.photo-options');
  if (gallery) {
    const image = gallery.parentElement.querySelector('img');
    gallery.hidden = false;
    gallery.addEventListener('click', event => {
      const button = event.target.closest('[data-photo]');
      if (!button) return;
      image.src = button.dataset.photo;
      image.classList.toggle('scene-photo', image.src.includes('/campaigns/'));
      for (const option of gallery.querySelectorAll('button')) {
        option.setAttribute('aria-pressed', String(button === option));
      }
    });
  }
  const controls = document.querySelector('.campaign-controls');
  if (controls) {
    const slides = [...document.querySelectorAll('.campaign-slide')];
    const choices = [...controls.querySelectorAll('[aria-pressed]')];
    let current = 0;
    controls.hidden = false;
    controls.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      current = button.dataset.dir
        ? (current + Number(button.dataset.dir) + slides.length) % slides.length
        : choices.indexOf(button);
      slides.forEach((slide, i) => {
        slide.hidden = current !== i;
        choices[i].setAttribute('aria-pressed', String(current === i));
      });
    });
  }
  for (const account of document.querySelectorAll('.account,.catalog-more,.catalog-sort')) {
    document.addEventListener('click', event => {
      if (!account.contains(event.target)) account.open = false;
    });
    account.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        account.open = false;
        account.querySelector('summary').focus();
      }
    });
  }

  const productSelect = document.getElementById('ad-product');
  if (productSelect) {
    const image = document.getElementById('ad-preview-img');
    const title = document.getElementById('ad-preview-title');
    const sub = document.getElementById('ad-preview-sub');
    const headline = document.getElementById('ad-headline');
    const description = document.getElementById('ad-description');
    productSelect.addEventListener('change', function () {
      const option = productSelect.options[productSelect.selectedIndex];
      if (image) image.src = option.getAttribute('data-image');
      if (!headline.dataset.touched) headline.value = option.dataset.name;
      if (!description.dataset.touched) description.value = option.dataset.subtitle;
      if (!plan.dataset.touched) plan.value = option.dataset.name + ' · 商城投放';
      updatePreview();
    });
    const plan = productSelect.form.elements.campaign_name;
    function updatePreview() {
      const option = productSelect.selectedOptions[0];
      if (!option) return;
      title.textContent = headline.value || option.dataset.name;
      sub.textContent = description.value || option.dataset.subtitle;
    }
    for (const input of [headline, description, plan]) {
      input.addEventListener('input', () => {
        input.dataset.touched = '1';
        updatePreview();
      });
    }
  }

  const imageInput = document.querySelector('input[name="image"]');
  const previewImg = document.getElementById('product-preview-img');
  if (imageInput && previewImg) {
    imageInput.addEventListener('change', function () {
      const value = imageInput.value.trim() || '/img/products/placeholder.svg';
      previewImg.src = value.startsWith('/') ? document.body.dataset.sitePath + value : value;
    });
    const { name, subtitle } = imageInput.form.elements;
    name.addEventListener('input', () => { document.querySelector('.preview-card b').textContent = name.value || '商品名称'; });
    subtitle.addEventListener('input', () => { document.querySelector('.preview-card small').textContent = subtitle.value || '副标题会出现在这里'; });
  }
})();
