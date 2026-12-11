/* autosave state (declared first because the upload code uses it while the page loads) */
let draftReady = false;     // set when the saved draft has been loaded (saving earlier would overwrite it)
let draftCfg = null;
let filesTimer = null, configTimer = null;

/* ---------- view router (keeps all state in memory, no page reloads) ---------- */

const views = ['welcome', 'upload', 'config', 'pay', 'track'];
// the address bar shows these names instead of "index.html#config"
const VIEW_PATH = { welcome: '/home', upload: '/upload', config: '/configuration', pay: '/payment', track: '/track' };
function viewFromAddress() {
  const path = location.pathname.replace(/\/+$/, '').toLowerCase();
  const byPath = views.find(v => VIEW_PATH[v] === path);
  if (byPath) return byPath;
  const old = location.hash.slice(1);   // old links such as /#config still work
  return views.includes(old) ? old : 'welcome';
}
let currentView = 'welcome';

function showView(name) {
  if (!views.includes(name)) name = 'welcome';
  const cameFromWelcome = currentView === 'welcome' && name !== 'welcome';
  currentView = name;
  document.documentElement.setAttribute('data-view', name);

  views.forEach(v => {
    document.getElementById('view-' + v).hidden = (v !== name);
  });
  // every page except Welcome lives inside the shell with the Place order / Track order sidebar
  document.getElementById('appShell').hidden = (name === 'welcome');
  document.getElementById('navPlace').classList.toggle('active', name !== 'track');
  document.getElementById('navTrack').classList.toggle('active', name === 'track');

  history.replaceState(null, '', VIEW_PATH[name]);
  window.scrollTo(0, 0);
  onViewShown(name);
  if (cameFromWelcome) warnIfShopPaused();
}

// sidebar open / close (student pages)
(function () {
  const shell = document.getElementById('appShell');
  const KEY = 'printeaseStuCollapsed';
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) {}
  shell.classList.toggle('collapsed', saved === null ? window.innerWidth < 1280 : saved === '1');
  document.getElementById('stuMenuBtn').addEventListener('click', () => {
    const c = shell.classList.toggle('collapsed');
    try { localStorage.setItem(KEY, c ? '1' : '0'); } catch (e) {}
  });
})();

document.addEventListener('click', e => {
  const link = e.target.closest('.nav-link');

  if (!link) return;

  e.preventDefault();
  showView(link.dataset.target);
});

// SHOPKEEPER LOGIN - OPEN SHOPKEEPER DASHBOARD
document.getElementById('shopkeeperLink').addEventListener('click', e => {
  e.preventDefault();
  window.location.href = '/shop';
});



/* ---------- UPLOAD VIEW LOGIC ---------- */
const dropzone = document.getElementById('dropzone');
const pdfInput = document.getElementById('pdfInput');
const photoInput = document.getElementById('photoInput');
const pdfList = document.getElementById('pdfList');
const pdfEmpty = document.getElementById('pdfEmpty');
const photoGrid = document.getElementById('photoGrid');
const addPhotoTile = document.getElementById('addPhotoTile');
const pdfCount = document.getElementById('pdfCount');
const photoCount = document.getElementById('photoCount');
const continueBtn = document.getElementById('continueBtn');

let pdfFiles = [];
let photoFiles = [];

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

/* ---------- open an uploaded document in a new tab (eye button) ---------- */
const previewUrls = new Map();

async function openDocument(file) {
  const name = file.name.toLowerCase();
  const isPdf = name.endsWith('.pdf');
  const isDocx = name.endsWith('.docx');

  if (!isPdf && !isDocx && !file.type.startsWith('image/')) {
    alert('Preview is available for PDF, DOCX and image files. Please save this file as PDF or DOCX to view it.');
    return;
  }

  // open the tab immediately, so the browser does not block it as a pop-up
  const tab = window.open('', '_blank');
  if (!tab) { alert('Please allow pop-ups for this page to open the document.'); return; }

  try {
    let url = previewUrls.get(file);
    if (!url) {
      let blob = file;
      if (isPdf) blob = new Blob([file], { type: 'application/pdf' });
      if (isDocx) blob = await docxToPage(file);
      url = URL.createObjectURL(blob);
      previewUrls.set(file, url);
    }
    tab.location.href = url;
  } catch (err) {
    console.warn('Could not open', file.name, err);
    tab.close();
    alert('Sorry, this document could not be opened.');
  }
}

