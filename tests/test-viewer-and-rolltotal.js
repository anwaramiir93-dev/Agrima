/* =========================================================================
   tests/test-viewer-and-rolltotal.js — اختبار آلي لتعديلين:
   1) الحساب «عرض فقط» (viewer): يقرأ كل شاشاته ولا يكتب شيئًا، والرسالة
      العربية واضحة، ومفاتيح المزامنة المحلية تبقى قابلة للكتابة.
   2) إجمالي البكر المحجوزة في اليوم: الكمية المحوّلة لا تُحسب مرتين عندما
      يكون للعميل المستلم حجز على نفس اليوم بنفس البند.
   Run: node tests/test-viewer-and-rolltotal.js
   ========================================================================= */
'use strict';

require('fake-indexeddb/auto');
const { webcrypto } = require('crypto');
if (!globalThis.crypto || !globalThis.crypto.randomUUID) globalThis.crypto = webcrypto;

/* localStorage بسيط لحجوزات العملاء (تخزين مستقل عن قاعدة البيانات) */
const storeMap = new Map();
try {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() { return { getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null), setItem: (k, v) => { storeMap.set(k, String(v)); }, removeItem: (k) => { storeMap.delete(k); }, clear: () => storeMap.clear() }; },
  });
} catch (e) { /* Node may provide one */ }

require('../js/calculations.js');
require('../js/ui.js');

function productFamilyStub(name) {
  const value = String(name || '').replace(/[\s\u0640]+/g, ' ').trim().toLowerCase();
  if (value.includes('تست') && value.includes('لينر') && value.includes('معالج')) return 'تست لينر معالج';
  if (value.includes('توب') && value.includes('لاينر')) return 'توب لاينر';
  return String(name || '').trim();
}
function canonicalCustomerStub(name) {
  const v = String(name || '').replace(/[\s\u0640]+/g, '').toLowerCase();
  const isProd = v === 'انتاج' || v === 'الانتاج' || v === 'إنتاج' || v === 'الإنتاج';
  return isProd ? 'الإنتاج' : String(name || '').trim();
}
globalThis.App = {
  state: { transactions: [], permits: [], products: [], settings: { weightFactor: 7.5 } },
  canonicalCustomer: canonicalCustomerStub,
  productFamily: productFamilyStub,
  views: {},
  registerView(name, fn) { this.views[name] = fn; },
  currentRoute: () => 'reservations',
  navigate: () => {},
  rerender: () => {},
};

const RESV = require('../js/reservations.js');
const PERM = require('../js/permissions.js');
const DB = require('../js/database.js');
const Store = RESV.Store;

/* toast stub so a blocked write does not need the DOM */
const toasts = [];
if (globalThis.UI) globalThis.UI.toast = (msg, kind) => { toasts.push({ msg, kind }); };

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; console.error('  ✗ ' + name + ' — ' + (e && e.message ? e.message : e)); }
}
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || 'mismatch') + ': expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)); }
function ok(c, msg) { if (!c) throw new Error(msg || 'assertion failed'); }
async function rejects(p, code) {
  try { await p; } catch (e) { eq(e.code, code, 'error code'); return e; }
  throw new Error('expected rejection ' + code + ' but it resolved');
}

const Q_TEST = 'تست لينر معالج';
function resetStore() { storeMap.clear(); }
function addReservation({ id, seq, customer, createdAt, date, items, cancelled }) {
  const rec = {
    id, seq, customer, createdAt, date: date || '2025-01-01', notes: '', cancelled: !!cancelled,
    items: items.map((it, i) => ({ id: it.id || (id + '_i' + (i + 1)), quality: it.quality, gsm: it.gsm, size: it.size, qtyRequired: it.qty })),
  };
  Store.saveOne('reservations', rec);
  return rec;
}

