'use strict';

const TYPE_ORDER = ['complaints', 'payments', 'receipts'];
const TYPE_COLORS = {
  complaints: '#ff7a6b',
  payments: '#5b8cff',
  receipts: '#34d8a6'
};
const AOV_ROWS = [
  ['aov-1', 'Under ₹500'],
  ['aov-2', '₹500–2,000'],
  ['aov-3', '₹2,000–5,000'],
  ['aov-4', '₹5,000–10,000'],
  ['aov-5', '₹10,000+']
];

const store = {
  emails: [],
  stats: null,
  simulation: { running: true, speed: 1 },
  search: '',
  reviewOnly: false,
  selectedId: null,
  connected: false
};

const els = { counts: {}, bodies: {} };
let stateLoaded = false;
let openedOnce = false;
let searchTimer = null;
let toastTimer = null;

document.addEventListener('DOMContentLoaded', init);

function init() {
  cacheElements();
  bindEvents();
  loadState().finally(connectStream);
  window.setInterval(updateRelativeTimes, 30000);
}

function cacheElements() {
  const ids = [
    'streamStatus', 'streamLabel', 'toggleBtn', 'toggleLabel', 'burstBtn', 'resetBtn',
    'statTotal', 'statTotalSub', 'statComplaints', 'statComplaintsSub',
    'statPayments', 'statPaymentsSub', 'statReceipts', 'statReceiptsSub',
    'deltaComplaints', 'deltaPayments', 'deltaReceipts',
    'usageValue', 'usageBar', 'donut', 'donutCenter', 'donutLegend', 'donutPill',
    'aovBars', 'driverBars', 'sparkTotal', 'sparkComplaints', 'sparkPayments', 'sparkReceipts',
    'notifyBtn', 'notifyDot', 'settingsBtn', 'workspaceBtn',
    'ticker', 'tickerText', 'tickerTime', 'searchInput', 'reviewOnly', 'board',
    'backdrop', 'drawer', 'drawerType', 'drawerSubject', 'drawerAvatar',
    'drawerName', 'drawerEmail', 'drawerTime', 'drawerConfidence', 'drawerBar',
    'drawerBody', 'drawerGrid', 'closeDrawer', 'toast'
  ];
  for (const id of ids) els[id] = document.getElementById(id);

  for (const type of TYPE_ORDER) {
    const title = type.charAt(0).toUpperCase() + type.slice(1);
    els.counts[type] = document.getElementById('count' + title);
    els.bodies[type] = document.getElementById('body' + title);
  }
}

function bindEvents() {
  els.toggleBtn.addEventListener('click', async () => {
    await postControl({ action: store.simulation.running ? 'pause' : 'resume' });
  });

  document.querySelectorAll('.speed__btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      postControl({ action: 'speed', speed: Number(btn.dataset.speed) });
    });
  });

  els.burstBtn.addEventListener('click', async () => {
    await postControl({ action: 'burst' });
    showToast('Injecting 5 sample emails into the stream…', 'success');
  });

  els.resetBtn.addEventListener('click', async () => {
    closeDrawer();
    await postControl({ action: 'reset' });
  });

  els.searchInput.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      store.search = els.searchInput.value.trim().toLowerCase();
      renderAll();
    }, 70);
  });

  els.reviewOnly.addEventListener('change', () => {
    store.reviewOnly = els.reviewOnly.checked;
    renderAll();
  });

  els.board.addEventListener('click', (event) => {
    const card = event.target.closest('.card');
    if (!card) return;
    const email = store.emails.find((item) => item.id === card.dataset.id);
    if (email) openDrawer(email);
  });

  els.board.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const card = event.target.closest('.card');
    if (!card) return;
    event.preventDefault();
    const email = store.emails.find((item) => item.id === card.dataset.id);
    if (email) openDrawer(email);
  });

  els.closeDrawer.addEventListener('click', closeDrawer);
  els.backdrop.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeDrawer();
  });

  document.querySelectorAll('.nav__item').forEach((item) => {
    item.addEventListener('click', () => {
      if (item.classList.contains('is-active')) return;
      showToast(`${item.dataset.nav} is coming in the next part.`, 'success');
    });
  });

  if (els.notifyBtn) {
    els.notifyBtn.addEventListener('click', () => {
      const stats = effectiveStats();
      if (stats.highSeverity > 0) {
        showToast(`${stats.highSeverity} high-severity emails need attention.`, 'alert');
      } else {
        showToast('All caught up — no alerts right now.', 'success');
      }
    });
  }

  if (els.workspaceBtn) {
    els.workspaceBtn.addEventListener('click', () => {
      showToast('Workspace switcher is coming next.', 'success');
    });
  }

  if (els.settingsBtn) {
    els.settingsBtn.addEventListener('click', () => {
      showToast('Workspace settings are coming next.', 'success');
    });
  }
}

