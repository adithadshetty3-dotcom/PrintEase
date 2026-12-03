
document.addEventListener('DOMContentLoaded', function () {

  // BACKWARD ARROW - RETURN TO SHOPKEEPER DASHBOARD
  const backBtn = document.getElementById('backBtn');

  backBtn.addEventListener('click', function () {

    window.location.href = 'shop.html';

  });


  // FORWARD ARROW
  const forwardBtn = document.getElementById('forwardBtn');

  forwardBtn.addEventListener('click', function () {

    window.history.forward();

  });


  // SHOW THE REAL ORDER (falls back to the sample content when opened without a token)
  const token = new URLSearchParams(location.search).get('token');

  function pinHeader() {
    let pin = sessionStorage.getItem('printeasePin');
    if (!pin) {
      pin = prompt('Enter the shop PIN');
      if (pin) sessionStorage.setItem('printeasePin', pin.trim());
    }
    return { 'X-Shop-Pin': (pin || '').trim() };
  }

  async function loadOrder() {
    try {
      const res = await fetch('/api/orders/' + encodeURIComponent(token), { headers: pinHeader() });
      if (res.status === 401) { sessionStorage.removeItem('printeasePin'); throw new Error('Wrong PIN. Reload to try again.'); }
      if (!res.ok) throw new Error('Order not found');
      renderOrder(await res.json());
    } catch (err) {
      document.querySelector('.request-status').textContent = err.message;
    }
  }
  // without a token the page keeps its sample content
  if (token) loadOrder();

  // open a stored file in a new tab (the PIN must be sent, so it is fetched first)
  async function openFile(orderToken, idx) {
    const tab = window.open('', '_blank');
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderToken)}/files/${idx}`, { headers: pinHeader() });
      if (!res.ok) throw new Error(res.status === 410 ? 'This file was deleted after pick-up.' : 'Could not open the file.');
      const blob = await res.blob();
      if (tab) tab.location.href = URL.createObjectURL(blob);
    } catch (err) {
      if (tab) tab.close();
      alert(err.message);
    }
  }

  function make(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function plural(n, w) { return `${n} ${n === 1 ? w : (w === 'copy' ? 'copies' : w + 's')}`; }

  function renderOrder(o) {
    const studentName = o.student.includes('@') ? o.student.split('@')[0] : o.student;
    document.querySelector('.request-status').textContent = `${o.token} · ${studentName}`;

    const [filesPanel, settingsPanel] = document.querySelectorAll('.left-column .panel');

    // 01 files
    filesPanel.querySelectorAll('.file-item').forEach(e => e.remove());
    o.details.forEach((d, idx) => {
      const item = make('div', 'file-item');
      item.append(make('div', 'file-icon ' + (d.type === 'pdf' ? 'pdf' : 'image'), d.type === 'pdf' ? 'PDF' : 'IMG'));
      const info = make('div', 'file-info');
      info.append(make('h3', '', d.name),
        make('p', '', d.type === 'pdf' ? `Document · ${plural(d.pages, 'page')}` : 'Image'));
      const open = make('button', 'verified open-file', 'Open file ↗');
      open.type = 'button';
      open.addEventListener('click', () => openFile(o.token, idx));
      item.append(info, open);
      filesPanel.appendChild(item);
    });

    // 02 settings of each file
    settingsPanel.querySelector('h2').textContent = 'Print Settings';
    settingsPanel.querySelector('.panel-description').textContent = 'Paper, sides and copies chosen for each file.';
    settingsPanel.querySelector('.layout-options').remove();
    settingsPanel.querySelector('.selection-note').remove();
    o.details.forEach(d => {
      const item = make('div', 'file-item');
      const info = make('div', 'file-info');
      const middle = d.type === 'pdf'
        ? (d.sides === 'double' ? 'Double-sided' : 'Single-sided')
        : plural(d.layout, 'photo') + ' per sheet';
      info.append(make('h3', '', d.name),
        make('p', '', `${d.paper.toUpperCase()} · ${middle} · ${plural(d.copies, 'copy')}`));
      item.appendChild(info);
      settingsPanel.appendChild(item);
    });

    // 03 sheets
    document.querySelector('.settings-panel .purple-tag').textContent =
      plural(o.details.reduce((n, d) => n + d.sheets.length, 0), 'sheet');
    document.querySelector('.printing-sides').remove();
    const list = document.querySelector('.sheet-list');
    list.innerHTML = '';
    let n = 0;
    o.details.forEach(d => d.sheets.forEach(s => {
      n += 1;
      const row = make('div', 'sheet-row');
      row.append(make('span', 'sheet-number', String(n)));
      const info = make('div', 'sheet-info');
      info.append(make('h3', '', s.name), make('p', '', `${d.name} · ${s.pages}`));
      row.append(info, make('span', 'sheet-type ' + (s.mode === 'bw' ? 'bw-type' : 'colour-type'), s.mode === 'bw' ? 'B&W' : 'Colour'));
      list.appendChild(row);
    }));

    // payment
    let text = `${o.bw} B&W × ₹1 + ${o.colour} Colour × ₹5`;
    if (o.a3 > 0) text += ` + ${o.a3} A3 × ₹2`;
    document.querySelector('.price-breakdown strong').textContent = text + ' (incl. copies)';
    document.querySelector('.total-row strong').textContent = `₹${Number(o.amount).toFixed(2)}`;
  }

  // CONTINUE TO PRINT
  const continueBtn = document.getElementById('continuePrintBtn');

  continueBtn.addEventListener('click', function () {

    if (continueBtn.disabled) {
      return;
    }

    continueBtn.disabled = true;

    continueBtn.innerHTML =
      'Print Request Initiated ✓';

    continueBtn.classList.add('printing');

    alert(
      'Print request initiated successfully!\n\n' +
      'Complete the printing process. After printing, ' +
      'return to the dashboard and click Mark as Ready.'
    );

  });

});
