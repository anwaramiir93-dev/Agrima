/* =========================================================================
   tests/test-reservations-report.js — اختبار آلي للكشف الموحّد لحجوزات
   العملاء (جدول واحد للشاشة والطباعة).
   Run: node tests/test-reservations-report.js

   مُعاد كتابته في v50 ليطابق المواصفة الحالية للقسم (النظام اليومي
   للتتبع فقط): عمودا «المتاح» و«المحمّل» وتوزيع FCFS على المخزون
   أُزيلوا نهائيًا من القسم منذ v19 مع كل حساباتهما، والروابط القديمة
   سجل تاريخي محفوظ في التخزين لا تدخل في أي حساب. الاختبار يغطي محرك
   الأرقام الفعلي: صف لكل بند، الإجماليات، التحويل بين العملاء بلا
   ازدواج، الإلغاء الجزئي/الكلي، فلترة اليوم المستقل وفلترة العملاء
   للطباعة، مزوّد الطباعة عبر App، وباني الجدول الموحّد.
   ========================================================================= */
'use strict';

/* ---------- بيئة المتصفح الدنيا لعمل reservations.js في Node ---------- */
const storeMap = new Map();
try {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() { return { getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null), setItem: (k, v) => { storeMap.set(k, String(v)); }, removeItem: (k) => { storeMap.delete(k); }, clear: () => storeMap.clear() }; },
  });
} catch (e) { /* Node قد يوفّر localStorage افتراضيًا — نستخدمه كما هو */ }

require('../js/calculations.js'); /* → global CALC */
require('../js/ui.js');           /* → global UI */

const CALC = globalThis.CALC;

/* ---------- نسخة مبسّطة من مساعدات App القائمة (قراءة فقط) ---------- */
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
  /* نقاط ربط الواجهة — لا تستخدمها هذه الاختبارات لكن التحميل يحتاجها */
  views: {},
  registerView(name, fn) { this.views[name] = fn; },
  currentRoute: () => 'reservations',
  navigate: () => {},
  rerender: () => {},
};

/* الآن يمكن تحميل reservations.js (يستخدم App.stub أعلاه) */
const RESV = require('../js/reservations.js');
const Store = RESV.Store;
const uid = RESV.uid;