// Word files cannot be shown by the browser directly, so convert them to a simple web page
async function docxToPage(file) {
  const result = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
  const body = new DOMParser().parseFromString(result.value, 'text/html').body;
  body.querySelectorAll('a[href]').forEach(a => {
    if (!/^(https?:|mailto:|#)/i.test(a.getAttribute('href'))) a.removeAttribute('href');
  });
  const title = file.name.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return new Blob([`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${title}</title>
    <style>body{max-width:800px;margin:0 auto;padding:40px;font-family:Calibri,Arial,sans-serif;line-height:1.5;background:#fff;color:#111}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #999;padding:4px 8px}</style>
    </head><body>${body.innerHTML}</body></html>`], { type: 'text/html' });
}

function renderPdfs() {
  pdfList.querySelectorAll('.pdf-item').forEach(el => el.remove());
  pdfEmpty.style.display = pdfFiles.length ? 'none' : 'block';
  pdfFiles.forEach((file, idx) => {
    const row = document.createElement('div');
    row.className = 'pdf-item';
    row.innerHTML = `
      <span class="file-icon">📄</span>
      <span class="meta">
        <div class="fname">${esc(file.name)}</div>
        <div class="fsub">${formatSize(file.size)} • <span class="ready">Ready to Print</span></div>
      </span>
      <span class="actions">
        <button class="icon-action" type="button" aria-label="Preview ${esc(file.name)}" title="Open document">👁</button>
        <button class="icon-action" type="button" aria-label="Remove ${esc(file.name)}" data-idx="${idx}">✕</button>
      </span>`;
    row.querySelector('[aria-label^="Preview"]').addEventListener('click', () => openDocument(file));
    row.querySelector('[aria-label^="Remove"]').addEventListener('click', () => {
      pdfFiles.splice(idx, 1);
      renderPdfs();
    });
    pdfList.appendChild(row);
  });
  pdfCount.textContent = `${pdfFiles.length} file${pdfFiles.length === 1 ? '' : 's'} ready`;
  updateContinue();
  saveFilesSoon();
}

function renderPhotos() {
  photoGrid.querySelectorAll('.photo-tile:not(.add-tile)').forEach(el => el.remove());
  photoFiles.forEach((file, idx) => {
    const tile = document.createElement('div');
    tile.className = 'photo-tile';
    const url = URL.createObjectURL(file);
    tile.innerHTML = `
      <img src="${url}" alt="${esc(file.name)}" />
      <button class="remove" type="button" aria-label="Remove ${esc(file.name)}">✕</button>
      <div class="caption">${esc(file.name)}</div>`;
    tile.querySelector('.remove').addEventListener('click', () => {
      photoFiles.splice(idx, 1);
      renderPhotos();
    });
    photoGrid.insertBefore(tile, addPhotoTile);
  });
  photoCount.textContent = `${photoFiles.length} image${photoFiles.length === 1 ? '' : 's'} attached`;
  updateContinue();
  saveFilesSoon();
}

function updateContinue() {
  continueBtn.disabled = (pdfFiles.length + photoFiles.length) === 0;
}

document.getElementById('selectPdfBtn').addEventListener('click', () => pdfInput.click());
document.getElementById('addMorePdf').addEventListener('click', () => pdfInput.click());
document.getElementById('selectPhotoBtn').addEventListener('click', () => photoInput.click());
document.getElementById('addMorePhoto').addEventListener('click', () => photoInput.click());
addPhotoTile.addEventListener('click', () => photoInput.click());

/* ---------- checks on every file before it is accepted ---------- */
const DOC_EXT = ['pdf', 'doc', 'docx'];
const IMG_EXT = ['png', 'jpg', 'jpeg', 'webp'];
const MAX_FILE = 100 * 1024 * 1024;
const MAX_FILES = 30;

function esc(text) {
  return String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function extOf(name) { return name.includes('.') ? name.split('.').pop().toLowerCase() : ''; }

function showUploadError(lines) {
  const box = document.getElementById('uploadError');
  box.hidden = !lines.length;
  box.innerHTML = lines.map(esc).join('<br>');
}

// sorts the chosen files into documents and photos, and rejects the ones that are not allowed
function acceptFiles(list) {
  const problems = [];
  const docs = [], imgs = [];
  let total = pdfFiles.length + photoFiles.length;
  for (const f of list) {
    const ext = extOf(f.name);
    if (!DOC_EXT.includes(ext) && !IMG_EXT.includes(ext)) problems.push(`${f.name}: only PDF, DOCX, PNG, JPG and WebP files are allowed.`);
    else if (f.size === 0) problems.push(`${f.name}: the file is empty.`);
    else if (f.size > MAX_FILE) problems.push(`${f.name}: bigger than 100 MB.`);
    else if (/[\\/]/.test(f.name) || f.name.length > 200) problems.push(`${f.name}: the file name is not valid.`);
    else if (total >= MAX_FILES) problems.push(`${f.name}: you can add at most ${MAX_FILES} files in one order.`);
    else { (DOC_EXT.includes(ext) ? docs : imgs).push(f); total++; }
  }
  if (imgs.length) { photoFiles = photoFiles.concat(imgs); renderPhotos(); }
  if (docs.length) { pdfFiles = pdfFiles.concat(docs); renderPdfs(); }
  showUploadError(problems);
}

pdfInput.addEventListener('change', e => { acceptFiles(Array.from(e.target.files)); pdfInput.value = ''; });
photoInput.addEventListener('change', e => { acceptFiles(Array.from(e.target.files)); photoInput.value = ''; });

['dragenter', 'dragover'].forEach(evt => dropzone.addEventListener(evt, e => { e.preventDefault(); dropzone.classList.add('dragover'); }));
['dragleave', 'drop'].forEach(evt => dropzone.addEventListener(evt, e => { e.preventDefault(); dropzone.classList.remove('dragover'); }));
dropzone.addEventListener('drop', e => {
  acceptFiles(Array.from(e.dataTransfer.files));
});

continueBtn.addEventListener('click', async () => {
  continueBtn.disabled = true;
  continueBtn.textContent = 'Preparing…';
  await buildDocSources();
  continueBtn.textContent = 'Continue →';
  updateContinue();
  showView('config');
  renderDocTabs();
});

renderPdfs();
renderPhotos();

/* ---------- PRINT CONFIG VIEW LOGIC ---------- */
const BW_PRICE = 1;
const COLOUR_PRICE = 5;

// pdf.js — used to read the real page count of each uploaded PDF
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

async function getPdfPageCount(file) {
  try {
    const buf = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
    return pdf.numPages;
  } catch (err) {
    console.warn('Could not read page count for', file.name, err);
    return 1;
  }
}

// docSources: one entry per uploaded PDF (real page count) plus one combined
// entry for all uploaded photos, if any. Nothing here is ever a placeholder —
// it is rebuilt from pdfFiles / photoFiles every time Continue is pressed.
let docSources = [];
let activeSourceIndex = 0;
let sheets = [];
const A3_EXTRA = 2;

// every document gets its OWN copy of these settings
function defaultSettings(type) {
  return { mode: type === 'photo' ? 'colour' : 'bw', sides: 'double', copies: 1, paper: 'a4', layout: 1 };
}
function activeSource() { return docSources[activeSourceIndex]; }

async function buildDocSources() {
  const pageCounts = await Promise.all(pdfFiles.map(getPdfPageCount));
  const previous = docSources;
  docSources = pdfFiles.map((file, i) => {
    // keep the choices already made for a file that is still uploaded
    const old = previous.find(s => s.file === file);
    return old || { type: 'pdf', file, name: file.name, pages: pageCounts[i], settings: defaultSettings('pdf') };
  });
  // every image is its own document, with its own settings (just like a PDF)
  photoFiles.forEach(file => {
    const old = previous.find(s => s.file === file);
    docSources.push(old || { type: 'photo', file, name: file.name, count: 1, settings: defaultSettings('photo') });
  });
  docSources.forEach(s => { if (!s.sheets) s.sheets = sheetsForSource(s); });
  activeSourceIndex = 0;
}

function sheetsForSource(source) {
  if (!source) return [];
  if (source.type === 'pdf') {
    const perSheet = source.settings.sides === 'double' ? 2 : 1;
    const count = Math.ceil(source.pages / perSheet);
    return Array.from({ length: count }, (_, i) => {
      const start = i * perSheet + 1;
      const end = Math.min(start + perSheet - 1, source.pages);
      return {
        name: `Sheet ${i + 1}`,
        doc: source.name,
        pages: start === end ? `p. ${start}` : `p. ${start}-${end}`,
        mode: source.settings.mode,
        checked: true,
      };
    });
  }
  // one image: one sheet, with the photo repeated as per the chosen layout
  const layout = source.settings.layout;
  return [{
    name: 'Sheet 1',
    doc: source.name,
    pages: layout === 1 ? '1 photo' : `photo repeated ${layout} times`,
    mode: source.settings.mode,
    checked: true,
  }];
}

function renderDocTabs() {
  const docTabs = document.getElementById('docTabs');
  docTabs.innerHTML = '';
  if (docSources.length === 0) {
    docTabs.innerHTML = '<div class="empty-note">No files uploaded yet — go back to Upload.</div>';
    document.getElementById('activeDocBadge').textContent = 'No document';
    document.getElementById('totalPagesHint').textContent = '—';
    sheets = [];
    renderSheets();
    updateSummary();
    return;
  }
  docSources.forEach((src, idx) => {
    const tab = document.createElement('button');
    tab.className = 'doc-tab' + (idx === activeSourceIndex ? ' active' : '');
    tab.innerHTML = src.type === 'pdf'
      ? `<div class="fname">${esc(src.name)}</div><div class="fsub">${src.pages} Page${src.pages === 1 ? '' : 's'}</div>`
      : `<div class="fname">${esc(src.name)}</div><div class="fsub">Image</div>`;
    tab.addEventListener('click', () => { activeSourceIndex = idx; renderDocTabs(); });
    docTabs.appendChild(tab);
  });
  const active = docSources[activeSourceIndex];
  document.getElementById('activeDocBadge').textContent = active.name;
  document.getElementById('totalPagesHint').textContent = active.type === 'pdf'
    ? `${active.pages} Page${active.pages === 1 ? '' : 's'} Total`
    : `${active.count} Image${active.count === 1 ? '' : 's'} Total`;
  sheets = active.sheets;
  updateAll();
}

const sheetList = document.getElementById('sheetList');

function setSheetMode(idx, mode) {
  sheets[idx].mode = mode;
  const src = activeSource();
  if (src.type === 'photo') src.settings.mode = mode; // an image has only one sheet
  renderSheets();
  updateSummary();
}

function renderSheets() {
  sheetList.innerHTML = '';
  sheets.forEach((s, idx) => {
    const row = document.createElement('div');
    row.className = 'sheet-row';
    row.innerHTML = `
      <input type="checkbox" ${s.checked ? 'checked' : ''} aria-label="Include ${esc(s.name)}" />
      <span class="sheet-num">${idx + 1}</span>
      <span class="sheet-meta">
        <div class="sname">${esc(s.name)}</div>
        <div class="ssub">${esc(s.doc)} (${esc(s.pages)})</div>
      </span>
      <span class="mode-toggle">
        <button class="bw ${s.mode === 'bw' ? 'on' : ''}" type="button">B&amp;W</button>
        <button class="colour ${s.mode === 'colour' ? 'on' : ''}" type="button">Colour</button>
      </span>`;
    row.querySelector('input[type="checkbox"]').addEventListener('change', e => {
      sheets[idx].checked = e.target.checked;
      updateAll();
    });
    const [bwBtn, colourBtn] = row.querySelectorAll('.mode-toggle button');
    bwBtn.addEventListener('click', () => setSheetMode(idx, 'bw'));
    colourBtn.addEventListener('click', () => setSheetMode(idx, 'colour'));
    sheetList.appendChild(row);
  });
}

// price of ONE document, using only its own settings
function sourceTotals(src) {
  const s = src.settings;
  const enabled = src.sheets.filter(sheet => sheet.checked);
  const bw = enabled.filter(sheet => sheet.mode === 'bw').length;
  const colour = enabled.length - bw;
  const extra = s.paper === 'a3' ? A3_EXTRA * enabled.length : 0;
  const total = (bw * BW_PRICE + colour * COLOUR_PRICE + extra) * s.copies;
  return { count: enabled.length, bw, colour, total };
}

// the whole order is the sum of all documents (sheet numbers include copies)
function orderTotals() {
  const sum = { count: 0, bw: 0, colour: 0, a3: 0, total: 0 };
  docSources.forEach(src => {
    const t = sourceTotals(src);
    const n = src.settings.copies;
    sum.count += t.count * n;
    sum.bw += t.bw * n;
    sum.colour += t.colour * n;
    if (src.settings.paper === 'a3') sum.a3 += t.count * n;
    sum.total += t.total;
  });
  return sum;
}

// make the buttons show the settings of the selected document
function showActiveSettings() {
  const src = activeSource();
  const s = src ? src.settings : defaultSettings('pdf');
  const mark = (id, on, colourClass) => {
    const el = document.getElementById(id);
    el.classList.toggle('selected', on);
    el.classList.toggle(colourClass, on);
  };
  mark('bwCard', s.mode === 'bw', 'violet');
  mark('colourCard', s.mode === 'colour', 'violet');
  mark('singleSideCard', s.sides === 'single', 'violet');
  mark('doubleSideCard', s.sides === 'double', 'violet');
  mark('a4Card', s.paper === 'a4', 'teal');
  mark('a3Card', s.paper === 'a3', 'teal');
  document.querySelectorAll('.photo-opt').forEach(o => o.classList.toggle('selected', Number(o.dataset.layout) === s.layout));
  document.getElementById('copiesValue').textContent = `${s.copies} set${s.copies === 1 ? '' : 's'}`;
  const isPhoto = Boolean(src) && src.type === 'photo';
  document.getElementById('sidesBlock').hidden = isPhoto;
  document.getElementById('layoutBlock').hidden = !isPhoto;
}

function plural(n, word) { return `${n} ${n === 1 ? word : (word === 'copy' ? 'copies' : word + 's')}`; }

function updateSummary() {
  saveConfigSoon();
  const t = orderTotals();
  const activeEnabled = sheets.filter(s => s.checked).length;

  document.getElementById('selectedSummary').textContent = `${activeEnabled} Selected (${sheets.length} Total)`;
  document.getElementById('sheetsEnabledFooter').textContent = `${plural(activeEnabled, 'sheet')} enabled in this document`;
  document.getElementById('sheetsQueuedBadge').textContent = t.count;

  let breakdown = `All files, ${plural(t.count, 'sheet')} including copies: ${t.bw} B&W × ₹${BW_PRICE} + ${t.colour} colour × ₹${COLOUR_PRICE}`;
  if (t.a3 > 0) breakdown += ` + A3 ₹${A3_EXTRA} × ${t.a3}`;
  document.getElementById('breakdownText').textContent = breakdown;
  document.getElementById('copiesMultiplierText').textContent = '';
  document.getElementById('totalValue').textContent = t.total;
  showActiveSettings();
}

function updateAll() { renderSheets(); updateSummary(); }

const bwCard = document.getElementById('bwCard');
const colourCard = document.getElementById('colourCard');
// change one setting on the SELECTED document only
function changeSetting(key, value, rebuild) {
  const src = activeSource();
  if (!src) return;
  src.settings[key] = value;
  if (rebuild) src.sheets = sheetsForSource(src);
  if (key === 'mode') src.sheets.forEach(s => s.mode = value);
  sheets = src.sheets;
  updateAll();
}
bwCard.addEventListener('click', () => changeSetting('mode', 'bw'));
colourCard.addEventListener('click', () => changeSetting('mode', 'colour'));
document.getElementById('singleSideCard').addEventListener('click', () => changeSetting('sides', 'single', true));
document.getElementById('doubleSideCard').addEventListener('click', () => changeSetting('sides', 'double', true));
document.getElementById('a4Card').addEventListener('click', () => changeSetting('paper', 'a4'));
document.getElementById('a3Card').addEventListener('click', () => changeSetting('paper', 'a3'));
document.getElementById('photoLayoutOptions').addEventListener('click', e => {
  const opt = e.target.closest('.photo-opt');
  if (opt) changeSetting('layout', Number(opt.dataset.layout), true);
});

function changeCopies(src, step) {
  if (!src) return;
  src.settings.copies = Math.max(1, src.settings.copies + step);
  updateSummary();
}
document.getElementById('copiesMinus').addEventListener('click', () => changeCopies(activeSource(), -1));
document.getElementById('copiesPlus').addEventListener('click', () => changeCopies(activeSource(), 1));

document.getElementById('selectAllBtn').addEventListener('click', () => {
  const allChecked = sheets.every(s => s.checked);
  sheets.forEach(s => s.checked = !allChecked);
  updateAll();
});
document.getElementById('allBwBtn').addEventListener('click', () => { sheets.forEach(s => s.mode = 'bw'); updateAll(); });
document.getElementById('allColourBtn').addEventListener('click', () => { sheets.forEach(s => s.mode = 'colour'); updateAll(); });
document.getElementById('applyRangeBtn').addEventListener('click', () => {
  const val = document.getElementById('rangeInput').value.trim();
  const match = val.match(/^(\d+)\s*-\s*(\d+)$/);
  if (!match) { alert('Enter a range like 3-5'); return; }
  const start = parseInt(match[1], 10), end = parseInt(match[2], 10);
  const mode = bwCard.classList.contains('selected') ? 'bw' : 'colour';
  sheets.forEach((s, idx) => { const n = idx + 1; if (n >= start && n <= end) s.mode = mode; });
  updateAll();
});

document.getElementById('continuePaymentBtn').addEventListener('click', () => {
  if (orderTotals().count === 0) { alert('Select at least one sheet to continue.'); return; }
  renderPay();
  showView('pay');
});

/* ---------- CONFIRM AND PAY VIEW LOGIC ---------- */
const nameInput = document.getElementById('customerName');
const payNowBtn = document.getElementById('payNowBtn');
const payModal = document.getElementById('payModal');
let orderPaid = false;
let successOpen = false;

// the browser may block storage, so never let it break the page
function remember(key, value) { try { localStorage.setItem(key, value); } catch (e) {} }
function recall(key) { try { return localStorage.getItem(key) || ''; } catch (e) { return ''; } }

function addLine(box, className, left, right, leftClass, rightClass) {
  const row = document.createElement('div');
  row.className = className;
  const a = document.createElement('span');
  const b = document.createElement('span');
  a.textContent = left;   // textContent keeps file names as plain text
  b.textContent = right;
  if (leftClass) a.className = leftClass;
  if (rightClass) b.className = rightClass;
  row.append(a, b);
  box.appendChild(row);
}

// remembers which files are opened on the pay screen
const openFiles = new Set();

function settingBox(label, value) {
  const box = document.createElement('div');
  box.className = 'meta-box';
  const a = document.createElement('span');
  const b = document.createElement('strong');
  a.textContent = label;
  b.textContent = value;
  box.append(a, b);
  return box;
}

function copiesBox(src) {
  const box = settingBox('COPIES', '');
  const stepper = document.createElement('div');
  stepper.className = 'mini-stepper';
  const button = (text, step, label) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = text;
    btn.setAttribute('aria-label', `${label} copies of ${src.name}`);
    btn.disabled = orderPaid;
    btn.addEventListener('click', () => { changeCopies(src, step); renderPay(); });
    return btn;
  };
  const value = box.querySelector('strong');
  value.textContent = plural(src.settings.copies, 'copy');
  stepper.append(button('−', -1, 'Fewer'), value, button('+', 1, 'More'));
  box.appendChild(stepper);
  return box;
}

function renderPay() {
  const t = orderTotals();
  const files = document.getElementById('orderFiles');
  files.innerHTML = '';
  docSources.forEach(src => {
    const on = src.sheets.filter(s => s.checked);
    if (on.length === 0) return;
    const modes = new Set(on.map(s => s.mode));
    const mode = modes.size > 1 ? 'Mixed' : (modes.has('bw') ? 'B&W' : 'Colour');
    const size = src.type === 'pdf' ? plural(src.pages, 'page') : plural(src.count, 'image');

    // <details> is a built-in HTML box that opens and closes when clicked
    const item = document.createElement('details');
    item.className = 'order-item';
    item.open = openFiles.has(src);
    item.addEventListener('toggle', () => { item.open ? openFiles.add(src) : openFiles.delete(src); });
    const head = document.createElement('summary');
    addLine(head, 'order-line', src.name, `${size} • ${plural(on.length, 'sheet')} • ${mode}`, 'oname', 'oinfo');

    const meta = document.createElement('div');
    meta.className = 'order-meta';
    meta.append(
      settingBox('PAPER', src.settings.paper.toUpperCase()),
      src.type === 'pdf'
        ? settingBox('PRINT ON', src.settings.sides === 'double' ? 'Both sides' : 'One side only')
        : settingBox('LAYOUT', `${plural(src.settings.layout, 'photo')} per sheet`),
      copiesBox(src)
    );
    const subtotal = document.createElement('div');
    subtotal.className = 'order-subtotal';
    subtotal.textContent = `This file: ₹${sourceTotals(src).total}`;
    item.append(head, meta, subtotal);
    files.appendChild(item);
  });

  const rows = document.getElementById('priceRows');
  rows.innerHTML = '';
  const addPrice = (label, count, price) => {
    if (count > 0) addLine(rows, 'price-row', `${label} (${plural(count, 'sheet')} × ₹${price})`, `₹${count * price}`);
  };
  addPrice('Black & White', t.bw, BW_PRICE);
  addPrice('Colour', t.colour, COLOUR_PRICE);
  addPrice('A3 paper extra', t.a3, A3_EXTRA);

  document.getElementById('payTotal').textContent = `₹${t.total}`;
  payNowBtn.textContent = orderPaid ? '✓ Paid' : `🔒 Pay ₹${t.total}`;
  updatePayButton();
}

// letters (any language), digits, spaces and . ' - _ only, 1 to 40 characters
function nameIsValid(name) { return /^[\p{L}\p{M}\p{N} _.'-]{1,40}$/u.test(name); }

function updatePayButton() {
  saveConfigSoon();
  const name = nameInput.value.trim();
  const bad = name !== '' && !nameIsValid(name);
  document.getElementById('nameError').hidden = !bad;
  payNowBtn.disabled = orderPaid || !name || bad || orderTotals().count === 0;
}

/* ---------- pop-up window ---------- */
function openModal({ icon, title, text, token, buttons }) {
  document.getElementById('modalIcon').textContent = icon;
  document.getElementById('modalTitle').textContent = title;
  document.getElementById('modalText').textContent = text;
  const tokenBox = document.getElementById('modalToken');
  tokenBox.hidden = !token;
  tokenBox.textContent = token || '';
  const actions = document.getElementById('modalActions');
  actions.innerHTML = '';
  buttons.forEach((b, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = b.label;
    if (i === 0) btn.className = 'primary';
    btn.addEventListener('click', b.action);
    actions.appendChild(btn);
  });
  if (!payModal.open) payModal.showModal();
}

/* ---------- fake UPI scanner (demo only) ---------- */
const qrModal = document.getElementById('qrModal');
let qrScanning = false;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// a QR-looking picture made from the order id, so it looks different for every order (it is NOT a real QR code)
function fakeQrSvg(seedText) {
  let h = 2166136261;
  for (const ch of seedText) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  const rand = () => { h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0; h = (h + 0x6d2b79f5) >>> 0; return (h >>> 8) / 16777216; };
  const N = 25;
  const inFinder = (x, y) => (x < 8 && y < 8) || (x > N - 9 && y < 8) || (x < 8 && y > N - 9);
  let rects = '';
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    if (!inFinder(x, y) && rand() > 0.52) rects += `<rect x="${x + 2}" y="${y + 2}" width="1" height="1"/>`;
  }
  const finder = (x, y) => `<rect x="${x + 2}" y="${y + 2}" width="7" height="7"/><rect x="${x + 3}" y="${y + 3}" width="5" height="5" fill="#fff"/><rect x="${x + 4}" y="${y + 4}" width="3" height="3"/>`;
  return `<svg viewBox="0 0 ${N + 4} ${N + 4}" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg"><rect width="${N + 4}" height="${N + 4}" fill="#fff"/><g fill="#111">${rects}${finder(0, 0)}${finder(N - 7, 0)}${finder(0, N - 7)}</g></svg>`;
}

function qrStage(name) {
  ['Scan', 'Process', 'Done'].forEach(n => { document.getElementById('qrStage' + n).hidden = (n !== name); });
}

function askPayment() {
  const total = orderTotals().total;
  document.getElementById('qrAmount').textContent = `₹${total}`;
  document.getElementById('qrBox').innerHTML = fakeQrSvg(`${requestId}-${total}`);
  qrStage('Scan');
  qrModal.showModal();
}

document.getElementById('qrCancelBtn').addEventListener('click', () => qrModal.close());
qrModal.addEventListener('cancel', e => { if (qrScanning) e.preventDefault(); });
document.getElementById('qrScanBtn').addEventListener('click', async () => {
  if (qrScanning) return;
  qrScanning = true;
  qrStage('Process');
  await sleep(1400);                       // "processing"
  document.getElementById('qrDoneText').textContent = `₹${orderTotals().total} paid`;
  qrStage('Done');
  await sleep(1100);
  qrScanning = false;
  qrModal.close();
  paymentSuccess();
});

/* ---------- send the paid order to the server ---------- */
const CHUNK = 3 * 1024 * 1024;           // files are sent in 3 MB pieces (server limit is 4.5 MB)
const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;   // retrying never makes a second order
let busy = false;

async function callApi(path, options = {}) {
  const res = await fetch(path, { ...options, signal: AbortSignal.timeout(60000) });
  if (!res.ok) {
    let msg = `Server error ${res.status}`;
    try { msg = (await res.json()).detail || msg; } catch (e) {}
    throw new Error(typeof msg === 'string' ? msg : 'Please check your order and try again');
  }
  return res.json();
}

// documents that have at least one sheet selected
function orderDocs() { return docSources.filter(s => s.sheets.some(x => x.checked)); }

async function sendOrder(progress) {
  const docs = orderDocs();
  const details = docs.map(s => ({
    name: s.name, type: s.type, pages: s.pages || 1,
    paper: s.settings.paper, sides: s.settings.sides, layout: s.settings.layout, copies: s.settings.copies,
    size: s.file.size, chunks: Math.max(1, Math.ceil(s.file.size / CHUNK)),
    sheets: s.sheets.filter(x => x.checked).map(x => ({ name: x.name, pages: x.pages, mode: x.mode })),
  }));
  const order = await callApi('/api/orders', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_id: requestId, name: nameInput.value.trim(), details }),
  });
  for (let i = 0; i < docs.length; i++) {
    for (let n = 0; n < details[i].chunks; n++) {
      progress(`Uploading file ${i + 1} of ${docs.length}…`);
      await callApi(`/api/orders/${order.token}/files/${i}/chunks/${n}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' },
        body: docs[i].file.slice(n * CHUNK, (n + 1) * CHUNK),
      });
    }
  }
  await callApi(`/api/orders/${order.token}/complete`, { method: 'POST' });
  return order.token;
}

async function paymentSuccess() {
  if (busy) return;
  busy = true;
  successOpen = false;
  openModal({ icon: '⏳', title: 'Placing your order…', text: 'Please keep this page open.', buttons: [] });
  let token;
  try {
    token = await sendOrder(text => { document.getElementById('modalText').textContent = text; });
  } catch (err) {
    console.warn('Order failed', err);
    busy = false;
    openModal({
      icon: '⚠️', title: 'Could not place the order',
      text: `${err.message}. You have not been charged twice; try again.`,
      buttons: [
        { label: 'Try again', action: paymentSuccess },
        { label: 'Cancel', action: () => payModal.close() },
      ],
    });
    return;
  }
  busy = false;
  orderPaid = true;
  successOpen = true;
  remember('printeaseToken', token);
  saveToken(token);
  trackToken = token;
  clearDraft();
  showToken(token);

  // lock the paid order
  nameInput.disabled = true;
  document.getElementById('payBack').hidden = true;
  document.getElementById('anotherBtn').hidden = false;
  document.getElementById('goTrackBtn').hidden = false;
  renderPay();
  pollTick(true);

  openModal({
    icon: '✅', title: 'Payment successful', token,
    text: `Thank you, ${nameInput.value.trim()}. Your order is in the queue. You can follow it in "Track order".`,
    buttons: [
      { label: 'Track my order', action: () => { successOpen = false; payModal.close(); showView('track'); } },
      { label: 'Done', action: () => { successOpen = false; payModal.close(); } },
    ],
  });
}

// the success pop-up closes only with the Done button, even if Esc is pressed
payModal.addEventListener('cancel', e => { if (successOpen || busy) e.preventDefault(); });
payModal.addEventListener('close', () => { if (successOpen) payModal.showModal(); });

function showToken(token) {
  document.getElementById('latestToken').textContent = token;
  document.getElementById('tokenBanner').hidden = !token;
}

document.getElementById('payForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (payNowBtn.disabled) return;
  let open = true;
  try { open = (await callApi('/api/shop-status')).open; } catch (err) {}
  if (!open) {
    openModal({ icon: '⏸️', title: 'Shop is paused', text: 'The shop is closed right now and is not taking new orders. Your files and settings are saved, so you can place the order once the shop opens.', buttons: [{ label: 'OK', action: () => payModal.close() }] });
    return;
  }
  remember('printeaseName', nameInput.value.trim());
  askPayment();
});
nameInput.addEventListener('input', updatePayButton);
document.getElementById('goTrackBtn').addEventListener('click', () => showView('track'));
document.getElementById('anotherBtn').addEventListener('click', () => {
  history.replaceState(null, '', VIEW_PATH.upload);
  location.reload();   // starts a fresh order; name and token stay saved
});

nameInput.value = recall('printeaseName');
showToken(recall('printeaseToken'));

/* ================= AUTOSAVE: files and settings are kept in the browser (IndexedDB) ================= */
// localStorage is too small for 100 MB files, so IndexedDB is used. It survives refreshes and closing the tab.
const BASE_TITLE = document.title;

function openDraftDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('printease-draft', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbRun(mode, work) {
  try {
    const db = await openDraftDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('kv', mode);
      let result;
      work(tx.objectStore('kv'), v => { result = v; });
      tx.oncomplete = () => { db.close(); resolve(result); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    });
  } catch (e) { return undefined; }     // private mode / blocked storage: autosave is simply off
}
const idbGet = key => idbRun('readonly', (st, out) => { const r = st.get(key); r.onsuccess = () => out(r.result); });
const idbSet = async (key, value) => (await idbRun('readwrite', (st, out) => { st.put(value, key); out(true); })) === true;
const idbClear = () => idbRun('readwrite', st => { st.clear(); });

const fileId = f => `${f.name}|${f.size}|${f.lastModified}`;

function saveFilesSoon() {
  if (!draftReady || orderPaid) return;
  clearTimeout(filesTimer);
  filesTimer = setTimeout(async () => {
    if (!pdfFiles.length && !photoFiles.length) { await idbClear(); updateSavedNote(); return; }
    const ok = await idbSet('files', { pdfs: pdfFiles, photos: photoFiles, savedAt: Date.now() });
    if (!ok) showUploadError(['Could not keep a copy of your files in this browser (storage is full or blocked). Keep this page open until you pay.']);
    updateSavedNote();
  }, 400);
}

function collectConfig() {
  const docs = {};
  docSources.forEach(src => {
    docs[fileId(src.file)] = { settings: src.settings, sheets: src.sheets.map(x => ({ checked: x.checked, mode: x.mode })) };
  });
  return { view: currentView, active: activeSourceIndex, name: nameInput.value, docs, savedAt: Date.now() };
}
function saveConfigSoon() {
  if (!draftReady || orderPaid) return;
  clearTimeout(configTimer);
  configTimer = setTimeout(() => { if (pdfFiles.length + photoFiles.length) idbSet('config', collectConfig()); }, 500);
}

function updateSavedNote() {
  document.getElementById('savedNote').hidden = !(pdfFiles.length + photoFiles.length) || orderPaid;
}

// forget the saved draft (and, if asked, also what is on the screen)
function clearDraft(wipeScreen) {
  clearTimeout(filesTimer); clearTimeout(configTimer);
  idbClear();
  if (wipeScreen) {
    pdfFiles = []; photoFiles = []; docSources = []; sheets = []; activeSourceIndex = 0;
    renderPdfs(); renderPhotos(); renderDocTabs();
    document.getElementById('resumeBanner').hidden = true;
    showUploadError([]);
  }
  updateSavedNote();
}

// bring the saved choices back onto the freshly rebuilt documents
async function resumeDraft(view) {
  await buildDocSources();
  if (draftCfg) {
    docSources.forEach(src => {
      const saved = draftCfg.docs && draftCfg.docs[fileId(src.file)];
      if (!saved) return;
      src.settings = { ...src.settings, ...saved.settings };
      src.sheets = sheetsForSource(src);
      if (saved.sheets && saved.sheets.length === src.sheets.length) {
        src.sheets.forEach((x, i) => { x.checked = saved.sheets[i].checked; x.mode = saved.sheets[i].mode; });
      }
    });
    activeSourceIndex = Math.min(draftCfg.active || 0, Math.max(docSources.length - 1, 0));
    if (draftCfg.name && !nameInput.value) nameInput.value = draftCfg.name;
  }
  document.getElementById('resumeBanner').hidden = true;
  if (view === 'config' || view === 'pay') {
    renderDocTabs();
    if (view === 'pay') {
      if (orderTotals().count === 0) { showView('config'); return; }
      renderPay();
    }
    showView(view);
  } else {
    showView('upload');
  }
}

async function restoreDraft(firstView) {
  const [files, cfg] = await Promise.all([idbGet('files'), idbGet('config')]);
  const usable = files && Date.now() - (files.savedAt || 0) < 7 * 86400000 && ((files.pdfs || []).length + (files.photos || []).length) > 0;
  if (usable) {
    pdfFiles = files.pdfs || [];
    photoFiles = files.photos || [];
    renderPdfs(); renderPhotos();
    draftCfg = cfg || null;
    if (draftCfg && (firstView === 'config' || firstView === 'pay')) {
      await resumeDraft(firstView);        // the student refreshed on this page: put them straight back
    } else if (firstView === 'welcome') {
      const n = pdfFiles.length + photoFiles.length;
      document.getElementById('resumeText').textContent = `You have an unfinished order (${n} file${n === 1 ? '' : 's'}).`;
      document.getElementById('resumeBanner').hidden = false;
    }
  } else if (files) {
    await idbClear();
  }
  draftReady = true;
  updateSavedNote();
}

document.getElementById('resumeBtn').addEventListener('click', () => {
  const view = draftCfg && draftCfg.view;
  resumeDraft(['config', 'pay'].includes(view) ? view : 'upload');
});
document.getElementById('discardBtn').addEventListener('click', () => clearDraft(true));
document.getElementById('clearDraftBtn').addEventListener('click', () => {
  if (confirm('Remove all uploaded files and settings?')) clearDraft(true);
});

/* ================= TRACK ORDER ================= */
const TOKENS_KEY = 'printeaseOrders';
function savedTokens() {
  try { return JSON.parse(recall(TOKENS_KEY) || '[]').filter(t => /^PE-\d{3,7}$/.test(t)); } catch (e) { return []; }
}
function saveToken(token) {
  remember(TOKENS_KEY, JSON.stringify([token, ...savedTokens().filter(t => t !== token)].slice(0, 6)));
}
if (!savedTokens().length && /^PE-\d{3,7}$/.test(recall('printeaseToken'))) saveToken(recall('printeaseToken'));

let trackToken = '';
const lastStatus = {};
const trackCard = document.getElementById('trackCard');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function fetchTrack(token) {
  const res = await fetch('/api/track/' + encodeURIComponent(token), { cache: 'no-store' });
  if (res.status === 404) return { gone: true };
  if (!res.ok) throw new Error('Server error ' + res.status);
  return res.json();
}

function renderTrackTabs() {
  const box = document.getElementById('trackTabs');
  box.innerHTML = '';
  savedTokens().forEach(t => {
    const b = el('button', 'track-chip' + (t === trackToken ? ' active' : ''), t);
    b.type = 'button';
    b.addEventListener('click', () => { trackToken = t; refreshTrackNow(); });
    box.appendChild(b);
  });
}

let lastTrackSig = '';
function renderTrack(token, d) {
  // while the student is typing a complaint, the 5-second refresh must not rebuild the card and wipe the text
  const sig = JSON.stringify([token, d && d.gone, d && d.status, d && d.canComplain, d && d.complaint && d.complaint.state, d && d.ahead, d && d.sheetsAhead]);
  if (sig === lastTrackSig && trackCard.querySelector('.complaint-box textarea')) {
    const upd = trackCard.querySelector('.track-updated');
    if (upd) upd.textContent = 'Updated ' + new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit' });
    return;
  }
  lastTrackSig = sig;
  trackCard.innerHTML = '';
  if (!token) {
    trackCard.append(el('div', 'track-empty', 'No order to show yet. Place an order, or type a token above.'));
    return;
  }
  if (d.gone) {
    trackCard.append(el('div', 'track-empty', `${token} was not found. It may have been collected already, or the token is wrong.`));
    return;
  }
  const st = d.status;
  const resolved = st === 'ready' && d.complaint && d.complaint.state === 'resolved';   // a complaint that the shop has fixed
  const hero = el('div', 'track-hero ' + st);
  hero.append(el('div', 'track-token', token));
  let headline, sub;
  if (st === 'waiting') {
    headline = `You are #${d.ahead + 1} in the queue`;
    sub = d.ahead === 0 ? 'You are next!' : `${d.ahead} order${d.ahead === 1 ? '' : 's'} ahead of you (${d.sheetsAhead} sheet${d.sheetsAhead === 1 ? '' : 's'} to print first).`;
  } else if (st === 'printing') {
    headline = 'Your order is being printed now';
    sub = 'It will be ready soon. This page changes to "Ready for pickup" by itself.';
  } else if (st === 'complaint') {
    headline = 'Your complaint has been sent';
    sub = 'The shop is looking into it. This page changes by itself when it is fixed.';
  } else if (st === 'ready') {
    headline = resolved ? 'Fixed! Ready for pickup again' : 'Ready for pickup!';
    sub = `Go to the counter and show token ${token}.`;
  } else {
    headline = 'Collected. Thank you for using PrintEase!';
    sub = 'This order is complete.';
  }
  hero.append(el('div', 'track-headline', headline), el('div', 'track-sub', sub));
  trackCard.appendChild(hero);
  if (st === 'complaint') {
    const mine = savedComplaint(token);
    const nPhotos = d.complaint ? d.complaint.images : 0;
    if ((mine && mine.text) || nPhotos) {
      trackCard.append(el('div', 'complaint-label', 'Your message to the shop'));
      if (mine && mine.text) trackCard.append(el('div', 'complaint-quote', mine.text));
      if (nPhotos) trackCard.append(el('div', 'complaint-label', `📷 ${nPhotos} photo${nPhotos === 1 ? '' : 's'} attached`));
    }
  }

  const steps = (st === 'complaint' || resolved) ? [
    { label: 'Order collected', note: 'You picked it up', done: true },
    { label: 'Complaint received', note: 'Sent to the shop', done: true },
    { label: 'Being fixed', note: 'The shop is checking your order', done: resolved, current: st === 'complaint' },
    { label: 'Ready to collect again', note: 'Collect from the counter', done: false, current: resolved },
  ] : [
    { label: 'Payment confirmed', note: `₹${d.amount} paid`, done: true },
    { label: 'In the queue', note: 'Waiting for your turn', done: st !== 'waiting', current: st === 'waiting' },
    { label: 'Printing', note: `${d.sheets} sheet${d.sheets === 1 ? '' : 's'}`, done: st === 'ready' || st === 'picked_up', current: st === 'printing' },
    { label: 'Ready for pickup', note: 'Collect from the counter', done: st === 'picked_up', current: st === 'ready' },
  ];
  const list = el('ol', 'track-steps');
  steps.forEach(s => {
    const li = el('li', s.done ? 'done' : s.current ? 'current' : '');
    li.append(el('span', 'step-dot', s.done ? '✓' : ''), el('span', 'step-text'));
    li.querySelector('.step-text').append(el('strong', '', s.label), el('small', '', s.note));
    list.appendChild(li);
  });
  trackCard.appendChild(list);
  if (st === 'picked_up' && d.canComplain) trackCard.appendChild(complaintBox(token));
  trackCard.appendChild(el('div', 'track-updated', 'Updated ' + new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit' })));
}

// ---------- complaint box (shown after pick-up) ----------
const COMPLAINT_MAX_CHARS = 2000;
const COMPLAINT_MAX_PHOTOS = 3;
const PHOTO_TARGET_BYTES = 900 * 1024;   // every photo is shrunk to about this size before it is sent

// The message is not shown by the public tracking page (it is private), so this device remembers what the student sent.
function savedComplaint(token) {
  try { return JSON.parse(localStorage.getItem('printeaseComplaint:' + token) || 'null'); } catch (e) { return null; }
}
function saveComplaint(token, text) {
  try { localStorage.setItem('printeaseComplaint:' + token, JSON.stringify({ text })); } catch (e) { /* storage blocked: the message just is not shown again */ }
}

// Shrinks a photo (max 1600 px wide or high, JPEG) so that it uploads quickly. This also removes hidden data such as the location.
async function shrinkPhoto(file) {
  if (!/^image\//.test(file.type)) throw new Error(`${file.name} is not an image`);
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch (e) { throw new Error(`${file.name} cannot be opened. Please use a JPG, PNG or WebP photo.`); }
  let scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  for (let attempt = 0; attempt < 6; attempt++) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const quality = Math.max(0.5, 0.85 - attempt * 0.07);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= PHOTO_TARGET_BYTES) { bitmap.close && bitmap.close(); return blob; }
    scale *= 0.8;
  }
  bitmap.close && bitmap.close();
  throw new Error(`${file.name} is too large. Please choose a smaller photo.`);
}
const blobToDataUrl = blob => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(new Error('Could not read the photo'));
  r.readAsDataURL(blob);
});

function complaintBox(token) {
  const box = el('div', 'complaint-box');
  box.append(
    el('h3', '', 'Any issue with this order?'),
    el('p', '', 'If something is wrong with your print, tell us here. You can also add photos to show the problem. The shop will look into it and fix it.')
  );
  const area = document.createElement('textarea');
  area.className = 'name-input';
  area.maxLength = COMPLAINT_MAX_CHARS;
  area.rows = 5;
  area.placeholder = 'Describe the issue, e.g. page 2 is blurry or a page is missing';
  area.setAttribute('aria-label', 'Describe the issue with your order');

  const photos = [];   // { blob, url }
  const strip = el('div', 'complaint-photos');
  const picker = document.createElement('input');
  picker.type = 'file';
  picker.accept = 'image/*';
  picker.multiple = true;
  picker.hidden = true;
  const addBtn = el('button', 'ctrl-btn', '📷 Add photos');
  addBtn.type = 'button';
  const photoNote = el('span', 'complaint-count', `Up to ${COMPLAINT_MAX_PHOTOS} photos`);
  const count = el('span', 'complaint-count', `0 / ${COMPLAINT_MAX_CHARS}`);
  const send = el('button', 'apply-range-btn', 'Send complaint');
  send.type = 'button';
  send.disabled = true;
  const error = el('div', 'upload-error');
  error.hidden = true;
  const showError = msg => { error.textContent = msg; error.hidden = !msg; };
  const refresh = () => {
    count.textContent = `${area.value.length} / ${COMPLAINT_MAX_CHARS}`;
    send.disabled = !(area.value.trim() || photos.length);
    addBtn.disabled = photos.length >= COMPLAINT_MAX_PHOTOS;
    strip.hidden = !photos.length;
  };
  const drawPhotos = () => {
    strip.innerHTML = '';
    photos.forEach((p, i) => {
      const tile = el('div', 'complaint-photo');
      const img = document.createElement('img');
      img.src = p.url;
      img.alt = `Photo ${i + 1}`;
      const rm = el('button', '', '×');
      rm.type = 'button';
      rm.setAttribute('aria-label', `Remove photo ${i + 1}`);
      rm.addEventListener('click', () => { URL.revokeObjectURL(p.url); photos.splice(i, 1); drawPhotos(); refresh(); showError(''); });
      tile.append(img, rm);
      strip.appendChild(tile);
    });
  };
  area.addEventListener('input', () => { refresh(); showError(''); });
  addBtn.addEventListener('click', () => picker.click());
  picker.addEventListener('change', async () => {
    const files = [...picker.files];
    picker.value = '';
    showError('');
    if (files.length > COMPLAINT_MAX_PHOTOS - photos.length) showError(`You can attach up to ${COMPLAINT_MAX_PHOTOS} photos.`);
    addBtn.disabled = true;
    for (const file of files.slice(0, COMPLAINT_MAX_PHOTOS - photos.length)) {
      try {
        const blob = await shrinkPhoto(file);
        photos.push({ blob, url: URL.createObjectURL(blob) });
      } catch (err) { showError(err.message); }
    }
    drawPhotos();
    refresh();
  });
  send.addEventListener('click', async () => {
    const text = area.value.trim();
    if (!text && !photos.length) return;
    send.disabled = true; addBtn.disabled = true; area.disabled = true;
    send.textContent = photos.length ? 'Sending photos…' : 'Sending…';
    showError('');
    try {
      const images = [];
      for (const p of photos) images.push(await blobToDataUrl(p.blob));
      await callApi('/api/track/' + encodeURIComponent(token) + '/complaint', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, images }),
      });
      saveComplaint(token, text);
      photos.forEach(p => URL.revokeObjectURL(p.url));
      lastTrackSig = '';
      pollTick(true);   // the card switches to "Your complaint has been sent"
    } catch (err) {
      showError(err.message);
      area.disabled = false;
      send.textContent = 'Send complaint';
      refresh();
    }
  });
  const row = el('div', 'complaint-row');
  row.append(count, send);
  const photoRow = el('div', 'complaint-row');
  photoRow.append(addBtn, photoNote);
  strip.hidden = true;
  box.append(area, row, photoRow, strip, picker, error);
  return box;
}

