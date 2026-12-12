'use strict';
const STATUS = { tbr: 'To read', reading: 'Reading', read: 'Read', dnf: 'Dropped' };
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let books = [], filter = 'all', cur = null, rating = 0, stream = null, timer = null;

/* ---------- Local database (IndexedDB) ---------- */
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

/* ---------- Metadata: Google Books + Open Library, merged ---------- */
const cfg = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
const setCfg = (k, v) => { try { localStorage.setItem(k, v.trim()); } catch (e) { /* storage blocked */ } };
const yr = s => String(s || '').match(/\d{4}/)?.[0] || '';
const nonLatin = s => /[\u0370-\u1DFF\u2E80-\uFFFF]/.test(String(s || ''));
const isbn13to10 = s => {
  if (!s.startsWith('978')) return '';
  const b = s.slice(3, 12), t = [...b].reduce((a, d, i) => a + +d * (10 - i), 0), c = (11 - t % 11) % 11;
  return b + (c === 10 ? 'X' : c);
};

async function viaGoogle(isbn) {
  const key = cfg('gkey'), i10 = isbn13to10(isbn);
  for (const q of ['isbn:' + isbn, isbn, i10 && 'isbn:' + i10]) {
    if (!q) continue;
    const r = await fetch(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&country=IT&maxResults=5${key ? '&key=' + encodeURIComponent(key) : ''}`);
    if (r.status === 429 || r.status === 403)
      throw new Error(key ? `Google Books refused the request (${r.status}): check your key and quota` : 'Google Books is rate-limiting requests: add an API key in Settings');
    if (!r.ok) continue;
    const items = (await r.json()).items || [];
    const hit = q.startsWith('isbn:') ? items[0]
      : items.find(it => (it.volumeInfo.industryIdentifiers || []).some(x => x.identifier === isbn || x.identifier === i10));
    const v = hit?.volumeInfo;
    if (v?.title) return {
      title: v.title + (v.subtitle ? ': ' + v.subtitle : ''), authors: (v.authors || []).join(', '),
      publisher: v.publisher || '', year: yr(v.publishedDate), pages: v.pageCount || null,
      cover: (v.imageLinks?.thumbnail || '').replace('http:', 'https:')
    };
  }
  return null;
}

async function viaOL(isbn) {
  const r = await fetch(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`);
  const d = r.ok ? (await r.json())['ISBN:' + isbn] : null;
  if (d?.title) return {
    title: d.title + (d.subtitle ? ': ' + d.subtitle : ''), authors: (d.authors || []).map(a => a.name).join(', '),
    publisher: d.publishers?.[0]?.name || '', year: yr(d.publish_date), pages: d.number_of_pages || null,
    cover: d.cover?.medium || ''
  };
  const s = await fetch(`https://openlibrary.org/search.json?q=isbn:${isbn}&fields=title,author_name,publisher,number_of_pages_median,cover_i&limit=1`);
  const w = s.ok ? (await s.json()).docs?.[0] : null;
  return w?.title ? {
    title: w.title, authors: (w.author_name || []).join(', '), publisher: w.publisher?.[0] || '', year: '',
    pages: w.number_of_pages_median || null, cover: w.cover_i ? `https://covers.openlibrary.org/b/id/${w.cover_i}-M.jpg` : ''
  } : null;
}

async function lookup(isbn) {
  const srcs = [['Google Books', viaGoogle], ['Open Library', viaOL]];
  const res = await Promise.allSettled(srcs.map(([n, f]) => f(isbn).catch(e => { throw new Error(e instanceof TypeError ? n + ' is unreachable' : e.message); })));
  const got = [], errs = [];
  res.forEach((r, i) => {
    if (r.status === 'rejected') errs.push(r.reason.message);
    else if (r.value) got.push({ ...r.value, src: srcs[i][0] });
  });
  if (!got.length) return { m: null, errs };
  const m = { covers: got.map(g => g.cover).filter(Boolean), src: got.map(g => g.src).join(' + ') };
  for (const k of ['title', 'authors', 'publisher', 'year', 'pages']) {
    const vals = got.map(g => g[k]);
    m[k] = (k === 'title' || k === 'authors' ? vals.find(v => v && !nonLatin(v)) : null) || vals.find(Boolean) || (k === 'pages' ? null : '');
  }
  return { m, errs };
}

const coverList = b => [...new Set([b.cover, ...(b.covers || []),
  `https://covers.openlibrary.org/b/isbn/${b.isbn}-M.jpg?default=false`,
  `https://books.google.com/books/content?vid=ISBN${b.isbn}&printsec=frontcover&img=1&zoom=1`].filter(Boolean))];

const isBlank = (b, k) => !b[k] || (k === 'title' && /^ISBN \d/.test(b[k]));
const mergeMeta = (b, m) => {
  for (const k of ['title', 'authors', 'publisher', 'year', 'pages']) {
    const bad = isBlank(b, k) || ((k === 'title' || k === 'authors') && nonLatin(b[k]) && m[k] && !nonLatin(m[k]));
    if (bad && m[k]) b[k] = m[k];
  }
  b.covers = m.covers; b.src = m.src;
};

async function addNow(isbn, status) {
  if (books.some(b => b.isbn === isbn)) return toast('Already in your library');
  const { m, errs } = await lookup(isbn);
  const b = { isbn, status, rating: 0, review: '', added: Date.now(),
    ...(m || { title: 'ISBN ' + isbn, authors: '', publisher: '', year: '', pages: null }) };
  await put(b); books.push(b); render();
  toast(m ? 'Added: ' + b.title : 'Not found' + (errs[0] ? ': ' + errs[0] : '. Open the book to fill in the details'));
}
let queue = Promise.resolve();
const addIsbn = (isbn, status) => (queue = queue.then(() => addNow(isbn, status)).catch(() => toast('Something went wrong, try again')));

/* ---------- UI ---------- */
function toast(msg) {
  const t = $('#toast');
  ([...document.querySelectorAll('dialog[open]')].pop() || document.body).append(t);
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toast.id); toast.id = setTimeout(() => t.classList.remove('on'), 2200);
}

