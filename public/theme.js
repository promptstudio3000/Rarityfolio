// Applies the saved theme before first paint (no flash). Values: light | dark | system.
(function () {
  try {
    var theme = localStorage.getItem('poke-theme');
    if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  } catch (e) {
    /* storage unavailable: follow the system */
  }
})();
