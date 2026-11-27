/* Yukis Kikis · Panel de administración (Etapa 1)
   Firebase: Auth (correo/contraseña) + Firestore. La página pública lee `config/site` y escribe `orders/*`. */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { initializeFirestore, getFirestore, persistentLocalCache, persistentMultipleTabManager, doc, collection, query, where, orderBy, limit, onSnapshot, getDocs, setDoc, updateDoc, runTransaction } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const firebaseConfig = {
  apiKey: 'AIzaSyBGKEdHsQ3fJJf_cyt5Nb1aOlniVm_VNGk',
  authDomain: 'yukis-kikis.firebaseapp.com',
  databaseURL: 'https://yukis-kikis-default-rtdb.firebaseio.com',
  projectId: 'yukis-kikis',
  storageBucket: 'yukis-kikis.firebasestorage.app',
  messagingSenderId: '794082140087',
  appId: '1:794082140087:web:87f0b492a699f10b685232'
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
/* Caché en el equipo: al reabrir el panel solo se leen los pedidos que cambiaron (ahorra lecturas). Long-polling automático para datos móviles (4G). */
let db;
try { db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }), experimentalAutoDetectLongPolling: true }); }
catch (_) { try { db = initializeFirestore(app, { experimentalAutoDetectLongPolling: true }); } catch (__) { db = getFirestore(app); } }

const TZ = 'America/Monterrey';
const SITE_URL = location.pathname.includes('/admin/') ? '../index.html' : './index.html';
const PUESTOS = Array.isArray(window.YK_PUESTOS) ? window.YK_PUESTOS : [];
const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const STATUSES = [['nuevo', 'Nuevo'], ['preparando', 'Preparando'], ['listo', 'Listo'], ['entregado', 'Entregado']];
const STATUS_LABEL = { nuevo: 'Nuevo', preparando: 'Preparando', listo: 'Listo', entregado: 'Entregado', cancelado: 'Cancelado' };
const PAY_LABEL = { cash: 'Efectivo', card: 'Tarjeta', transfer: 'Transferencia', '': 'Sin definir' };

const PRICE_GROUPS = [
  { title: 'Crepa y waffle', rows: [
    ['crepa_base', 'Crepa dulce', 'Incluye 2 toppings', 80], ['waffle_base', 'Waffle', 'Incluye 2 toppings', 80],
    ['extra_topping', 'Topping extra', 'Crepa dulce, waffle y fresas', 10]] },
  { title: 'Crepa salada', rows: [
    ['salada_base', 'Jamón + Philadelphia', '', 80], ['salada_manchego', 'Con queso manchego', '', 90], ['salada_extra', 'Extra (peperoni, piña, champiñones)', 'Cada uno', 15]] },
  { title: 'Fresas con crema', rows: [
    ['fresas_chica', 'Chica', '', 80], ['fresas_grande', 'Grande', '', 100], ['fresas_jumbo', 'Jumbo', '', 130]] },
  { title: 'Yuki', rows: [
    ['yuki_chica', 'Chica', 'Hasta 2 sabores', 40], ['yuki_mediana', 'Mediana', 'Hasta 3 sabores', 50], ['yuki_grande', 'Grande', 'Hasta 4 sabores', 90],
    ['diablito_extra', 'Sabor extra con Diablito', 'Cada uno', 10]] }
];
const DEFAULTS = {};
PRICE_GROUPS.forEach((g) => g.rows.forEach((r) => { DEFAULTS[r[0]] = r[3]; }));

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 2, minimumFractionDigits: 0 }).format(Number(n) || 0);
const store = { get: (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* ignore */ } } };

function todayStr() {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
  catch (_) { return new Date().toISOString().slice(0, 10); }
}
function todayDay() {
  try {
    const w = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short' }).format(new Date());
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(w);
  } catch (_) { return new Date().getDay(); }
}
function fmtDate(ms) {
  try { return new Intl.DateTimeFormat('es-MX', { timeZone: TZ, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(ms)); }
  catch (_) { return ''; }
}

/* ---------- Estado ---------- */
const S = {
  user: null, tab: 'orders', filter: 'active', orders: [], ordersReady: false, config: {}, configReady: false,
  unsubs: [], days: Math.min(7, Math.max(1, +store.get('yk_days') || 2)), winFrom: '', sumsDocs: {}, sumsFrom: '', sumsAt: 0, sumWritten: {}, at: null, view: store.get('yk_view') || 'all', chk: { checked: {}, custom: {} }, chkOpen: new Set(), sound: store.get('yk_sound') !== '0', draft: null, ed: null, priceDraft: null, noticeDraft: null, online: true
};
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}
function beep() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    [880, 1175].forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.2, ctx.currentTime + i * 0.18);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.18 + 0.16);
      o.start(ctx.currentTime + i * 0.18); o.stop(ctx.currentTime + i * 0.18 + 0.17);
    });
  } catch (_) { /* ignore */ }
}
const errText = (e) => (e && /permission|insufficient/i.test(e.code + ' ' + e.message)
  ? 'Sin permiso: revisa las reglas de Firestore y que entraste con el correo autorizado.' : 'No se pudo guardar. Revisa tu conexión e intenta otra vez.');

/* ---------- Sesión ---------- */
const loginEl = $('#login'), appEl = $('#app');
$('#l-email').value = store.get('yk_email') || '';
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#l-error'); err.hidden = true;
  const btn = $('#l-btn'); btn.disabled = true; btn.textContent = 'Entrando…';
  try {
    const email = $('#l-email').value.trim();
    await signInWithEmailAndPassword(auth, email, $('#l-pass').value);
    store.set('yk_email', email);
  } catch (ex) {
    const c = String(ex && ex.code || '');
    err.textContent = /invalid-credential|wrong-password|user-not-found|invalid-email/.test(c) ? 'Correo o contraseña incorrectos.'
      : /too-many/.test(c) ? 'Demasiados intentos. Espera unos minutos.'
      : /network/.test(c) ? 'Sin conexión. Intenta de nuevo.' : 'No se pudo entrar. Intenta de nuevo.';
    err.hidden = false;
  } finally { btn.disabled = false; btn.textContent = 'Entrar'; }
});

onAuthStateChanged(auth, (user) => {
  S.user = user;
  S.unsubs.forEach((u) => { try { u(); } catch (_) { /* ignore */ } });
  S.unsubs = []; S.orders = []; S.ordersReady = false; S.configReady = false;
  loginEl.hidden = !!user; appEl.hidden = !user;
  if (!user) return;
  loadAt(); subscribe();
  render(); updateAtChip();
  if (!atToday()) openWhere();
});

function subscribe() {
  const onErr = (e) => { S.online = false; setConn(); toast(errText(e)); };
  subscribeChecklist();
  S.unsubs.push(onSnapshot(doc(db, 'config', 'site'), (snap) => {
    const first = !S.configReady; S.config = (snap.exists() ? snap.data() : {}) || {}; S.configReady = true; S.online = true; setConn();
    if (first || S.tab === 'stalls') render();
  }, onErr));
  subscribeOrders();
}
/* Solo se cargan los pedidos de los últimos N días (hoy, ayer…). Lo anterior vive en las estadísticas por día y en el Excel. */
function subscribeOrders() {
  if (S.ordUnsub) { try { S.ordUnsub(); } catch (_) { /* ignore */ } S.unsubs = S.unsubs.filter((u) => u !== S.ordUnsub); S.ordUnsub = null; S.resub = true; }
  S.winFrom = addDays(todayStr(), -(S.days - 1));
  const onErr = (e) => { S.online = false; setConn(); toast(errText(e)); };
  const un = onSnapshot(query(collection(db, 'orders'), where('date', '>=', S.winFrom), orderBy('date', 'desc'), limit(2500)), (snap) => {
    const prev = new Set(S.orders.map((o) => o.code));
    const list = [];
    snap.forEach((d) => list.push({ ...d.data(), code: d.id }));
    list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const quiet = S.resub; S.resub = false;
    if (S.ordersReady && !quiet) {
      const fresh = list.filter((o) => !prev.has(o.code) && o.status === 'nuevo' && o.source !== 'local');
      if (fresh.length) {
        if (S.sound) beep();
        try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch (_) { /* ignore */ }
        toast(`🔔 Pedido nuevo ${fresh[0].code}${fresh[0].name ? ' · ' + fresh[0].name : ''}`);
      }
    }
    S.orders = list; S.ordersReady = true; S.online = true; setConn();
    updateBadge();
    assignNumbers();
    scheduleSums();
    if (S.tab === 'orders' && $('#sheet').hidden) render();   // no pisa la hoja abierta ni lo que escribes en otras pestañas
  }, onErr);
  S.ordUnsub = un; S.unsubs.push(un);
}
function ensureWindow() { if (S.user && S.winFrom && S.winFrom !== addDays(todayStr(), -(S.days - 1))) { subscribeOrders(); } }
document.addEventListener('visibilitychange', () => { if (!document.hidden) ensureWindow(); });
setInterval(ensureWindow, 300000);

