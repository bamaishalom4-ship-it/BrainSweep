// Apply saved or URL-specified color theme & embed mode immediately before first paint
(() => {
  const THEMES = {
    amber: { bg: '#050200', primary: '#FC6200', border: '#FC6200', accent: '#FFA347' },
    green: { bg: '#001100', primary: '#39FF14', border: '#00A819', accent: '#FFFFFF' },
    cyan: { bg: '#0B0C10', primary: '#00E5FF', border: '#00E5FF', accent: '#FF4D9E' },
    magenta: { bg: '#1A0B1F', primary: '#FF33D4', border: '#FF33D4', accent: '#FFE600' },
    clear: { bg: '#0A0E14', primary: '#FFFFFF', border: '#38BDF8', accent: '#FACC15' },
  };
  try {
    const root = document.documentElement;
    const params = new URLSearchParams(window.location.search || '');
    const isEmbed = params.get('embed') === 'true' || params.get('embed') === '1';
    if (isEmbed) {
      root.setAttribute('data-embed', 'true');
    }
    const urlSkin = (params.get('skin') || '').toLowerCase();
    const isClean = urlSkin === 'clean';
    root.setAttribute('data-skin', isClean ? 'clean' : 'retro');
    if (isClean) return;
    const urlTheme = (params.get('theme') || '').toLowerCase();
    const saved =
      urlTheme && THEMES[urlTheme]
        ? urlTheme
        : localStorage.getItem('brainsweep_theme') || 'amber';
    const t = THEMES[saved] || THEMES.amber;
    root.setAttribute('data-theme', saved in THEMES ? saved : 'amber');
    root.style.setProperty('--bg-color', t.bg);
    root.style.setProperty('--primary-text', t.primary);
    root.style.setProperty('--border-color', t.border);
    root.style.setProperty('--accent-color', t.accent);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', t.primary);
  } catch {
    // ignore boot errors
  }
})();
