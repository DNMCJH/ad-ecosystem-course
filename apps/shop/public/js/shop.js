(function () {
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
      if (title) title.textContent = option.getAttribute('data-name');
      if (sub) sub.textContent = option.getAttribute('data-subtitle');
      if (headline && !headline.dataset.touched) headline.value = option.getAttribute('data-name');
      if (description && !description.dataset.touched) description.value = option.getAttribute('data-subtitle');
    });
    if (headline) headline.addEventListener('input', function () { headline.dataset.touched = '1'; });
    if (description) description.addEventListener('input', function () { description.dataset.touched = '1'; });
  }

  const imageInput = document.querySelector('input[name="image"]');
  const previewImg = document.getElementById('product-preview-img');
  if (imageInput && previewImg) {
    imageInput.addEventListener('change', function () { previewImg.src = imageInput.value; });
  }
})();