const row = b => `<button class="book s-${esc(b.status)}" data-i="${esc(b.isbn)}">
  <img src="${esc(coverList(b)[0])}" data-b="${esc(b.isbn)}" data-n="1" alt="" loading="lazy">
  <span class="t"><b>${esc(b.title)}</b><i>${esc(b.authors)}</i>
  <small>${b.rating ? `<span class="star">${'★'.repeat(b.rating)}</span> ` : ''}${STATUS[b.status] || ''}</small></span></button>`;

function render() {
  const q = $('#q').value.trim().toLowerCase();
  const list = books
    .filter(b => (filter === 'all' || b.status === filter) && (!q || `${b.title} ${b.authors} ${b.isbn}`.toLowerCase().includes(q)))
    .sort((a, b) => b.added - a.added);
  $('#count').textContent = books.length || '';
  $('#list').innerHTML = list.length ? list.map(row).join('')
    : `<p class="empty">${books.length ? 'No books match these filters.' : 'Your library is empty. Tap Scan and point the camera at the barcode on the back of a book.'}</p>`;
}

const opts = Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
$('#scanStatus').innerHTML = opts; $('#fStatus').innerHTML = opts;
$('#chips').innerHTML = [['all', 'All'], ...Object.entries(STATUS)]
  .map(([k, v]) => `<button class="chip" data-f="${k}" aria-pressed="${k === filter}">${v}</button>`).join('');
$('#chips').onclick = e => {
  const c = e.target.closest('.chip'); if (!c) return;
  filter = c.dataset.f;
  document.querySelectorAll('.chip').forEach(x => x.setAttribute('aria-pressed', x === c));
  render();
};
$('#q').oninput = render;
const nextCover = img => {
  const b = books.find(x => x.isbn === img.dataset.b), list = b ? coverList(b) : [], n = +img.dataset.n;
  if (list[n]) { img.dataset.n = n + 1; img.src = list[n]; } else img.style.visibility = 'hidden';
};
$('#list').addEventListener('error', e => { if (e.target.tagName === 'IMG') nextCover(e.target); }, true);
$('#list').addEventListener('load', e => { if (e.target.tagName === 'IMG' && e.target.naturalWidth <= 1) nextCover(e.target); }, true);

/* ---------- Book details ---------- */
const paintStars = () => $('#fStars').innerHTML = [1, 2, 3, 4, 5]
  .map(n => `<button type="button" data-r="${n}" class="${n <= rating ? 'on' : ''}" aria-label="${n} stars">★</button>`).join('');
