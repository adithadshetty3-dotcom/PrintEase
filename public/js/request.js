(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const token = new URLSearchParams(location.search).get('token') || '';
  const plural = (n, w) => `${n} ${n === 1 ? w : w + 's'}`;
  const inr = n => '₹' + Number(n || 0).toLocaleString('en-IN');
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let order = null;

  function make(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // the PIN is typed on the queue page; without it, go there first
  function pin() {
    const p = sessionStorage.getItem('printeasePin');
    if (!p) location.href = 'shop.html';
    return p || '';
  }
  async function api(path, options = {}) {
    const res = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', 'X-Shop-Pin': pin(), ...(options.headers || {}) } });
    if (res.status === 401) { sessionStorage.removeItem('printeasePin'); location.href = 'shop.html'; throw new Error('PIN'); }
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json()).detail; } catch (e) {}
      throw new Error(detail || 'Server error ' + res.status);
    }
    return res.json();
  }

  async function fileBlob(idx) {
    const res = await fetch(`/api/orders/${encodeURIComponent(token)}/files/${idx}`, { headers: { 'X-Shop-Pin': pin() } });
    if (!res.ok) throw new Error(res.status === 410 ? 'This file was deleted after pick-up.' : 'Could not get the file.');
    return res.blob();
  }
  async function openFile(idx) {
    const tab = window.open('', '_blank');
    try {
      const blob = await fileBlob(idx);
      if (tab) tab.location.href = URL.createObjectURL(blob);
    } catch (err) { if (tab) tab.close(); alert(err.message); }
  }
  async function openComplaintPhoto(idx) {
    const tab = window.open('', '_blank');
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(token)}/complaint-images/${idx}`, { headers: { 'X-Shop-Pin': pin() } });
      if (!res.ok) throw new Error(res.status === 410 ? 'The photo was deleted.' : 'Could not get the photo.');
      const blob = await res.blob();
      if (tab) tab.location.href = URL.createObjectURL(blob);
    } catch (err) { if (tab) tab.close(); alert(err.message); }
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
  async function downloadFile(idx, name, button) {
    button.disabled = true;
    try { saveBlob(await fileBlob(idx), name); } catch (err) { alert(err.message); }
    button.disabled = false;
  }

  function renderFile(d, idx) {
    const sum = order.summary.files[idx];
    const card = make('article', 'file-card');

    const top = make('div', 'file-top');
    top.append(make('div', 'file-icon ' + (d.type === 'pdf' ? '' : 'image'), d.type === 'pdf' ? 'DOC' : 'IMG'));
    const info = make('div', 'file-info');
    info.append(make('h3', '', d.name),
      make('p', '', d.type === 'pdf' ? `${plural(d.pages, 'page')} · ${plural(d.sheets.length, 'sheet')} to print` : 'Photo · 1 sheet'));
    const btns = make('div', 'file-btns');
    const open = make('button', 'act-btn', 'Open'); open.type = 'button';
    open.addEventListener('click', () => openFile(idx));
    const dl = make('button', 'act-btn primary', '⬇ Download'); dl.type = 'button';
    dl.addEventListener('click', () => downloadFile(idx, d.name, dl));
    btns.append(open, dl);
    top.append(info, btns);
    card.appendChild(top);

    card.appendChild(make('div', 'param-label', 'PRINT SETTINGS'));
    const tiles = make('div', 'tiles');
    const tile = (label, value, cls, note) => {
      const t = make('div', 'tile ' + (cls || ''));
      t.append(make('small', '', label), make('strong', '', value));
      if (note) t.append(make('em', '', note));
      return t;
    };
    const allBw = sum.colour === 'All B&W' || sum.colour === 'B&W';
    tiles.append(
      tile('COLOUR', sum.colour, allBw ? 'on-violet' : 'on-colour', d.type === 'pdf' ? sum.pages : sum.pages),
      tile('PAPER SIZE', d.paper.toUpperCase() + (d.paper === 'a3' ? ' (A3)' : ' Standard'), 'on-teal'),
      d.type === 'pdf'
        ? tile('PRINT ON', d.sides === 'double' ? 'Both sides (front & back)' : 'One side only', 'on-violet')
        : tile('PHOTO LAYOUT', d.layout === 1 ? '1 photo per sheet' : `${d.layout} photos per sheet`, 'on-violet'),
      tile('COPIES', plural(d.copies, 'copy').replace('copys', 'copies'), 'on-violet')
    );
    card.appendChild(tiles);

    // sheet by sheet
    const box = make('details', 'sheets-box');
    box.open = d.sheets.length <= 12;
    box.append(make('summary', '', `Sheet by sheet (${d.sheets.length})`));
    const grid = make('div', 'sheet-grid');
    d.sheets.forEach((s, i) => {
      const chip = make('div', 'sheet-chip ' + (s.mode === 'colour' ? 'colour' : ''));
      const label = make('b', '', `${i + 1} · ${s.pages}`);
      chip.append(label, make('span', '', s.mode === 'colour' ? 'Colour' : 'B&W'));
      grid.appendChild(chip);
    });
    box.appendChild(grid);
    card.appendChild(box);
    return card;
  }

  const STATUS = { waiting: 'Waiting', printing: 'Printing', ready: 'Ready', picked_up: 'Picked up', complaint: 'Complaint' };

  function renderOrder(o) {
    order = o;
    $('reqToken').textContent = o.token;
    $('reqSub').textContent = `${o.student} · paid at ${new Date(o.paidAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`;
    const st = $('reqStatus');
    st.textContent = STATUS[o.status] || o.status;
    st.className = 'status ' + (o.status === 'picked_up' ? 'ready' : o.status);

    const files = $('reqFiles');
    files.innerHTML = '';
    o.details.forEach((d, i) => files.appendChild(renderFile(d, i)));

    $('sumLine').textContent = o.summary.line;
    $('sumName').textContent = o.student;
    $('sumTime').textContent = new Date(o.paidAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    $('sumFiles').textContent = plural(o.details.length, 'file');
    $('sumSheets').textContent = o.bw + o.colour;
    const rows = $('priceRows');
    rows.innerHTML = '';
    const row = (label, value) => { const r = make('div', 'pr'); r.append(make('span', '', label), make('span', '', value)); rows.appendChild(r); };
    if (o.bw) row(`Black & White (${plural(o.bw, 'sheet')} × ₹1)`, inr(o.bw));
    if (o.colour) row(`Colour (${plural(o.colour, 'sheet')} × ₹5)`, inr(o.colour * 5));
    if (o.a3) row(`A3 paper extra (${plural(o.a3, 'sheet')} × ₹2)`, inr(o.a3 * 2));
    $('sumTotal').textContent = inr(o.amount);

    const ready = o.status === 'ready';
    const done = o.status === 'picked_up';
    const complaint = o.status === 'complaint';
    const readyBtn = $('readyBtn');
    readyBtn.textContent = ready || done ? '✓ Ready' : complaint ? 'Resolve & Ready again' : 'Mark as Ready';
    readyBtn.disabled = ready || done;
    readyBtn.classList.toggle('done', ready || done);
    readyBtn.classList.toggle('primary', !ready && !done);
    $('pickupBtn').disabled = !ready;
    $('pickupBtn').classList.toggle('pickup', ready);
    const note = $('reqNote');
    if (o.complaint) {
      note.hidden = false;
      note.textContent = '';
      note.style.whiteSpace = 'pre-wrap';
      note.append(`Student's complaint${o.complaint.state === 'resolved' ? ' (resolved)' : ''}: ${o.complaint.text || '(photo only, no message)'}`);
      if (o.complaint.images > 0) {
        const row = document.createElement('div');
        row.className = 'complaint-photo-btns';
        for (let i = 0; i < o.complaint.images; i++) {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'act-btn'; b.textContent = `📷 Photo ${i + 1}`;
          b.addEventListener('click', () => openComplaintPhoto(i));
          row.appendChild(b);
        }
        note.appendChild(row);
      }
    } else {
      note.hidden = !done;
      note.textContent = 'This order was picked up. Its files are kept for a day in case the student reports an issue; you can undo from the queue page.';
    }
  }

  let loadedOnce = false;
  async function load() {
    const grid = document.querySelector('.req-grid');
    if (!loadedOnce) grid.classList.add('is-loading');
    try {
      renderOrder(await api('/api/orders/' + encodeURIComponent(token)));
      loadedOnce = true;
    } catch (err) {
      if (err.message === 'PIN') return;
      $('reqSub').textContent = 'This order was not found. It may have been cleared after pick-up.';
      $('reqStatus').textContent = '—';
    } finally {
      grid.classList.remove('is-loading');
    }
  }

  async function setStatus(status, button) {
    button.disabled = true;
    try {
      await api(`/api/orders/${encodeURIComponent(token)}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      if (status === 'picked_up') { location.href = 'shop.html'; return; }
      await load();
    } catch (err) { alert(err.message); load(); }
  }
  $('readyBtn').addEventListener('click', e => setStatus('ready', e.currentTarget));
  $('pickupBtn').addEventListener('click', e => setStatus('picked_up', e.currentTarget));
  $('downloadAllBtn').addEventListener('click', async e => {
    const btn = e.currentTarget;
    if (!order) return;
    btn.disabled = true;
    try {
      for (let i = 0; i < order.details.length; i++) { saveBlob(await fileBlob(i), order.details[i].name); await sleep(500); }
    } catch (err) { alert(err.message); }
    btn.disabled = false;
  });

  if (!token) { $('reqSub').textContent = 'Open an order from the live queue.'; }
  else load();
})();