/* ---------- Resumen por día (stats/AAAA-MM-DD): hace posible ver meses y años sin bajar todos los pedidos ---------- */
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
function summarize(orders) {
  const spots = {};
  for (const o of orders) {
    const id = orderSpot(o);
    const s = spots[id] = spots[id] || { n: 0, sales: 0, canc: 0, pay: {}, cats: {}, prods: {}, combos: {}, hours: {} };
    if (o.status === 'cancelado') { s.canc++; continue; }
    const tot = Number(o.total) || 0;
    s.n++; s.sales = r2(s.sales + tot);
    const pk = o.pay || 'none'; s.pay[pk] = r2((s.pay[pk] || 0) + tot);
    (o.items || []).forEach((i) => {
      const q = Number(i.qty) || 0, nm = String(i.name || '').slice(0, 60), c = catOf(nm);
      s.cats[c] = (s.cats[c] || 0) + q; s.prods[nm] = (s.prods[nm] || 0) + q;
      if ((i.lines || []).length) { const k = (nm + ': ' + i.lines.join(' + ')).slice(0, 110); s.combos[k] = (s.combos[k] || 0) + q; }
    });
    try { const h = new Intl.DateTimeFormat('es-MX', { timeZone: TZ, hour: 'numeric', hour12: false }).format(new Date(o.createdAt)); const hk = String(parseInt(h, 10) % 24); s.hours[hk] = (s.hours[hk] || 0) + 1; } catch (_) { /* ignore */ }
  }
  Object.values(spots).forEach((s) => { s.combos = Object.fromEntries(Object.entries(s.combos).sort((a, b) => b[1] - a[1]).slice(0, 30)); });
  return spots;
}
function liveSums() {
  const by = {};
  S.orders.forEach((o) => { if (o.date) (by[o.date] = by[o.date] || []).push(o); });
  const out = {}; Object.keys(by).forEach((d) => { out[d] = summarize(by[d]); });
  return out;
}
const allSums = () => ({ ...S.sumsDocs, ...liveSums() });
let sumTimer;
function scheduleSums() { clearTimeout(sumTimer); sumTimer = setTimeout(writeSums, 15000); }
async function writeSums() {
  if (!S.user || !S.ordersReady) return;
  const live = liveSums();
  for (const [date, spots] of Object.entries(live)) {
    const js = JSON.stringify(spots); if (S.sumWritten[date] === js) continue;
    try { await setDoc(doc(db, 'stats', date), { date, spots, updatedAt: Date.now() }); S.sumWritten[date] = js; }
    catch (ex) { if (!S.sumWarned) { S.sumWarned = true; toast('Para guardar el historial, publica de nuevo las reglas de Firestore (incluyen stats/).'); } return; }
  }
}
async function ensureSums() {
  const t = todayStr(), r = S.range || '7';
  const from = r === 'all' ? '0000-00-00' : addDays(t, r === 'today' ? -28 : -Math.max(28, ({ 7: 6, 30: 29, 180: 179, 365: 364 })[r] || 6));
  if (S.sumsFrom && S.sumsFrom <= from && Date.now() - S.sumsAt < 120000) return;
  S.sumsLoading = true;
  try {
    const snap = await getDocs(query(collection(db, 'stats'), where('date', '>=', from), orderBy('date')));
    const docs = {}; snap.forEach((d) => { docs[d.id] = (d.data() || {}).spots || {}; });
    S.sumsDocs = docs; S.sumsFrom = from; S.sumsAt = Date.now(); S.sumsErr = false;
  } catch (_) { S.sumsErr = true; }
  S.sumsLoading = false;
}
function statsRefresh() { render(); ensureSums().then(() => { if (S.tab === 'stats') render(); }); }
function subscribeChecklist() {
  try {
    S.unsubs.push(onSnapshot(doc(db, 'private', 'checklist'), (snap) => {
      const d = snap.exists() ? snap.data() : {};
      S.chk = { checked: d.checked || {}, custom: d.custom || {} };
      const ae = document.activeElement;
      if (S.tab === 'more' && !(ae && ae.closest && ae.closest('.chk'))) render();
    }, () => { /* sin permiso todavía: la lista sigue funcionando en este equipo */ }));
  } catch (_) { /* ignore */ }
}
function setConn() { const c = $('#conn'); c.classList.toggle('off', !S.online || !navigator.onLine); }
window.addEventListener('online', () => { setConn(); }); window.addEventListener('offline', setConn);
function updateBadge() {
  const n = S.orders.filter((o) => o.status === 'nuevo').length;
  const b = $('#badge'); b.hidden = !n; b.textContent = n;
  document.title = n ? `(${n}) Yukis Kikis · Panel` : 'Yukis Kikis · Panel';
}

/* ---------- Tabs ---------- */
$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  S.tab = b.dataset.tab;
  [...$('#tabs').children].forEach((x) => x.classList.toggle('on', x === b));
  S.priceDraft = null; S.noticeDraft = null;
  ensureWindow();
  if (S.tab === 'stats') statsRefresh(); else render();
  window.scrollTo(0, 0);
});

function render() {
  if (!S.user) return;
  const titles = { orders: 'Pedidos', stalls: 'Puestos de hoy', prices: 'Productos', stats: 'Estadísticas', more: 'Más' };
  $('#top-title').textContent = titles[S.tab];
  const v = $('#view');
  v.innerHTML = ({ orders: viewOrders, stalls: viewStalls, prices: viewPrices, stats: viewStats, more: viewMore })[S.tab]();
  updateBadge();
}

/* ---------- Pedidos ---------- */
const CAT = window.YK_CAT;
const isActive = (o) => o.status === 'nuevo' || o.status === 'preparando' || o.status === 'listo';
const FILTERS = [['active', 'Activos'], ['done', 'Entregados'], ['cancel', 'Cancelados'], ['all', 'Todos']];
const numLabel = (o) => (o.num ? `Pedido ${o.num}` : 'Pedido nuevo');
const payTag = (o) => (o.status === 'cancelado' ? '' : o.paid ? '<span class="tag paid">Pagado</span>' : '<span class="tag pend">Pendiente de pago</span>');
const addrString = (a) => [a.calle && `${a.calle}${a.numero ? ' #' + a.numero : ''}`, a.colonia && `Col. ${a.colonia}`, a.cp && `C.P. ${a.cp}`, a.ref && `Ref: ${a.ref}`].filter(Boolean).join(', ');
const clean = (x) => JSON.parse(JSON.stringify(x));

/* ---------- Dónde estamos hoy (local / carritos / puestos) ---------- */
const LOCAL_SPOT = { id: 'local', short: 'Nuestro local' };
const stallsOf = (day) => PUESTOS.filter((s) => s.day === day);
const allSpots = () => [LOCAL_SPOT, ...PUESTOS.map((s) => ({ id: s.id, short: s.short || s.name }))];
const spotName = (id, fb) => (id === 'local' ? 'Nuestro local' : id === 'domicilio' ? 'Domicilio' : ((allSpots().find((s) => s.id === id) || {}).short || fb || id || 'Sin lugar'));
const orderSpot = (o) => (o.mode === 'delivery' ? 'domicilio' : (o.placeId || 'otro'));
const todaySpots = () => [LOCAL_SPOT, ...stallsOf(todayDay()).map((s) => ({ id: s.id, short: s.short || s.name }))];
function loadAt() { try { const a = JSON.parse(store.get('yk_at') || 'null'); S.at = a && a.date === todayStr() ? a : null; } catch (_) { S.at = null; } }
function atToday() { if (S.at && S.at.date !== todayStr()) S.at = null; return S.at ? S.at.id : ''; }
function setAt(id) { S.at = { id, date: todayStr() }; store.set('yk_at', JSON.stringify(S.at)); updateAtChip(); }
function updateAtChip() {
  const c = $('#at-chip'); if (!c) return;
  const id = atToday();
  c.textContent = id ? '📍 ' + spotName(id) : '📍 ¿Dónde estás?';
  c.classList.toggle('warn', !id);
}
function setView(v) { S.view = v || 'all'; store.set('yk_view', S.view); }
const filterView = (list) => (S.view === 'all' ? list : list.filter((o) => orderSpot(o) === S.view));
const viewLabel = () => (S.view === 'all' ? 'Todos los puestos y el local' : spotName(S.view));
const viewChoices = () => [['all', 'Todos'], ...allSpots().map((s) => [s.id, s.short]), ['domicilio', 'Domicilio']];
const viewChips = () => `<div class="chips">${viewChoices().map(([id, l]) => `<button class="chip place ${S.view === id ? 'on' : ''}" data-view="${esc(id)}">${esc(l)}</button>`).join('')}</div>`;
function openWhere() {
  S.where = true; S.ed = null;
  const cur = atToday(), today = todaySpots(), tIds = new Set(today.map((s) => s.id));
  const btn = (s) => `<button class="spot ${cur === s.id ? 'on' : ''}" data-at="${esc(s.id)}">${s.id === 'local' ? '🏠' : '🛒'} ${esc(s.short)}${cur === s.id ? ' ✓' : ''}</button>`;
  const others = allSpots().filter((s) => !tIds.has(s.id));
  $('#sheet2 .sheet-card').innerHTML = `<div class="sheet-head"><h2>📍 ¿Dónde estás hoy?</h2><button class="x" data-where-close aria-label="Cerrar">✕</button></div>
    <p class="muted">Los pedidos que crees desde el panel se anotarán en este lugar. Hoy es ${esc(DAY_NAMES[todayDay()])}.</p>
    <div class="spots">${today.map(btn).join('')}</div>
    ${others.length ? `<details class="card"><summary>Otro día / otro puesto</summary><div class="spots">${others.map(btn).join('')}</div></details>` : ''}`;
  $('#sheet2').hidden = false;
}
function closeWhere() { S.where = false; $('#sheet2').hidden = true; }