$('#fStars').onclick = e => {
  const n = +e.target.dataset.r; if (!n) return;
  rating = rating === n ? 0 : n; paintStars();
};
const fillForm = () => {
  $('#fTitle').value = cur.title; $('#fAuthors').value = cur.authors;
  $('#fMeta').textContent = [cur.publisher, cur.year, cur.pages && cur.pages + ' pages', /^\d/.test(cur.isbn) && 'ISBN ' + cur.isbn, cur.src && 'via ' + cur.src].filter(Boolean).join(', ');
};
$('#fRetry').onclick = async () => {
  if (!/^\d/.test(cur.isbn)) return toast('This book has no ISBN to look up');
  toast('Looking up…');
  const { m, errs } = await lookup(cur.isbn);
  if (!m) return toast('Still not found' + (errs[0] ? ': ' + errs[0] : ''));
  mergeMeta(cur, m); await put(cur); render(); fillForm(); toast('Updated from ' + m.src);
};
$('#list').onclick = e => {
  const el = e.target.closest('.book'); if (!el) return;
  cur = books.find(b => b.isbn === el.dataset.i); rating = cur.rating || 0;
  fillForm();
  $('#fStatus').value = cur.status; $('#fReview').value = cur.review || '';
  paintStars(); $('#bookDlg').showModal();
};
$('#fSave').onclick = async () => {
  Object.assign(cur, { title: $('#fTitle').value.trim() || cur.title, authors: $('#fAuthors').value.trim(),
    status: $('#fStatus').value, rating, review: $('#fReview').value });
  await put(cur); render(); $('#bookDlg').close(); toast('Saved');
};
$('#fDel').onclick = async () => {
  if (!confirm('Delete this book?')) return;
  await del(cur.isbn); books = books.filter(b => b !== cur); render(); $('#bookDlg').close();
};
$('#fClose').onclick = () => $('#bookDlg').close();

/* ---------- Scanner (Chrome for Android's BarcodeDetector) ---------- */
async function openScan() {
  const msg = $('#scanMsg'), v = $('#video');
  msg.textContent = 'Point the camera at the barcode on the back of the book.';
  $('#scanDlg').showModal();
  if (!('BarcodeDetector' in window)) { msg.textContent = 'Scanning isn’t supported in this browser: use Chrome or type the ISBN.'; return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
  } catch (e) { msg.textContent = 'Camera unavailable: allow camera access for this site.'; return; }
  v.srcObject = stream; await v.play();
  const detector = new BarcodeDetector({ formats: ['ean_13'] }), seen = new Set();
  timer = setInterval(async () => {
    if (v.readyState < 2) return;
    try {
      for (const c of await detector.detect(v)) {
        const isbn = normIsbn(c.rawValue);
        if (isbn && !seen.has(isbn)) { seen.add(isbn); navigator.vibrate?.(60); addIsbn(isbn, $('#scanStatus').value); }
      }
    } catch (e) { /* unreadable frame */ }
  }, 250);
}
$('#scanDlg').addEventListener('close', () => {
  clearInterval(timer); stream?.getTracks().forEach(t => t.stop()); stream = null; $('#video').srcObject = null;
});
$('#scanBtn').onclick = openScan;
$('#scanClose').onclick = () => $('#scanDlg').close();
$('#manualBtn').onclick = () => {
  const isbn = normIsbn($('#manual').value);
  if (!isbn) return toast('Invalid ISBN: check the digits');
  $('#manual').value = ''; addIsbn(isbn, $('#scanStatus').value);
};

