(() => {
  const TOKEN_SESSION_KEY = 'brainsweep_pub_dash_token';
  const tokenForm = document.getElementById('tokenForm');
  const inpToken = document.getElementById('inpToken');
  const authPanel = document.getElementById('authPanel');
  const dashboardContent = document.getElementById('dashboardContent');
  const pubMeta = document.getElementById('pubMeta');
  const errorBanner = document.getElementById('errorBanner');
  const inpFrom = document.getElementById('inpFrom');
  const inpTo = document.getElementById('inpTo');
  const btnRefresh = document.getElementById('btnRefresh');
  const btnExportCsv = document.getElementById('btnExportCsv');
  const btnSignOut = document.getElementById('btnSignOut');
  const chartsGrid = document.getElementById('chartsGrid');

  let currentToken = '';
  let lastData = null;

  function showError(msg) {
    if (!errorBanner) return;
    errorBanner.textContent = msg;
    errorBanner.hidden = !msg;
  }

  function setDefaultDates() {
    const today = new Date();
    const from = new Date(today.getTime() - 29 * 86400000);
    if (inpTo && !inpTo.value) inpTo.value = today.toISOString().slice(0, 10);
    if (inpFrom && !inpFrom.value) inpFrom.value = from.toISOString().slice(0, 10);
  }

  function renderSvgChart(title, points) {
    const card = document.createElement('div');
    card.className = 'chart-card';
    const heading = document.createElement('h2');
    heading.textContent = title;
    card.appendChild(heading);

    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'sparkline');
    svg.setAttribute('viewBox', '0 0 300 110');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', title);

    const maxVal = Math.max(1, ...points.map((p) => p.value));
    const stepX = points.length > 1 ? 280 / (points.length - 1) : 0;

    const coords = points.map((p, idx) => {
      const x = 10 + idx * stepX;
      const y = 95 - (p.value / maxVal) * 80;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    if (coords.length > 0) {
      const poly = document.createElementNS(ns, 'polyline');
      poly.setAttribute('fill', 'none');
      poly.setAttribute('stroke', '#fc6200');
      poly.setAttribute('stroke-width', '2.5');
      poly.setAttribute('points', coords.join(' '));
      svg.appendChild(poly);
    }

    const axis = document.createElementNS(ns, 'line');
    axis.setAttribute('x1', '10');
    axis.setAttribute('y1', '98');
    axis.setAttribute('x2', '290');
    axis.setAttribute('y2', '98');
    axis.setAttribute('stroke', '#6b4226');
    axis.setAttribute('stroke-width', '1');
    svg.appendChild(axis);

    card.appendChild(svg);
    return card;
  }

  function renderDashboard(data) {
    lastData = data;
    const pub = data.publisher || {};
    const totals = data.totals || {};
    const daily = Array.isArray(data.daily) ? data.daily : [];

    pubMeta.textContent = `${pub.name || 'Publisher'} · Plan: ${String(pub.plan || 'free').toUpperCase()}${
      pub.monthlyPlayLimit ? ` (${pub.monthlyPlayLimit.toLocaleString()} plays/mo)` : ' (Unlimited plays)'
    }`;

    const usageBanner = document.getElementById('usageWarningBanner');
    if (usageBanner) {
      const usage = data.usage;
      if (usage && usage.warningAt80 && usage.limit) {
        usageBanner.textContent = `Monthly usage notice: ${usage.monthPlays.toLocaleString()} of ${usage.limit.toLocaleString()} plays (${usage.percentUsed}%) used this month. Your widget will keep running without interruption — upgrade anytime at /get-started/.`;
        usageBanner.hidden = false;
      } else {
        usageBanner.hidden = true;
      }
    }

    document.getElementById('statEmbedLoads').textContent = String(totals.embedLoads || 0);
    document.getElementById('statRoundsStarted').textContent = String(totals.roundsStarted || 0);
    document.getElementById('statCompletionRate').textContent = `${totals.completionRate || 0}%`;
    document.getElementById('statRewardsClaimed').textContent = String(totals.rewardsClaimed || 0);
    document.getElementById('statCtaClicks').textContent = String(totals.ctaClicks || 0);

    chartsGrid.innerHTML = '';
    const metrics = [
      ['Embed Loads', 'embedLoads'],
      ['Rounds Started', 'roundsStarted'],
      ['Rounds Completed', 'roundsCompleted'],
      ['CTA Clicks', 'ctaClicks'],
    ];
    for (const [label, key] of metrics) {
      chartsGrid.appendChild(
        renderSvgChart(
          label,
          daily.map((d) => ({ day: d.day, value: Number(d[key]) || 0 }))
        )
      );
    }

    authPanel.hidden = true;
    dashboardContent.hidden = false;
    btnExportCsv.hidden = false;
    btnSignOut.hidden = false;
  }

  async function fetchSummary() {
    if (!currentToken) return;
    showError('');
    setDefaultDates();
    const cfg = window.BRAINSWEEP_CONFIG || {};
    const apiBase = typeof cfg.apiBase === 'string' ? cfg.apiBase.replace(/\/$/, '') : '';
    const url = `${apiBase}/api/dashboard/summary?from=${encodeURIComponent(inpFrom.value)}&to=${encodeURIComponent(inpTo.value)}`;

    try {
      const resp = await fetch(url, {
        headers: { Authorization: `Bearer ${currentToken}` },
      });
      if (!resp.ok) {
        showError(resp.status === 401 ? 'Invalid dashboard token.' : 'Could not load dashboard metrics.');
        return;
      }
      const data = await resp.json();
      try {
        sessionStorage.setItem(TOKEN_SESSION_KEY, currentToken);
      } catch {
        // ignore storage errors
      }
      renderDashboard(data);
    } catch {
      showError('Network error while loading dashboard.');
    }
  }

  if (tokenForm) {
    tokenForm.addEventListener('submit', (e) => {
      e.preventDefault();
      currentToken = (inpToken.value || '').trim();
      if (!currentToken) return;
      fetchSummary();
    });
  }

  if (btnRefresh) {
    btnRefresh.addEventListener('click', fetchSummary);
  }

  if (btnExportCsv) {
    btnExportCsv.addEventListener('click', () => {
      if (!lastData || !Array.isArray(lastData.daily)) return;
      const header = 'day,embedLoads,roundsStarted,roundsCompleted,rewardsClaimed,ctaClicks,uniquePlayers';
      const rows = lastData.daily.map((d) =>
        [d.day, d.embedLoads, d.roundsStarted, d.roundsCompleted, d.rewardsClaimed, d.ctaClicks, d.uniquePlayers].join(',')
      );
      const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `brainsweep-report-${inpFrom.value}-to-${inpTo.value}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    });
  }

  if (btnSignOut) {
    btnSignOut.addEventListener('click', () => {
      currentToken = '';
      try {
        sessionStorage.removeItem(TOKEN_SESSION_KEY);
      } catch {
        // ignore
      }
      authPanel.hidden = false;
      dashboardContent.hidden = true;
      btnExportCsv.hidden = true;
      btnSignOut.hidden = true;
      if (inpToken) inpToken.value = '';
    });
  }

  setDefaultDates();
  try {
    const saved = sessionStorage.getItem(TOKEN_SESSION_KEY);
    if (saved) {
      currentToken = saved;
      fetchSummary();
    }
  } catch {
    // ignore
  }
})();