async function loadState() {
  try {
    const response = await fetch('/api/state', { cache: 'no-store' });
    if (!response.ok) throw new Error('state request failed');
    applySnapshot(await response.json());
  } catch (error) {
    setStreamState('offline', 'Server offline');
    els.tickerText.textContent = 'Could not reach the server. Start it with cargo run, then reload.';
  }
}

async function refreshState() {
  try {
    const response = await fetch('/api/state', { cache: 'no-store' });
    if (!response.ok) throw new Error('state request failed');
    applySnapshot(await response.json());
  } catch (error) {
    setStreamState('offline', 'Server offline');
  }
}

function applySnapshot(snapshot) {
  if (!snapshot) return;
  store.emails = Array.isArray(snapshot.emails) ? snapshot.emails : [];
  store.stats = snapshot.stats || null;
  store.simulation = snapshot.simulation || store.simulation;
  stateLoaded = true;

  renderAll();
  updateStats();
  updateSimUI();

  if (store.emails.length > 0) setTicker(store.emails[0], false);
}

function connectStream() {
  const source = new EventSource('/api/events');

  source.addEventListener('open', () => {
    store.connected = true;
    if (openedOnce || !stateLoaded) refreshState();
    openedOnce = true;
    updateSimUI();
  });

  source.addEventListener('error', () => {
    store.connected = false;
    setStreamState('offline', 'Reconnecting…');
  });

  source.addEventListener('email:new', (event) => {
    try {
      const payload = JSON.parse(event.data);
      if (payload && payload.email) handleIncoming(payload);
    } catch (error) {
      /* ignore malformed event */
    }
  });

  source.addEventListener('simulation', (event) => {
    try {
      store.simulation = JSON.parse(event.data);
    } catch (error) {
      /* ignore malformed event */
    }
    updateSimUI();
  });

  source.addEventListener('reset', (event) => {
    try {
      applySnapshot(JSON.parse(event.data));
    } catch (error) {
      /* ignore malformed event */
    }
    closeDrawer();
    showToast('Simulation reset — a fresh inbox has been seeded.', 'success');
  });
}

function handleIncoming(payload) {
  const email = payload.email;
  store.stats = payload.stats || store.stats;

  if (!store.emails.some((item) => item.id === email.id)) {
    store.emails.unshift(email);
    if (store.emails.length > 300) store.emails.length = 300;
  }

  updateStats();
  setTicker(email, true);

  if (store.search || store.reviewOnly) {
    renderAll();
  } else {
    addCardIncremental(email);
  }

  if (email.severity === 'high') {
    showToast(`High severity · ${email.categoryLabel} from ${email.from.name}`, 'alert');
  }
}

/* ---------- Stats ---------- */

function effectiveStats() {
  if (store.stats) return store.stats;
  return computeLocalStats();
}

function computeLocalStats() {
  const stats = {
    total: store.emails.length,
    complaints: 0,
    payments: 0,
    receipts: 0,
    highSeverity: 0,
    refunds: 0,
    needsReview: 0,
    avgConfidence: 0,
    byType: { complaints: 0, payments: 0, receipts: 0 }
  };
  let confidence = 0;

  for (const email of store.emails) {
    if (stats.byType[email.type] !== undefined) stats.byType[email.type] += 1;
    if (email.severity === 'high') stats.highSeverity += 1;
    if (email.refundStatus !== 'none' && email.refundStatus !== 'n/a') stats.refunds += 1;
    if (email.review) stats.needsReview += 1;
    confidence += Number(email.confidence) || 0;
  }

  stats.complaints = stats.byType.complaints;
  stats.payments = stats.byType.payments;
  stats.receipts = stats.byType.receipts;
  if (stats.total > 0) stats.avgConfidence = Math.round((confidence / stats.total) * 100);
  return stats;
}

