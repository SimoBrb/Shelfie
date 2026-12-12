'use strict';
const STATUS = { tbr: 'Da leggere', reading: 'In lettura', read: 'Letto', dnf: 'Abbandonato' };
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let books = [], filter = 'all', cur = null, rating = 0, stream = null, timer = null;

/* ---------- Database locale (IndexedDB) ---------- */
const dbp = new Promise((res, rej) => {
  const r = indexedDB.open('biblioteca', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('books', { keyPath: 'isbn' });
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
const tx = async (mode, fn) => {
  const db = await dbp;
  return new Promise((res, rej) => {
    const t = db.transaction('books', mode);
    const req = fn(t.objectStore('books'));
    t.oncomplete = () => res(req && req.result);
    t.onerror = () => rej(t.error);
  });
};
const all = () => tx('readonly', s => s.getAll());
const put = b => tx('readwrite', s => s.put(b));
const del = k => tx('readwrite', s => s.delete(k));
const putMany = arr => tx('readwrite', s => { arr.forEach(b => s.put(b)); });

/* ---------- ISBN ---------- */
const sum13 = s => [...s].reduce((a, d, i) => a + +d * (i % 2 ? 3 : 1), 0);
const isbn10to13 = s => { const b = '978' + s.slice(0, 9); return b + ((10 - sum13(b) % 10) % 10); };
function normIsbn(raw) {
  const s = String(raw).replace(/[\s-]/g, '').toUpperCase();
  if (/^\d{9}[\dX]$/.test(s)) return isbn10to13(s);
  return /^97[89]\d{10}$/.test(s) && sum13(s) % 10 === 0 ? s : null;
}

/* ---------- Metadati: Open Library, poi Google Books ---------- */
async function lookup(isbn) {
  try {
    const r = await fetch(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`);
    const d = (await r.json())['ISBN:' + isbn];
    if (d && d.title) return {
      title: d.title + (d.subtitle ? ': ' + d.subtitle : ''),
      authors: (d.authors || []).map(a => a.name).join(', '),
      publisher: d.publishers?.[0]?.name || '',
      year: (d.publish_date || '').match(/\d{4}/)?.[0] || '',
      pages: d.number_of_pages || null,
      cover: d.cover?.medium || ''
    };
  } catch (e) { /* passa alla fonte successiva */ }
  try {
    const r = await fetch(`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}`);
    const v = (await r.json()).items?.[0]?.volumeInfo;
    if (v && v.title) return {
      title: v.title + (v.subtitle ? ': ' + v.subtitle : ''),
      authors: (v.authors || []).join(', '),
      publisher: v.publisher || '',
      year: (v.publishedDate || '').slice(0, 4),
      pages: v.pageCount || null,
      cover: (v.imageLinks?.thumbnail || '').replace('http:', 'https:')
    };
  } catch (e) { /* non trovato */ }
  return null;
}

async function addIsbn(isbn, status) {
  if (books.some(b => b.isbn === isbn)) return toast('Già in libreria');
  const m = await lookup(isbn);
  const b = { isbn, status, rating: 0, review: '', added: Date.now(),
    ...(m || { title: 'ISBN ' + isbn, authors: '', publisher: '', year: '', pages: null, cover: '' }) };
  if (books.some(x => x.isbn === isbn)) return;
  await put(b); books.push(b); render();
  toast(m ? 'Aggiunto: ' + b.title : 'Non trovato: apri il libro e completa i dati');
}

/* ---------- Interfaccia ---------- */
function toast(msg) {
  const t = $('#toast');
  (document.querySelector('dialog[open]') || document.body).append(t);
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toast.id); toast.id = setTimeout(() => t.classList.remove('on'), 2200);
}

const row = b => `<button class="book s-${esc(b.status)}" data-i="${esc(b.isbn)}">
  ${b.cover ? `<img src="${esc(b.cover)}" alt="" loading="lazy">` : '<div class="ph"></div>'}
  <span class="t"><b>${esc(b.title)}</b><i>${esc(b.authors)}</i>
  <small>${b.rating ? `<span class="star">${'★'.repeat(b.rating)}</span> ` : ''}${STATUS[b.status] || ''}</small></span></button>`;

function render() {
  const q = $('#q').value.trim().toLowerCase();
  const list = books
    .filter(b => (filter === 'all' || b.status === filter) && (!q || `${b.title} ${b.authors} ${b.isbn}`.toLowerCase().includes(q)))
    .sort((a, b) => b.added - a.added);
  $('#count').textContent = books.length || '';
  $('#list').innerHTML = list.length ? list.map(row).join('')
    : `<p class="empty">${books.length ? 'Nessun libro con questi filtri.' : 'La libreria è vuota. Tocca Scansiona e inquadra il codice a barre sul retro di un libro.'}</p>`;
}

const opts = Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
$('#scanStatus').innerHTML = opts; $('#fStatus').innerHTML = opts;
$('#chips').innerHTML = [['all', 'Tutti'], ...Object.entries(STATUS)]
  .map(([k, v]) => `<button class="chip" data-f="${k}" aria-pressed="${k === filter}">${v}</button>`).join('');
$('#chips').onclick = e => {
  const c = e.target.closest('.chip'); if (!c) return;
  filter = c.dataset.f;
  document.querySelectorAll('.chip').forEach(x => x.setAttribute('aria-pressed', x === c));
  render();
};
$('#q').oninput = render;
$('#list').addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.style.visibility = 'hidden'; }, true);

/* ---------- Scheda libro ---------- */
const paintStars = () => $('#fStars').innerHTML = [1, 2, 3, 4, 5]
  .map(n => `<button type="button" data-r="${n}" class="${n <= rating ? 'on' : ''}" aria-label="${n} stelle">★</button>`).join('');
$('#fStars').onclick = e => {
  const n = +e.target.dataset.r; if (!n) return;
  rating = rating === n ? 0 : n; paintStars();
};
$('#list').onclick = e => {
  const el = e.target.closest('.book'); if (!el) return;
  cur = books.find(b => b.isbn === el.dataset.i); rating = cur.rating || 0;
  $('#fTitle').value = cur.title; $('#fAuthors').value = cur.authors;
  $('#fMeta').textContent = [cur.publisher, cur.year, cur.pages && cur.pages + ' pagine', 'ISBN ' + cur.isbn].filter(Boolean).join(', ');
  $('#fStatus').value = cur.status; $('#fReview').value = cur.review || '';
  paintStars(); $('#bookDlg').showModal();
};
$('#fSave').onclick = async () => {
  Object.assign(cur, { title: $('#fTitle').value.trim() || cur.title, authors: $('#fAuthors').value.trim(),
    status: $('#fStatus').value, rating, review: $('#fReview').value });
  await put(cur); render(); $('#bookDlg').close(); toast('Salvato');
};
$('#fDel').onclick = async () => {
  if (!confirm('Eliminare questo libro?')) return;
  await del(cur.isbn); books = books.filter(b => b !== cur); render(); $('#bookDlg').close();
};
$('#fClose').onclick = () => $('#bookDlg').close();

/* ---------- Scanner (BarcodeDetector di Chrome per Android) ---------- */
async function openScan() {
  const msg = $('#scanMsg'), v = $('#video');
  msg.textContent = 'Inquadra il codice a barre sul retro del libro.';
  $('#scanDlg').showModal();
  if (!('BarcodeDetector' in window)) { msg.textContent = 'Scansione non supportata da questo browser: usa Chrome o scrivi l’ISBN.'; return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
  } catch (e) { msg.textContent = 'Camera non disponibile: consenti l’accesso alla camera per questo sito.'; return; }
  v.srcObject = stream; await v.play();
  const detector = new BarcodeDetector({ formats: ['ean_13'] }), seen = new Set();
  timer = setInterval(async () => {
    if (v.readyState < 2) return;
    try {
      for (const c of await detector.detect(v)) {
        const isbn = normIsbn(c.rawValue);
        if (isbn && !seen.has(isbn)) { seen.add(isbn); navigator.vibrate?.(60); addIsbn(isbn, $('#scanStatus').value); }
      }
    } catch (e) { /* frame non leggibile */ }
  }, 250);
}
$('#scanDlg').addEventListener('close', () => {
  clearInterval(timer); stream?.getTracks().forEach(t => t.stop()); stream = null; $('#video').srcObject = null;
});
$('#scanBtn').onclick = openScan;
$('#scanClose').onclick = () => $('#scanDlg').close();
$('#manualBtn').onclick = () => {
  const isbn = normIsbn($('#manual').value);
  if (!isbn) return toast('ISBN non valido: controlla le cifre');
  $('#manual').value = ''; addIsbn(isbn, $('#scanStatus').value);
};

/* ---------- Backup ---------- */
$('#backupBtn').onclick = () => $('#backupDlg').showModal();
$('#backupClose').onclick = () => $('#backupDlg').close();
$('#exportBtn').onclick = () => {
  const blob = new Blob([JSON.stringify({ version: 1, books }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `biblioteca-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$('#importFile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    const ok = ((Array.isArray(d) ? d : d.books) || []).filter(b => b && b.isbn && b.title);
    await putMany(ok); books = await all(); render(); toast(`Importati ${ok.length} libri`);
  } catch (err) { toast('File non valido'); }
  e.target.value = '';
};

/* ---------- Avvio ---------- */
(async () => {
  try { books = await all(); } catch (e) { toast('Archivio non disponibile in questo browser'); }
  render();
  navigator.storage?.persist?.();
})();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
