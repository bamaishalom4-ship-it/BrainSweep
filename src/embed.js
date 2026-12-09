import { sanitizePlainText, sanitizeHttpsUrl } from './util/sanitize.js';

export function applyEmbedUrlParams({
  state,
  DIFFICULTIES,
  PATTERN_LABELS,
  COLOR_THEMES,
  applyColorTheme,
  closeAllOverlayModals,
  getAppConfig,
  trackEvent,
  postEmbedEvent,
  elements,
}) {
  try {
    const params = new URLSearchParams(window.location.search || '');
    const embedParam = params.get('embed');
    state.isEmbedMode = embedParam === 'true' || embedParam === '1';

    const dailyParam = params.get('daily');
    if (dailyParam === '1' || dailyParam === 'true') {
      state.isDailyMode = true;
    }

    const domainParam = params.get('domain');
    if (domainParam) {
      state.publisherDomain = domainParam.trim();
    }

    const diffParam = (params.get('difficulty') || '').toLowerCase();
    if (diffParam && DIFFICULTIES[diffParam]) {
      state.difficulty = diffParam;
    }

    const patParam = (params.get('pattern') || '').toLowerCase();
    if (patParam && PATTERN_LABELS[patParam]) {
      state.pattern = patParam;
    }

    const themeParam = (params.get('theme') || '').toLowerCase();
    if (themeParam && COLOR_THEMES[themeParam]) {
      applyColorTheme(themeParam, false);
    }

    const inputParam = (params.get('input') || '').toLowerCase();
    if (inputParam === 'tap') {
      state.tapMode = true;
    } else if (inputParam === 'flick') {
      state.tapMode = false;
    }

    // Sanitized Sponsor Parameters
    const rawBrandColor = (params.get('brand_color') || '').trim();
    const hexCandidate = rawBrandColor.startsWith('#') ? rawBrandColor : `#${rawBrandColor}`;
    if (rawBrandColor && /^#[0-9a-fA-F]{6}$/.test(hexCandidate)) {
      state.brandColor = hexCandidate;
      applyColorTheme(state.theme, false);
    }

    const safeLogoUrl = sanitizeHttpsUrl(params.get('brand_logo'));
    const safeSponsorText = sanitizePlainText(
      params.get('sponsor_text') || params.get('sponsor'),
      40
    );
    if ((safeLogoUrl || safeSponsorText) && elements.embedSponsorBar) {
      if (safeLogoUrl && elements.embedBrandLogoImg) {
        elements.embedBrandLogoImg.src = safeLogoUrl;
        elements.embedBrandLogoImg.hidden = false;
      }
      if (safeSponsorText && elements.embedSponsorTextEl) {
        state.sponsorText = safeSponsorText;
        elements.embedSponsorTextEl.textContent = safeSponsorText;
      }
      elements.embedSponsorBar.hidden = false;
    }

    const safeCtaText = sanitizePlainText(params.get('cta_text'), 24);
    const safeCtaUrl = sanitizeHttpsUrl(params.get('cta_url'));
    if (safeCtaText && safeCtaUrl && elements.btnEmbedSponsorCta && elements.embedSponsorCtaText) {
      state.ctaText = safeCtaText;
      state.ctaUrl = safeCtaUrl;
      elements.btnEmbedSponsorCta.href = safeCtaUrl;
      elements.embedSponsorCtaText.textContent = safeCtaText;
    }

    if (state.isEmbedMode) {
      document.documentElement.setAttribute('data-embed', 'true');
      document.body.classList.add('embed-mode');

      const embedCreatorCredit = document.getElementById('embedCreatorCredit');
      const isWhitelabeled =
        window.BrainSweepAnalytics &&
        typeof window.BrainSweepAnalytics.isWhitelabelAuthorized === 'function' &&
        window.BrainSweepAnalytics.isWhitelabelAuthorized();
      if (embedCreatorCredit) {
        embedCreatorCredit.hidden = Boolean(isWhitelabeled);
      }

      if (
        window.BrainSweepAnalytics &&
        typeof window.BrainSweepAnalytics.checkEmbedDomainLicense === 'function'
      ) {
        const license = window.BrainSweepAnalytics.checkEmbedDomainLicense();
        state.embedLicensed = Boolean(license.allowed);
        if (!state.embedLicensed && elements.unlicensedEmbedOverlay) {
          if (elements.unlicensedSiteLink && getAppConfig().siteUrl) {
            elements.unlicensedSiteLink.href = getAppConfig().siteUrl;
          }
          closeAllOverlayModals();
          elements.unlicensedEmbedOverlay.hidden = false;
        }
      }

      trackEvent('embed_load', {
        difficulty: state.difficulty,
        pattern: state.pattern,
        theme: state.theme,
        is_daily: state.isDailyMode,
      });
      postEmbedEvent('ready', {
        difficulty: state.difficulty,
        pattern: state.pattern,
        theme: state.theme,
        isDaily: state.isDailyMode,
      });
    }
  } catch {
    // ignore URL parse errors
  }
}

