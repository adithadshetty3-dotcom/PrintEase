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
    if (!p) location.href = '/shop';
    return p || '';
  }
  async function api(path, options = {}) {
    const res = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', 'X-Shop-Pin': pin(), ...(options.headers || {}) } });
    if (res.status === 401) { sessionStorage.removeItem('printeasePin'); location.href = '/shop'; throw new Error('PIN'); }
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

  // ---------- files table + filters ----------
  const filters = { colour: 'all', paper: 'all', sides: 'all', type: 'all' };
  let sortCopies = 'none';      // none | asc | desc
  const expanded = new Set();   // files whose "sheet by sheet" row is open
  let fileRows = [];            // { idx, meta, tr, detail }

  // the values each filter compares against
  function fileMeta(d) {
    const modes = new Set(d.sheets.map(s => s.mode));
    return {
      colour: modes.size > 1 ? 'mixed' : modes.has('colour') ? 'colour' : 'bw',
      paper: d.paper,
      sides: d.type === 'pdf' ? d.sides : 'single',   // a photo is printed on one side
      type: d.type,
      copies: d.copies
    };
  }
  const matches = meta => Object.keys(filters).every(k => filters[k] === 'all' || filters[k] === meta[k]);

  function applyFilters() {
    // order: by copies when a sort is chosen, otherwise the order the files were added
    const list = fileRows.slice().sort((a, b) =>
      sortCopies === 'asc' ? a.meta.copies - b.meta.copies || a.idx - b.idx :
      sortCopies === 'desc' ? b.meta.copies - a.meta.copies || a.idx - b.idx : a.idx - b.idx);
    const body = $('reqFiles');
    let shown = 0;
    list.forEach(r => {
      body.append(r.tr, r.detail);
      const ok = matches(r.meta);
      r.tr.hidden = !ok;
      r.detail.hidden = !ok || !expanded.has(r.idx);
      if (ok) shown++;
    });
    $('filterCount').textContent = `Showing ${shown} of ${plural(fileRows.length, 'file')}`;
    $('reqEmpty').hidden = shown !== 0 || fileRows.length === 0;
    $('reqTable').classList.toggle('no-rows', shown === 0);
    document.querySelectorAll('#reqFilters .f-btn').forEach(b => {
      const on = b.dataset.sort ? sortCopies === b.dataset.sort : filters[b.dataset.filter] === b.dataset.value;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    $('filterReset').disabled = sortCopies === 'none' && Object.values(filters).every(v => v === 'all');
  }
  $('reqFilters').addEventListener('click', e => {
    const b = e.target.closest('.f-btn');
    if (!b) return;
    if (b.dataset.sort) sortCopies = b.dataset.sort; else filters[b.dataset.filter] = b.dataset.value;
    applyFilters();
  });
  $('filterReset').addEventListener('click', () => {
    Object.keys(filters).forEach(k => { filters[k] = 'all'; });
    sortCopies = 'none';
    applyFilters();
  });

  const COLOUR_TEXT = { bw: 'B&W', colour: 'Colour', mixed: 'Mixed' };

  function renderFile(d, idx) {
    const sum = order.summary.files[idx];
    const meta = fileMeta(d);
    const isPdf = d.type === 'pdf';
    const tr = make('tr', 'f-row');
    const cell = (label, cls) => { const c = make('td', cls || ''); c.dataset.label = label; tr.appendChild(c); return c; };

    // file: icon, name, pages
    const cFile = cell('File', 'c-file');
    const nameBox = make('div', 'f-name');
    nameBox.append(make('span', 'file-icon ' + (isPdf ? '' : 'image'), isPdf ? 'DOC' : 'IMG'));
    const info = make('div', 'file-info');
    const name = make('b', '', d.name); name.title = d.name;
    info.append(name, make('small', '', isPdf ? plural(d.pages, 'page') + (sum.pages === 'All pages' ? '' : ' · ' + sum.pages) : 'Photo'));
    nameBox.appendChild(info);
    cFile.appendChild(nameBox);

    // colour: B&W / Colour / Mixed (mixed also says which pages)
    const cCol = cell('Colour');
    cCol.appendChild(make('span', 'c-chip ' + meta.colour, COLOUR_TEXT[meta.colour]));
    if (meta.colour === 'mixed') cCol.appendChild(make('small', 'c-note', sum.colour));

    cell('Paper').appendChild(make('strong', '', d.paper.toUpperCase()));

    const cSides = cell('Print on');
    cSides.appendChild(make('strong', '', meta.sides === 'double' ? 'Both sides' : 'One side'));
    if (!isPdf) cSides.appendChild(make('small', 'c-note', d.layout === 1 ? '1 photo per sheet' : `${d.layout} photos per sheet`));

    cell('Copies').appendChild(make('strong', '', String(d.copies)));

    // sheets: opens the sheet-by-sheet row
    const cSheets = cell('Sheets');
    const tog = make('button', 'sheets-toggle'); tog.type = 'button';
    tog.title = 'Show sheet by sheet';
    cSheets.appendChild(tog);

    const cAct = cell('Actions', 'c-act');
    const dl = make('button', 'act-btn primary', '⬇ Download'); dl.type = 'button';
    dl.addEventListener('click', () => downloadFile(idx, d.name, dl));
    cAct.append(dl);

    // sheet by sheet (second row, hidden until opened)
    const detail = make('tr', 'f-detail');
    const dc = make('td'); dc.colSpan = 7;
    const grid = make('div', 'sheet-grid');
    d.sheets.forEach((s, i) => {
      const chip = make('div', 'sheet-chip ' + (s.mode === 'colour' ? 'colour' : ''));
      chip.append(make('b', '', `${i + 1} · ${s.pages}`), make('span', '', s.mode === 'colour' ? 'Colour' : 'B&W'));
      grid.appendChild(chip);
    });
    dc.appendChild(grid);
    detail.appendChild(dc);

    const refresh = () => {
      const isOpen = expanded.has(idx);
      tog.textContent = `${d.sheets.length} ${isOpen ? '▴' : '▾'}`;
      tog.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      tr.classList.toggle('open', isOpen);
      detail.hidden = tr.hidden || !isOpen;
    };
    tog.addEventListener('click', () => { expanded.has(idx) ? expanded.delete(idx) : expanded.add(idx); refresh(); });
    refresh();

    fileRows.push({ idx, meta, tr, detail });
    return [tr, detail];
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
    fileRows = [];
    o.details.forEach((d, i) => files.append(...renderFile(d, i)));
    applyFilters();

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
      if (status === 'picked_up') { location.href = '/shop'; return; }
      await load();
    } catch (err) { alert(err.message); load(); }
  }
  $('readyBtn').addEventListener('click', e => setStatus('ready', e.currentTarget));
  $('pickupBtn').addEventListener('click', e => setStatus('picked_up', e.currentTarget));
  document.querySelectorAll('.js-download-all').forEach(btn => btn.addEventListener('click', async () => {
    if (!order) return;
    const all = document.querySelectorAll('.js-download-all');
    all.forEach(b => { b.disabled = true; });
    try {
      for (let i = 0; i < order.details.length; i++) { saveBlob(await fileBlob(i), order.details[i].name); await sleep(500); }
    } catch (err) { alert(err.message); }
    all.forEach(b => { b.disabled = false; });
  }));

  if (!token) { $('reqSub').textContent = 'Open an order from the live queue.'; }
  else load();
})();
