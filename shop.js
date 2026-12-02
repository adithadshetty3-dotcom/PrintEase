
(function () {
  const ORDERS_KEY = 'printeaseOrders';
  const OPEN_KEY = 'printeaseShopOpen';

  const queueBody = document.getElementById('queueBody');
  const filesModal = document.getElementById('filesModal');
  const openTokens = new Set();

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;',
      '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function studentName(email) {
    const name = String(email || 'Student').split('@')[0];
    return name.split(/[._-]/).filter(Boolean)
      .map(part => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ');
  }

  function clock(time) {
    return new Date(time).toLocaleTimeString('en-US', {
      hour: 'numeric', minute: '2-digit'
    });
  }

  function todayAt(hour, minute) {
    const d = new Date();
    d.setHours(hour, minute, 0, 0);
    return d.getTime();
  }

  function demoOrders() {
    return [
      {
        token: 'PE-2416', student: 'sneha.k@gmail.com',
        bw: 4, colour: 2, amount: 14,
        paidAt: todayAt(13, 0), status: 'printing', files: ['notes.pdf']
      },
      {
        token: 'PE-2417', student: 'arjun.p@gmail.com',
        bw: 22, colour: 0, amount: 22,
        paidAt: todayAt(13, 1), status: 'waiting', files: ['assignment.pdf']
      },
      {
        token: 'PE-2418', student: 'aditha@gmail.com',
        bw: 14, colour: 2, amount: 24,
        paidAt: todayAt(13, 2), status: 'waiting', files: ['project.pdf']
      },
      {
        token: 'PE-2419', student: 'fatima.s@gmail.com',
        bw: 0, colour: 4, amount: 20,
        paidAt: todayAt(13, 4), status: 'waiting', files: ['document.pdf']
      }
    ];
  }

  function loadOrders() {
    try {
      const saved = localStorage.getItem(ORDERS_KEY);
      if (saved === null) return demoOrders();

      const parsed = JSON.parse(saved);
      return Array.isArray(parsed) ? parsed : demoOrders();
    } catch {
      return demoOrders();
    }
  }

  let orders = demoOrders();
   saveOrders();
  let shopOpen = localStorage.getItem(OPEN_KEY) !== '0';

  function saveOrders() {
    try {
      localStorage.setItem(ORDERS_KEY, JSON.stringify(orders));
    } catch {}
  }

  // Show all orders except those already picked up.
  function activeOrders() {
    return orders.filter(order => order.status !== 'picked_up');
  }

  function ensurePrinting() {
    if (orders.some(order => order.status === 'printing')) return;

    const next = orders.find(order => order.status === 'waiting');
    if (next) next.status = 'printing';
  }

  // Create only the backward arrow.
  function createNavigation() {
    const titleRow = document.querySelector('.shop-title-row');

    if (!titleRow || document.getElementById('queueNavigation')) return;

    const nav = document.createElement('div');
    nav.id = 'queueNavigation';
    nav.className = 'top-nav';

    nav.innerHTML = `
      <button class="nav-arrow" id="backBtn" type="button"
        aria-label="Go to Welcome Page" title="Back to Welcome Page">
        <svg width="18" height="18" viewBox="0 0 24 24"
          fill="none" stroke="currentColor" stroke-width="2"
          stroke-linecap="round" stroke-linejoin="round">
          <path d="M19 12H5"/>
          <path d="m12 19-7-7 7-7"/>
        </svg>
      </button>
    `;

    const actions = document.querySelector('.shop-actions');
    actions.insertBefore(nav, actions.firstChild);

    document.getElementById('backBtn').addEventListener(
      'click', () => {
        window.location.href = 'index.html';
      }
    );
  }

  function renderDate() {
    const now = new Date();
    const day = now.toLocaleDateString('en-US', {
      weekday: 'long', month: 'long', day: 'numeric'
    });

    document.getElementById('shopDate').textContent =
      `${day} at ${clock(now.getTime())}`;
  }

  function renderShopState() {
    const status = document.getElementById('shopStatus');

    status.classList.toggle('open', shopOpen);
    status.classList.toggle('paused', !shopOpen);

    document.getElementById('shopStatusText').textContent =
      shopOpen ? 'Shop open' : 'Orders paused';

    document.getElementById('pauseBtnText').textContent =
      shopOpen ? 'Pause new orders' : 'Resume orders';
  }

  function renderStats() {
    const list = activeOrders();

    const printing = list.filter(
      order => order.status === 'printing'
    ).length;

    const bw = list.reduce((sum, order) => sum + Number(order.bw || 0), 0);
    const colour = list.reduce((sum, order) => sum + Number(order.colour || 0), 0);

    document.getElementById('statQueue').textContent = list.length;
    document.getElementById('navCount').textContent = list.length;

    document.getElementById('statQueueSub').innerHTML =
      `<span class="hot">• ${printing} Printing</span> · ${list.length - printing} waiting`;

    document.getElementById('statSheets').textContent = bw + colour;

    document.getElementById('statSheetsSub').innerHTML =
      `${bw} B&W | <span class="hot">${colour} Colour</span>`;
  }

  function modePills(order) {
    let html = '';

    if (order.colour > 0) {
      html += `<span class="mode-pill colour">${order.colour} colour</span>`;
    }

    if (order.bw > 0) {
      html += `<span class="mode-pill bw">${order.bw} B&W</span>`;
    }

    return `<div class="mode-pills">${html}</div>`;
  }

  const chevron = `
    <svg width="14" height="14" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" stroke-width="2.4"
      stroke-linecap="round" stroke-linejoin="round">
      <path d="m6 9 6 6 6-6"/>
    </svg>`;

  function renderQueue() {
    const list = activeOrders();

    if (list.length === 0) {
      queueBody.innerHTML = `
        <tr>
          <td class="queue-empty" colspan="10">
            No paid orders right now. New orders appear here after payment.
          </td>
        </tr>`;
      return;
    }

    queueBody.innerHTML = list.map((order, index) => {
      const printing = order.status === 'printing';
      const ready = order.status === 'ready';
      const expanded = openTokens.has(order.token);

      return `
        <tr class="${printing ? 'is-printing' : ''} ${expanded ? 'open' : ''}">
          <td class="td-num">${index + 1}</td>

          <td class="td-token">
            <span class="token-chip">${esc(order.token)}</span>
          </td>

          <td class="td-student detail" data-label="STUDENT">
            ${esc(studentName(order.student))}
          </td>

          <td class="td-sheets detail" data-label="SHEETS">
            ${Number(order.bw || 0) + Number(order.colour || 0)}
          </td>

          <td class="detail" data-label="MODE">
            ${modePills(order)}
          </td>

          <td class="td-paid detail" data-label="PAID">
            ${clock(order.paidAt)}
          </td>

          <td class="td-amount detail" data-label="AMOUNT">
            ₹${Number(order.amount || 0)}
          </td>

          <td class="td-status">
            <span class="status-pill ${
              ready ? 'ready' : printing ? 'printing' : 'waiting'
            }">
              ${ready ? 'Ready' : printing ? 'Printing' : 'Waiting'}
            </span>
          </td>

         <td class="td-action detail">
  <button class="act-btn" type="button"
    data-act="files" data-token="${esc(order.token)}">
    Open File
  </button>
${
  ready
    ? `<button class="act-btn ready" data-act="picked-up"
         data-token="${esc(order.token)}">Picked Up</button>`
    : `<button class="act-btn" data-act="ready"
         data-token="${esc(order.token)}">Mark as Ready</button>`
}
 
</td>

          <td class="td-toggle">
            <button class="expand-btn" type="button"
              data-act="toggle" data-token="${esc(order.token)}"
              aria-expanded="${expanded}"
              aria-label="Show order details">
              ${chevron}
            </button>
          </td>
        </tr>`;
    }).join('');
  }

  function renderShop() {
    renderDate();
    renderShopState();
    renderStats();
    renderQueue();
  }

  queueBody.addEventListener('click', event => {
    const button = event.target.closest('button[data-act]');
    if (!button) return;

    const token = button.dataset.token;

    if (button.dataset.act === 'toggle') {
      const row = button.closest('tr');
      const expanded = row.classList.toggle('open');

      button.setAttribute('aria-expanded', expanded);

      if (expanded) openTokens.add(token);
      else openTokens.delete(token);

      return;
    }

    const order = orders.find(item => item.token === token);
    if (!order) return;

    // Mark order as ready.
    if (button.dataset.act === 'ready') {
      order.status = 'ready';

      ensurePrinting();
      saveOrders();
      renderShop();
      return;
    }

    // Remove order after it has been picked up.
    if (button.dataset.act === 'picked-up') {
      order.status = 'picked_up';
      openTokens.delete(token);

      ensurePrinting();
      saveOrders();
      renderShop();
      return;
    }

    // Open the print request details page.
    if (button.dataset.act === 'files') {
      window.location.href = 'request.html';
    }
  });

  function openFiles(order) {
    document.getElementById('filesTitle').textContent =
      `Files for ${order.token}`;

    document.getElementById('filesSub').textContent =
      studentName(order.student);

    const list = document.getElementById('filesList');
    list.innerHTML = '';

    const files = order.files?.length
      ? order.files
      : ['No file information available for this demo order.'];

    files.forEach(file => {
      const li = document.createElement('li');
      li.textContent = file;
      list.appendChild(li);
    });

    filesModal.showModal();
  }

  document.getElementById('filesClose').addEventListener(
    'click', () => filesModal.close()
  );

  document.getElementById('pauseBtn').addEventListener('click', () => {
    shopOpen = !shopOpen;

    try {
      localStorage.setItem(OPEN_KEY, shopOpen ? '1' : '0');
    } catch {}

    renderShopState();
  });

  document.getElementById('analyticsBtn').addEventListener('click', () => {
    alert('Analytics — coming soon.');
  });

  window.addEventListener('storage', event => {
    if (event.key !== ORDERS_KEY) return;

    orders = loadOrders();
    ensurePrinting();
    renderShop();
  });

  window.addShopOrder = function (newOrder) {
    orders.push({
      token: 'PE-' + (2420 + orders.length),
      student: 'test.student@gmail.com',
      bw: 8,
      colour: 1,
      amount: 13,
      paidAt: Date.now(),
      status: 'waiting',
      files: ['test.pdf'],
      ...newOrder
    });

    ensurePrinting();
    saveOrders();
    renderShop();
  };

  createNavigation();
  ensurePrinting();
  saveOrders();
  renderShop();

  setInterval(renderDate, 30000);
})();

