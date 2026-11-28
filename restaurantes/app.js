'use strict';

/* ---------- Base de datos (IndexedDB, todo en el móvil) ---------- */
const DB_NAME = 'mis-restaurantes';
const STORE = 'restaurants';
let dbPromise;

function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    let result;
    const r = fn(store);
    if (r) r.onsuccess = () => { result = r.result; };
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

const db = {
  all: () => tx('readonly', s => s.getAll()),
  get: id => tx('readonly', s => s.get(id)),
  put: rec => tx('readwrite', s => s.put(rec)),
  del: id => tx('readwrite', s => s.delete(id)),
};

/* ---------- Utilidades ---------- */
const $ = (sel, el = document) => el.querySelector(sel);
const view = $('#view');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const today = () => new Date().toISOString().slice(0, 10);

const STAR_PATH = 'M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3 6.1 20.6l1.3-6.6L2.5 9.4l6.6-.8z';
const starSvg = () => `<svg viewBox="0 0 24 24"><path d="${STAR_PATH}" fill="currentColor"/></svg>`;
function starsHtml(n) {
  let h = '<span class="stars" aria-label="' + n + ' de 5 estrellas">';
  for (let i = 1; i <= 5; i++) h += `<span class="${i <= n ? '' : 'off'}">${starSvg()}</span>`;
  return h + '</span>';
}

function formatDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
}

// URLs de objetos para las fotos; se liberan al cambiar de pantalla
let objectUrls = [];
function blobUrl(blob) {
  const u = URL.createObjectURL(blob);
  objectUrls.push(u);
  return u;
}
function releaseUrls() {
  objectUrls.forEach(u => URL.revokeObjectURL(u));
  objectUrls = [];
}

// Reduce las fotos para que no ocupen demasiado (máx. 1600 px, JPEG)
async function compressImage(file) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const max = 1600;
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close && bmp.close();
    return await new Promise(res => canvas.toBlob(b => res(b || file), 'image/jpeg', 0.82));
  } catch {
    return file;
  }
}

function extractUrl(text) {
  const m = String(text || '').match(/https?:\/\/\S+/);
  return m ? m[0] : '';
}

function mapsHref(r) {
  if (r.mapsUrl) return r.mapsUrl;
  const q = [r.name, r.address].filter(Boolean).join(' ');
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
}

/* ---------- Navegación ---------- */
const backBtn = $('#backBtn');
const fab = $('#fab');
backBtn.onclick = () => (history.length > 1 ? history.back() : (location.hash = '#/'));
fab.onclick = () => (location.hash = '#/nuevo');

function setChrome(title, { back = false, showFab = false } = {}) {
  $('#title').textContent = title;
  backBtn.hidden = !back;
  fab.hidden = !showFab;
  window.scrollTo(0, 0);
}

let listState = { q: '', sort: 'recent' };
let shared = null; // datos recibidos al compartir desde Google Maps

async function router() {
  releaseUrls();
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  try {
    if (parts[0] === 'nuevo') return renderForm(null);
    if (parts[0] === 'editar' && parts[1]) return renderForm(await db.get(parts[1]));
    if (parts[0] === 'r' && parts[1]) return renderDetail(parts[1]);
    return renderList();
  } catch (e) {
    console.error(e);
    view.innerHTML = `<p class="empty">Algo ha fallado: ${esc(e.message)}</p>`;
  }
}
window.addEventListener('hashchange', router);

