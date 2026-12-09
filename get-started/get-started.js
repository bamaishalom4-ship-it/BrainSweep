(() => {
  const form = document.getElementById('signupForm');
  const errBox = document.getElementById('signupError');
  const resultSection = document.getElementById('signupResult');
  const outPubKey = document.getElementById('outPubKey');
  const outDashToken = document.getElementById('outDashToken');
  const outWidgetSnippet = document.getElementById('outWidgetSnippet');
  const outUpgradeNote = document.getElementById('outUpgradeNote');
  const btnStartCheckout = document.getElementById('btnStartPaystackCheckout');
  const btn = document.getElementById('btnCreatePublisher');

  let createdPubKey = '';
  let createdRequestedPlan = 'free';

  function showError(msg) {
    errBox.textContent = msg;
    errBox.hidden = !msg;
  }

  if (!form) return;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');

    const name = (document.getElementById('inpPubName').value || '').trim();
    const email = (document.getElementById('inpPubEmail').value || '').trim();
    const domains = (document.getElementById('inpPubDomains').value || '').trim();
    const plan = document.getElementById('selPubPlan').value || 'free';

    btn.disabled = true;
    btn.textContent = 'Creating key...';

    try {
      const cfg = window.BRAINSWEEP_CONFIG || {};
      const apiBase = typeof cfg.apiBase === 'string' ? cfg.apiBase.replace(/\/$/, '') : '';
      const resp = await fetch(`${apiBase}/api/publishers/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, domains, plan }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.pubKey) {
        showError('Please enter a valid site name, work email, and at least one valid domain.');
        return;
      }

      const origin = window.location.origin;
      createdPubKey = data.pubKey;
      createdRequestedPlan = data.requestedPlan || 'free';
      outPubKey.textContent = data.pubKey;
      outDashToken.textContent = data.dashboardToken || '';
      outWidgetSnippet.textContent = `<script async src="${origin}/widget.js" data-pub="${data.pubKey}" data-mode="inline"></script>`;

      if (createdRequestedPlan !== 'free') {
        const priceLabel = createdRequestedPlan === 'business' ? '₦50,000/month' : '₦15,000/month';
        outUpgradeNote.textContent = `Your Free key is live immediately. Upgrade to ${createdRequestedPlan.toUpperCase()} (${priceLabel}) securely via Paystack hosted checkout.`;
        outUpgradeNote.hidden = false;
        if (btnStartCheckout) {
          btnStartCheckout.textContent = `Upgrade to ${createdRequestedPlan.toUpperCase()} (${priceLabel}) via Paystack`;
          btnStartCheckout.hidden = false;
        }
      } else {
        outUpgradeNote.hidden = true;
        if (btnStartCheckout) btnStartCheckout.hidden = true;
      }

      form.hidden = true;
      resultSection.hidden = false;
    } catch {
      showError('Network error while creating publisher key.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create Publisher Key';
    }
  });

  if (btnStartCheckout) {
    btnStartCheckout.addEventListener('click', async () => {
      if (!createdPubKey || createdRequestedPlan === 'free') return;
      showError('');
      btnStartCheckout.disabled = true;
      const origLabel = btnStartCheckout.textContent;
      btnStartCheckout.textContent = 'Redirecting to Paystack...';
      try {
        const cfg = window.BRAINSWEEP_CONFIG || {};
        const apiBase = typeof cfg.apiBase === 'string' ? cfg.apiBase.replace(/\/$/, '') : '';
        const resp = await fetch(`${apiBase}/api/billing/checkout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pubKey: createdPubKey,
            plan: createdRequestedPlan,
            interval: 'monthly',
          }),
        });
        const data = await resp.json();
        if (!resp.ok || !data.authorizationUrl) {
          if (data && data.error === 'paystack_not_configured') {
            showError(
              'Online Paystack checkout is activating soon. Your Free key is active now — email madebykubo@gmail.com to activate Pro or Business.'
            );
          } else {
            showError('Could not initialize Paystack checkout right now. Your Free key remains active.');
          }
          return;
        }
        window.location.href = data.authorizationUrl;
      } catch {
        showError('Network error starting Paystack checkout.');
      } finally {
        btnStartCheckout.disabled = false;
        btnStartCheckout.textContent = origLabel;
      }
    });
  }
})();
