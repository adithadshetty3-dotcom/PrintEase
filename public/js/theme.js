/* PrintEase - light / dark switch for the shopkeeper pages (shop.html and request.html) */
(function () {
  const root = document.documentElement;
  const buttons = document.querySelectorAll('.theme-toggle');
  function paint() {
    const light = root.getAttribute('data-theme') === 'light';
    buttons.forEach(b => b.setAttribute('aria-checked', light ? 'true' : 'false'));
  }
  buttons.forEach(b => b.addEventListener('click', () => {
    const light = root.getAttribute('data-theme') !== 'light';
    if (light) root.setAttribute('data-theme', 'light'); else root.removeAttribute('data-theme');
    try { localStorage.setItem('printeaseTheme', light ? 'light' : 'dark'); } catch (e) {}
    paint();
  }));
  paint();
})();