/* ---------- Lista ---------- */
async function renderList() {
  setChrome('Mis Restaurantes', { showFab: true });
  const all = await db.all();

  if (!all.length) {
    view.innerHTML = `<div class="empty"><div class="big">🍽️</div>
      <p>Aún no has guardado ningún restaurante.</p>
      <p>Pulsa <b>+</b> para añadir el primero.</p></div>`;
    return;
  }

  view.innerHTML = `
    <div class="toolbar">
      <input id="q" type="search" placeholder="Buscar…" value="${esc(listState.q)}" aria-label="Buscar">
      <select id="sort" aria-label="Ordenar">
        <option value="recent">Recientes</option>
        <option value="rating">Mejor nota</option>
        <option value="name">Nombre A-Z</option>
      </select>
    </div>
    <div class="count" id="count"></div>
    <div class="list" id="list"></div>`;
  $('#sort').value = listState.sort;

  const draw = () => {
    releaseUrls();
    const q = listState.q.trim().toLowerCase();
    let items = all.filter(r => !q || [r.name, r.address, r.comment].join(' ').toLowerCase().includes(q));
    const byDate = (a, b) => (b.visitedAt || '').localeCompare(a.visitedAt || '') || b.createdAt - a.createdAt;
    if (listState.sort === 'rating') items.sort((a, b) => b.rating - a.rating || byDate(a, b));
    else if (listState.sort === 'name') items.sort((a, b) => a.name.localeCompare(b.name, 'es'));
    else items.sort(byDate);

    $('#count').textContent = `${items.length} ${items.length === 1 ? 'restaurante' : 'restaurantes'}`;
    $('#list').innerHTML = items.map(r => `
      <a class="card" href="#/r/${esc(r.id)}">
        ${r.photos && r.photos.length
          ? `<img class="thumb" src="${blobUrl(r.photos[0])}" alt="">`
          : `<div class="thumb">🍴</div>`}
        <div class="card-body">
          <div class="card-title">${esc(r.name)}</div>
          ${starsHtml(r.rating)}
          <div class="card-meta">${esc(r.address || formatDate(r.visitedAt))}</div>
        </div>
      </a>`).join('') || '<p class="empty">Nada coincide con la búsqueda.</p>';
  };

  $('#q').oninput = e => { listState.q = e.target.value; draw(); };
  $('#sort').onchange = e => { listState.sort = e.target.value; draw(); };
  draw();
}

/* ---------- Detalle ---------- */
async function renderDetail(id) {
  const r = await db.get(id);
  if (!r) { location.replace('#/'); return; }
  setChrome(r.name, { back: true });

  const photos = r.photos || [];
  const urls = photos.map(blobUrl);
  view.innerHTML = `
    ${urls.length ? `<div class="hero"><img src="${urls[0]}" alt="" data-i="0"></div>` : ''}
    <div class="detail">
      <h2>${esc(r.name)}</h2>
      ${starsHtml(r.rating)}
      <div class="date">${r.visitedAt ? 'Visitado el ' + esc(formatDate(r.visitedAt)) : ''}${r.address ? '<br>' + esc(r.address) : ''}</div>
      <div class="row">
        <a class="btn" href="${esc(mapsHref(r))}" target="_blank" rel="noopener">📍 Abrir en Maps</a>
        <a class="btn btn-ghost" href="#/editar/${esc(r.id)}">Editar</a>
      </div>
      ${r.comment ? `<div class="comment">${esc(r.comment)}</div>` : ''}
      ${urls.length > 1 ? `<div class="section-title">Fotos (${urls.length})</div>
        <div class="photos gallery">${urls.map((u, i) => `<div class="photo"><img src="${u}" alt="" data-i="${i}"></div>`).join('')}</div>` : ''}
      <div class="actions"><button class="btn btn-danger" id="delBtn">Eliminar restaurante</button></div>
    </div>`;

  view.querySelectorAll('img[data-i]').forEach(img => {
    img.onclick = () => openLightbox(urls[+img.dataset.i]);
  });
  $('#delBtn').onclick = async () => {
    if (!confirm(`¿Eliminar «${r.name}»? No se puede deshacer.`)) return;
    await db.del(r.id);
    toast('Restaurante eliminado');
    location.replace('#/');
  };
}

function openLightbox(src) {
  const lb = document.createElement('div');
  lb.className = 'lightbox';
  lb.innerHTML = `<img src="${src}" alt="">`;
  lb.onclick = () => lb.remove();
  document.body.appendChild(lb);
}