/* ---------- Backup ---------- */
$('#backupBtn').onclick = () => { $('#gkey').value = cfg('gkey'); $('#backupDlg').showModal(); };
$('#saveKey').onclick = () => { setCfg('gkey', $('#gkey').value); toast('Key saved'); };
$('#retryAll').onclick = async () => {
  setCfg('gkey', $('#gkey').value);
  const miss = books.filter(b => /^\d/.test(b.isbn) && (/^ISBN \d/.test(b.title) || nonLatin(b.authors)));
  if (!miss.length) return toast('Nothing to retry');
  let ok = 0;
  for (const [i, b] of miss.entries()) {
    toast(`Retrying ${i + 1} of ${miss.length}…`);
    const { m } = await lookup(b.isbn);
    if (m) { mergeMeta(b, m); await put(b); ok++; }
    await new Promise(r => setTimeout(r, 600));
  }
  render(); toast(`Found ${ok} of ${miss.length}`);
};
$('#backupClose').onclick = () => $('#backupDlg').close();
$('#exportBtn').onclick = () => {
  const blob = new Blob([JSON.stringify({ version: 1, books }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `library-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$('#importFile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    const ok = ((Array.isArray(d) ? d : d.books) || []).filter(b => b && b.isbn && b.title);
    await putMany(ok); books = await all(); render(); toast(`Imported ${ok.length} books`);
  } catch (err) { toast('Invalid file'); }
  e.target.value = '';
};

/* ---------- Search by title ---------- */
let findMode = 'fix', found = [];
async function searchBooks(q) {
  const key = cfg('gkey');
  const g = fetch(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&country=IT&printType=books&maxResults=10${key ? '&key=' + encodeURIComponent(key) : ''}`)
    .then(async r => {
      if (!r.ok) throw new Error(r.status === 429 || r.status === 403 ? 'Google Books is rate-limiting requests: add an API key in Settings' : 'Google Books error ' + r.status);
      return ((await r.json()).items || []).map(it => {
        const v = it.volumeInfo;
        return { title: v.title + (v.subtitle ? ': ' + v.subtitle : ''), authors: (v.authors || []).join(', '), publisher: v.publisher || '',
          year: yr(v.publishedDate), pages: v.pageCount || null, cover: (v.imageLinks?.thumbnail || '').replace('http:', 'https:'),
          isbn: (v.industryIdentifiers || []).find(x => x.type === 'ISBN_13')?.identifier || '', src: 'Google Books' };
      });
    });
  const o = fetch(`https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&fields=title,author_name,publisher,isbn,number_of_pages_median,cover_i&limit=10`)
    .then(async r => {
      if (!r.ok) throw new Error('Open Library error ' + r.status);
      return ((await r.json()).docs || []).map(w => ({ title: w.title, authors: (w.author_name || []).join(', '), publisher: w.publisher?.[0] || '',
        year: '', pages: w.number_of_pages_median || null, cover: w.cover_i ? `https://covers.openlibrary.org/b/id/${w.cover_i}-M.jpg` : '',
        isbn: (w.isbn || []).find(x => /^97[89]\d{10}$/.test(x)) || '', src: 'Open Library' }));
    });
  const [rg, ro] = await Promise.allSettled([g, o]);
  const bad = [rg, ro].find(r => r.status === 'rejected');
  return { list: [...(rg.value || []), ...(ro.value || [])].filter(x => x.title),
    err: bad && (bad.reason instanceof TypeError ? 'A source is unreachable' : bad.reason.message) };
}
const resRow = (r, i) => `<button class="book s-none" data-r="${i}">${r.cover ? `<img src="${esc(r.cover)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : '<div class="ph"></div>'}
  <span class="t"><b>${esc(r.title)}</b><i>${esc(r.authors)}</i><small>${esc([r.publisher, r.year, r.src].filter(Boolean).join(', '))}</small></span></button>`;
async function doFind() {
  const q = $('#findQ').value.trim(); if (!q) return;
  $('#findRes').innerHTML = '<p class="hint">Searching…</p>';
  const { list, err } = await searchBooks(q);
  found = list;
  $('#findRes').innerHTML = (list.length ? list.map(resRow).join('') : '<p class="empty">No results. Try fewer words, for example just the title.</p>')
    + (err ? `<p class="hint">${esc(err)}</p>` : '');
}
function openFind(mode, q = '') {
  findMode = mode; found = []; $('#findQ').value = q; $('#findRes').innerHTML = '';
  $('#findDlg').showModal(); if (q) doFind();
}
$('#fFind').onclick = () => openFind('fix', [cur.title, cur.authors].filter(t => t && !/^ISBN \d/.test(t)).join(' '));
$('#addByTitle').onclick = () => openFind('add');
$('#findGo').onclick = doFind;
$('#findQ').onkeydown = e => { if (e.key === 'Enter') doFind(); };
$('#findClose').onclick = () => $('#findDlg').close();
$('#findRes').onclick = async e => {
  const el = e.target.closest('.book'); if (!el) return;
  const r = found[+el.dataset.r], covers = r.cover ? [r.cover] : [];
  if (findMode === 'fix') {
    Object.assign(cur, { title: r.title, authors: r.authors, publisher: r.publisher, year: r.year, pages: r.pages, covers, src: r.src + ' (picked by title)' });
    await put(cur); render(); fillForm(); $('#findDlg').close(); toast('Updated');
  } else {
    const isbn = r.isbn || 't' + Date.now();
    if (books.some(b => b.isbn === isbn)) return toast('Already in your library');
    const b = { isbn, status: $('#scanStatus').value, rating: 0, review: '', added: Date.now(),
      title: r.title, authors: r.authors, publisher: r.publisher, year: r.year, pages: r.pages, covers, src: r.src };
    await put(b); books.push(b); render(); toast('Added: ' + b.title);
  }
};

/* ---------- Startup ---------- */
(async () => {
  try { books = await all(); } catch (e) { toast('Storage isn’t available in this browser'); }
  render();
  navigator.storage?.persist?.();
})();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