function updateStats() {
  const stats = effectiveStats();

  setStatValue(els.statTotal, stats.total);
  setStatValue(els.statComplaints, stats.complaints);
  setStatValue(els.statPayments, stats.payments);
  setStatValue(els.statReceipts, stats.receipts);

  els.statTotalSub.textContent = `${stats.needsReview} need review`;
  els.statComplaintsSub.textContent = 'Grouped by issue';
  els.statPaymentsSub.textContent = 'Grouped by AOV';
  els.statReceiptsSub.textContent = 'Invoices & refund docs';

  if (els.deltaComplaints) els.deltaComplaints.textContent = `${stats.highSeverity} high`;
  if (els.deltaPayments) els.deltaPayments.textContent = `${stats.refunds} refunds`;
  if (els.deltaReceipts) els.deltaReceipts.textContent = `${stats.avgConfidence}% match`;

  if (els.usageValue) els.usageValue.textContent = String(stats.total);
  if (els.usageBar) els.usageBar.style.width = `${Math.min(100, (stats.total / 300) * 100)}%`;
  if (els.notifyDot) els.notifyDot.style.display = stats.highSeverity > 0 ? '' : 'none';

  els.counts.complaints.textContent = String(stats.complaints);
  els.counts.payments.textContent = String(stats.payments);
  els.counts.receipts.textContent = String(stats.receipts);

  updateAnalytics(stats);
}

function setStatValue(node, value) {
  const next = String(value ?? 0);
  if (node.textContent === next) return;
  node.textContent = next;
  node.classList.remove('bump');
  void node.offsetWidth;
  node.classList.add('bump');
}

function updateColumnCounts() {
  for (const type of TYPE_ORDER) {
    const count = store.emails.reduce((total, email) => total + (email.type === type ? 1 : 0), 0);
    els.counts[type].textContent = String(count);
  }
}

/* ---------- Analytics ---------- */

function updateAnalytics(stats) {
  updateDonut(stats);
  updateAovBars();
  updateDriverBars();
  updateSparklines();
}

function updateDonut(stats) {
  const total = stats.total || 0;
  const parts = [
    ['complaints', stats.complaints || 0, TYPE_COLORS.complaints],
    ['payments', stats.payments || 0, TYPE_COLORS.payments],
    ['receipts', stats.receipts || 0, TYPE_COLORS.receipts]
  ];

  if (els.donutCenter) els.donutCenter.textContent = String(total);
  if (els.donutPill) els.donutPill.textContent = total ? `${total} live` : 'Live';

  const stops = [];
  let cursor = 0;
  for (const [, count, color] of parts) {
    const pct = total ? (count / total) * 100 : 0;
    if (pct <= 0) continue;
    stops.push(`${color} ${cursor.toFixed(2)}% ${(cursor + pct).toFixed(2)}%`);
    cursor += pct;
  }

  if (els.donut) {
    els.donut.style.background = stops.length
      ? `conic-gradient(from -90deg, ${stops.join(', ')})`
      : 'conic-gradient(rgba(148, 163, 184, 0.18) 0% 100%)';
  }

  if (els.donutLegend) {
    els.donutLegend.innerHTML = parts
      .map(([key, count, color]) => {
        const pct = total ? Math.round((count / total) * 100) : 0;
        const label = key.charAt(0).toUpperCase() + key.slice(1);
        return (
          `<div class="legend__row">` +
          `<span class="legend__dot" style="background:${color}"></span>` +
          `<span>${label}</span>` +
          `<strong>${count}</strong>` +
          `<small>${pct}%</small>` +
          `</div>`
        );
      })
      .join('');
  }
}

function updateAovBars() {
  if (!els.aovBars) return;
  const relevant = store.emails.filter(
    (email) => email.type === 'payments' || email.type === 'receipts'
  );
  const counts = AOV_ROWS.map(([key]) => relevant.filter((email) => email.aovBucket === key).length);
  const max = Math.max(1, ...counts);

  els.aovBars.innerHTML = AOV_ROWS.map(([, label], index) => {
    const pct = Math.round((counts[index] / max) * 100);
    return (
      `<div class="bar-row">` +
      `<span class="bar-row__label">${escapeHtml(label)}</span>` +
      `<div class="bar-row__track"><span style="width:${pct}%"></span></div>` +
      `<span class="bar-row__value">${counts[index]}</span>` +
      `</div>`
    );
  }).join('');
}