/* ---------- Formulario (nuevo / editar) ---------- */
function renderForm(existing) {
  const isNew = !existing;
  const r = existing ? { ...existing, photos: [...(existing.photos || [])] } : {
    id: uid(), name: '', rating: 0, mapsUrl: '', address: '', comment: '',
    visitedAt: today(), photos: [], createdAt: Date.now(),
  };
  if (isNew && shared) {
    r.mapsUrl = shared.url;
    r.name = shared.name;
    shared = null;
  }
  setChrome(isNew ? 'Nuevo restaurante' : 'Editar', { back: true });

  view.innerHTML = `
    <form class="form" id="form" novalidate>
      <label class="field"><span>Nombre *</span>
        <input name="name" required autocomplete="off" placeholder="Ej. Casa Lucio" value="${esc(r.name)}">
      </label>

      <div class="field"><span>Puntuación *</span>
        <div class="star-input" id="stars" role="radiogroup" aria-label="Puntuación">
          ${[1, 2, 3, 4, 5].map(i => `<button type="button" data-v="${i}" aria-label="${i} estrellas">${starSvg()}</button>`).join('')}
        </div>
      </div>

      <label class="field"><span>Enlace de Google Maps</span>
        <input name="mapsUrl" type="url" inputmode="url" placeholder="https://maps.app.goo.gl/…" value="${esc(r.mapsUrl)}">
        <div class="row">
          <button type="button" class="btn btn-ghost btn-small" id="pasteBtn">Pegar enlace</button>
          <button type="button" class="btn btn-ghost btn-small" id="findBtn">Buscar en Maps</button>
        </div>
        <span class="hint">En Google Maps pulsa «Compartir» → «Copiar enlace» y pégalo aquí. Si instalas la app, también puedes compartir directamente desde Maps a «Restaurantes».</span>
      </label>

      <label class="field"><span>Dirección (opcional)</span>
        <input name="address" autocomplete="off" placeholder="Calle, ciudad…" value="${esc(r.address)}">
      </label>

      <label class="field"><span>Fecha de la visita</span>
        <input name="visitedAt" type="date" value="${esc(r.visitedAt)}">
      </label>

      <div class="field"><span>Fotos (opcional)</span>
        <div class="photos" id="photos"></div>
        <input id="photoInput" type="file" accept="image/*" multiple hidden>
      </div>

      <label class="field"><span>Comentario (opcional)</span>
        <textarea name="comment" placeholder="¿Qué pediste? ¿Volverías?">${esc(r.comment)}</textarea>
      </label>

      <div class="actions">
        <button class="btn" type="submit" id="saveBtn">Guardar</button>
      </div>
    </form>`;

  const form = $('#form');

  // Estrellas
  const starBtns = [...view.querySelectorAll('#stars button')];
  const paintStars = () => starBtns.forEach(b => {
    const on = +b.dataset.v <= r.rating;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(+b.dataset.v === r.rating));
  });
  starBtns.forEach(b => b.onclick = () => { r.rating = +b.dataset.v; paintStars(); });
  paintStars();

  // Maps
  $('#pasteBtn').onclick = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const url = extractUrl(text);
      if (!url) return toast('No hay ningún enlace copiado');
      form.mapsUrl.value = url;
      toast('Enlace pegado');
    } catch {
      toast('Mantén pulsado el campo y elige «Pegar»');
      form.mapsUrl.focus();
    }
  };
  $('#findBtn').onclick = () => {
    const q = [form.name.value, form.address.value].filter(Boolean).join(' ');
    if (!q) return toast('Escribe primero el nombre');
    window.open('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q), '_blank', 'noopener');
  };

  // Fotos
  const photosEl = $('#photos');
  const photoInput = $('#photoInput');
  const drawPhotos = () => {
    releaseUrls();
    photosEl.innerHTML = r.photos.map((p, i) => `
      <div class="photo"><img src="${blobUrl(p)}" alt="">
        <button type="button" class="del" data-i="${i}" aria-label="Quitar foto">×</button></div>`).join('')
      + `<div class="add-photo" id="addPhoto" role="button" tabindex="0"><div><b>+</b>Añadir foto</div></div>`;
    photosEl.querySelectorAll('.del').forEach(b => b.onclick = () => { r.photos.splice(+b.dataset.i, 1); drawPhotos(); });
    $('#addPhoto').onclick = () => photoInput.click();
  };
  photoInput.onchange = async () => {
    const files = [...photoInput.files];
    photoInput.value = '';
    if (!files.length) return;
    toast('Procesando fotos…');
    for (const f of files) r.photos.push(await compressImage(f));
    drawPhotos();
  };
  drawPhotos();

  // Guardar
  form.onsubmit = async e => {
    e.preventDefault();
    const name = form.name.value.trim();
    if (!name) { toast('Pon el nombre del restaurante'); form.name.focus(); return; }
    if (!r.rating) { toast('Elige una puntuación'); return; }
    const mapsRaw = form.mapsUrl.value.trim();
    const rec = {
      ...r,
      name,
      mapsUrl: mapsRaw ? (extractUrl(mapsRaw) || '') : '',
      address: form.address.value.trim(),
      visitedAt: form.visitedAt.value,
      comment: form.comment.value.trim(),
      updatedAt: Date.now(),
    };
    $('#saveBtn').disabled = true;
    try {
      await db.put(rec);
      toast('Guardado');
      location.replace('#/r/' + rec.id);
    } catch (err) {
      $('#saveBtn').disabled = false;
      toast('No se pudo guardar: ' + err.message);
    }
  };
}