function viewOrders() {
  const t = todayStr();
  const mine = filterView(S.orders);
  const today = mine.filter((o) => o.date === t && o.status !== 'cancelado');
  const sales = today.reduce((a, o) => a + (Number(o.total) || 0), 0);
  const f = S.filter;
  let list = mine.filter((o) => (f === 'all' ? true : f === 'active' ? isActive(o) : f === 'done' ? o.status === 'entregado' : o.status === 'cancelado'));
  if (f === 'active') list = list.slice().sort((a, b) => a.createdAt - b.createdAt);   // el más antiguo primero
  let lastDate = '';
  const rows = list.map((o) => {
    const head = f !== 'active' && o.date !== lastDate ? `<h3 class="dayh">${esc(o.date)}</h3>` : '';
    lastDate = o.date;
    return head + orderCard(o);
  }).join('');
  const chip = ([id, label]) => `<button class="chip ${f === id ? 'on' : ''}" data-filter="${id}">${label}${id === 'active' ? ` (${mine.filter(isActive).length})` : ''}</button>`;
  return `<button class="btn yellow" data-act="new-order" style="width:100%">➕ Nuevo pedido (hacerlo desde aquí)</button>
    ${viewChips()}
    <div class="stats"><div class="stat"><b>${today.length}</b><small>Pedidos hoy · ${esc(S.view === 'all' ? 'todos' : viewLabel())}</small></div><div class="stat"><b>${money(sales)}</b><small>Ventas hoy</small></div></div>
    <div class="chips">${FILTERS.map(chip).join('')}</div>
    <p class="muted" style="margin:4px 0">Mostrando ${S.days === 1 ? 'los pedidos de hoy' : 'hoy y los últimos ' + (S.days - 1) + ' día(s)'}. Lo anterior está en Stats y Excel (Más).</p>
    ${!S.ordersReady ? '<p class="empty">Cargando…</p>' : rows || '<p class="empty">No hay pedidos aquí todavía. 🧇</p>'}`;
}
function orderCard(o) {
  const items = (o.items || []).map((i) => `${i.qty}× ${i.name}`).join(', ');
  const where = o.mode === 'delivery' ? '🛵 Domicilio' : `🛍️ ${spotName(orderSpot(o), o.place)}`;
  const done = (o.items || []).filter((i) => i.done).length, tot = (o.items || []).length;
  return `<button class="order s-${esc(o.status)}" data-order="${esc(o.code)}">
    <div class="row"><span class="code">${esc(numLabel(o))}${o.name ? ' · ' + esc(o.name) : ''}</span><span class="total">${money(o.total)}</span></div>
    <div class="sum">${esc(items)}</div>
    <div class="row"><span class="muted">${esc(where)} · ${esc(PAY_LABEL[o.pay] || '')} · ${fmtDate(o.createdAt)}</span></div>
    <div><span class="tag ${esc(o.status)}">${esc(STATUS_LABEL[o.status] || o.status)}</span> ${payTag(o)}${done ? ` <span class="tag">✔ ${done}/${tot}</span>` : ''}${o.adminNotes ? ' <span class="tag">📝</span>' : ''}</div>
  </button>`;
}

/* Número de pedido: contador por día (counters/AAAA-MM-DD) que comparten la página y el panel. */
const maxNum = (date) => S.orders.filter((o) => o.date === date).reduce((a, o) => Math.max(a, o.num || 0), 0);
let numBusy = false, numAgain = false;
async function assignNumbers() {
  if (numBusy) { numAgain = true; return; }
  numBusy = true;
  try {
    do {
      numAgain = false;
      // 1) el contador del día nunca debe ir por debajo de los números ya usados
      const dates = [...new Set(S.orders.filter((o) => o.num).map((o) => o.date))].sort().slice(-2);
      for (const date of dates) {
        const mx = maxNum(date); if (S.synced && S.synced[date] === mx) continue;
        try { await runTransaction(db, async (tx) => { const ref = doc(db, 'counters', date); const sn = await tx.get(ref); if ((sn.exists() ? sn.data().n : 0) < mx) tx.set(ref, { n: mx }); }); (S.synced = S.synced || {})[date] = mx; } catch (_) { /* se reintenta luego */ }
      }
      // 2) pedidos que aún no tienen número
      const pending = S.orders.filter((o) => !o.num).sort((a, b) => a.createdAt - b.createdAt);
      for (const o of pending) {
        try {
          o.num = await runTransaction(db, async (tx) => {
            const ref = doc(db, 'counters', o.date); const sn = await tx.get(ref);
            const n = Math.max(sn.exists() ? sn.data().n : 0, maxNum(o.date)) + 1;
            tx.set(ref, { n }); tx.update(doc(db, 'orders', o.code), { num: n }); return n;
          });
        } catch (_) { return; }
      }
    } while (numAgain);
  } finally { numBusy = false; }
}

