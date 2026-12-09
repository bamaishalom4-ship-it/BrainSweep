(() => {
  const selEmbedMethod = document.getElementById('selEmbedMethod');
  const selWidgetMode = document.getElementById('selWidgetMode');
  const inpPubKey = document.getElementById('inpPubKey');
  const inpDomain = document.getElementById('inpDomain');
  const selDifficulty = document.getElementById('selDifficulty');
  const selTheme = document.getElementById('selTheme');
  const selSkin = document.getElementById('selSkin');
  const selPattern = document.getElementById('selPattern');
  const selWidth = document.getElementById('selWidth');
  const chkDaily = document.getElementById('chkDaily');
  const inpSponsorText = document.getElementById('inpSponsorText');
  const inpBrandColor = document.getElementById('inpBrandColor');
  const inpBrandLogo = document.getElementById('inpBrandLogo');
  const inpCtaText = document.getElementById('inpCtaText');
  const inpCtaUrl = document.getElementById('inpCtaUrl');
  const codeOutput = document.getElementById('codeOutput');
  const btnCopyCode = document.getElementById('btnCopyCode');
  const btnReloadPreview = document.getElementById('btnReloadPreview');
  const livePreviewIframe = document.getElementById('livePreviewIframe');

  function getBaseOrigin() {
    const cfg = window.BRAINSWEEP_CONFIG || {};
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      return window.location.origin;
    }
    return cfg.siteUrl || 'https://brainsweep-tau.vercel.app';
  }

  function buildQueryString() {
    const domain = (inpDomain.value || 'publisher.example.com')
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '');
    const params = new URLSearchParams();
    params.set('embed', 'true');
    params.set('consent', '1');
    params.set('difficulty', selDifficulty.value || 'easy');
    params.set('theme', selTheme.value || 'amber');
    if (selSkin && selSkin.value === 'clean') {
      params.set('skin', 'clean');
    }
    params.set('pattern', selPattern.value || 'spiral');
    if (chkDaily && chkDaily.checked) {
      params.set('daily', '1');
    }
    if (domain) {
      params.set('domain', domain);
    }
    const sponsorText = (inpSponsorText.value || '').trim().slice(0, 40);
    if (sponsorText) params.set('sponsor_text', sponsorText);

    const brandColor = (inpBrandColor.value || '').trim();
    if (/^#[0-9A-Fa-f]{6}$/.test(brandColor)) {
      params.set('brand_color', brandColor);
    }

    const brandLogo = (inpBrandLogo.value || '').trim();
    if (/^https:\/\/.+/i.test(brandLogo)) {
      params.set('brand_logo', brandLogo);
    }

    const ctaText = (inpCtaText.value || '').trim().slice(0, 24);
    const ctaUrl = (inpCtaUrl.value || '').trim();
    if (ctaText && /^https:\/\/.+/i.test(ctaUrl)) {
      params.set('cta_text', ctaText);
      params.set('cta_url', ctaUrl);
    }

    return { query: params.toString(), domain };
  }

  function escapeAttr(val) {
    return String(val || '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function updateSnippetAndPreview(reloadIframe = true) {
    const { query, domain } = buildQueryString();
    const baseOrigin = getBaseOrigin();
    const pubKey = inpPubKey ? (inpPubKey.value || '').trim() : '';
    const publicUrl = pubKey
      ? `${baseOrigin}/embed?pub=${encodeURIComponent(pubKey)}&${query}`
      : `${baseOrigin}/?${query}`;
    const widthVal = selWidth.value || '100%';
    const method = selEmbedMethod ? selEmbedMethod.value : 'script';
    const widgetMode = selWidgetMode ? selWidgetMode.value : 'inline';

    let snippet = '';
    if (method === 'script') {
      const widgetSrc = `${baseOrigin}/widget.js`;
      const attrs = [
        'async',
        `src="${escapeAttr(widgetSrc)}"`,
      ];
      if (pubKey) attrs.push(`data-pub="${escapeAttr(pubKey)}"`);
      attrs.push(
        `data-mode="${escapeAttr(widgetMode)}"`,
        `data-difficulty="${escapeAttr(selDifficulty.value || 'easy')}"`,
        `data-theme="${escapeAttr(selTheme.value || 'amber')}"`,
        `data-pattern="${escapeAttr(selPattern.value || 'spiral')}"`,
        'data-consent="1"'
      );
      if (chkDaily && chkDaily.checked) attrs.push('data-daily="1"');
      if (selSkin && selSkin.value === 'clean') attrs.push('data-skin="clean"');
      if (widgetMode === 'launcher') attrs.push('data-label="Play"');
      const sponsorText = (inpSponsorText.value || '').trim().slice(0, 40);
      if (sponsorText) attrs.push(`data-sponsor-text="${escapeAttr(sponsorText)}"`);
      const brandColor = (inpBrandColor.value || '').trim();
      if (/^#[0-9A-Fa-f]{6}$/.test(brandColor)) {
        attrs.push(`data-brand-color="${escapeAttr(brandColor)}"`);
      }
      const brandLogo = (inpBrandLogo.value || '').trim();
      if (/^https:\/\/.+/i.test(brandLogo)) {
        attrs.push(`data-brand-logo="${escapeAttr(brandLogo)}"`);
      }
      const ctaText = (inpCtaText.value || '').trim().slice(0, 24);
      const ctaUrl = (inpCtaUrl.value || '').trim();
      if (ctaText && /^https:\/\/.+/i.test(ctaUrl)) {
        attrs.push(`data-cta-text="${escapeAttr(ctaText)}"`);
        attrs.push(`data-cta-url="${escapeAttr(ctaUrl)}"`);
      }
      snippet = `<script\n  ${attrs.join('\n  ')}\n></script>`;
    } else {
      snippet = [
        '<iframe',
        `  src="${publicUrl}"`,
        `  width="${widthVal}"`,
        '  height="640"',
        '  style="border: 0; max-width: 100%; overflow: hidden; display: block;"',
        '  loading="lazy"',
        '  allow="autoplay"',
        `  data-publisher-domain="${domain}"`,
        '  title="BrainSweep Number Rush Game"',
        '></iframe>',
      ].join('\n');
    }

    codeOutput.textContent = snippet;

    if (reloadIframe && livePreviewIframe) {
      const previewParams = new URLSearchParams(query);
      previewParams.delete('consent');
      livePreviewIframe.src = `../?${previewParams.toString()}`;
    }
  }

  [
    selEmbedMethod,
    selWidgetMode,
    inpPubKey,
    inpDomain,
    selDifficulty,
    selTheme,
    selSkin,
    selPattern,
    selWidth,
    chkDaily,
    inpSponsorText,
    inpBrandColor,
    inpBrandLogo,
    inpCtaText,
    inpCtaUrl,
  ].forEach((el) => {
    if (!el) return;
    el.addEventListener('input', () => updateSnippetAndPreview(false));
    el.addEventListener('change', () => updateSnippetAndPreview(true));
  });

  if (btnReloadPreview) {
    btnReloadPreview.addEventListener('click', () => updateSnippetAndPreview(true));
  }

  if (btnCopyCode) {
    btnCopyCode.addEventListener('click', async () => {
      const text = codeOutput.textContent;
      try {
        await navigator.clipboard.writeText(text);
        btnCopyCode.textContent = '✓ COPIED TO CLIPBOARD!';
      } catch {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        btnCopyCode.textContent = '✓ COPIED TO CLIPBOARD!';
      }
      setTimeout(() => {
        btnCopyCode.textContent = 'COPY CODE';
      }, 2000);
    });
  }

  const cfgInit = window.BRAINSWEEP_CONFIG || {};
  document.querySelectorAll('[data-cfg]').forEach((el) => {
    const key = el.getAttribute('data-cfg');
    if (cfgInit[key]) el.textContent = cfgInit[key];
  });
  const currentYearStr = String(new Date().getFullYear());
  document.querySelectorAll('[data-year]').forEach((el) => {
    el.textContent = currentYearStr;
  });

  updateSnippetAndPreview(true);

  const leadForm = document.getElementById('publisherLeadForm');
  const leadCompany = document.getElementById('leadCompany');
  const leadEmail = document.getElementById('leadEmail');
  const leadDomain = document.getElementById('leadDomain');
  const leadNotes = document.getElementById('leadNotes');
  const leadFormStatus = document.getElementById('leadFormStatus');
  const btnSubmitLead = document.getElementById('btnSubmitLead');

  let leadDomainEditedManually = false;
  if (leadDomain) {
    leadDomain.value = (inpDomain.value || '').trim();
    leadDomain.addEventListener('input', () => {
      leadDomainEditedManually = true;
    });
  }
  if (inpDomain && leadDomain) {
    inpDomain.addEventListener('input', () => {
      if (!leadDomainEditedManually) {
        leadDomain.value = (inpDomain.value || '').trim();
      }
    });
  }

  function showLeadStatus(msg, isError) {
    if (!leadFormStatus) return;
    leadFormStatus.textContent = msg;
    leadFormStatus.classList.toggle('is-error', Boolean(isError));
    leadFormStatus.hidden = false;
  }

  if (leadForm) {
    leadForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const companyName = (leadCompany.value || '').trim();
      const workEmail = (leadEmail.value || '').trim().toLowerCase();
      const domain = (leadDomain.value || '')
        .trim()
        .replace(/^https?:\/\//i, '')
        .replace(/\/.*$/, '');
      const notes = (leadNotes.value || '').trim();

      if (companyName.length < 2) {
        showLeadStatus('Please enter your company or brand name.', true);
        leadCompany.focus();
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(workEmail)) {
        showLeadStatus('Please enter a valid work email address.', true);
        leadEmail.focus();
        return;
      }
      if (domain.length < 3 || domain === 'publisher.example.com') {
        showLeadStatus('Please enter your real website domain (not publisher.example.com).', true);
        leadDomain.focus();
        return;
      }

      const cfg = window.BRAINSWEEP_CONFIG || {};
      const apiUrl = cfg.leaderboardApiUrl;
      if (!apiUrl) {
        showLeadStatus(
          'Backend endpoint is not configured. Please email madebykubo@gmail.com directly.',
          true
        );
        return;
      }

      const originalText = btnSubmitLead.textContent;
      btnSubmitLead.disabled = true;
      btnSubmitLead.textContent = 'SENDING REQUEST...';
      if (leadFormStatus) leadFormStatus.hidden = true;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);

      try {
        const resp = await fetch(apiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          signal: controller.signal,
          body: JSON.stringify({
            action: 'publisher_lead',
            companyName,
            workEmail,
            domain,
            notes,
            difficulty: selDifficulty.value || 'easy',
            theme: selTheme.value || 'amber',
            pattern: selPattern.value || 'spiral',
            daily: Boolean(chkDaily && chkDaily.checked),
            sponsorText: (inpSponsorText.value || '').trim().slice(0, 40),
            brandColor: (inpBrandColor.value || '').trim().slice(0, 10),
            brandLogo: (inpBrandLogo.value || '').trim().slice(0, 240),
            ctaText: (inpCtaText.value || '').trim().slice(0, 24),
            ctaUrl: (inpCtaUrl.value || '').trim().slice(0, 240),
          }),
        });

        const data = await resp.json();
        if (data && data.status === 'ok') {
          showLeadStatus(
            `Request received for ${domain}! We will follow up at ${workEmail} shortly.`,
            false
          );
          leadForm.reset();
          leadDomainEditedManually = false;
          leadDomain.value = (inpDomain.value || '').trim();
        } else {
          showLeadStatus(
            (data && data.message) ||
              'Could not submit request. Please try again or email madebykubo@gmail.com.',
            true
          );
        }
      } catch {
        showLeadStatus(
          'Network timeout while sending request. Please try again or email madebykubo@gmail.com.',
          true
        );
      } finally {
        clearTimeout(timer);
        btnSubmitLead.disabled = false;
        btnSubmitLead.textContent = originalText;
      }
    });
  }
})();
