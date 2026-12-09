(() => {
  const cfg = window.BRAINSWEEP_CONFIG || {};
  document.querySelectorAll('[data-cfg]').forEach((el) => {
    const key = el.getAttribute('data-cfg');
    if (cfg[key]) el.textContent = cfg[key];
  });
  const y = String(new Date().getFullYear());
  document.querySelectorAll('[data-year]').forEach((el) => {
    el.textContent = y;
  });
})();