/* Hoja de detalle (pedido existente o nuevo) */
function openOrder(code) {
  const o = S.orders.find((x) => x.code === code); if (!o) return;
  S.draft = clean(o);
  S.draft.items = S.draft.items || []; S.draft.addr = S.draft.addr || {};
  drawSheet(); $('#sheet').hidden = false;
}
function openNew() {
  S.draft = { isNew: true, name: '', phone: '', mode: 'pickup', placeId: atToday() || 'local', place: spotName(atToday() || 'local'), address: '', addr: {}, pay: 'cash', paid: false, items: [], notes: '', adminNotes: '', extraCharge: 0, status: 'nuevo', source: 'local', date: todayStr() };
  drawSheet(); $('#sheet').hidden = false;
}
function closeSheet() { $('#sheet').hidden = true; $('#sheet2').hidden = true; S.where = false; S.draft = null; S.ed = null; render(); }
function calc(d) {
  const sub = d.items.reduce((a, i) => a + (Number(i.price) || 0) * (Number(i.qty) || 0), 0);
  return { sub, total: sub + (Number(d.extraCharge) || 0) };
}
function placeOptions() {
  const t = todaySpots(), ids = new Set(t.map((s) => s.id));
  return [...t, ...allSpots().filter((s) => !ids.has(s.id))].map((s) => [s.id, s.short]);
}
function drawSheet() {
  const d = S.draft; const c = calc(d);
  const card = $('.sheet-card'); const keep = card.scrollTop;
  const cancelled = d.status === 'cancelado', delivered = d.status === 'entregado', isNew = !!d.isNew;
  const opts = placeOptions();
  if (!isNew && d.mode !== 'delivery' && d.placeId && !opts.some((o) => o[0] === d.placeId)) opts.push([d.placeId, d.place || d.placeId]);
  card.innerHTML = `
    <div class="sheet-head"><h2>${isNew ? 'Nuevo pedido' : esc(numLabel(d))} ${isNew ? '' : `<small class="muted">#${esc(d.code)}</small>`}</h2><button class="x" data-close aria-label="Cerrar">✕</button></div>
    ${isNew ? '' : `<div class="muted">${fmtDate(d.createdAt)} · ${d.source === 'local' ? 'Hecho en el panel' : 'Pedido de la página'}${d.phone ? ` · 📞 <a href="tel:${esc(d.phone)}">${esc(d.phone)}</a>` : ''}</div>`}
    ${cancelled ? `<div class="card"><span class="tag cancelado">Cancelado</span>${d.cancelReason ? `<p class="muted">Motivo: ${esc(d.cancelReason)}</p>` : ''}<button class="btn small" data-act="reopen">♻️ Reactivar pedido</button></div>`
      : delivered ? `<div class="card"><span class="tag entregado">Entregado</span><button class="btn small" data-act="reopen">Regresar a activos</button></div>`
      : isNew ? '' : `<div class="steps3">${STATUSES.slice(0, 3).map(([id, l]) => `<button class="${d.status === id ? 'on' : ''}" data-status="${id}">${l}</button>`).join('')}</div>`}
    <div class="card">
      <h2>Productos <small class="muted">${isNew || cancelled ? '' : '· toca el nombre para tachar'}</small></h2>
      ${d.items.map((i, n) => `<div class="item${i.done ? ' done' : ''}">
        <button class="iname" data-done="${n}" ${isNew ? 'disabled' : ''}><b>${esc(i.name)}</b>${(i.lines || []).map((l) => `<small>${esc(l)}</small>`).join('')}</button>
        <div class="qty"><button data-qty="-1" data-i="${n}" aria-label="Menos">−</button><b>${esc(i.qty)}</b><button data-qty="1" data-i="${n}" aria-label="Más">+</button></div>
        <div class="iact"><button class="btn small" data-edit="${n}">✏️ Editar</button><span class="muted">${money(i.price)} c/u</span></div></div>`).join('') || '<p class="muted">Aún no hay productos.</p>'}
      <button class="btn small yellow" data-act="add-item">➕ Agregar producto</button>
    </div>
    <div class="card">
      <h2>Cliente y entrega</h2>
      <label class="field">Nombre<input data-f="name" value="${esc(d.name)}" maxlength="60" /></label>
      <label class="field">Teléfono<input data-f="phone" type="tel" inputmode="tel" value="${esc(d.phone || '')}" maxlength="20" /></label>
      <div class="grid2">
        <label class="field">Entrega<select data-f="mode"><option value="pickup" ${d.mode !== 'delivery' ? 'selected' : ''}>Recoger</option><option value="delivery" ${d.mode === 'delivery' ? 'selected' : ''}>Domicilio</option></select></label>
        <label class="field">Pago<select data-f="pay">${['cash', 'card', 'transfer', ''].map((p) => `<option value="${p}" ${d.pay === p ? 'selected' : ''}>${PAY_LABEL[p]}</option>`).join('')}</select></label>
      </div>
      ${d.mode === 'delivery'
        ? `<div class="grid2">
            <label class="field wide">Calle<input data-f="addr.calle" value="${esc(d.addr.calle || '')}" maxlength="80" /></label>
            <label class="field">Número<input data-f="addr.numero" value="${esc(d.addr.numero || '')}" maxlength="12" /></label>
            <label class="field">Código postal<input data-f="addr.cp" inputmode="numeric" value="${esc(d.addr.cp || '')}" maxlength="5" /></label>
            <label class="field wide">Colonia<input data-f="addr.colonia" value="${esc(d.addr.colonia || '')}" maxlength="60" /></label>
            <label class="field wide">Referencias<input data-f="addr.ref" value="${esc(d.addr.ref || '')}" maxlength="120" /></label></div>
           <p class="addr-sum">📍 ${esc(addrString(d.addr) || d.address || 'Sin dirección')}</p>`
        : `<label class="field">Lugar de recolección<select data-f="placeId">${opts.map(([id, l]) => `<option value="${esc(id)}" ${d.placeId === id ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`}
      <label class="check"><input type="checkbox" data-f="paid" ${d.paid ? 'checked' : ''} /> Ya está pagado</label>
    </div>
    <div class="card totals">
      <div class="row"><span>Subtotal</span><span>${money(c.sub)}</span></div>
      <div class="row"><span>Envío / ajuste</span><div class="money" style="width:120px"><input data-f="extraCharge" type="number" inputmode="decimal" value="${esc(d.extraCharge || '')}" placeholder="0" /></div></div>
      <div class="row"><b>Total</b><b>${money(c.total)}</b></div>
    </div>
    ${d.notes ? `<div class="card"><h2>Notas del cliente</h2><p>${esc(d.notes)}</p></div>` : ''}
    <label class="field">Notas internas<textarea data-f="adminNotes" maxlength="500" placeholder="Solo tú las ves">${esc(d.adminNotes)}</textarea></label>
    ${isNew ? '<button class="btn primary" data-act="create">Crear pedido</button>'
      : `${!cancelled && !delivered ? '<button class="btn deliver" data-act="deliver">✅ Entregado</button>' : ''}
         <button class="btn primary" data-act="save">Guardar cambios</button>
         ${cancelled ? '' : '<button class="btn danger" data-act="cancel">Cancelar pedido</button>'}`}`;
  card.scrollTop = keep;
}
function readSheetFields() {
  const d = S.draft;
  document.querySelectorAll('.sheet-card [data-f]').forEach((el) => {
    const k = el.dataset.f;
    const v = el.type === 'checkbox' ? el.checked : el.type === 'number' ? (el.value === '' ? 0 : Number(el.value)) : el.value;
    if (k.startsWith('addr.')) { d.addr = d.addr || {}; d.addr[k.slice(5)] = String(v).trim(); } else d[k] = v;
  });
  if (d.mode !== 'delivery' && d.placeId) { const p = placeOptions().find((o) => o[0] === d.placeId); if (p) d.place = p[1]; }
}
function orderPatch() {
  const d = S.draft; const items = clean(d.items).filter((i) => Number(i.qty) > 0);
  const subtotal = items.reduce((a, i) => a + (Number(i.price) || 0) * i.qty, 0);
  const extra = Number(d.extraCharge) || 0, delivery = d.mode === 'delivery';
  return {
    name: (d.name || '').trim(), phone: (d.phone || '').trim(), mode: delivery ? 'delivery' : 'pickup', pay: d.pay || '', paid: !!d.paid,
    adminNotes: (d.adminNotes || '').trim(), items, extraCharge: extra, subtotal, total: subtotal + extra,
    addr: delivery ? clean(d.addr || {}) : {}, address: delivery ? addrString(d.addr || {}) : '',
    placeId: delivery ? '' : (d.placeId || ''), place: delivery ? '' : (d.place || ''), status: d.status, updatedAt: Date.now()
  };
}
async function saveDraft(extra = {}) {
  readSheetFields();
  try { await updateDoc(doc(db, 'orders', S.draft.code), { ...orderPatch(), ...extra }); return true; }
  catch (e) { toast(errText(e)); return false; }
}
async function createOrder() {
  readSheetFields();
  const d = S.draft;
  if (!d.items.length) return toast('Agrega al menos un producto');
  if (d.mode === 'delivery') { const a = d.addr || {}; if (!a.calle || !a.numero || !/^\d{5}$/.test(a.cp || '') || !a.colonia) return toast('Completa calle, número, código postal (5 dígitos) y colonia'); }
  const a = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let code = 'L';
  for (let i = 0; i < 5; i++) code += a[Math.floor(Math.random() * a.length)];
  const date = todayStr();
  try {
    await assignNumbers();
    const p = orderPatch();
    const num = await runTransaction(db, async (tx) => {
      const ref = doc(db, 'counters', date); const sn = await tx.get(ref);
      const n = Math.max(sn.exists() ? sn.data().n : 0, maxNum(date)) + 1;
      tx.set(ref, { n }); tx.set(doc(db, 'orders', code), { code, num: n, createdAt: Date.now(), date, notes: '', source: 'local', status: 'nuevo', ...p }); return n;
    });
    toast(`Pedido ${num} creado ✅`); closeSheet();
  } catch (e) { toast(errText(e)); }
}

/* ---------- Editor de producto (mismas opciones que la página) ---------- */
function openEditor(idx) {
  readSheetFields();
  const it = idx >= 0 ? S.draft.items[idx] : null;
  S.ed = { idx, qty: it ? it.qty : 1, spec: it && it.spec ? clean(it.spec) : null, manual: it && !it.spec ? { name: it.name, lines: (it.lines || []).join('\n') } : null, price: it ? it.price : 0, touched: !!it };
  drawEditor(); $('#sheet2').hidden = false;
}
function edPricing() { return CAT.pricing(S.ed.spec, currentPrices()); }
function drawEditor() {
  const e = S.ed, card = $('#sheet2 .sheet-card'), keep = card.scrollTop;
  let body = '';
  if (!e.spec && !e.manual) {
    body = `<p class="muted">¿Qué quieren?</p><div class="qgrid">${Object.entries(CAT.TYPES).map(([k, t]) => `<button class="qbtn" data-ptype="${k}"><b>${t.icon} ${esc(t.label)}</b></button>`).join('')}<button class="qbtn" data-ptype="manual"><b>✍️ Otro</b></button></div>`;
  } else if (e.manual) {
    body = `<label class="field">Producto<input id="m-name" value="${esc(e.manual.name)}" maxlength="80" /></label>
      <label class="field">Detalle (una línea por renglón)<textarea id="m-lines">${esc(e.manual.lines)}</textarea></label>
      <label class="field">Precio<div class="money"><input id="m-price" type="number" inputmode="decimal" min="0" value="${esc(e.price || '')}" /></div></label>`;
  } else {
    const spec = CAT.normalizeSpec(e.spec); e.spec = spec;
    const t = CAT.TYPES[spec.type], pr = edPricing();
    if (!e.touched) e.price = pr.price;
    const pills = (name, arr, cur) => `<div class="pills">${arr.map(([id, l]) => `<button class="pill ${cur === id ? 'on' : ''}" data-${name}="${id}">${esc(l)}</button>`).join('')}</div>`;
    const chips = (list, sel, attr) => `<div class="chipgrid">${list.map((i) => `<button class="tchip ${sel.includes(i.id) ? 'on' : ''}" data-${attr}="${i.id}">${i.icon} ${esc(i.label)}</button>`).join('')}</div>`;
    body = `<h3>${t.icon} ${esc(t.label)}</h3>
      ${t.styles ? `<p class="muted">Tipo</p>${pills('style', t.styles, spec.style)}` : ''}
      ${t.sizes ? `<p class="muted">Tamaño</p>${pills('size', t.sizes, spec.size)}` : ''}
      <p class="muted">${t.kind === 'flavors' ? 'Sabores' : 'Toppings'}</p>
      ${t.kind === 'flavors' ? chips(CAT.FLAVORS, spec.flavors, 'flavor') : chips(CAT.ingList(spec), spec.ingredients, 'ing')}
      <p class="hint ${pr.valid ? '' : 'bad'}">${esc(pr.hint)}</p>
      <label class="field">Precio (puedes cambiarlo)<div class="money"><input id="ed-price" type="number" inputmode="decimal" min="0" value="${esc(e.price)}" /></div></label>`;
  }
  const showSave = e.spec || e.manual;
  const valid = e.manual ? true : e.spec ? edPricing().valid : false;
  card.innerHTML = `<div class="sheet-head"><h2>${e.idx >= 0 ? 'Editar producto' : 'Agregar producto'}</h2><button class="x" data-ed-close aria-label="Cerrar">✕</button></div>
    ${body}
    ${showSave ? `<div class="row"><span>Cantidad</span><div class="qty"><button data-eq="-1">−</button><b>${e.qty}</b><button data-eq="1">+</button></div></div>
      <button class="btn primary" data-act="ed-save" ${valid ? '' : 'disabled'}>${e.idx >= 0 ? 'Guardar producto' : 'Agregar al pedido'}</button>
      ${e.idx >= 0 ? '<button class="btn danger" data-act="ed-remove">Quitar del pedido</button>' : ''}` : ''}`;
  card.scrollTop = keep;
}
async function saveEditor() {
  const e = S.ed, d = S.draft; let item;
  if (e.manual) {
    const m = { name: ($('#m-name').value || '').trim(), price: Number($('#m-price').value) || 0, lines: $('#m-lines').value.split('\n').map((x) => x.trim()).filter(Boolean) };
    if (!m.name) return toast('Escribe el nombre del producto');
    item = { name: m.name, qty: e.qty, price: m.price, lines: m.lines };
  } else {
    const spec = CAT.normalizeSpec(e.spec); const pr = CAT.pricing(spec, currentPrices());
    const price = e.touched ? Number($('#ed-price').value) || 0 : pr.price;
    item = { name: CAT.specName(spec), qty: e.qty, price, lines: CAT.specLines(spec), spec };
  }
  if (e.idx >= 0) { item.done = !!d.items[e.idx].done; d.items[e.idx] = item; } else d.items.push(item);
  $('#sheet2').hidden = true; S.ed = null;
  if (!d.isNew) { if (await saveDraft()) toast('Producto actualizado ✅'); }
  drawSheet();
}


/* ---------- Puestos ---------- */
const LOCAL = { id: 'local', market: 'Nuestro local', name: 'Av. de los Astros 1305', where: 'Horario normal: martes a domingo', opens: '18:00', closes: '22:30', day: -1 };
function stallLive(s) {
  const ov = (S.config.puestos || {})[s.id];
  const live = ov && ov.date === todayStr() ? ov : null;
  let mode = 'auto';
  if (live && live.forceOpen) mode = 'open'; else if (live && live.available === false) mode = 'closed';
  else if (!live && s.available === false) mode = 'closed';
  return { mode, note: live ? (live.note || '') : '' };
}
function viewStalls() {
  const d = todayDay();
  const today = [LOCAL, ...PUESTOS.filter((s) => s.day === d)];
  const others = PUESTOS.filter((s) => s.day !== d);
  const lbl = { open: '🟢 Abierto (antes de hora)', closed: '⛔ Cerrado hoy', auto: '⏱ Según horario' };
  const card = (s) => {
    const st = stallLive(s);
    return `<div class="card stall" data-stall="${esc(s.id)}">
      <div><h3>${esc(s.market)}${s.id === 'local' ? '' : ' · ' + esc(s.name)}</h3><p class="muted">${esc(s.where || '')} · ${esc(s.opens)}–${esc(s.closes)}</p>
      <p><span class="tag ${st.mode === 'open' ? 'entregado' : st.mode === 'closed' ? 'nuevo' : ''}">${lbl[st.mode]}</span></p></div>
      <div class="switch3"><button class="open ${st.mode === 'open' ? 'on' : ''}" data-mode="open">🟢 Abrir ya</button><button class="closed ${st.mode === 'closed' ? 'on' : ''}" data-mode="closed">⛔ Cerrado hoy</button><button class="auto ${st.mode === 'auto' ? 'on' : ''}" data-mode="auto">⏱ Horario</button></div>
      <input class="note" data-note placeholder="Mensaje opcional (ej. Cerramos por lluvia 🌧️)" value="${esc(st.note)}" maxlength="140" />
      <button class="btn small" data-savenote>Guardar mensaje</button>
    </div>`;
  };
  return `<p class="muted">Sin tocar nada, cada lugar abre y cierra según su horario. Usa <b>Abrir ya</b> si llegas antes, o <b>Cerrado hoy</b> si no abres. Se reinicia solo mañana. (${DAY_PLAIN[d]})</p>
    ${PUESTOS.length ? '' : '<p class="error">No se pudo cargar la lista de puestos (puestos.js). Revisa que esté subido en la carpeta principal.</p>'}
    <div class="row"><button class="btn small" data-allstalls="open">Abrir todos</button><button class="btn small danger" data-allstalls="closed">Cerrar todos</button></div>
    ${today.map(card).join('')}
    ${others.length ? `<div class="card"><h2>Otros días</h2>${others.map((s) => `<p class="muted">${esc(DAY_NAMES[s.day])}: ${esc(s.market)} · ${esc(s.name)} (${esc(s.opens)}–${esc(s.closes)})</p>`).join('')}</div>` : ''}`;
}
const DAY_PLAIN = ['hoy domingo', 'hoy lunes', 'hoy martes', 'hoy miércoles', 'hoy jueves', 'hoy viernes', 'hoy sábado'];
const modeData = (mode, note) => ({ available: mode !== 'closed', forceOpen: mode === 'open', date: todayStr(), note: note || '' });
async function setStall(id, mode, note) {
  try {
    await setDoc(doc(db, 'config', 'site'), { puestos: { [id]: modeData(mode, note) } }, { merge: true });
    toast(mode === 'open' ? 'Abierto ✅' : mode === 'closed' ? 'Cerrado por hoy' : 'Vuelve al horario normal');
  } catch (e) { toast(errText(e)); }
}

/* ---------- Precios ---------- */
function currentPrices() { return { ...DEFAULTS, ...(S.config.prices || {}) }; }
function viewPrices() {
  const p = S.priceDraft || currentPrices();
  return `<p class="muted">Los cambios se ven en la página en menos de un minuto.</p>
    ${PRICE_GROUPS.map((g) => `<div class="card"><h2>${esc(g.title)}</h2><div class="prices">${g.rows.map(([k, l, sub]) => `
      <div class="price-row"><label for="p-${k}">${esc(l)}${sub ? `<small>${esc(sub)}</small>` : ''}</label><div class="money"><input id="p-${k}" data-price="${k}" type="number" inputmode="decimal" min="0" max="9999" value="${esc(p[k])}" /></div></div>`).join('')}</div></div>`).join('')}
    <div class="savebar"><button class="btn primary" data-act="save-prices">Guardar precios</button><button class="btn small" data-act="reset-prices">Restaurar precios originales</button></div>`;
}
function readPrices() {
  const out = {};
  document.querySelectorAll('[data-price]').forEach((el) => { out[el.dataset.price] = el.value === '' ? DEFAULTS[el.dataset.price] : Number(el.value); });
  return out;
}

/* ---------- Estadísticas ---------- */
const catOf = (n) => { n = String(n).toLowerCase(); return /salad/.test(n) ? 'Crepa salada' : /crepa/.test(n) ? 'Crepa dulce' : /waffle/.test(n) ? 'Waffle' : /fresa/.test(n) ? 'Fresas con crema' : /yuki/.test(n) ? 'Yuki' : /latte/.test(n) ? 'Ice latte' : 'Otros'; };
const dayOfDate = (ds) => new Date(ds + 'T12:00:00Z').getUTCDay();
function addDays(ds, n) { const d = new Date(ds + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function top(map, n = 6) { return Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, n); }
function bars(rows, fmt = (v) => v) {
  const mx = Math.max(1, ...rows.map((r) => r[1]));
  return rows.length ? rows.map(([l, v]) => `<div class="bar"><span class="bl">${esc(l)}</span><span class="bt"><i style="width:${Math.max(3, Math.round(v / mx * 100))}%"></i></span><b>${esc(fmt(v))}</b></div>`).join('') : '<p class="muted">Sin datos todavía.</p>';
}
const RANGES = [['today', 'Hoy'], ['7', '7 días'], ['30', '30 días'], ['180', '6 meses'], ['365', 'Año'], ['all', 'Todo']];
function aggSums(from, to) {
  const A = { n: 0, sales: 0, canc: 0, cats: {}, prods: {}, combos: {}, places: {}, placeN: {}, pays: {}, perDay: {}, hours: {} };
  const add = (m, k, v) => { m[k] = (m[k] || 0) + (Number(v) || 0); };
  for (const [date, spots] of Object.entries(allSums())) {
    if (date < from || date > to) continue;
    for (const [id, s] of Object.entries(spots)) {
      if (S.view !== 'all' && id !== S.view) continue;
      A.n += s.n || 0; A.sales += s.sales || 0; A.canc += s.canc || 0;
      const pl = spotName(id); add(A.places, pl, s.sales); add(A.placeN, pl, s.n);
      add(A.perDay, date, s.sales);
      Object.entries(s.cats || {}).forEach(([k, v]) => add(A.cats, k, v));
      Object.entries(s.prods || {}).forEach(([k, v]) => add(A.prods, k, v));
      Object.entries(s.combos || {}).forEach(([k, v]) => add(A.combos, k, v));
      Object.entries(s.pay || {}).forEach(([k, v]) => add(A.pays, PAY_LABEL[k === 'none' ? '' : k] || 'Sin definir', v));
      Object.entries(s.hours || {}).forEach(([k, v]) => add(A.hours, k + ':00', v));
    }
  }
  return A;
}
function viewStats() {
  const t = todayStr();
  const range = S.range || '7';
  const back = { today: 0, 7: 6, 30: 29, 180: 179, 365: 364 }[range];
  const from = range === 'all' ? '0000-00-00' : addDays(t, -back);
  const A = aggSums(from, t);
  const sums = allSums();
  const dayTotal = (d) => Object.entries(sums[d] || {}).filter(([id]) => S.view === 'all' || id === S.view).reduce((a, [, s]) => a + (s.sales || 0), 0);
  const { cats, prods, combos, places, placeN, pays, perDay, hours } = A;
  const list = { length: A.n }, sales = A.sales, cancelled = A.canc;
  const crepas = (cats['Crepa dulce'] || 0) + (cats['Crepa salada'] || 0);
  const days = Object.keys(perDay).length || 1;
  // pronóstico: promedio de los mismos días de la semana en las últimas 4 semanas
  const fc = [0, 1, 2].map((k) => {
    const d = addDays(t, k); const vals = [];
    for (let w = 1; w <= 4; w++) vals.push(dayTotal(addDays(d, -7 * w)));
    const nz = vals.filter((v) => v > 0);
    return [k === 0 ? 'Hoy' : k === 1 ? 'Mañana' : DAY_NAMES[dayOfDate(d)], nz.length ? Math.round(nz.reduce((a, v) => a + v, 0) / nz.length) : 0, nz.length];
  });
  const chip = ([id, l]) => `<button class="chip ${range === id ? 'on' : ''}" data-range="${id}">${l}</button>`;
  const long = ['180', '365', 'all'].includes(range);
  let dayRows;
  if (long) { const pm = {}; Object.entries(perDay).forEach(([d, v]) => { pm[d.slice(0, 7)] = (pm[d.slice(0, 7)] || 0) + v; }); dayRows = Object.entries(pm).sort().slice(-24); }
  else dayRows = Object.entries(perDay).sort().slice(-14).map(([d, v]) => [d.slice(5), v]);
  const note = S.sumsLoading ? '<p class="muted">Cargando historial…</p>'
    : S.sumsErr && range !== 'today' && range !== '7' ? '<p class="muted">No se pudo leer el historial (revisa tu conexión o que publicaste las reglas con stats/).</p>'
    : range !== 'today' && range !== '7' && !Object.keys(S.sumsDocs).length ? '<p class="muted">Todavía no hay resúmenes guardados antes de hoy. Se van guardando solos cada día; para llenar días anteriores usa “Reconstruir historial” en Más.</p>' : '';
  return `${viewChips()}<p class="muted" style="margin:6px 0">Viendo: <b>${esc(viewLabel())}</b></p>
    <div class="chips">${RANGES.map(chip).join('')}</div>${note}
    <div class="stats"><div class="stat"><b>${money(sales)}</b><small>Ventas</small></div><div class="stat"><b>${list.length}</b><small>Pedidos</small></div>
      <div class="stat"><b>${crepas}</b><small>Crepas vendidas</small></div><div class="stat"><b>${money(list.length ? sales / list.length : 0)}</b><small>Ticket promedio</small></div></div>
    ${cancelled ? `<p class="muted">Cancelados en el periodo: ${cancelled} (no cuentan en ventas)</p>` : ''}
    <div class="card"><h2>🔮 Pronóstico de ventas</h2>${fc.map(([l, v, n]) => `<div class="row"><span>${esc(l)}</span><b>${n ? '≈ ' + money(v) : 'Sin historial'}</b></div>`).join('')}
      <p class="muted">Promedio de ese mismo día de la semana en las últimas 4 semanas. Promedio diario del periodo: ${money(sales / days)}.</p></div>
    <div class="card"><h2>Productos por tipo</h2>${bars(top(cats, 8), (v) => v + ' pz')}</div>
    <div class="card"><h2>Más vendidos</h2>${bars(top(prods, 6), (v) => v + ' pz')}</div>
    <div class="card"><h2>🏆 Combinaciones más pedidas</h2>${bars(top(combos, 5), (v) => v + '×')}</div>
    <div class="card"><h2>Ventas por puesto / lugar</h2>${bars(top(places, 8), money)}</div>
    <div class="card"><h2>Pedidos por puesto / lugar</h2>${bars(top(placeN, 8), (v) => v + ' ped.')}</div>
    <div class="card"><h2>Método de pago</h2>${bars(top(pays, 4), money)}</div>
    <div class="card"><h2>${long ? 'Ventas por mes' : 'Ventas por día'}</h2>${bars(dayRows, money)}</div>
    <div class="card"><h2>Horas con más pedidos</h2>${bars(top(hours, 5), (v) => v + ' ped.')}</div>`;
}

/* ---------- Historial: reconstruir resúmenes y descargar Excel ---------- */
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function downloadCsv(name, rows) {
  const blob = new Blob(['﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}
async function ordersBetween(from, to) {
  const snap = await getDocs(query(collection(db, 'orders'), where('date', '>=', from), where('date', '<=', to), orderBy('date')));
  const out = []; snap.forEach((d) => out.push({ ...d.data(), code: d.id })); return out;
}
async function rebuildHistory() {
  const n = +($('#hx-days').value) || 30, t = todayStr(), from = addDays(t, -(n - 1));
  if (!window.confirm(`Se leerán los pedidos de los últimos ${n} días para rehacer los resúmenes (cada pedido cuenta como una lectura de Firebase). ¿Continuar?`)) return;
  toast('Reconstruyendo… puede tardar'); 
  try {
    const list = await ordersBetween(from, t), by = {};
    list.forEach((o) => { (by[o.date] = by[o.date] || []).push(o); });
    let c = 0;
    for (const [date, os] of Object.entries(by)) { await setDoc(doc(db, 'stats', date), { date, spots: summarize(os), updatedAt: Date.now() }); c++; }
    S.sumsFrom = ''; await ensureSums(); toast(`Listo: ${c} día(s) guardados ✅`); if (S.tab === 'stats') render();
  } catch (ex) { toast(errText(ex)); }
}
async function exportExcel() {
  const from = $('#ex-from').value, to = $('#ex-to').value, kind = $('#ex-kind').value;
  if (!from || !to || from > to) return toast('Revisa las fechas');
  try {
    if (kind === 'sum') {
      const snap = await getDocs(query(collection(db, 'stats'), where('date', '>=', from), where('date', '<=', to), orderBy('date')));
      const docs = {}; snap.forEach((d) => { docs[d.id] = (d.data() || {}).spots || {}; });
      const sums = { ...docs }; const lv = liveSums(); Object.keys(lv).forEach((d) => { if (d >= from && d <= to) sums[d] = lv[d]; });
      const rows = [['Fecha', 'Día', 'Lugar', 'Pedidos', 'Ventas', 'Cancelados', 'Efectivo', 'Tarjeta', 'Transferencia', 'Sin definir']];
      Object.keys(sums).sort().forEach((d) => Object.entries(sums[d]).forEach(([id, s]) => rows.push([d, DAY_NAMES[dayOfDate(d)], spotName(id), s.n || 0, s.sales || 0, s.canc || 0, (s.pay || {}).cash || 0, (s.pay || {}).card || 0, (s.pay || {}).transfer || 0, (s.pay || {}).none || 0])));
      if (rows.length === 1) return toast('No hay resúmenes en esas fechas');
      downloadCsv(`yukis-kikis-resumen-${from}_a_${to}.csv`, rows); toast('Descargado ✅');
    } else {
      const days = (new Date(to) - new Date(from)) / 864e5 + 1;
      if (days > 31 && !window.confirm('Rango largo: se leerá cada pedido y puede costar lecturas de Firebase. ¿Continuar?')) return;
      const list = await ordersBetween(from, to);
      list.sort((a, b) => (a.date + String(a.num || 0).padStart(5, '0')).localeCompare(b.date + String(b.num || 0).padStart(5, '0')));
      const rows = [['Fecha', 'Pedido', 'Hora', 'Lugar', 'Cliente', 'Teléfono', 'Entrega', 'Dirección', 'Pago', 'Pagado', 'Estado', 'Productos', 'Total', 'Notas', 'Notas internas']];
      list.forEach((o) => rows.push([o.date, o.num || '', fmtDate(o.createdAt), spotName(orderSpot(o), o.place), o.name || '', o.phone || '', o.mode === 'delivery' ? 'Domicilio' : 'Recoger', o.mode === 'delivery' ? (addrString(o.addr || {}) || o.address || '') : '', PAY_LABEL[o.pay] || '', o.paid ? 'Sí' : 'No', STATUS_LABEL[o.status] || o.status, (o.items || []).map((i) => `${i.qty}× ${i.name}${(i.lines || []).length ? ' (' + i.lines.join('; ') + ')' : ''}`).join(' | '), o.total || 0, o.notes || '', o.adminNotes || '']));
      if (rows.length === 1) return toast('No hay pedidos en esas fechas');
      downloadCsv(`yukis-kikis-pedidos-${from}_a_${to}.csv`, rows); toast(`Descargado: ${list.length} pedidos ✅`);
    }
  } catch (ex) { toast(errText(ex)); }
}

/* ---------- Lista de recordatorio (no obligatoria) ---------- */
const CHECK = [
  ['🍽️ Desechables y servicio', [['platos-comer', 'Platos para comer'], ['platos-llevar', 'Platos para llevar'], ['tenedores', 'Tenedores'], ['cucharas', 'Cucharas'], ['popotes', 'Popotes'], ['serv-clientes', 'Servilletas para clientes'], ['serv-fresas', 'Servilletas para fresas'], ['conos', 'Conos para crepas']]],
  ['🥤 Vasos', [['vy-chico', 'Vasos Yuki chico'], ['vy-mediano', 'Vasos Yuki mediano'], ['vy-grande', 'Vasos Yuki grande'], ['vf-chico', 'Vasos fresas chico'], ['vf-grande', 'Vasos fresas grande'], ['vf-jumbo', 'Vasos fresas jumbo']]],
  ['🍓 Ingredientes', [['fresas', 'Fresas'], ['crema-fresas', 'Crema para fresas'], ['mezcla-crepas', 'Mezcla de crepas'], ['mezcla-waffles', 'Mezcla de waffles'], ['sabores-yuki', 'Sabores de yukis'], ['nutellas', 'Nutellas'], ['hersheys', 'Hersheys'], ['lechera', 'Lechera'], ['chispas', 'Chispas'], ['aderezos', 'Aderezos'], ['jamon', 'Jamón'], ['philadelphia', 'Philadelphia'], ['aceite', 'Aceite'], ['leche', 'Leche'], ['mantequilla', 'Mantequilla']]],
  ['🧤 Higiene', [['guantes', 'Guantes'], ['cubrebocas', 'Cubrebocas'], ['gel', 'Gel']]],
  ['🛒 Puesto y equipo', [['kit', 'Kit para crepas y waffle'], ['cables', 'Cables / luz'], ['cinta', 'Cinta'], ['cortina', 'Cortina para el sol (puestos)'], ['focos', 'Focos'], ['cambio', 'Cambio para la caja']]]
];
const slug = (s) => 'c' + String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '').slice(0, 40);
const chkItems = (ci) => [...CHECK[ci][1], ...((S.chk.custom[ci] || []).map((n) => [slug(n), n, true]))];
function chkCard() {
  let total = 0, got = 0;
  const cats = CHECK.map((c, ci) => {
    const items = chkItems(ci), n = items.filter(([id]) => S.chk.checked[id]).length;
    total += items.length; got += n;
    return `<details class="chkcat" data-cat="${ci}" ${S.chkOpen.has(ci) ? 'open' : ''}><summary>${esc(c[0])} <b>${n}/${items.length}</b></summary>
      ${items.map(([id, l, cu]) => `<label class="check"><input type="checkbox" data-chk="${esc(id)}" ${S.chk.checked[id] ? 'checked' : ''} /> <span>${esc(l)}</span>${cu ? `<button class="x2" data-chk-del="${ci}|${esc(l)}" aria-label="Quitar">✕</button>` : ''}</label>`).join('')}
    </details>`;
  }).join('');
  return `<div class="card chk"><h2>🧾 Lista de recordatorio <small class="muted">${got}/${total}</small></h2>
    <p class="muted">Solo es para recordar qué llevar. No es obligatoria.</p>${cats}
    <div class="grid2" style="margin-top:8px"><label class="field">Agregar a<select id="chk-cat">${CHECK.map((c, ci) => `<option value="${ci}">${esc(c[0])}</option>`).join('')}</select></label>
      <label class="field">Artículo<input id="chk-new" maxlength="40" placeholder="Ej. Tapas" /></label></div>
    <button class="btn small" data-act="chk-add">➕ Agregar a la lista</button>
    <button class="btn small" data-act="chk-reset">♻️ Reiniciar (desmarcar todo)</button></div>`;
}
const chkRef = () => doc(db, 'private', 'checklist');
async function chkSave(patch, merge = true) { try { await setDoc(chkRef(), patch, { merge }); } catch (ex) { toast(/permission|insufficient/i.test(String(ex && (ex.code + ex.message))) ? 'Para guardar la lista, publica de nuevo las reglas de Firestore (incluye private/).' : errText(ex)); } }

/* ---------- Más ---------- */
function viewMore() {
  const n = S.noticeDraft || S.config.notice || { active: false, text: '' };
  const at = atToday();
  return `<div class="card"><h2>📍 ¿Dónde estás hoy?</h2>
      <p class="muted">Aquí se anotan los pedidos que creas desde el panel (carrito, puesto o local).</p>
      <p><b>${at ? esc(spotName(at)) : 'Sin elegir'}</b></p><button class="btn small yellow" data-act="where">Cambiar lugar</button></div>
    <div class="card"><h2>👁 Ver pedidos de</h2>
      <p class="muted">Cambia la vista de Pedidos y Stats sin importar el día. “Todos” muestra todo el historial.</p>
      <select id="view-sel" class="sel">${viewChoices().map(([id, l]) => `<option value="${esc(id)}" ${S.view === id ? 'selected' : ''}>${esc(id === 'all' ? 'Todos (general)' : l)}</option>`).join('')}</select></div>
    <div class="card"><h2>📣 Aviso en la página</h2>
      <p class="muted">Aparece como barra amarilla arriba del sitio (ej. “Hoy cerramos temprano”).</p>
      <textarea id="n-text" maxlength="240" placeholder="Escribe el aviso…">${esc(n.text)}</textarea>
      <label class="check"><input id="n-active" type="checkbox" ${n.active ? 'checked' : ''} /> Mostrar aviso</label>
      <button class="btn primary" data-act="save-notice">Guardar aviso</button></div>
    <div class="card"><h2>🔔 Alertas</h2><label class="check"><input id="snd" type="checkbox" ${S.sound ? 'checked' : ''} /> Sonido al llegar un pedido nuevo</label></div>
    <div class="card"><h2>🔠 Tamaño de letra</h2><div class="switch3">${[['normal', 'A'], ['grande', 'A+'], ['muy-grande', 'A++']].map(([k, l]) => `<button class="fsb ${S.fs === k ? 'on' : ''}" data-fs="${k}" style="font-size:${k === 'normal' ? 1 : k === 'grande' ? 1.2 : 1.4}rem">${l}</button>`).join('')}</div></div>
    <div class="card"><h2>🗂 Historial y Excel</h2>
      <p class="muted">Las estadísticas de meses y años se guardan solas, un resumen por día.</p>
      <label class="field">Pedidos que se cargan en el panel<select id="win-sel">${[1, 2, 3, 5, 7].map((n) => `<option value="${n}" ${S.days === n ? 'selected' : ''}>${n === 1 ? 'Solo hoy' : 'Hoy y ' + (n - 1) + ' día(s) atrás'}</option>`).join('')}</select></label>
      <p class="muted">Menos días = panel más rápido y menos lecturas. Lo anterior sigue en Stats y en el Excel.</p>
      <div class="grid2"><label class="field">Desde<input id="ex-from" type="date" value="${esc(S.exFrom || todayStr().slice(0, 8) + '01')}" /></label>
        <label class="field">Hasta<input id="ex-to" type="date" value="${esc(S.exTo || todayStr())}" /></label></div>
      <label class="field">Archivo<select id="ex-kind"><option value="sum">Resumen por día y lugar (ligero)</option><option value="ord">Cada pedido con sus productos</option></select></label>
      <button class="btn small yellow" data-act="export">⬇️ Descargar para Excel</button>
      <label class="field" style="margin-top:12px">Rehacer resúmenes de<select id="hx-days"><option value="30">los últimos 30 días</option><option value="90">los últimos 90 días</option><option value="180">los últimos 6 meses</option><option value="365">el último año</option></select></label>
      <button class="btn small" data-act="rebuild">♻️ Reconstruir historial</button></div>
    ${chkCard()}
    <div class="card"><h2>Cuenta</h2><p class="muted">${esc(S.user && S.user.email)}</p>
      <a class="btn" style="text-align:center;text-decoration:none" href="${SITE_URL}" target="_blank" rel="noopener">Ver la página</a>
      <button class="btn danger" data-act="logout">Cerrar sesión</button></div>`;
}

/* ---------- Eventos ---------- */
document.addEventListener('click', async (e) => {
  const t = e.target;

  /* dónde estás */
  if (S.where && !$('#sheet2').hidden) {
    const at = t.closest('[data-at]');
    if (at) { setAt(at.dataset.at); closeWhere(); toast('Estás en: ' + spotName(at.dataset.at)); return render(); }
    if (t.closest('[data-where-close]') || t === $('#sheet2 .sheet-back')) return closeWhere();
    return;
  }
  if (t.closest('#at-chip') || t.closest('[data-act="where"]')) return openWhere();
  const vw = t.closest('[data-view]'); if (vw) { setView(vw.dataset.view); return render(); }
  const cd = t.closest('[data-chk-del]');
  if (cd) { e.preventDefault(); const [ci, nm] = cd.dataset.chkDel.split('|'); const cur = { ...S.chk.custom }; cur[ci] = (cur[ci] || []).filter((x) => x !== nm); S.chk.custom = cur; render(); return chkSave({ custom: cur }); }

  /* editor de producto */
  if (S.ed && !$('#sheet2').hidden) {
    const ed = S.ed;
    if (t.closest('[data-ed-close]') || t === $('#sheet2 .sheet-back')) { $('#sheet2').hidden = true; S.ed = null; return; }
    const pt = t.closest('[data-ptype]');
    if (pt) { if (pt.dataset.ptype === 'manual') ed.manual = { name: '', lines: '' }; else { ed.spec = CAT.defaultSpec(pt.dataset.ptype); ed.touched = false; } return drawEditor(); }
    const st = t.closest('[data-style]');
    if (st) { ed.spec = CAT.defaultSpec(ed.spec.type); ed.spec.style = st.dataset.style; if (ed.spec.style === 'salada') ed.spec.ingredients = ['jamon', 'philadelphia']; else if (ed.spec.type === 'crepa' || ed.spec.type === 'waffle') ed.spec.ingredients = ['nutella', 'fresa']; ed.touched = false; return drawEditor(); }
    const sz = t.closest('[data-size]'); if (sz) { ed.spec.size = sz.dataset.size; ed.touched = false; return drawEditor(); }
    const ig = t.closest('[data-ing]');
    if (ig) { const a = ed.spec.ingredients, i = a.indexOf(ig.dataset.ing); if (i >= 0) a.splice(i, 1); else a.push(ig.dataset.ing); ed.touched = false; return drawEditor(); }
    const fl = t.closest('[data-flavor]');
    if (fl) { const a = ed.spec.flavors, i = a.indexOf(fl.dataset.flavor); if (i >= 0) a.splice(i, 1); else a.push(fl.dataset.flavor); ed.touched = false; return drawEditor(); }
    const eq = t.closest('[data-eq]'); if (eq) { ed.qty = Math.max(1, ed.qty + +eq.dataset.eq); return drawEditor(); }
    const ac = t.closest('[data-act]')?.dataset.act;
    if (ac === 'ed-save') return saveEditor();
    if (ac === 'ed-remove') {
      const d = S.draft; d.items.splice(ed.idx, 1); $('#sheet2').hidden = true; S.ed = null;
      if (!d.isNew) await saveDraft();
      return drawSheet();
    }
    return;
  }

  const rg = t.closest('[data-range]'); if (rg) { S.range = rg.dataset.range; return statsRefresh(); }
  const fl = t.closest('[data-filter]'); if (fl) { S.filter = fl.dataset.filter; return render(); }
  const oc = t.closest('[data-order]'); if (oc) return openOrder(oc.dataset.order);
  if (t.closest('[data-act="new-order"]')) return openNew();

  /* hoja de pedido */
  if (S.draft && !$('#sheet').hidden) {
    if (t.closest('[data-close]')) return closeSheet();
    const d = S.draft;
    const st = t.closest('[data-status]');
    if (st) { readSheetFields(); d.status = st.dataset.status; if (await saveDraft()) toast('Estado: ' + STATUS_LABEL[d.status]); return drawSheet(); }
    const dn = t.closest('[data-done]');
    if (dn && !d.isNew) { readSheetFields(); const it = d.items[+dn.dataset.done]; it.done = !it.done; drawSheet(); await saveDraft(); return; }
    const q = t.closest('[data-qty]');
    if (q) { readSheetFields(); const it = d.items[+q.dataset.i]; it.qty = Math.max(0, (Number(it.qty) || 0) + +q.dataset.qty); if (it.qty === 0 && !window.confirm('¿Quitar este producto del pedido?')) it.qty = 1; if (it.qty === 0) d.items.splice(+q.dataset.i, 1); if (!d.isNew) await saveDraft(); return drawSheet(); }
    const ei = t.closest('[data-edit]'); if (ei) return openEditor(+ei.dataset.edit);
    const act = t.closest('[data-act]')?.dataset.act;
    if (act === 'add-item') return openEditor(-1);
    if (act === 'create') return createOrder();
    if (act === 'save') { if (await saveDraft()) { toast('Pedido guardado ✅'); closeSheet(); } return; }
    if (act === 'deliver') {
      readSheetFields();
      if (!d.paid && window.confirm('Este pedido está pendiente de pago. ¿Ya se pagó?')) { d.paid = true; const cb = $('[data-f="paid"]'); if (cb) cb.checked = true; }
      d.status = 'entregado';
      if (await saveDraft()) { toast('Pedido entregado ✅'); closeSheet(); }
      return;
    }
    if (act === 'cancel') {
      const reason = window.prompt('¿Por qué se cancela? (opcional)');
      if (reason === null) return;
      readSheetFields(); d.status = 'cancelado'; d.cancelReason = reason.trim();
      if (await saveDraft({ cancelReason: d.cancelReason })) { toast('Pedido cancelado'); closeSheet(); } return;
    }
    if (act === 'reopen') { d.status = 'nuevo'; if (await saveDraft({ cancelReason: '' })) { toast('Pedido reactivado'); drawSheet(); } return; }
    if (t === $('#sheet .sheet-back')) return closeSheet();
    return;
  }

  /* puestos */
  const find = (id) => (id === 'local' ? LOCAL : PUESTOS.find((x) => x.id === id));
  const sc = t.closest('[data-stall]');
  if (sc) {
    const id = sc.dataset.stall;
    const md = t.closest('[data-mode]');
    if (md) return setStall(id, md.dataset.mode, $('[data-note]', sc).value.trim());
    if (t.closest('[data-savenote]')) return setStall(id, stallLive(find(id)).mode, $('[data-note]', sc).value.trim());
  }
  const all = t.closest('[data-allstalls]');
  if (all) {
    const d = todayDay(), mode = all.dataset.allstalls;
    try {
      const puestos = {};
      [LOCAL, ...PUESTOS.filter((s) => s.day === d)].forEach((s) => { puestos[s.id] = modeData(mode, stallLive(s).note); });
      await setDoc(doc(db, 'config', 'site'), { puestos }, { merge: true });
      toast(mode === 'open' ? 'Todos abiertos ✅' : 'Todos cerrados hoy');
    } catch (ex) { toast(errText(ex)); }
    return;
  }

  /* tamaño de letra */
  const fsb = t.closest('[data-fs]'); if (fsb) { setFontSize(fsb.dataset.fs); return render(); }

  /* productos (precios), aviso, sesión */
  const act = t.closest('[data-act]')?.dataset.act;
  if (act === 'save-prices') {
    const p = readPrices();
    if (Object.values(p).some((v) => !Number.isFinite(v) || v < 0 || v > 9999)) return toast('Revisa los precios: deben ser números válidos');
    try { await setDoc(doc(db, 'config', 'site'), { prices: p }, { merge: true }); S.priceDraft = null; toast('Precios guardados ✅'); } catch (ex) { toast(errText(ex)); }
  } else if (act === 'reset-prices') {
    if (!window.confirm('¿Restaurar todos los precios originales?')) return;
    try { await setDoc(doc(db, 'config', 'site'), { prices: { ...DEFAULTS } }, { merge: true }); S.priceDraft = null; toast('Precios restaurados'); render(); } catch (ex) { toast(errText(ex)); }
  } else if (act === 'save-notice') {
    const notice = { active: $('#n-active').checked, text: $('#n-text').value.trim() };
    try { await setDoc(doc(db, 'config', 'site'), { notice }, { merge: true }); S.noticeDraft = null; toast(notice.active && notice.text ? 'Aviso publicado ✅' : 'Aviso guardado (oculto)'); } catch (ex) { toast(errText(ex)); }
  } else if (act === 'export') { return exportExcel();
  } else if (act === 'rebuild') { return rebuildHistory();
  } else if (act === 'chk-add') {
    const nm = $('#chk-new').value.trim(), ci = $('#chk-cat').value;
    if (!nm) return toast('Escribe el artículo');
    const cur = { ...S.chk.custom }; cur[ci] = [...(cur[ci] || [])]; if (!cur[ci].includes(nm)) cur[ci].push(nm);
    S.chk.custom = cur; S.chkOpen.add(+ci); render(); await chkSave({ custom: cur });
  } else if (act === 'chk-reset') {
    if (!window.confirm('¿Desmarcar toda la lista?')) return;
    S.chk.checked = {}; render(); await chkSave({ checked: {}, custom: S.chk.custom }, false);
  } else if (act === 'logout') {
    await signOut(auth);
  }
});
document.addEventListener('click', (e) => { if (e.target.classList && e.target.classList.contains('sheet-back')) { if (S.where && !$('#sheet2').hidden) closeWhere(); else if (S.ed && !$('#sheet2').hidden) { $('#sheet2').hidden = true; S.ed = null; } else if (S.draft) closeSheet(); } });
document.addEventListener('input', (e) => {
  if (S.ed && e.target.id === 'ed-price') { S.ed.touched = true; S.ed.price = e.target.value; }
});
document.addEventListener('toggle', (e) => { const d = e.target; if (d && d.classList && d.classList.contains('chkcat')) { const ci = +d.dataset.cat; if (d.open) S.chkOpen.add(ci); else S.chkOpen.delete(ci); } }, true);
document.addEventListener('change', (e) => {
  if (e.target.id === 'ex-from') S.exFrom = e.target.value;
  if (e.target.id === 'ex-to') S.exTo = e.target.value;
  if (e.target.id === 'win-sel') { S.days = +e.target.value || 2; store.set('yk_days', String(S.days)); subscribeOrders(); toast('Se cargan ' + (S.days === 1 ? 'solo los de hoy' : 'hoy y ' + (S.days - 1) + ' día(s) atrás')); }
  if (e.target.id === 'view-sel') { setView(e.target.value); toast('Vista: ' + viewLabel()); }
  if (e.target.dataset && e.target.dataset.chk) { const id = e.target.dataset.chk, v = e.target.checked; S.chk.checked = { ...S.chk.checked, [id]: v }; chkSave({ checked: { [id]: v } }); const c = e.target.closest('.chk'); if (c) { const open = new Set(S.chkOpen); render(); } }
  if (e.target.id === 'snd') { S.sound = e.target.checked; store.set('yk_sound', S.sound ? '1' : '0'); if (S.sound) beep(); }
  if (S.draft && !$('#sheet').hidden && ['mode'].includes(e.target.dataset.f)) { readSheetFields(); drawSheet(); }
});

/* Tamaño de letra */
const FS = { normal: 15, grande: 17, 'muy-grande': 20 };
function setFontSize(k) { if (!FS[k]) k = 'normal'; S.fs = k; store.set('yk_fs', k); document.documentElement.style.setProperty('--fs', FS[k] + 'px'); }
setFontSize(store.get('yk_fs') || 'normal');

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
