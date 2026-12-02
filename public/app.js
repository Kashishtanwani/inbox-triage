'use strict';

const TYPE_ORDER = ['complaints', 'payments', 'receipts'];

const TYPE_META = {
  complaints: { label: 'Complaints', color: '#ff6c4c' },
  payments: { label: 'Payments', color: '#8b6cf6' },
  receipts: { label: 'Receipts', color: '#34d399' }
};

const SUB_CATEGORIES = {
  complaints: [
    'Delivery & shipping',
    'Damaged item',
    'Wrong item',
    'Billing & charges',
    'Refunds & returns',
    'Account access',
    'Staff & service',
    'Product quality',
    'Cancellation',
    'Other query'
  ],
  payments: [
    'Payment failed',
    'Payment pending',
    'Duplicate charge',
    'Chargeback',
    'Refund status',
    'Payment confirmation',
    'Other payment'
  ],
  receipts: [
    'GST invoice',
    'Invoice correction',
    'Payment receipt',
    'Refund receipt',
    'Duplicate receipt',
    'Other receipt'
  ]
};

const store = {
  emails: [],
  stats: null,
  simulation: { running: true, speed: 1 },
  search: '',
  reviewOnly: false,
  categoryFilter: null,
  selectedId: null,
  connected: false,
  lastEmailId: null
};

const els = { counts: {}, destBodies: {}, destHeads: {}, destinations: {} };
let stateLoaded = false;
let openedOnce = false;
let searchTimer = null;
let toastTimer = null;
let flowRaf = null;
let flowObserver = null;

document.addEventListener('DOMContentLoaded', init);

function init() {
  cacheElements();
  bindEvents();
  loadState().finally(connectStream);
  window.setInterval(updateRelativeTimes, 30000);
  window.addEventListener('resize', scheduleFlowDraw);

  if ('ResizeObserver' in window && els.flowCanvas) {
    flowObserver = new ResizeObserver(() => scheduleFlowDraw());
    flowObserver.observe(els.flowCanvas);
  }

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(scheduleFlowDraw).catch(() => {});
  }
}

function cacheElements() {
  const ids = [
    'streamStatus', 'streamLabel', 'searchInput', 'notifyBtn', 'notifyDot', 'settingsBtn',
    'statTotal', 'statHigh', 'statReview', 'statConfidence',
    'toggleBtn', 'toggleLabel', 'burstBtn', 'resetBtn',
    'lastRoute', 'flowCanvas', 'flowLines', 'flowLayer', 'flowSource', 'sourceCount',
    'sourceStream', 'sourceOutlet', 'flowHub', 'hubRate',
    'countComplaints', 'countPayments', 'countReceipts',
    'destComplaints', 'destPayments', 'destReceipts',
    'headComplaints', 'headPayments', 'headReceipts',
    'resultCount', 'filterChip', 'filterLabel', 'clearFilter', 'reviewOnly', 'requestList',
    'backdrop', 'drawer', 'drawerType', 'drawerSubject', 'drawerAvatar',
    'drawerName', 'drawerEmail', 'drawerTime', 'drawerConfidence', 'drawerBar',
    'drawerBody', 'drawerGrid', 'closeDrawer', 'toast'
  ];

  for (const id of ids) els[id] = document.getElementById(id);

  for (const type of TYPE_ORDER) {
    const title = type.charAt(0).toUpperCase() + type.slice(1);
    els.counts[type] = document.getElementById('count' + title);
    els.destBodies[type] = document.getElementById('dest' + title);
    els.destHeads[type] = document.getElementById('head' + title);
    els.destinations[type] = document.querySelector(`.destination[data-type="${type}"]`);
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
    showToast('Injecting 5 sample requests into the stream…', 'success');
  });

  els.resetBtn.addEventListener('click', async () => {
    clearFilters();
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

  els.clearFilter.addEventListener('click', () => {
    store.categoryFilter = null;
    renderAll();
  });

  els.filterChip.addEventListener('click', () => {
    store.categoryFilter = null;
    renderAll();
  });

  els.sourceStream.addEventListener('click', handleEmailClick);
  els.sourceStream.addEventListener('keydown', handleEmailKeydown);
  els.requestList.addEventListener('click', handleEmailClick);
  els.requestList.addEventListener('keydown', handleEmailKeydown);
  els.flowCanvas.addEventListener('click', handleSubcatClick);

  els.closeDrawer.addEventListener('click', closeDrawer);
  els.backdrop.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeDrawer();
  });

  document.querySelectorAll('.topnav__item').forEach((item) => {
    item.addEventListener('click', () => {
      if (item.classList.contains('is-active')) return;
      showToast(`${item.dataset.nav} is coming in the next part.`, 'success');
    });
  });

  if (els.notifyBtn) {
    els.notifyBtn.addEventListener('click', () => {
      const stats = effectiveStats();
      if (stats.highSeverity > 0) {
        showToast(`${stats.highSeverity} high-priority requests need attention.`, 'alert');
      } else {
        showToast('All caught up — no alerts right now.', 'success');
      }
    });
  }

  if (els.settingsBtn) {
    els.settingsBtn.addEventListener('click', () => {
      showToast('Workspace settings are coming next.', 'success');
    });
  }
}