function updateBadge(d) {
  const badge = document.getElementById('trackBadge');
  let text = '', cls = '';
  if (d && !d.gone) {
    if (d.status === 'ready') { text = 'Ready!'; cls = 'ready'; }
    else if (d.status === 'printing') { text = 'Printing'; }
    else if (d.status === 'complaint') { text = 'In review'; }
    else if (d.status === 'waiting') { text = `#${d.ahead + 1}`; }
  }
  badge.hidden = !text;
  badge.textContent = text;
  badge.className = 'nav-badge ' + cls;
  document.title = cls === 'ready' ? '✅ Order ready – PrintEase' : BASE_TITLE;
}

async function pollTick(force) {
  if (document.hidden && !force) return;
  const token = currentView === 'track' ? trackToken : savedTokens()[0];
  if (!token) return;
  try {
    const d = await fetchTrack(token);
    lastStatus[token] = d.gone ? 'gone' : d.status;
    if (token === savedTokens()[0]) updateBadge(d);
    if (currentView === 'track' && token === trackToken) renderTrack(token, d);
  } catch (e) { /* offline: try again on the next tick */ }
}

function refreshTrackNow() {
  renderTrackTabs();
  trackCard.innerHTML = '';
  if (trackToken) { const sp = el('div', 'pe-spinner'); sp.setAttribute('role', 'status'); sp.setAttribute('aria-label', 'Loading'); trackCard.append(sp); }
  else renderTrack('', null);
  pollTick(true);
}