function updateDriverBars() {
  if (!els.driverBars) return;
  const complaints = store.emails.filter((email) => email.type === 'complaints');
  const counts = new Map();

  for (const email of complaints) {
    const label = email.categoryLabel || 'Other';
    counts.set(label, (counts.get(label) || 0) + 1);
  }

  const top = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);

  if (top.length === 0) {
    els.driverBars.innerHTML = '<div class="bars__empty">No complaints yet</div>';
    return;
  }

  const max = Math.max(1, ...top.map(([, count]) => count));
  els.driverBars.innerHTML = top
    .map(([label, count]) => {
      const pct = Math.round((count / max) * 100);
      return (
        `<div class="bar-row">` +
        `<span class="bar-row__label">${escapeHtml(label)}</span>` +
        `<div class="bar-row__track"><span style="width:${pct}%"></span></div>` +
        `<span class="bar-row__value">${count}</span>` +
        `</div>`
      );
    })
    .join('');
}

function updateSparklines() {
  const series = {
    sparkTotal: sparklineFor(null),
    sparkComplaints: sparklineFor('complaints'),
    sparkPayments: sparklineFor('payments'),
    sparkReceipts: sparklineFor('receipts')
  };

  for (const [id, points] of Object.entries(series)) {
    const node = document.getElementById(id);
    if (node) node.setAttribute('points', points);
  }
}

function sparklineFor(type) {
  const buckets = new Array(12).fill(0);
  const now = Date.now();

  for (const email of store.emails) {
    if (type && email.type !== type) continue;
    const ageMinutes = (now - new Date(email.receivedAt).getTime()) / 60000;
    if (!Number.isFinite(ageMinutes) || ageMinutes < 0 || ageMinutes > 60) continue;
    const index = 11 - Math.floor(ageMinutes / 5);
    if (index >= 0 && index < 12) buckets[index] += 1;
  }

  const max = Math.max(1, ...buckets);
  return buckets
    .map((count, index) => {
      const x = (index / 11) * 100;
      const y = 27 - (count / max) * 22;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

/* ---------- Rendering ---------- */

function renderAll() {
  const visible = store.emails.filter(matchesFilters);

  for (const type of TYPE_ORDER) {
    const body = els.bodies[type];
    body.innerHTML = '';

    const items = visible.filter((email) => email.type === type);
    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = store.search || store.reviewOnly
        ? 'No matching emails in this lane.'
        : 'Waiting for incoming emails…';
      body.appendChild(empty);
      continue;
    }

    const groups = new Map();
    for (const email of items) {
      const key = email.groupKey;
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          label: email.groupLabel,
          order: Number(email.groupOrder) || 0,
          emails: []
        });
      }
      groups.get(key).emails.push(email);
    }

    const sorted = Array.from(groups.values()).sort(
      (a, b) => a.order - b.order || a.label.localeCompare(b.label)
    );

    for (const groupData of sorted) {
      const group = createGroup(groupData.key, groupData.label, groupData.order, groupData.emails.length);
      const cards = group.querySelector('.group__cards');
      for (const email of groupData.emails) cards.appendChild(createCard(email));
      body.appendChild(group);
    }
  }

  updateColumnCounts();
}

function matchesFilters(email) {
  if (store.reviewOnly && !email.review) return false;
  if (!store.search) return true;
  return searchIndex(email).includes(store.search);
}

