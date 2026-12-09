(() => {
  const form = document.getElementById('signupForm');
  const errBox = document.getElementById('signupError');
  const resultSection = document.getElementById('signupResult');
  const outPubKey = document.getElementById('outPubKey');
  const outDashToken = document.getElementById('outDashToken');
  const outWidgetSnippet = document.getElementById('outWidgetSnippet');
  const outUpgradeNote = document.getElementById('outUpgradeNote');
  const btn = document.getElementById('btnCreatePublisher');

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
      outPubKey.textContent = data.pubKey;
      outDashToken.textContent = data.dashboardToken || '';
      outWidgetSnippet.textContent = `<script async src="${origin}/widget.js" data-pub="${data.pubKey}" data-mode="inline"></script>`;

      if (data.requestedPlan && data.requestedPlan !== 'free') {
        outUpgradeNote.textContent = `Your Free key is live now. Paystack checkout for ${data.requestedPlan.toUpperCase()} will activate once plan pricing is finalized.`;
        outUpgradeNote.hidden = false;
      } else {
        outUpgradeNote.hidden = true;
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
})();
