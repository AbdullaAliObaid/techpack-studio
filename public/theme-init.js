// Applies the saved Light / Dark / System choice before the first paint (kept as a file so the CSP needs no inline script).
(function () {
  try {
    var t = localStorage.getItem('tech-it-theme');
    var dark = t === 'dark' || ((t === null || t === 'system') && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  } catch (e) {}
})();
