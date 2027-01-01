(function () {
  var mode = 'system';
  var lang = 'vi';
  try {
    var storedTheme = window.localStorage.getItem('fj_theme');
    if (storedTheme === 'light' || storedTheme === 'dark' || storedTheme === 'system') {
      mode = storedTheme;
    }
    var storedLang = window.localStorage.getItem('fj_lang');
    if (storedLang === 'vi' || storedLang === 'en') {
      lang = storedLang;
    }
  } catch (_err) {
    // Ignore storage access errors in restricted contexts
  }
  var prefersDark = false;
  try {
    prefersDark =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch (_err2) {
    prefersDark = false;
  }
  var resolved = mode === 'system' ? (prefersDark ? 'dark' : 'light') : mode;
  var root = document.documentElement;
  root.dataset.themeMode = mode;
  root.dataset.theme = resolved;
  root.classList.toggle('dark', resolved === 'dark');
  root.style.colorScheme = resolved;
  root.lang = lang;
})();