export function initEmbedAutoResize({ state, postEmbedEvent }) {
  if (!state.isEmbedMode) return;
  try {
    const params = new URLSearchParams(window.location.search || '');
    const ar = params.get('autoresize');
    if (ar !== '1' && ar !== 'true') return;
    const shell = document.querySelector('.app-shell');
    if (!shell) return;

    let rafPending = false;
    let lastReportedHeight = 0;

    const reportHeight = () => {
      rafPending = false;
      try {
        const h = Math.ceil(shell.getBoundingClientRect().height);
        if (h > 0 && h !== lastReportedHeight) {
          lastReportedHeight = h;
          postEmbedEvent('resize', { height: h });
        }
      } catch {
        // ignore measurement errors
      }
    };

    const scheduleReport = () => {
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(reportHeight);
    };

    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(scheduleReport);
      ro.observe(shell);
    }
    window.addEventListener('resize', scheduleReport);
    scheduleReport();
  } catch {
    // ignore autoresize init errors
  }
}

export function initEmbedHostCommands({
  state,
  COLOR_THEMES,
  DIFFICULTIES,
  applyColorTheme,
  syncSettingsUI,
  pauseGameWithOverlay,
  hideArenaOverlays,
  prepareArenaWithTapOverlay,
  postEmbedEvent,
}) {
  if (!state.isEmbedMode) return;
  window.addEventListener('message', (event) => {
    try {
      if (event.source !== window.parent) return;
      const data = event.data;
      if (!data || typeof data !== 'object' || data.source !== 'brainsweep-host') return;

      const trustedHost =
        window.BrainSweepAnalytics &&
        typeof window.BrainSweepAnalytics.getTrustedEmbedHost === 'function'
          ? window.BrainSweepAnalytics.getTrustedEmbedHost()
          : '';

      if (trustedHost) {
        let originHost = '';
        try {
          originHost = new URL(event.origin).hostname.toLowerCase().replace(/^www\./, '');
        } catch {
          return;
        }
        if (originHost !== trustedHost) return;
      }

      const cmdType = typeof data.type === 'string' ? data.type : '';
      if (!cmdType) return;

      if (cmdType === 'get_state') {
        postEmbedEvent('state', {
          status: state.status,
          difficulty: state.difficulty,
          theme: state.theme,
          isDaily: state.isDailyMode,
        });
        return;
      }

      if (cmdType === 'pause') {
        if (state.status === 'playing') {
          pauseGameWithOverlay();
          postEmbedEvent('ack', { type: 'pause', ok: true });
        } else {
          postEmbedEvent('ack', { type: 'pause', ok: false });
        }
        return;
      }

      if (cmdType === 'resume') {
        if (state.status === 'paused') {
          hideArenaOverlays();
          state.status = 'playing';
          state.lastFrameTime = performance.now();
          postEmbedEvent('ack', { type: 'resume', ok: true });
        } else {
          postEmbedEvent('ack', { type: 'resume', ok: false });
        }
        return;
      }

      if (cmdType === 'start') {
        if (!state.embedLicensed) {
          postEmbedEvent('ack', { type: 'start', ok: false });
          return;
        }
        prepareArenaWithTapOverlay({ daily: false, mode: 'embed' });
        postEmbedEvent('ack', { type: 'start', ok: true });
        return;
      }

      if (cmdType === 'start_daily') {
        if (!state.embedLicensed) {
          postEmbedEvent('ack', { type: 'start_daily', ok: false });
          return;
        }
        prepareArenaWithTapOverlay({ daily: true, mode: 'embed' });
        postEmbedEvent('ack', { type: 'start_daily', ok: true });
        return;
      }

      if (cmdType === 'set_theme') {
        const val = typeof data.value === 'string' ? data.value.trim().toLowerCase() : '';
        if (val && Object.prototype.hasOwnProperty.call(COLOR_THEMES, val)) {
          applyColorTheme(val, false);
          syncSettingsUI();
          postEmbedEvent('ack', { type: 'set_theme', ok: true });
        } else {
          postEmbedEvent('ack', { type: 'set_theme', ok: false });
        }
        return;
      }

      if (cmdType === 'set_difficulty') {
        const val = typeof data.value === 'string' ? data.value.trim().toLowerCase() : '';
        if (val && Object.prototype.hasOwnProperty.call(DIFFICULTIES, val)) {
          state.difficulty = val;
          syncSettingsUI();
          if (state.status === 'ready') {
            prepareArenaWithTapOverlay({ daily: state.isDailyMode, mode: 'embed' });
          }
          postEmbedEvent('ack', { type: 'set_difficulty', ok: true });
        } else {
          postEmbedEvent('ack', { type: 'set_difficulty', ok: false });
        }
      }
    } catch {
      // ignore malformed host messages
    }
  });
}