/* ---------- Copia de seguridad ---------- */
const menu = $('#menu');
$('#menuBtn').onclick = () => menu.showModal();
menu.querySelector('[data-close]').onclick = () => menu.close();
menu.addEventListener('click', e => { if (e.target === menu) menu.close(); });

const blobToDataUrl = b => new Promise((res, rej) => {
  const fr = new FileReader();
  fr.onload = () => res(fr.result);
  fr.onerror = () => rej(fr.error);
  fr.readAsDataURL(b);
});
const dataUrlToBlob = async u => (await fetch(u)).blob();

$('#exportBtn').onclick = async () => {
  const all = await db.all();
  const out = [];
  for (const r of all) out.push({ ...r, photos: await Promise.all((r.photos || []).map(blobToDataUrl)) });
  const blob = new Blob([JSON.stringify({ app: 'mis-restaurantes', version: 1, restaurants: out })], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `restaurantes-${today()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  menu.close();
  toast(`Exportados ${out.length} restaurantes`);
};

$('#importInput').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const list = Array.isArray(data) ? data : data.restaurants;
    if (!Array.isArray(list)) throw new Error('archivo no válido');
    let n = 0;
    for (const r of list) {
      if (!r || !r.id || !r.name) continue;
      const photos = await Promise.all((r.photos || []).filter(p => typeof p === 'string' && p.startsWith('data:image/')).map(dataUrlToBlob));
      await db.put({
        id: String(r.id), name: String(r.name), rating: Math.max(1, Math.min(5, +r.rating || 1)),
        mapsUrl: String(r.mapsUrl || ''), address: String(r.address || ''), comment: String(r.comment || ''),
        visitedAt: String(r.visitedAt || ''), createdAt: +r.createdAt || Date.now(), updatedAt: Date.now(), photos,
      });
      n++;
    }
    menu.close();
    toast(`Importados ${n} restaurantes`);
    router();
  } catch (err) {
    toast('No se pudo importar: ' + err.message);
  }
};

/* ---------- Compartir desde Google Maps ---------- */
(function handleShare() {
  const p = new URLSearchParams(location.search);
  if (!p.has('share')) return;
  const text = [p.get('text'), p.get('url')].filter(Boolean).join('\n');
  const url = extractUrl(p.get('url')) || extractUrl(text);
  // Maps suele compartir "Nombre del sitio\nhttps://maps.app.goo.gl/…"
  let name = (p.get('title') || '').trim();
  if (!name) name = (p.get('text') || '').split('\n').map(s => s.trim()).find(s => s && !/^https?:\/\//.test(s)) || '';
  shared = { url, name };
  history.replaceState(null, '', location.pathname + '#/nuevo');
})();

/* ---------- Arranque ---------- */
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
router();