function handleEmailClick(event) {
  const node = event.target.closest('[data-id]');
  if (!node) return;
  const email = store.emails.find((item) => item.id === node.dataset.id);
  if (email) openDrawer(email);
}

function handleEmailKeydown(event) {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const node = event.target.closest('[data-id]');
  if (!node) return;
  event.preventDefault();
  const email = store.emails.find((item) => item.id === node.dataset.id);
  if (email) openDrawer(email);
}

function handleSubcatClick(event) {
  const button = event.target.closest('.subcat');
  if (!button) return;
  const category = button.dataset.category;
  store.categoryFilter = store.categoryFilter === category ? null : category;
  renderAll();
}

async function loadState() {
  try {
    const response = await fetch('/api/state', { cache: 'no-store' });
    if (!response.ok) throw new Error('state request failed');
    applySnapshot(await response.json());
  } catch (error) {
    setStreamState('offline', 'Server offline');
    setLastRouteText('Could not reach the server. Start it with cargo run, then reload.');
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

  if (store.emails.length > 0) setLastRoute(store.emails[0], false);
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
  store.lastEmailId = email.id;

  if (!store.emails.some((item) => item.id === email.id)) {
    store.emails.unshift(email);
    if (store.emails.length > 300) store.emails.length = 300;
  }

  updateStats();
  setLastRoute(email, true);
  renderAll();

  const newId = email.id;
  window.setTimeout(() => {
    if (store.lastEmailId === newId) store.lastEmailId = null;
  }, 1700);

  if (email.severity === 'high') {
    showToast(`High priority · ${email.categoryLabel} from ${email.from.name}`, 'alert');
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
  setStatValue(els.statHigh, stats.highSeverity);
  setStatValue(els.statReview, stats.needsReview);
  setStatValue(els.statConfidence, `${stats.avgConfidence}%`);

  if (els.hubRate) {
    els.hubRate.textContent = stats.total ? `${stats.avgConfidence}% match` : 'Rules ready';
  }

  if (els.notifyDot) {
    els.notifyDot.style.display = stats.highSeverity > 0 ? 'block' : 'none';
  }
}

function setStatValue(node, value) {
  if (!node) return;
  const next = String(value ?? 0);
  if (node.textContent === next) return;
  node.textContent = next;
  node.classList.remove('bump');
  void node.offsetWidth;
  node.classList.add('bump');
}

function setLastRoute(email, flash) {
  if (!email || !els.lastRoute) return;
  const sender = (email.from && email.from.name) || 'Unknown sender';
  els.lastRoute.innerHTML =
    '<span class="pulse pulse--sm"></span> ' +
    `${escapeHtml(email.typeLabel)} routed to ${escapeHtml(email.categoryLabel)} · ${escapeHtml(sender)}`;

  if (flash) {
    els.lastRoute.classList.remove('bump');
    void els.lastRoute.offsetWidth;
    els.lastRoute.classList.add('bump');
  }
}

function setLastRouteText(text) {
  if (!els.lastRoute) return;
  els.lastRoute.textContent = text;
}

function updateSimUI() {
  const running = Boolean(store.simulation.running);
  els.toggleLabel.textContent = running ? 'Pause' : 'Resume';
  els.toggleBtn.classList.toggle('is-paused', !running);

  document.querySelectorAll('.speed__btn').forEach((btn) => {
    btn.classList.toggle('is-active', Number(btn.dataset.speed) === Number(store.simulation.speed));
  });

  if (store.connected) {
    setStreamState(running ? 'live' : 'paused', running ? 'Live' : 'Paused');
  }
}

function setStreamState(state, label) {
  if (!els.streamStatus) return;
  els.streamStatus.dataset.state = state;
  if (els.streamLabel) els.streamLabel.textContent = label;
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

/* ---------- Rendering ---------- */

function renderAll() {
  const visible = store.emails.filter(matchesFilters);
  renderSource(visible);
  renderDestinations(visible);
  renderRequests(visible);
  renderFilterChip();
  scheduleFlowDraw();
}

function matchesFilters(email) {
  if (store.reviewOnly && !email.review) return false;
  if (store.categoryFilter && email.categoryLabel !== store.categoryFilter) return false;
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

function renderSource(visible) {
  if (!els.sourceStream) return;
  const items = visible.slice(0, 9);
  els.sourceCount.textContent = String(visible.length);

  if (items.length === 0) {
    els.sourceStream.innerHTML = '<div class="source-empty">Waiting for matching requests…</div>';
    return;
  }

  els.sourceStream.innerHTML = items.map(sourceCardMarkup).join('');
}

function sourceCardMarkup(email) {
  const name = (email.from && email.from.name) || 'Unknown sender';
  const hue = hueFor(name);
  const initials = initialsFor(name);
  const isNew = email.id === store.lastEmailId ? ' is-new' : '';
  const time = relativeTime(email.receivedAt);

  return (
    `<button class="source-card${isNew}" type="button" data-id="${escapeHtml(email.id)}" data-type="${escapeHtml(email.type)}">` +
    `<span class="avatar" style="background:${avatarGradient(hue)}">${escapeHtml(initials)}</span>` +
    '<span class="source-card__body">' +
    `<strong>${escapeHtml(email.subject)}</strong>` +
    `<span>${escapeHtml(name)} · ${escapeHtml(email.categoryLabel)}</span>` +
    '</span>' +
    '<span class="source-card__meta">' +
    `<time class="js-time" data-time="${escapeHtml(email.receivedAt)}">${escapeHtml(time)}</time>` +
    '<span class="source-card__dot"></span>' +
    '</span>' +
    '</button>'
  );
}

function renderDestinations(visible) {
  for (const type of TYPE_ORDER) {
    const items = visible.filter((email) => email.type === type);
    const counts = new Map();

    for (const email of items) {
      const label = email.categoryLabel || 'Other';
      counts.set(label, (counts.get(label) || 0) + 1);
    }

    const labels = getSubcategories(type, counts);
    const max = Math.max(1, ...labels.map((label) => counts.get(label) || 0));
    const total = items.length;

    if (els.counts[type]) els.counts[type].textContent = String(total);
    if (!els.destBodies[type]) continue;

    els.destBodies[type].innerHTML = labels
      .map((label) => {
        const count = counts.get(label) || 0;
        const width = count > 0 ? Math.max(6, Math.round((count / max) * 100)) : 0;
        const active = store.categoryFilter === label ? ' is-active' : '';
        const empty = count === 0 ? ' is-empty' : '';
        const isNew =
          store.lastEmailId &&
          items.some((email) => email.id === store.lastEmailId && email.categoryLabel === label)
            ? ' is-new'
            : '';

        return (
          `<button class="subcat${active}${empty}${isNew}" type="button" data-type="${escapeHtml(type)}" data-category="${escapeHtml(label)}" style="--w:${width}%">` +
          '<span class="subcat__dot"></span>' +
          `<span class="subcat__label">${escapeHtml(label)}</span>` +
          `<span class="subcat__count">${count}</span>` +
          '<span class="subcat__bar"><span></span></span>' +
          '</button>'
        );
      })
      .join('');
  }
}

function getSubcategories(type, counts) {
  const known = SUB_CATEGORIES[type] || [];
  const extra = Array.from(counts.keys())
    .filter((label) => !known.includes(label))
    .sort((a, b) => a.localeCompare(b));
  return [...known, ...extra];
}

function renderRequests(visible) {
  if (!els.requestList) return;
  const items = visible.slice(0, 14);

  if (visible.length === 0) {
    els.resultCount.textContent = 'No requests match this view';
    els.requestList.innerHTML =
      '<div class="request-empty">Nothing here yet. Clear the filters or wait for the next request.</div>';
    return;
  }

  els.resultCount.textContent =
    `${visible.length} request${visible.length === 1 ? '' : 's'} · showing latest ${items.length}`;
  els.requestList.innerHTML = items.map(requestRowMarkup).join('');
}

function requestRowMarkup(email) {
  const name = (email.from && email.from.name) || 'Unknown sender';
  const senderEmail = (email.from && email.from.email) || '';
  const hue = hueFor(name);
  const initials = initialsFor(name);
  const amount = (email.context && email.context.amountText) || '—';
  const isNew = email.id === store.lastEmailId ? ' is-new' : '';
  const time = relativeTime(email.receivedAt);
  const confidence = email.review ? 'Review' : `${email.confidencePct}%`;

  return (
    `<button class="request-row${isNew}" type="button" data-id="${escapeHtml(email.id)}" data-type="${escapeHtml(email.type)}">` +
    '<span class="request-row__sender">' +
    `<span class="avatar" style="background:${avatarGradient(hue)}">${escapeHtml(initials)}</span>` +
    `<span><strong>${escapeHtml(name)}</strong><small>${escapeHtml(senderEmail)}</small></span>` +
    '</span>' +
    '<span class="request-row__main">' +
    `<strong>${escapeHtml(email.subject)}</strong>` +
    `<span>${escapeHtml(email.summary || '')}</span>` +
    '</span>' +
    '<span class="request-row__route">' +
    `<span class="type-pill type-pill--${escapeHtml(email.type)}">${escapeHtml(email.typeLabel)}</span>` +
    `<span class="route-label">${escapeHtml(email.categoryLabel)}</span>` +
    '</span>' +
    `<span class="request-row__value">${escapeHtml(amount)}</span>` +
    `<span class="request-row__time js-time" data-time="${escapeHtml(email.receivedAt)}">${escapeHtml(time)}</span>` +
    '<span class="request-row__conf">' +
    `<span class="conf-pill${email.review ? ' is-review' : ''}">${escapeHtml(confidence)}</span>` +
    '</span>' +
    '</button>'
  );
}

function renderFilterChip() {
  if (!els.filterChip) return;
  if (store.categoryFilter) {
    els.filterChip.hidden = false;
    els.filterLabel.textContent = store.categoryFilter;
  } else {
    els.filterChip.hidden = true;
  }
}

/* ---------- Flow lines ---------- */

function scheduleFlowDraw() {
  if (flowRaf) window.cancelAnimationFrame(flowRaf);
  flowRaf = window.requestAnimationFrame(drawFlowLines);
}

function drawFlowLines() {
  flowRaf = null;
  if (!els.flowCanvas || !els.flowLines || !els.flowLayer) return;

  const canvas = els.flowCanvas;
  const svg = els.flowLines;
  if (window.getComputedStyle(svg).display === 'none') {
    els.flowLayer.innerHTML = '';
    return;
  }

  const canvasRect = canvas.getBoundingClientRect();
  if (canvasRect.width < 20 || canvasRect.height < 20) return;

  const width = canvasRect.width;
  const height = canvasRect.height;
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);

  const relative = (node) => {
    const rect = node.getBoundingClientRect();
    return {
      left: rect.left - canvasRect.left,
      right: rect.right - canvasRect.left,
      top: rect.top - canvasRect.top,
      bottom: rect.bottom - canvasRect.top,
      width: rect.width,
      height: rect.height,
      cx: rect.left - canvasRect.left + rect.width / 2,
      cy: rect.top - canvasRect.top + rect.height / 2
    };
  };

  if (!els.flowSource || !els.flowHub) return;

  const source = relative(els.flowSource);
  const hub = relative(els.flowHub);
  const parts = [];

  let destinationTop = Infinity;
  for (const type of TYPE_ORDER) {
    if (els.destHeads[type]) {
      destinationTop = Math.min(destinationTop, relative(els.destHeads[type]).top);
    }
  }

  const sx = source.right - 2;
  const sy = source.cy;
  const hx = hub.left + 4;
  const riserX = source.right + 18;
  const mainRail = Math.min(hub.cy + 24, destinationTop - 18);
  const railY = Math.min(hub.cy + 24, destinationTop - 18);

  parts.push(
    `<path class="flow-path flow-path--main" d="M ${sx} ${sy} C ${sx + 18} ${sy}, ${riserX} ${sy - 30}, ${riserX} ${sy - 60} L ${riserX} ${mainRail} L ${hx} ${mainRail}" />`
  );

  const hubBottomX = hub.cx;
  const hubBottomY = hub.bottom;

  for (const type of TYPE_ORDER) {
    const destination = els.destinations[type];
    const head = els.destHeads[type];
    const body = els.destBodies[type];
    if (!destination || !head || !body) continue;

    const dest = relative(destination);
    const headRect = relative(head);
    const rows = Array.from(body.querySelectorAll('.subcat'));
    if (rows.length === 0) continue;

    const trunkX = dest.left - 13;
    const headerY = headRect.cy;
    const lastRow = relative(rows[rows.length - 1]);
    const lastY = lastRow.cy;

    parts.push(
      `<path class="flow-path flow-path--${type}" d="M ${hubBottomX} ${hubBottomY} C ${hubBottomX} ${railY}, ${trunkX} ${railY}, ${trunkX} ${railY + 4} L ${trunkX} ${lastY}" />`
    );

    for (const row of rows) {
      const rowRect = relative(row);
      const empty = row.classList.contains('is-empty');
      const rowX = rowRect.left;
      const rowY = rowRect.cy;

      parts.push(
        `<path class="flow-branch flow-branch--${type}${empty ? ' is-empty' : ''}" d="M ${trunkX} ${rowY} C ${trunkX + 7} ${rowY}, ${rowX - 7} ${rowY}, ${rowX} ${rowY}" />`
      );
      parts.push(
        `<circle class="flow-node flow-node--${type}${empty ? ' is-empty' : ''}" cx="${rowX}" cy="${rowY}" r="2" />`
      );
    }

    if (headerY < railY) {
      parts.push(
        `<path class="flow-branch flow-branch--${type}" d="M ${trunkX} ${headerY} L ${trunkX} ${railY}" />`
      );
    }
  }

  els.flowLayer.innerHTML = parts.join('');
}

/* ---------- Drawer ---------- */

function openDrawer(email) {
  store.selectedId = email.id;

  els.drawerType.textContent = email.typeLabel;
  els.drawerType.className = 'drawer__type';
  els.drawerType.dataset.type = email.type;

  els.drawerSubject.textContent = email.subject;

  const name = (email.from && email.from.name) || 'Unknown sender';
  const hue = hueFor(name);
  els.drawerAvatar.textContent = initialsFor(name);
  els.drawerAvatar.style.background = avatarGradient(hue);
  els.drawerName.textContent = name;
  els.drawerEmail.textContent = (email.from && email.from.email) || '';

  const received = new Date(email.receivedAt);
  els.drawerTime.textContent = Number.isNaN(received.getTime()) ? '' : received.toLocaleString();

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

/* ---------- Helpers ---------- */

function clearFilters() {
  store.search = '';
  store.reviewOnly = false;
  store.categoryFilter = null;
  if (els.searchInput) els.searchInput.value = '';
  if (els.reviewOnly) els.reviewOnly.checked = false;
}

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
  document.querySelectorAll('.js-time[data-time]').forEach((node) => {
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
  return `linear-gradient(135deg, hsl(${hue} 85% 82%), hsl(${(hue + 32) % 360} 78% 70%))`;
}

function initialsFor(name) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part.charAt(0))
      .join('')
      .toUpperCase() || '?'
  );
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