function searchIndex(email) {
  if (!email.__searchIndex) {
    email.__searchIndex = [
      email.from && email.from.name,
      email.from && email.from.email,
      email.subject,
      email.body,
      email.typeLabel,
      email.categoryLabel,
      email.groupLabel,
      email.aovLabel,
      email.ltvLabel,
      email.refundLabel,
      email.paymentMethod,
      email.context && email.context.amountText,
      ...(email.tags || [])
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
  }
  return email.__searchIndex;
}

function createGroup(key, label, order, count) {
  const group = document.createElement('section');
  group.className = 'group';
  group.dataset.key = key;
  group.dataset.order = String(order);

  const head = document.createElement('div');
  head.className = 'group__head';
  head.innerHTML =
    '<span class="group__dot"></span>' +
    `<span class="group__label">${escapeHtml(label)}</span>` +
    '<span class="group__line"></span>' +
    `<span class="group__count">${count}</span>`;

  const cards = document.createElement('div');
  cards.className = 'group__cards';

  group.append(head, cards);
  return group;
}

function createCard(email) {
  const card = document.createElement('article');
  card.className = 'card';
  card.dataset.id = email.id;
  card.dataset.type = email.type;
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.setAttribute('aria-label', `${email.typeLabel}: ${email.subject}`);

  const hue = hueFor((email.from && email.from.name) || '');
  const initials = initialsFor((email.from && email.from.name) || '');
  const tags = (email.tags || []).map((tag) => tagMarkup(tag)).join('');

  card.innerHTML = `
    <div class="card__top">
      <span class="avatar" style="background:${avatarGradient(hue)}">${escapeHtml(initials)}</span>
      <div class="who">
        <strong>${escapeHtml((email.from && email.from.name) || 'Unknown sender')}</strong>
        <span>${escapeHtml((email.from && email.from.email) || '')}</span>
      </div>
      <div class="card__meta">
        <time class="card__time" data-time="${escapeHtml(email.receivedAt)}">${relativeTime(email.receivedAt)}</time>
        <span class="card__conf${email.review ? ' is-review' : ''}">${
          email.review ? 'Review' : `${email.confidencePct}%`
        }</span>
      </div>
    </div>
    <h3 class="card__subject">${escapeHtml(email.subject)}</h3>
    <p class="card__snippet">${escapeHtml(email.summary || '')}</p>
    <div class="card__tags">${tags}</div>
  `;

  return card;
}

function addCardIncremental(email) {
  const body = els.bodies[email.type];
  if (!body) return;

  const empty = body.querySelector('.empty');
  if (empty) empty.remove();

  let group = findGroup(body, email.groupKey);
  if (!group) {
    group = createGroup(email.groupKey, email.groupLabel, email.groupOrder, 0);
    insertGroup(body, group, email.groupOrder);
  }

  const cards = group.querySelector('.group__cards');
  const card = createCard(email);
  card.classList.add('is-new');
  cards.prepend(card);
  window.setTimeout(() => card.classList.remove('is-new'), 1300);

  updateGroupCount(group, email.type, email.groupKey);
  updateColumnCounts();
}

function findGroup(body, key) {
  return Array.from(body.querySelectorAll('.group')).find((group) => group.dataset.key === key) || null;
}

function insertGroup(body, group, order) {
  const groups = Array.from(body.querySelectorAll('.group'));
  const next = groups.find((item) => Number(item.dataset.order) > Number(order));
  if (next) body.insertBefore(group, next);
  else body.appendChild(group);
}

function updateGroupCount(group, type, key) {
  const count = store.emails.reduce(
    (total, email) => total + (email.type === type && email.groupKey === key ? 1 : 0),
    0
  );
  const node = group.querySelector('.group__count');
  if (node) node.textContent = String(count);
}

/* ---------- Ticker, stream state, controls ---------- */

function setTicker(email, flash) {
  if (!email) return;
  els.tickerText.textContent = `${email.typeLabel} sorted → ${email.categoryLabel} · ${email.from.name}`;

  const date = new Date(email.receivedAt);
  els.tickerTime.textContent = Number.isNaN(date.getTime())
    ? '--:--'
    : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  if (flash) {
    els.ticker.classList.remove('is-flash');
    void els.ticker.offsetWidth;
    els.ticker.classList.add('is-flash');
  }
}

function setStreamState(state, label) {
  els.streamStatus.dataset.state = state;
  els.streamLabel.textContent = label;
}

function updateSimUI() {
  const running = Boolean(store.simulation.running);
  els.toggleLabel.textContent = running ? 'Pause' : 'Resume';
  els.toggleBtn.classList.toggle('is-paused', !running);

  document.querySelectorAll('.speed__btn').forEach((btn) => {
    btn.classList.toggle('is-active', Number(btn.dataset.speed) === Number(store.simulation.speed));
  });

  if (store.connected) {
    setStreamState(running ? 'live' : 'paused', running ? 'Live stream' : 'Paused');
  }
}

async function postControl(payload) {
  try {
    const response = await fetch('/api/control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!response.ok) throw new Error('control request failed');
    const simulation = await response.json();
    store.simulation = simulation;
    updateSimUI();
    return simulation;
  } catch (error) {
    showToast('Could not reach the local server.', 'alert');
    return null;
  }
}

/* ---------- Drawer ---------- */

function openDrawer(email) {
  store.selectedId = email.id;

  els.drawerType.textContent = email.typeLabel;
  els.drawerType.dataset.type = email.type;
  els.drawerType.className = 'drawer__type';
  els.drawerType.dataset.type = email.type;

  els.drawerSubject.textContent = email.subject;

  const hue = hueFor((email.from && email.from.name) || '');
  els.drawerAvatar.textContent = initialsFor((email.from && email.from.name) || '');
  els.drawerAvatar.style.background = avatarGradient(hue);
  els.drawerName.textContent = (email.from && email.from.name) || 'Unknown sender';
  els.drawerEmail.textContent = (email.from && email.from.email) || '';

  const received = new Date(email.receivedAt);
  els.drawerTime.textContent = Number.isNaN(received.getTime())
    ? ''
    : received.toLocaleString();

  els.drawerConfidence.textContent = `${email.confidencePct}%`;
  els.drawerBar.style.width = `${email.confidencePct}%`;
  els.drawerBar.classList.toggle('is-review', Boolean(email.review));

  els.drawerBody.textContent = email.body || '';

  renderDrawerGrid(email);

  els.drawer.classList.add('is-open');
  els.backdrop.classList.add('is-open');
  els.drawer.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
}

function closeDrawer() {
  store.selectedId = null;
  els.drawer.classList.remove('is-open');
  els.backdrop.classList.remove('is-open');
  els.drawer.setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
}

function renderDrawerGrid(email) {
  const context = email.context || {};
  const customer = context.customer || {};
  const items = [
    ['Category', email.categoryLabel],
    ['Routing group', email.groupLabel],
    ['AOV bucket', email.aovLabel],
    ['Order value', context.amountText || '—'],
    ['Customer LTV', `${email.ltvLabel} · ${formatINR(customer.ltv || 0)}`],
    ['Refund', email.refundLabel],
    ['Payment status', titleCase(email.paymentStatus)],
    ['Payment method', email.paymentMethod || '—'],
    ['Severity', titleCase(email.severity)],
    ['Sentiment', titleCase(email.sentiment)],
    ['Order ID', context.orderId || '—'],
    ['Transaction ID', context.txnId || '—']
  ];

  els.drawerGrid.innerHTML = '';
  for (const [label, value] of items) {
    const item = document.createElement('div');
    item.className = 'drawer__item';

    const labelNode = document.createElement('span');
    labelNode.textContent = label;

    const valueNode = document.createElement('strong');
    valueNode.textContent = value || '—';

    item.append(labelNode, valueNode);
    els.drawerGrid.appendChild(item);
  }
}

/* ---------- Small helpers ---------- */

function relativeTime(iso) {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return '';
  const diff = Math.max(0, Date.now() - time);

  if (diff < 45000) return 'just now';
  if (diff < 60000) return `${Math.floor(diff / 1000)}s ago`;
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  return `${Math.floor(diff / 86400000)}d ago`;
}

function updateRelativeTimes() {
  document.querySelectorAll('.card__time[data-time]').forEach((node) => {
    node.textContent = relativeTime(node.dataset.time);
  });
}

function hueFor(name) {
  let hue = 0;
  for (let i = 0; i < name.length; i += 1) {
    hue = (hue * 31 + name.charCodeAt(i)) % 360;
  }
  return hue;
}

function avatarGradient(hue) {
  return `linear-gradient(135deg, hsl(${hue} 85% 78%), hsl(${(hue + 30) % 360} 75% 62%))`;
}

function initialsFor(name) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join('')
    .toUpperCase() || '?';
}

const INR = new Intl.NumberFormat('en-IN');

function formatINR(amount) {
  return `₹${INR.format(Number(amount) || 0)}`;
}

function titleCase(value) {
  if (!value) return '—';
  if (value === 'n/a') return 'Not applicable';
  return String(value)
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function tagMarkup(tag) {
  let className = 'tag';
  if (tag === 'High') className += ' tag--high';
  else if (tag === 'Medium') className += ' tag--medium';
  else if (tag === 'Low') className += ' tag--low';
  else if (/refund/i.test(tag)) className += ' tag--refund';
  else if (/review/i.test(tag)) className += ' tag--review';
  return `<span class="${className}">${escapeHtml(tag)}</span>`;
}

const ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ESCAPES[character]);
}

function showToast(text, kind) {
  els.toast.textContent = text;
  els.toast.dataset.kind = kind || 'info';
  els.toast.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    els.toast.classList.remove('is-visible');
  }, 3600);
}
