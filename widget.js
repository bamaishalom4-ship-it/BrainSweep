/**
 * BrainSweep Drop-In Widget Loader
 * Modes: inline | launcher | modal
 * Public API: window.BrainSweep = { open, close, on, off, send }
 */
(() => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const SESSION_OPEN_KEY = 'brainsweep_widget_auto_opened_v1';
  const STYLE_ID = 'brainsweep-widget-styles';

  const scriptEl =
    document.currentScript ||
    document.querySelector('script[src*="widget.js"]');

  function getScriptOrigin() {
    try {
      if (scriptEl && scriptEl.src) {
        return new URL(scriptEl.src, window.location.href).origin;
      }
    } catch {
      // ignore invalid script src
    }
    return window.location.origin;
  }

  function readAttr(name, fallback = '') {
    if (!scriptEl) return fallback;
    const val = scriptEl.getAttribute(name);
    return val === null ? fallback : val.trim();
  }

  function sanitizeLabel(raw) {
    const clean = String(raw || '')
      .replace(/[\u0000-\u001F\u007F<>]/g, '')
      .trim()
      .slice(0, 16);
    return clean || 'Play';
  }

  const scriptOrigin = getScriptOrigin();
  const modeRaw = readAttr('data-mode', 'inline').toLowerCase();
  const mode = modeRaw === 'launcher' || modeRaw === 'modal' ? modeRaw : 'inline';
  const targetSelector = readAttr('data-target', '');
  const triggerSpec = readAttr('data-trigger', 'click').toLowerCase();
  const launcherLabel = sanitizeLabel(readAttr('data-label', 'Play'));

  function buildIframeUrl() {
    const pub = readAttr('data-pub', '');
    const basePath = pub ? '/embed' : '/';
    const url = new URL(basePath, scriptOrigin);
    url.searchParams.set('embed', 'true');
    url.searchParams.set('autoresize', '1');

    if (pub) url.searchParams.set('pub', pub);

    const directMap = [
      ['data-difficulty', 'difficulty'],
      ['data-theme', 'theme'],
      ['data-pattern', 'pattern'],
      ['data-daily', 'daily'],
      ['data-input', 'input'],
      ['data-brand-color', 'brand_color'],
      ['data-brand-logo', 'brand_logo'],
      ['data-sponsor-text', 'sponsor_text'],
      ['data-cta-text', 'cta_text'],
      ['data-cta-url', 'cta_url'],
      ['data-consent', 'consent'],
      ['data-whitelabel', 'whitelabel'],
      ['data-skin', 'skin'],
    ];

    directMap.forEach(([attr, param]) => {
      const v = readAttr(attr, '');
      if (v) url.searchParams.set(param, v);
    });

    try {
      if (window.location && window.location.hostname) {
        url.searchParams.set('domain', window.location.hostname);
      }
    } catch {
      // ignore hostname read errors
    }

    return url.toString();
  }

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '.bsw-iframe{border:0;display:block;width:100%;max-width:100%;background:#000;}',
      '.bsw-launcher{position:fixed;right:18px;bottom:18px;z-index:2147483000;min-width:44px;min-height:44px;padding:10px 18px;border:2px solid #ff9900;background:#0a0a0a;color:#ff9900;font:700 14px/1 system-ui,-apple-system,sans-serif;border-radius:999px;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.45);transition:transform .16s ease,opacity .16s ease;}',
      '.bsw-launcher:focus-visible,.bsw-close:focus-visible{outline:3px solid #ffd000;outline-offset:2px;}',
      '.bsw-backdrop{position:fixed;inset:0;z-index:2147483001;background:rgba(0,0,0,.68);display:flex;align-items:center;justify-content:center;padding:12px;transition:opacity .16s ease;}',
      '.bsw-backdrop[hidden]{display:none !important;}',
      '.bsw-panel{position:fixed;right:18px;bottom:72px;z-index:2147483002;width:380px;height:600px;max-width:calc(100vw - 24px);max-height:calc(100vh - 90px);background:#000;border:2px solid #ff9900;border-radius:10px;overflow:hidden;display:flex;flex-direction:column;box-shadow:0 14px 40px rgba(0,0,0,.6);transition:transform .18s ease,opacity .18s ease;}',
      '.bsw-panel[hidden]{display:none !important;}',
      '.bsw-panel--modal{position:relative;right:auto;bottom:auto;width:380px;height:600px;max-width:100%;max-height:calc(100vh - 24px);}',
      '.bsw-header{display:flex;align-items:center;justify-content:space-between;padding:4px 8px;background:#111;border-bottom:1px solid #333;flex-shrink:0;}',
      '.bsw-title{color:#ff9900;font:700 12px/1 system-ui,-apple-system,sans-serif;letter-spacing:.04em;}',
      '.bsw-close{min-width:44px;min-height:44px;border:0;background:transparent;color:#fff;font:700 18px/1 system-ui,sans-serif;cursor:pointer;}',
      '.bsw-body{flex:1 1 auto;min-height:0;display:flex;}',
      '.bsw-body .bsw-iframe{height:100%;}',
      '@media (max-width:520px){.bsw-panel,.bsw-panel--modal{position:fixed;inset:0;right:0;bottom:0;width:100vw;height:100dvh;max-width:100vw;max-height:100dvh;border-radius:0;border:0;}}',
      '@media (prefers-reduced-motion:reduce){.bsw-launcher,.bsw-backdrop,.bsw-panel{transition:none !important;}}',
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  let iframeEl = null;
  let launcherBtn = null;
  let panelEl = null;
  let backdropEl = null;
  let closeBtn = null;
  let isOpen = false;
  let returnFocusEl = null;
  const listeners = new Map();

  function createIframe() {
    if (iframeEl) return iframeEl;
    const frame = document.createElement('iframe');
    frame.className = 'bsw-iframe';
    frame.src = buildIframeUrl();
    frame.title = 'BrainSweep game';
    frame.loading = 'lazy';
    frame.setAttribute('allow', '');
    frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    // Intentionally omit `sandbox`: BrainSweep requires same-origin localStorage/sessionStorage
    // for player settings, streaks, daily board state, and offline service worker support.
    if (mode === 'inline') {
      frame.style.height = '520px';
    }
    iframeEl = frame;
    return frame;
  }

  function emitToHost(type, payload) {
    const set = listeners.get(type);
    if (set) {
      set.forEach((fn) => {
        try {
          fn(payload);
        } catch {
          // ignore listener errors
        }
      });
    }
    try {
      window.dispatchEvent(new CustomEvent(`brainsweep:${type}`, { detail: payload }));
    } catch {
      // ignore CustomEvent errors
    }
  }

  window.addEventListener('message', (event) => {
    if (!iframeEl || event.source !== iframeEl.contentWindow) return;
    if (event.origin !== scriptOrigin) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || data.source !== 'brainsweep') return;

    const type = typeof data.type === 'string' ? data.type : '';
    const payload = data.payload && typeof data.payload === 'object' ? data.payload : {};
    if (!type) return;

    if (type === 'resize' && mode === 'inline' && typeof payload.height === 'number') {
      const clamped = Math.max(320, Math.min(900, Math.ceil(payload.height)));
      iframeEl.style.height = `${clamped}px`;
    }

    emitToHost(type, payload);
  });

  function ensureOverlayDom() {
    if (panelEl) return;
    injectStyles();

    panelEl = document.createElement('div');
    panelEl.className = mode === 'modal' ? 'bsw-panel bsw-panel--modal' : 'bsw-panel';
    panelEl.setAttribute('role', 'dialog');
    panelEl.setAttribute('aria-label', 'BrainSweep game');
    panelEl.hidden = true;

    const header = document.createElement('div');
    header.className = 'bsw-header';

    const title = document.createElement('span');
    title.className = 'bsw-title';
    title.textContent = 'BrainSweep';

    closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'bsw-close';
    closeBtn.setAttribute('aria-label', 'Close BrainSweep');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', closeWidget);

    const body = document.createElement('div');
    body.className = 'bsw-body';

    header.appendChild(title);
    header.appendChild(closeBtn);
    panelEl.appendChild(header);
    panelEl.appendChild(body);

    if (mode === 'modal') {
      backdropEl = document.createElement('div');
      backdropEl.className = 'bsw-backdrop';
      backdropEl.hidden = true;
      backdropEl.addEventListener('click', (e) => {
        if (e.target === backdropEl) closeWidget();
      });
      backdropEl.appendChild(panelEl);
      document.body.appendChild(backdropEl);
    } else {
      document.body.appendChild(panelEl);
    }
  }

  function openWidget() {
    if (mode === 'inline') return;
    ensureOverlayDom();
    if (isOpen) return;

    returnFocusEl = launcherBtn || (document.activeElement instanceof HTMLElement ? document.activeElement : null);

    const body = panelEl.querySelector('.bsw-body');
    if (body && !iframeEl) {
      body.appendChild(createIframe());
    }

    if (backdropEl) backdropEl.hidden = false;
    panelEl.hidden = false;
    isOpen = true;
    if (launcherBtn) {
      launcherBtn.setAttribute('aria-expanded', 'true');
    }
    if (closeBtn) {
      try {
        closeBtn.focus();
      } catch {
        // ignore focus errors
      }
    }
  }

  function closeWidget() {
    if (mode === 'inline' || !isOpen) return;
    if (panelEl) panelEl.hidden = true;
    if (backdropEl) backdropEl.hidden = true;
    isOpen = false;
    if (launcherBtn) {
      launcherBtn.setAttribute('aria-expanded', 'false');
    }
    const targetFocus = launcherBtn || returnFocusEl;
    if (targetFocus && typeof targetFocus.focus === 'function') {
      try {
        targetFocus.focus();
      } catch {
        // ignore focus errors
      }
    }
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen) {
      closeWidget();
    }
  });

  function hasAutoOpenedThisSession() {
    try {
      return window.sessionStorage.getItem(SESSION_OPEN_KEY) === '1';
    } catch {
      return false;
    }
  }

  function markAutoOpenedThisSession() {
    try {
      window.sessionStorage.setItem(SESSION_OPEN_KEY, '1');
    } catch {
      // ignore sessionStorage errors
    }
  }

  function triggerAutoOpen() {
    if (isOpen || hasAutoOpenedThisSession()) return;
    markAutoOpenedThisSession();
    openWidget();
  }

  function attachTriggers() {
    if (mode === 'inline') return;
    if (triggerSpec.startsWith('delay:')) {
      const secs = parseFloat(triggerSpec.slice(6));
      if (Number.isFinite(secs) && secs >= 0) {
        window.setTimeout(triggerAutoOpen, Math.round(secs * 1000));
      }
      return;
    }
    if (triggerSpec.startsWith('scroll:')) {
      const pct = parseFloat(triggerSpec.slice(7));
      if (Number.isFinite(pct) && pct > 0 && pct <= 100) {
        const onScroll = () => {
          const docH = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
          const scrolled = (window.scrollY / docH) * 100;
          if (scrolled >= pct) {
            window.removeEventListener('scroll', onScroll);
            triggerAutoOpen();
          }
        };
        window.addEventListener('scroll', onScroll, { passive: true });
      }
      return;
    }
    if (triggerSpec === 'exit-intent') {
      const onMouseOut = (e) => {
        if (!e.relatedTarget && e.clientY <= 0) {
          document.removeEventListener('mouseout', onMouseOut);
          triggerAutoOpen();
        }
      };
      document.addEventListener('mouseout', onMouseOut);
    }
  }

  function mount() {
    injectStyles();
    if (mode === 'inline') {
      const frame = createIframe();
      const target = targetSelector ? document.querySelector(targetSelector) : null;
      if (target) {
        target.appendChild(frame);
      } else if (scriptEl && scriptEl.parentNode) {
        scriptEl.parentNode.insertBefore(frame, scriptEl.nextSibling);
      } else if (document.body) {
        document.body.appendChild(frame);
      }
      return;
    }

    if (mode === 'launcher') {
      launcherBtn = document.createElement('button');
      launcherBtn.type = 'button';
      launcherBtn.className = 'bsw-launcher';
      launcherBtn.textContent = launcherLabel;
      launcherBtn.setAttribute('aria-label', launcherLabel);
      launcherBtn.setAttribute('aria-expanded', 'false');
      launcherBtn.addEventListener('click', () => {
        if (isOpen) {
          closeWidget();
        } else {
          openWidget();
        }
      });
      document.body.appendChild(launcherBtn);
    }

    attachTriggers();
  }

  const api = {
    open: openWidget,
    close: closeWidget,
    on(type, fn) {
      if (typeof type !== 'string' || typeof fn !== 'function') return;
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    off(type, fn) {
      const set = listeners.get(type);
      if (set) set.delete(fn);
    },
    send(type, value) {
      if (!iframeEl || !iframeEl.contentWindow || typeof type !== 'string') return;
      try {
        iframeEl.contentWindow.postMessage(
          { source: 'brainsweep-host', type, value },
          scriptOrigin
        );
      } catch {
        // ignore postMessage errors
      }
    },
  };

  window.BrainSweep = api;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else {
    mount();
  }
})();