(async () => {
  console.log('\n=== viewer (عرض فقط) + إجمالي البكر المحوّلة ===\n');

  await test('viewer: isViewer true / canWrite false / requireWrite false + رسالة عربية', async () => {
    PERM.setProfile({ role: 'user', username: 'ahmed', fullName: 'أحمد', active: true, permissions: ['dashboard', 'inventory', 'viewer'], userId: 'u1' });
    eq(PERM.isViewer(), true, 'isViewer');
    eq(PERM.canWrite(), false, 'canWrite');
    eq(PERM.requireWrite(), false, 'requireWrite');
    ok(PERM.readOnlyText().indexOf('حسابك للعرض فقط') === 0, 'arabic message');
  });

  await test('viewer: القراءة تعمل والكتابة في البيانات مرفوضة بكود READ_ONLY', async () => {
    await DB.getAll('customers');
    const e = await rejects(DB.add('customers', { name: 'اختبار' }), 'READ_ONLY');
    ok(String(e.message).indexOf('حسابك للعرض فقط') === 0, 'message on the error');
    await rejects(DB.put('products', { id: 1, quality: 'x' }), 'READ_ONLY');
    await rejects(DB.del('customers', 1), 'READ_ONLY');
    await rejects(DB.bulkPut('customers', [{ name: 'x' }]), 'READ_ONLY');
    await rejects(DB.clear('transactions'), 'READ_ONLY');
    await rejects(DB.atomic(['transactions', 'audit'], (t) => { t.objectStore('transactions').put({ sid: 's1' }); return true; }), 'READ_ONLY');
    await rejects(DB.logAudit({ action: 'x' }), 'READ_ONLY');
    eq(toasts.length > 0, true, 'a toast was shown');
  });

  await test('viewer: مفاتيح المزامنة والإعدادات المحلية تبقى قابلة للكتابة', async () => {
    await DB.setSetting('syncCursor:products', '2025-01-01|abc');
    await DB.setSetting('syncPagerVersion', '2');
    await DB.setSetting('lang', 'ar');
    eq(await DB.getSetting('syncCursor:products'), '2025-01-01|abc', 'cursor stored');
    await rejects(DB.setSetting('companyName', 'شركة'), 'READ_ONLY');
  });

  await test('admin و user عادي: الكتابة مسموحة كالمعتاد', async () => {
    PERM.setProfile({ role: 'admin', username: 'admin', active: true, permissions: [], userId: 'u0' });
    eq(PERM.isViewer(), false, 'admin never viewer');
    await DB.add('customers', { name: 'عميل admin' });
    PERM.setProfile({ role: 'user', username: 'ali', active: true, permissions: ['dashboard', 'inventory'], userId: 'u2' });
    eq(PERM.canWrite(), true, 'plain user writes');
    await DB.add('customers', { name: 'عميل user' });
  });

  await test('تحويل 40 من أ إلى ب بلا حجز لب: الإجمالي 100 (لا نقص ولا مضاعفة)', async () => {
    resetStore();
    const a = addReservation({ id: 'rA', seq: 1, customer: 'عميل أ', createdAt: '2026-12-26T08:00:00Z', date: '2026-12-26', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 100 }] });
    Store.saveOne('transfers', { id: 't1', fromReservationId: a.id, fromReservationSeq: 1, fromCustomer: 'عميل أ', toCustomer: 'عميل ب', toReservationId: null, itemId: a.items[0].id, quality: Q_TEST, gsm: 120, size: 110, qty: 40, date: '2026-12-26', status: 'active' });
    const rows = RESV.reservationReportRows(null, '2026-12-26');
    const t = RESV.reservationReportTotals(rows);
    eq([t.qty, t.count, t.moved], [100, 1, 0], 'no booking for the receiver: unchanged, nothing deducted');
  });

  await test('نفس التحويل + حجز للمستلم 40 في نفس اليوم: الإجمالي 100 لا 140', async () => {
    addReservation({ id: 'rB', seq: 2, customer: 'عميل ب', createdAt: '2026-12-26T09:00:00Z', date: '2026-12-26', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 40 }] });
    const rows = RESV.reservationReportRows(null, '2026-12-26');
    const t = RESV.reservationReportTotals(rows);
    eq([t.qty, t.count, t.moved], [100, 2, 40], 'transferred qty counted once');
    const html = RESV.unifiedTableHtml(rows, { actions: false });
    ok(html.indexOf('data-dup="40"') !== -1, 'row carries the deducted qty');
    ok(html.indexOf('محوّلة لعميل آخر') !== -1, 'footer explains the deduction');
  });

  await test('حجز المستلم في يوم آخر: إجمالي اليوم الأصلي كما هو (100)', async () => {
    resetStore();
    const a = addReservation({ id: 'rA', seq: 1, customer: 'عميل أ', createdAt: '2026-12-26T08:00:00Z', date: '2026-12-26', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 100 }] });
    Store.saveOne('transfers', { id: 't1', fromReservationId: a.id, fromReservationSeq: 1, fromCustomer: 'عميل أ', toCustomer: 'عميل ب', toReservationId: null, itemId: a.items[0].id, quality: Q_TEST, gsm: 120, size: 110, qty: 40, date: '2026-12-26', status: 'active' });
    addReservation({ id: 'rB', seq: 2, customer: 'عميل ب', createdAt: '2026-12-27T09:00:00Z', date: '2026-12-27', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 40 }] });
    const t26 = RESV.reservationReportTotals(RESV.reservationReportRows(null, '2026-12-26'));
    eq([t26.qty, t26.moved], [100, 0], 'day of the booking unchanged');
    const t27 = RESV.reservationReportTotals(RESV.reservationReportRows(null, '2026-12-27'));
    eq(t27.qty, 40, 'receiver day counts its own booking');
  });

  await test('إلغاء جزئي مع تحويل وحجز مستلم: 100 − 10 ملغى = 90', async () => {
    resetStore();
    const a = addReservation({ id: 'rA', seq: 1, customer: 'عميل أ', createdAt: '2026-12-26T08:00:00Z', date: '2026-12-26', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 100 }] });
    Store.saveOne('transfers', { id: 't1', fromReservationId: a.id, fromReservationSeq: 1, fromCustomer: 'عميل أ', toCustomer: 'عميل ب', toReservationId: null, itemId: a.items[0].id, quality: Q_TEST, gsm: 120, size: 110, qty: 40, date: '2026-12-26', status: 'active' });
    Store.saveOne('cancellations', { id: 'c1', reservationId: a.id, itemId: a.items[0].id, qty: 10, date: '2026-12-26', level: 'item' });
    addReservation({ id: 'rB', seq: 2, customer: 'عميل ب', createdAt: '2026-12-26T09:00:00Z', date: '2026-12-26', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 40 }] });
    const t = RESV.reservationReportTotals(RESV.reservationReportRows(null, '2026-12-26'));
    eq([t.qty, t.moved], [90, 40], 'cancellation still reduces, transfer counted once');
  });

  console.log('\n=== النتيجة: ' + pass + ' نجاح / ' + fail + ' فشل ===\n');
  process.exit(fail ? 1 : 0);
})();
