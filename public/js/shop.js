(function () {
  'use strict';
  const PIN_KEY = 'printeasePin';
  const $ = id => document.getElementById(id);
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const clock = t => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  const inr = n => '₹' + Number(n || 0).toLocaleString('en-IN');

  let orders = [];       // paid orders still to handle (waiting / printing / ready)
  let recent = [];       // picked up, still inside the undo window
  let shopOpen = true;
  let bufferMin = 30;
  let complaintHours = 24;
  let skew = 0;          // server clock minus this computer's clock
  let lastSig = '';
  let view = 'queue';
  let range = 'week';
  const openTokens = new Set();
  const seen = new Set();
  let firstLoad = true;
  let queueLoaded = false;   // true after the queue has loaded once (the spinner shows only the first time)
  let statsLoaded = false;   // same for the analytics screen

  // ---------------------------------------------------------------- PIN
  const waiters = [];
  function showLock(message) {
    $('pinLock').hidden = false;
    $('pinError').textContent = message || '';
    $('pinInput').value = '';
    $('pinInput').focus();
  }
  function getPin() {
    const pin = sessionStorage.getItem(PIN_KEY);
    if (pin) return Promise.resolve(pin);
    return new Promise(resolve => { waiters.push(resolve); showLock(); });
  }
  $('pinForm').addEventListener('submit', e => {
    e.preventDefault();
    const value = $('pinInput').value.trim();
    if (!value) return;
    sessionStorage.setItem(PIN_KEY, value);
    $('pinLock').hidden = true;
    waiters.splice(0).forEach(resolve => resolve(value));
    if (view === 'queue') refresh(); else loadStats(statsLoaded ? null : $('analyticsView'));
  });

  async function api(path, options = {}) {
    const pin = await getPin();
    const res = await fetch(path, {
      ...options,
      headers: { 'Content-Type': 'application/json', 'X-Shop-Pin': pin, ...(options.headers || {}) },
    });
    if (res.status === 401) {
      sessionStorage.removeItem(PIN_KEY);
      showLock('Wrong PIN. Please try again.');
      throw new Error('BADPIN');
    }
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json()).detail; } catch (e) {}
      const err = new Error(detail || 'Server error ' + res.status);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  // ---------------------------------------------------------------- polling (only redraws when something changed)
  let polling = false;
  let mutating = 0;    // clicks (Ready, Picked Up, Undo, Pause) still being saved on the server
  let dataEpoch = 0;   // goes up on every click, so a list that was requested before the click can be recognised and thrown away
  async function refresh(force) {
    if ((polling && !force) || view !== 'queue') return;
    polling = true;
    const epoch = dataEpoch;
    const queueBox = $('queueView');
    if (!queueLoaded) queueBox.classList.add('is-loading');
    try {
      const data = await api('/api/orders');
      if (epoch !== dataEpoch || mutating > 0) return;   // a click happened while this list was loading, so it is out of date: ignore it
      applyData(data);
      queueLoaded = true;
      $('connNote').hidden = true;
    } catch (err) {
      if (err.message !== 'BADPIN') $('connNote').hidden = false;
    } finally {
      polling = false;
      queueBox.classList.remove('is-loading');
    }
  }

  function applyData(d) {
    orders = d.orders;
    recent = d.recent;
    shopOpen = d.open;
    bufferMin = d.bufferMinutes;
    complaintHours = d.complaintHours || complaintHours;
    skew = d.serverTime - Date.now();
    const sig = sigOf();
    if (sig === lastSig) { renderRecent(); return; }   // nothing changed: leave the screen alone
    lastSig = sig;
    renderAll();
  }
  function sigOf() {
    return JSON.stringify([orders.map(o => [o.token, o.status, o.summary.line, o.amount, o.student, o.complaint ? o.complaint.state : '']), recent.map(o => o.token), shopOpen]);
  }

  function renderAll() {
    renderHeaderState();
    renderStats();
    renderQueue();
    renderRecent();
  }

  // ---------------------------------------------------------------- header
  function renderDate() {
    $('shopDate').textContent = new Date().toLocaleString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
  }
  function renderHeaderState() {
    $('shopStatus').classList.toggle('paused', !shopOpen);
    $('shopStatusText').textContent = shopOpen ? 'Shop open' : 'Orders paused';
    $('pauseBtnText').textContent = shopOpen ? 'Pause new orders' : 'Resume orders';
    $('navCount').textContent = orders.length;
  }

  // ---------------------------------------------------------------- stat cards
  function renderStats() {
    const printing = orders.filter(o => o.status === 'printing');
    const waiting = orders.filter(o => o.status === 'waiting');
    const ready = orders.filter(o => o.status === 'ready');
    const complaints = orders.filter(o => o.status === 'complaint');
    const toPrint = [...printing, ...waiting];
    const bw = toPrint.reduce((n, o) => n + o.bw, 0);
    const colour = toPrint.reduce((n, o) => n + o.colour, 0);
    $('statQueue').textContent = orders.length;
    $('statQueueSub').innerHTML = `<b>${printing.length} printing</b> · ${waiting.length} waiting · ${ready.length} ready` + (complaints.length ? ` · <b>${complaints.length} complaint${complaints.length === 1 ? '' : 's'}</b>` : '');
    $('statSheets').textContent = bw + colour;
    $('statSheetsSub').innerHTML = `${bw} B&amp;W | <b>${colour} colour</b>`;
    $('statPending').textContent = waiting.length;
    const sheetsWaiting = waiting.reduce((n, o) => n + o.bw + o.colour, 0);
    $('statPendingSub').textContent = waiting.length ? `jobs buffered · about ${Math.max(1, Math.ceil(sheetsWaiting * 4 / 60))} min of printing` : 'no jobs waiting';
    $('statReady').textContent = ready.length;
    $('statReadySub').textContent = ready.length ? `next to collect: ${ready[0].token}` : 'nothing waiting for collection';
  }

  // ---------------------------------------------------------------- queue table
  const STATUS_LABEL = { waiting: 'Waiting', printing: 'Printing', ready: 'Ready', complaint: 'Complaint' };
  const CHEVRON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';

  function detailRow(o) {
    const files = o.summary.files.map(f => {
      const sides = f.type === 'pdf' ? (f.sides === 'double' ? 'Both sides' : 'One side only') : f.pages;
      const colourClass = /^All B&W$/.test(f.colour) || f.colour === 'B&W' ? '' : ' colour';
      return `<div class="detail-file"><b>${esc(f.name)}</b>
        <span>${f.sheets} sheet${f.sheets === 1 ? '' : 's'}${f.copies > 1 ? ' × ' + f.copies + ' copies' : ''}</span>
        <span class="chip">${esc(f.paper)}</span><span class="chip">${esc(sides)}</span>
        <span class="chip${colourClass}">${esc(f.colour)}</span>
        ${f.type === 'pdf' ? `<span class="chip">${esc(f.pages)}</span>` : ''}</div>`;
    }).join('');
    const c = o.complaint;
    const note = c ? complaintNote(o, `Student's complaint${c.state === 'resolved' ? ' (resolved)' : ''}`) : '';
    return `<tr class="row-detail"><td colspan="9"><div class="detail-box">${note}${files}</div></td></tr>`;
  }

  // complaint text + photo buttons (text may be empty when the student sent only photos)
  function complaintNote(o, label) {
    const c = o.complaint;
    const text = c.text ? esc(c.text) : '<i>(photo only, no message)</i>';
    const photos = c.images > 0
      ? `<div class="complaint-photo-btns">${Array.from({ length: c.images }, (_, i) => `<button class="act-btn" type="button" data-act="cphoto" data-token="${esc(o.token)}" data-idx="${i}">📷 Photo ${i + 1}</button>`).join('')}</div>` : '';
    return `<div class="complaint-note"><b>${label}:</b> ${text}${photos}</div>`;
  }
  async function openComplaintPhoto(token, idx) {
    const tab = window.open('', '_blank');
    try {
      const pin = await getPin();
      const res = await fetch(`/api/orders/${encodeURIComponent(token)}/complaint-images/${idx}`, { headers: { 'X-Shop-Pin': pin } });
      if (!res.ok) throw new Error(res.status === 410 ? 'The photo was deleted.' : 'Could not get the photo.');
      const blob = await res.blob();
      if (tab) tab.location.href = URL.createObjectURL(blob);
    } catch (err) { if (tab) tab.close(); alert(err.message); }
  }

  function renderQueue() {
    const body = $('queueBody');
    if (orders.length === 0) {
      body.innerHTML = '<tr><td class="queue-empty" colspan="9">No paid orders right now. New orders appear here after payment.</td></tr>';
      firstLoad = false;
      return;
    }
    body.innerHTML = orders.map((o, i) => {
      const ready = o.status === 'ready';
      const isComplaint = o.status === 'complaint';
      const open = openTokens.has(o.token);
      const isNew = !firstLoad && !seen.has(o.token);
      seen.add(o.token);
      const t = esc(o.token);
      return `<tr class="row row-${o.status}${isNew ? ' new' : ''}" data-token="${t}">
        <td class="c-num">${i + 1}</td>
        <td class="c-token"><span class="token">${t}</span><small>${clock(o.paidAt)}</small></td>
        <td class="c-name" title="${esc(o.student)}">${esc(o.student)}</td>
        <td class="c-sum"><div class="sum-line" title="${esc(o.summary.line)}">${esc(o.summary.line)}</div></td>
        <td class="c-sheets">${o.bw + o.colour}</td>
        <td class="c-amount">${inr(o.amount)}</td>
        <td class="c-status"><span class="status ${o.status}">${STATUS_LABEL[o.status] || o.status}</span>${isComplaint ? `<button type="button" class="view-complaint" data-act="toggle" data-token="${t}">${open ? 'Hide' : 'View'} complaint</button>` : ''}${ready && o.complaint && o.complaint.state === 'resolved' ? '<small class="resolved-tag">Complaint resolved</small>' : ''}</td>
        <td class="c-act">
          <button class="act-btn" type="button" data-act="open" data-token="${t}">Open File</button>
          <button class="act-btn icon" type="button" data-act="download" data-token="${t}" title="Download the file(s)" aria-label="Download files of ${t}">⬇</button>
          ${ready
            ? '<button class="act-btn done" type="button" disabled>✓ Ready</button>'
            : `<button class="act-btn primary" type="button" data-act="ready" data-token="${t}">${isComplaint ? 'Resolve &amp; Ready again' : 'Mark as Ready'}</button>`}
          ${isComplaint ? '' : `<button class="act-btn${ready ? ' pickup' : ''}" type="button" data-act="picked-up" data-token="${t}" ${ready ? '' : 'disabled'}>Picked Up</button>`}
        </td>
        <td class="c-tog"><button class="expand-btn" type="button" data-act="toggle" data-token="${t}" aria-expanded="${open}" aria-label="Show details of ${t}">${CHEVRON}</button></td>
      </tr>${open ? detailRow(o) : ''}`;
    }).join('');
    firstLoad = false;
  }

  // ---------------------------------------------------------------- recently picked up (undo window)
  function minutesSince(ms) { return Math.max(0, Math.floor((Date.now() + skew - ms) / 60000)); }

  function renderRecent() {
    const box = $('recentBox');
    box.hidden = recent.length === 0;
    if (!recent.length) { $('recentGrid').innerHTML = ''; return; }
    $('recentHint').textContent = `You can undo a mistake for ${bufferMin} minutes. The order and its files are kept for ${complaintHours} hours after pick-up, in case the student reports an issue, then deleted.`;
    $('recentGrid').innerHTML = recent.map(o => {
      const left = Math.max(0, bufferMin - minutesSince(o.pickedUpAt));
      return `<div class="recent-card">
        <div><strong>${esc(o.token)}</strong> · ${esc(o.student)}
          <small>Picked up ${minutesSince(o.pickedUpAt)} min ago · undo possible for ${left} more min</small></div>
        <button class="act-btn" type="button" data-act="undo" data-token="${esc(o.token)}">Undo</button></div>`;
    }).join('');
  }

  // ---------------------------------------------------------------- actions (the screen updates first, the server follows)
  function setStatusLocal(token, status) {
    const o = orders.find(x => x.token === token);
    if (!o) return;
    if (status === 'picked_up') {
      orders = orders.filter(x => x !== o);
      recent = [{ ...o, status: 'picked_up', pickedUpAt: Date.now() + skew }, ...recent];
    } else {
      if (status === 'ready' && o.status === 'complaint' && o.complaint) o.complaint = { ...o.complaint, state: 'resolved' };   // Resolve & Ready again
      o.status = status;
    }
  }

  async function changeStatus(token, status, button) {
    if (button) button.disabled = true;
    mutating++; dataEpoch++;
    setStatusLocal(token, status);
    renderAll();
    lastSig = sigOf();   // the screen already shows the new state, so the server's matching answer will not redraw it again
    let failed = false;
    try {
      await api('/api/orders/' + encodeURIComponent(token) + '/status', { method: 'PATCH', body: JSON.stringify({ status }) });
    } catch (err) {
      failed = true;
      if (err.message !== 'BADPIN') alert('Could not update the order: ' + err.message);
    } finally {
      mutating--; dataEpoch++;
    }
    if (failed) lastSig = '';   // saving failed: redraw from what the server really has
    refresh(true);
  }

  async function undo(token, button) {
    button.disabled = true;
    mutating++; dataEpoch++;
    try {
      await api('/api/orders/' + encodeURIComponent(token) + '/status', { method: 'PATCH', body: JSON.stringify({ status: 'ready' }) });
    } catch (err) {
      alert(err.status === 404 ? 'This order has already been cleared.' : 'Could not undo: ' + err.message);
    } finally {
      mutating--; dataEpoch++;
    }
    lastSig = '';
    refresh(true);
  }

  async function fetchFile(token, idx) {
    const pin = await getPin();
    const res = await fetch(`/api/orders/${encodeURIComponent(token)}/files/${idx}`, { headers: { 'X-Shop-Pin': pin } });
    if (!res.ok) throw new Error(res.status === 410 ? 'These files were deleted after pick-up.' : 'Could not get the file.');
    return res.blob();
  }
  function saveBlob(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 15000);
  }
  async function downloadOrder(token, button) {
    const o = orders.find(x => x.token === token);
    if (!o) return;
    button.disabled = true;
    try {
      for (let i = 0; i < o.summary.files.length; i++) {
        saveBlob(await fetchFile(token, i), o.summary.files[i].name);
        await sleep(500);
      }
    } catch (err) {
      alert(err.message);
    }
    button.disabled = false;
  }

  $('queueBody').addEventListener('click', event => {
    const button = event.target.closest('button[data-act]');
    if (!button) return;
    const token = button.dataset.token;
    switch (button.dataset.act) {
      case 'toggle':
        if (openTokens.has(token)) openTokens.delete(token); else openTokens.add(token);
        renderQueue();
        break;
      case 'open': location.href = '/request?token=' + encodeURIComponent(token); break;
      case 'download': downloadOrder(token, button); break;
      case 'cphoto': openComplaintPhoto(token, button.dataset.idx); break;
      case 'ready': changeStatus(token, 'ready', button); break;
      case 'picked-up': changeStatus(token, 'picked_up', button); break;
    }
  });
  $('recentGrid').addEventListener('click', event => {
    const button = event.target.closest('button[data-act="undo"]');
    if (button) undo(button.dataset.token, button);
  });

  $('pauseBtn').addEventListener('click', async () => {
    const next = !shopOpen;
    shopOpen = next;
    renderHeaderState();
    mutating++; dataEpoch++;
    try {
      await api('/api/shop-status', { method: 'PUT', body: JSON.stringify({ open: next }) });
    } catch (err) {
      shopOpen = !next;
      renderHeaderState();
    } finally {
      mutating--; dataEpoch++;
    }
  });

  // ---------------------------------------------------------------- menu and views
  const app = $('shopApp');
  const SIDE_KEY = 'printeaseSideCollapsed';
  const saved = localStorage.getItem(SIDE_KEY);
  app.classList.toggle('collapsed', saved === null ? window.innerWidth < 1280 : saved === '1');
  $('menuBtn').addEventListener('click', () => {
    const collapsed = app.classList.toggle('collapsed');
    try { localStorage.setItem(SIDE_KEY, collapsed ? '1' : '0'); } catch (e) {}
  });

  function showView(name) {
    view = name;
    $('queueView').hidden = name !== 'queue';
    $('analyticsView').hidden = name !== 'analytics';
    $('viewTitle').textContent = name === 'queue' ? 'Live queue' : 'Analytics';
    document.querySelectorAll('.shop-nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === name));
    history.replaceState(null, '', name === 'analytics' ? '/analytics' : '/shop');
    if (name === 'queue') refresh(); else loadStats(statsLoaded ? null : $('analyticsView'));
  }
  document.querySelectorAll('.shop-nav-item').forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));

  // ---------------------------------------------------------------- analytics
  async function loadStats(spinBox) {
    if (spinBox) spinBox.classList.add('is-loading');
    try {
      renderAnalytics(await api('/api/stats?range=' + range));
      statsLoaded = true;
    } catch (err) {
      if (err.message !== 'BADPIN') $('chartSum').textContent = 'Could not load the numbers. Retrying…';
    } finally {
      if (spinBox) spinBox.classList.remove('is-loading');
    }
  }

  function renderAnalytics(d) {
    $('anSales').textContent = inr(d.totals.sales);
    $('anOrders').textContent = d.totals.orders;
    $('anSheets').textContent = d.totals.bw + d.totals.colour;
    $('anSheetsSub').innerHTML = `${d.totals.bw} B&amp;W | <b>${d.totals.colour} colour</b>`;
    $('anChange').innerHTML = d.change === null ? 'all time'
      : `<span class="${d.change >= 0 ? 'up' : 'down'}">${d.change >= 0 ? '▲' : '▼'} ${Math.abs(d.change)}%</span> this period vs the one before`;
    const label = { week: 'last 7 days', month: 'last 30 days', year: 'last 12 months' }[d.range];
    $('chartSum').innerHTML = `Revenue (${label}): <b>${inr(d.periodRevenue)}</b> · Orders: <b>${d.periodOrders}</b>` + (d.peak ? ` · Busiest: <b>${esc(d.peak)}</b>` : '');
    const chart = $('chart');
    const maxRev = Math.max(...d.revenue, 1), maxOrd = Math.max(...d.orders, 1);
    if (!d.periodOrders) { chart.innerHTML = '<div class="chart-empty">No orders in this period yet.</div>'; return; }
    const every = d.labels.length > 14 ? 3 : 1;
    chart.innerHTML = d.labels.map((l, i) => {
      const peak = d.peak === l && d.revenue[i] > 0;
      return `<div class="col${peak ? ' peak' : ''}" title="${esc(l)}: ${inr(d.revenue[i])}, ${d.orders[i]} order(s)">
        ${peak ? '<span class="peak-tag">PEAK</span>' : ''}
        <div class="bars"><div class="bar rev" style="height:${d.revenue[i] / maxRev * 100}%"></div><div class="bar ord" style="height:${d.orders[i] / maxOrd * 100}%"></div></div>
        <span class="xl">${i % every === 0 ? esc(l) : ''}</span></div>`;
    }).join('');
  }

  $('rangeTabs').addEventListener('click', e => {
    const b = e.target.closest('button[data-range]');
    if (!b) return;
    range = b.dataset.range;
    document.querySelectorAll('#rangeTabs button').forEach(x => x.classList.toggle('active', x === b));
    loadStats($('chart'));
  });

  // ---------------------------------------------------------------- start
  renderDate();
  setInterval(renderDate, 30000);
  setInterval(() => { if (!document.hidden && view === 'queue') refresh(); }, 4000);
  setInterval(() => { if (!document.hidden && view === 'analytics') loadStats(); }, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) (view === 'queue' ? refresh() : loadStats()); });
  showView(location.pathname.replace(/\/+$/, '') === '/analytics' || location.hash === '#analytics' ? 'analytics' : 'queue');
})();