document.getElementById('trackForm').addEventListener('submit', e => {
  e.preventDefault();
  let v = document.getElementById('trackInput').value.trim().toUpperCase();
  if (/^\d{1,7}$/.test(v)) v = 'PE-' + v.padStart(3, '0');
  if (!/^PE-\d{3,7}$/.test(v)) { renderTrack(v, { gone: true }); return; }
  saveToken(v);
  trackToken = v;
  document.getElementById('trackInput').value = '';
  refreshTrackNow();
});

setInterval(pollTick, 5000);

function onViewShown(name) {
  saveConfigSoon();
  updateSavedNote();
  if (name === 'track') {
    if (!trackToken) trackToken = savedTokens()[0] || '';
    refreshTrackNow();
  }
}

/* ---------- start ---------- */
const firstView = viewFromAddress();
// until the saved draft is loaded, a refresh on the settings/pay pages shows the upload page
showView(firstView === 'pay' || firstView === 'config' ? 'upload' : firstView);
restoreDraft(firstView);
pollTick(true);

updateAll();



/* ---------- shop closed notice (shown when the student first enters the order pages) ---------- */
async function warnIfShopPaused() {
  let open = true;
  try { open = (await callApi('/api/shop-status')).open; } catch (err) { return; }
  if (open || payModal.open) return;
  openModal({
    icon: '⏸️',
    title: 'Shop is closed right now',
    text: 'The shop is not taking orders at the moment. You can still upload and customise your files and keep them ready. Place the order once the shop opens.',
    buttons: [{ label: 'OK, got it', action: () => payModal.close() }]
  });
}


/* ---------- light / dark switch (every page that shows the switch) ---------- */
(function () {
  const root = document.documentElement;
  const buttons = document.querySelectorAll('.theme-toggle');
  function paint() {
    const light = root.getAttribute('data-theme') === 'light';
    buttons.forEach(b => b.setAttribute('aria-checked', light ? 'true' : 'false'));
  }
  buttons.forEach(b => b.addEventListener('click', () => {
    const light = root.getAttribute('data-theme') !== 'light';
    if (light) root.setAttribute('data-theme', 'light'); else root.removeAttribute('data-theme');
    try { localStorage.setItem('printeaseTheme', light ? 'light' : 'dark'); } catch (e) {}
    paint();
  }));
  paint();
})();