/* ---------- أدوات الاختبار ---------- */
let pass = 0, fail = 0;
async function test(name, fn) {
  try {
    await fn();
    pass++;
    console.log('  ✓ ' + name);
  } catch (e) {
    fail++;
    console.error('  ✗ ' + name + ' — ' + (e && e.message ? e.message : e));
  }
}
function eq(actual, expected, msg) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error((msg || 'mismatch') + ': expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual));
  }
}
function ok(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

/* ---------- بناء بيانات الاختبار ---------- */
const Q_TEST = 'تست لينر معالج', Q_TOP = 'توب لاينر';
function resetStore() { storeMap.clear(); }
function addReservation({ id, seq, customer, createdAt, date, items, cancelled }) {
  const rec = {
    id, seq, customer, createdAt, date: date || '2025-01-01',
    notes: '', cancelled: !!cancelled,
    items: items.map((it, i) => ({
      id: it.id || (id + '_i' + (i + 1)),
      quality: it.quality, gsm: it.gsm, size: it.size,
      qtyRequired: it.qty,
    })),
  };
  Store.saveOne('reservations', rec);
  return rec;
}

/* ========================================================================= */
(async () => {
  console.log('\n=== اختبار الكشف الموحّد لحجوزات العملاء (المواصفة الحالية) ===\n');

  /* ---------- 1) عميل ببند واحد ---------- */
  await test('عميل ببند واحد: صف واحد — العميل/الصنف/الجرام/المقاس/عدد البكر', async () => {
    resetStore();
    addReservation({ id: 'r1', seq: 1, customer: 'عميل أ', createdAt: '2025-01-01T10:00:00Z', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 60 }] });
    const rows = RESV.reservationReportRows(null);
    eq(rows.length, 1, 'row count');
    eq([rows[0].customer, rows[0].quality, rows[0].gsm, rows[0].size, rows[0].qty],
      ['عميل أ', Q_TEST, 120, 110, 60], 'row values');
    const t = RESV.reservationReportTotals(rows);
    eq([t.qty, t.count], [60, 1], 'totals');
  });

  /* ---------- 2) عميل بعدة بنود: صف لكل بند + إجماليات مجمّعة ---------- */
  await test('عميل بعدة بنود: صف لكل بند والإجماليات تجمع كل الصفوف', async () => {
    resetStore();
    addReservation({ id: 'r1', seq: 1, customer: 'عميل أ', createdAt: '2025-01-01T10:00:00Z', items: [
      { quality: Q_TEST, gsm: 120, size: 110, qty: 60 },
      { quality: Q_TOP, gsm: 140, size: 110, qty: 5 },
    ] });
    addReservation({ id: 'r2', seq: 2, customer: 'عميل ب', createdAt: '2025-01-02T10:00:00Z', items: [
      { quality: Q_TEST, gsm: 120, size: 110, qty: 80 },
    ] });
    const rows = RESV.reservationReportRows(null);
    eq(rows.length, 3, 'one row per item');
    eq(rows.map((x) => [x.customer, x.qty]).sort((a, b) => a[0].localeCompare(b[0], 'ar')), [
      ['عميل أ', 60], ['عميل أ', 5], ['عميل ب', 80],
    ], 'rows per item');
    const t = RESV.reservationReportTotals(rows);
    eq([t.qty, t.count], [145, 3], 'totals across rows');
  });

  /* ---------- 3) التحويل بين العملاء: لا ازدواج ولا صف جديد ---------- */
  await test('تحويل 30 من عميل أ إلى عميل ج: لا صف جديد لج ولا تضاعف في الإجماليات', async () => {
    resetStore();
    const r1 = addReservation({ id: 'r1', seq: 1, customer: 'عميل أ', createdAt: '2025-01-01T10:00:00Z', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 60 }] });
    addReservation({ id: 'r2', seq: 2, customer: 'عميل ج', createdAt: '2025-01-02T10:00:00Z', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 10 }] });
    Store.saveOne('transfers', {
      id: 't1', fromReservationId: r1.id, fromReservationSeq: 1, fromCustomer: r1.customer,
      toCustomer: 'عميل ج', toReservationId: null,
      itemId: r1.items[0].id, quality: Q_TEST, gsm: 120, size: 110,
      qty: 30, date: '2025-01-05', notes: '', status: 'active', cancelReason: '',
      createdAt: '2025-01-05T00:00:00Z',
    });
    const rows = RESV.reservationReportRows(null);
    eq(rows.length, 2, 'no extra row for the receiving customer');
    eq(rows.map((x) => [x.customer, x.qty, x.transferred]), [
      ['عميل أ', 60, 30], ['عميل ج', 10, 0],
    ], 'transferred qty stays visible on the source row only');
    const t = RESV.reservationReportTotals(rows);
    eq(t.qty, 70, 'total qty NOT doubled (70, not 100)');
  });

  /* ---------- 4) إلغاء التحويل يخرجه من حقل المحوّل ---------- */
  await test('تحويل ملغى (status=cancelled): لا يُحتسب في حقل المحوّل', async () => {
    resetStore();
    const r1 = addReservation({ id: 'r1', seq: 1, customer: 'عميل أ', createdAt: '2025-01-01T10:00:00Z', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 60 }] });
    const tr = {
      id: 't1', fromReservationId: r1.id, fromReservationSeq: 1, fromCustomer: r1.customer,
      toCustomer: 'عميل ج', toReservationId: null,
      itemId: r1.items[0].id, quality: Q_TEST, gsm: 120, size: 110,
      qty: 30, date: '2025-01-05', notes: '', status: 'active', cancelReason: '',
      createdAt: '2025-01-05T00:00:00Z',
    };
    Store.saveOne('transfers', tr);
    eq(RESV.reservationReportRows(null)[0].transferred, 30, 'active transfer counted');
    tr.status = 'cancelled';
    Store.saveOne('transfers', tr);
    eq(RESV.reservationReportRows(null)[0].transferred, 0, 'cancelled transfer NOT counted');
    eq(RESV.reservationReportRows(null)[0].qty, 60, 'qty unchanged by transfer lifecycle');
  });

  /* ---------- 5) الإلغاء الجزئي يعدّل عدد البكر ---------- */
  await test('إلغاء جزئي (15 من 30): عدد البكر = 15', async () => {
    resetStore();
    addReservation({ id: 'r1', seq: 1, customer: 'عميل أ', createdAt: '2025-01-01T10:00:00Z', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 40 }] });
    const r2 = addReservation({ id: 'r2', seq: 2, customer: 'عميل ب', createdAt: '2025-01-02T10:00:00Z', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 30 }] });
    Store.saveOne('cancellations', {
      id: 'c1', reservationId: r2.id, reservationSeq: 2, customer: r2.customer,
      itemId: r2.items[0].id, level: 'partial',
      quality: Q_TEST, gsm: 120, size: 110, qty: 15, date: '2025-01-07', reason: 'خفض الطلب',
      createdAt: '2025-01-07T00:00:00Z',
    });
    const rows = RESV.reservationReportRows(null);
    eq(rows.map((x) => [x.customer, x.qty]), [
      ['عميل أ', 40], ['عميل ب', 15],
    ], 'ب: qty adjusted to 15');
    eq(RESV.reservationReportTotals(rows).qty, 55, 'totals reflect the partial cancellation');
  });

  /* ---------- 6) الإلغاء الكلي للحجز: مستبعد نهائيًا ---------- */
  await test('حجز ملغى بالكامل لا يظهر في الكشف ولا في الإجماليات', async () => {
    resetStore();
    addReservation({ id: 'r1', seq: 1, customer: 'عميل أ', createdAt: '2025-01-01T10:00:00Z', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 40 }] });
    const r3 = addReservation({ id: 'r3', seq: 3, customer: 'عميل د', createdAt: '2025-01-03T10:00:00Z', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 20 }] });
    r3.cancelled = true; r3.cancelDate = '2025-01-08';
    Store.saveOne('reservations', r3);
    const rows = RESV.reservationReportRows(null);
    eq(rows.map((x) => x.customer), ['عميل أ'], 'cancelled reservation excluded');
    const t = RESV.reservationReportTotals(rows);
    eq(t.qty, 40, 'totals exclude the cancelled reservation');
  });

  /* ---------- 7) بند أُلغي بالكامل: يُستبعد من الصفوف ---------- */
  await test('بند أُلغي بالكامل (الملغي >= المطلوب): يُستبعد من الكشف', async () => {
    resetStore();
    const r4 = addReservation({ id: 'r4', seq: 4, customer: 'عميل هـ', createdAt: '2025-01-04T10:00:00Z', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 25 }] });
    Store.saveOne('cancellations', {
      id: 'c2', reservationId: r4.id, reservationSeq: 4, customer: r4.customer,
      itemId: r4.items[0].id, level: 'item',
      quality: Q_TEST, gsm: 120, size: 110, qty: 25, date: '2025-01-09', reason: '',
      createdAt: '2025-01-09T00:00:00Z',
    });
    eq(RESV.reservationReportRows(null).length, 0, 'fully-cancelled item excluded');
    eq(RESV.reservationReportTotals(RESV.reservationReportRows(null)).count, 0, 'zero rows in totals');
  });

  /* ---------- 8) فلترة اليوم المستقل (النظام اليومي) ---------- */
  await test('فلترة التاريخ: كل يوم يعيد حجوزاته فقط', async () => {
    resetStore();
    addReservation({ id: 'r1', seq: 1, customer: 'عميل أ', createdAt: '2025-01-01T10:00:00Z', date: '2025-01-01', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 30 }] });
    addReservation({ id: 'r2', seq: 2, customer: 'عميل ب', createdAt: '2025-01-02T10:00:00Z', date: '2025-01-02', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 20 }] });
    const day1 = RESV.reservationReportRows(null, '2025-01-01');
    eq(day1.map((x) => x.customer), ['عميل أ'], 'day 1 rows only');
    const day2 = RESV.reservationReportRows(null, '2025-01-02');
    eq(day2.map((x) => x.customer), ['عميل ب'], 'day 2 rows only');
    eq(RESV.reservationReportTotals(day2).qty, 20, 'per-day totals');
    eq(RESV.reservationReportRows(null).length, 2, 'no date filter → all history');
  });

  /* ---------- 9) طباعة عملاء محددين (فرز + استبعاد) ---------- */
  await test('طباعة عميل محدد: صفوف ذلك العميل فقط بنفس الدالة', async () => {
    resetStore();
    addReservation({ id: 'r1', seq: 1, customer: 'عميل أ', createdAt: '2025-01-01T10:00:00Z', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 30 }] });
    addReservation({ id: 'r2', seq: 2, customer: 'عميل ب', createdAt: '2025-01-02T10:00:00Z', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 20 }] });
    addReservation({ id: 'r3', seq: 3, customer: 'عميل ج', createdAt: '2025-01-03T10:00:00Z', items: [{ quality: Q_TOP, gsm: 140, size: 110, qty: 8 }] });
    const onlyB = RESV.reservationReportRows(new Set(['عميل ب']));
    eq(onlyB.map((x) => x.customer), ['عميل ب'], 'subset rows');
    const aAndC = RESV.reservationReportRows(new Set(['عميل أ', 'عميل ج']));
    eq(aAndC.map((x) => x.customer).sort(), ['عميل أ', 'عميل ج'], 'multi-customer subset');
    const all = RESV.reservationReportRows(null);
    const tAll = RESV.reservationReportTotals(all);
    const tSub = RESV.reservationReportTotals(aAndC);
    eq(tAll.qty - tSub.qty, 20, 'subset totals subtract cleanly (no shared rows)');
  });

  /* ---------- 10) مزوّد الطباعة عبر App يقرأ من المحرك نفسه ---------- */
  await test('مزوّد الطباعة App.reservationReportRows يقرأ من المصدر الموحّد', async () => {
    resetStore();
    addReservation({ id: 'r1', seq: 1, customer: 'عميل أ', createdAt: '2025-01-01T10:00:00Z', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 60 }] });
    ok(typeof globalThis.App.reservationReportRows === 'function', 'App print provider missing');
    ok(typeof globalThis.App.reservationReportTotals === 'function', 'App totals provider missing');
    const viaApp = globalThis.App.reservationReportRows(null);
    const viaResv = RESV.reservationReportRows(null);
    eq(viaApp.map((x) => [x.customer, x.qty]), viaResv.map((x) => [x.customer, x.qty]), 'same rows');
    eq(globalThis.App.reservationReportTotals(viaApp).qty, RESV.reservationReportTotals(viaResv).qty, 'single source of truth');
    /* الطباعة تستدعي المحرك بفلترة العميل/اليوم — نفس التوقيع */
    const printForCustomer = globalThis.App.reservationReportRows(new Set(['عميل أ']), '2025-01-01');
    eq(printForCustomer.map((x) => x.qty), [60], 'print signature (customerKeys, date) works');
  });

  /* ---------- 11) باني الجدول الموحّد: 5 أعمدة + إجراءات + إجماليات ---------- */
  await test('باني الجدول: 5 أعمدة ثابتة بترتيبها + عمود إجراءات للشاشة + صف إجماليات', async () => {
    resetStore();
    addReservation({ id: 'r1', seq: 1, customer: 'عميل أ', createdAt: '2025-01-01T10:00:00Z', items: [{ quality: Q_TEST, gsm: 120, size: 110, qty: 60 }] });
    const rows = RESV.reservationReportRows(null);
    const html = RESV.unifiedTableHtml(rows, { actions: true });
    const headers = (html.match(/<th[ >]/g) || []).length;
    eq(headers, 6, '5 data columns + actions column');
    for (const head of ['اسم العميل', 'النوع', 'الجرام', 'المقاس', 'عدد البكر']) {
      ok(html.includes('<th>' + head + '</th>') || html.includes('<th class="num">' + head + '</th>'), 'header missing: ' + head);
    }
    ok(html.includes('resv-actions-col'), 'actions column flagged for print hiding');
    ok(html.includes('<tfoot>') && html.includes('60'), 'totals row with values');
    ok(html.includes('data-open='), 'customer name opens details');
    const htmlPrint = RESV.unifiedTableHtml(rows, { actions: false });
    eq((htmlPrint.match(/<th[ >]/g) || []).length, 5, 'print mode: exactly 5 columns');
    const empty = RESV.unifiedTableHtml([], { actions: false });
    /* النص تغيّر مع إعادة التسمية في 23/12: «متابعات» بدل «حجوزات» */
    ok(empty.includes('لا توجد متابعات في هذا اليوم'), 'empty-state message');
  });

  /* ---------- 12) لا بيانات: أصفار بلا أخطاء ---------- */
  await test('لا حجوزات: صفوف فارغة وإجماليات أصفار بلا أخطاء', async () => {
    resetStore();
    const rows = RESV.reservationReportRows(null);
    eq(rows.length, 0, 'no rows');
    const t = RESV.reservationReportTotals(rows);
    eq([t.qty, t.count], [0, 0], 'zero totals');
  });

  console.log('\n=== النتيجة: ' + pass + ' نجاح / ' + fail + ' فشل ===\n');
  process.exit(fail ? 1 : 0);
})();
