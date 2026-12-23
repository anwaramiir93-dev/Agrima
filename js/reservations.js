/* =========================================================================
   reservations.js — حجوزات البكر للعملاء (النظام اليومي — يوم بيومه)
   -------------------------------------------------------------------------
   ⚠ القاعدة الأهم: هذا القسم نظام تتبع وتنظيم مستقل فقط — لا ينفذ أي
   عملية مخزنية أو إنتاجية أو مالية أو صرف فعليًا:
   • الحجوزات لا تخصم ولا تضيف من المخزون إطلاقًا.
   • الحجوزات لا تعدل سجلات الإنتاج ولا أذون الصرف.
   • التحويل بين العملاء تسجيل تتبع فقط — لا يعدل المخزون.

   النظام اليومي (يوم بيومه):
   • عند فتح القسم يظهر تاريخ اليوم تلقائيًا، وكل يوم له حجوزاته وسجلاته
     المستقلة (الحجز مرتبط بحقل تاريخه ولا يُرحَّل تلقائيًا لليوم التالي).
   • يمكن اختيار تاريخ آخر لإضافة أو مراجعة حجوزات ذلك اليوم، وكل حجوزات
     الأيام السابقة تبقى سجلًا تاريخيًا يمكن الرجوع إليه.
   • لا يتغير الرصيد الفعلي للمخزون بأي شكل عند تسجيل أو تعديل أو حذف حجز.

   جدول الحجوزات — ترتيب الأعمدة إلزامي:
     اسم العميل | النوع | الجرام | المقاس | عدد البكر
   عمودا «المتاح» و«المحمّل» أُزيلان نهائيًا من هذا القسم مع كل الحسابات
   والفلاتر وعناصر الواجهة المرتبطة بهما (توزيع FCFS على المخزون، بطاقات
   المتاح/المحمّل، أزرار ربط أذون الصرف التي كانت تُحسب المحمّل) — سجلات
   الروابط القديمة محفوظة في التخزين كما هي ولا يُحذف أي بيانات.

   التخزين: مفاتيح LocalStorage مستقلة تمامًا عن قاعدة البيانات التشغيلية
   (IndexedDB) — لا تلمس أي مفتاح قائم:
     agrima_customer_reservations          الحجوزات وبنودها
     agrima_reservation_transfers          التحويلات بين العملاء
     agrima_reservation_cancellations      سجل الإلغاءات
     agrima_reservation_delivery_links     روابط أذون الصرف (سجل تاريخي محفوظ)
     agrima_reservation_audit_log          سجل تدقيق مستقل للقسم
   ========================================================================= */
(function (global) {
  'use strict';
  const { t, el, esc, fmtNum, fmtDate, todayISO, toast, confirmDialog, openModal, closeModal, EventBus } = global.UI;
  const App = global.App;
  const CALC = global.CALC;
  const lang = () => global.UI.getLang() === 'ar';
  const ar = lang;

  /* ================= 1) التخزين المستقل (LocalStorage) ================= */
  const KEYS = {
    reservations: 'agrima_customer_reservations',
    transfers: 'agrima_reservation_transfers',
    cancellations: 'agrima_reservation_cancellations',
    links: 'agrima_reservation_delivery_links',
    audit: 'agrima_reservation_audit_log',
  };
  const AUDIT_MAX = 800;
  const DAILY_PRODUCTION_TONS_KEY = 'agrima_reservation_daily_production_tons';
  const getDailyProductionTons = (date) => {
    const all = lsRead(DAILY_PRODUCTION_TONS_KEY, {});
    return Object.prototype.hasOwnProperty.call(all, String(date || '')) ? all[String(date)] : '';
  };
  const saveDailyProductionTons = (date, value) => {
    const all = lsRead(DAILY_PRODUCTION_TONS_KEY, {});
    all[String(date)] = Number(value);
    return lsWrite(DAILY_PRODUCTION_TONS_KEY, all);
  };

  function lsRead(key, fallback) {
    try {
      const raw = global.localStorage.getItem(key);
      if (raw == null || raw === '') return fallback;
      const v = JSON.parse(raw);
      return v == null ? fallback : v;
    } catch (e) {
      console.error('[reservations] corrupted store "' + key + '" — using safe fallback', e);
      return fallback;
    }
  }
  function lsWrite(key, value) {
    try {
      global.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      console.error('[reservations] write failed for "' + key + '"', e);
      toast(ar() ? 'تعذر حفظ بيانات الحجوزات محليًا (مساحة التخزين ممتلئة؟)' : 'Failed to save reservation data locally', 'err');
      return false;
    }
  }

  const Store = {
    getAll(name) { const v = lsRead(KEYS[name], []); return Array.isArray(v) ? v : []; },
    setAll(name, arr) { return lsWrite(KEYS[name], Array.isArray(arr) ? arr : []); },
    find(name, id) { return Store.getAll(name).find((x) => x.id === id) || null; },
    saveOne(name, rec) {
      const all = Store.getAll(name);
      const i = all.findIndex((x) => x.id === rec.id);
      if (i >= 0) all[i] = rec; else all.push(rec);
      return Store.setAll(name, all);
    },
    removeOne(name, id) {
      const all = Store.getAll(name).filter((x) => x.id !== id);
      return Store.setAll(name, all);
    },
  };

  function uid(prefix) {
    let s = '';
    try { s = global.crypto.randomUUID(); } catch (e) {
      s = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    }
    return prefix + '_' + s;
  }
  function nextSeq(reservations) {
    return reservations.reduce((m, r) => Math.max(m, Number(r.seq) || 0), 0) + 1;
  }
  function audit(action, details, extra) {
    try {
      const log = Store.getAll('audit');
      log.push(Object.assign({
        id: uid('a'), at: new Date().toISOString(), action, details: String(details || ''),
      }, extra || {}));
      while (log.length > AUDIT_MAX) log.shift();
      Store.setAll('audit', log);
    } catch (e) { console.error('[reservations] audit failed', e); }
  }

  /* ================= 2) مسميات الحالات (مبسطة — بلا متاح/محمّل) ================= */
  const RES_STATUS = {
    open: { ar: 'مفتوحة', en: 'Open' },
    transferred: { ar: 'محوّلة بالكامل', en: 'Fully transferred' },
    cancelled: { ar: 'ملغاة', en: 'Cancelled' },
  };
  const resStatusLabel = (s) => {
    const st = RES_STATUS[s] || RES_STATUS.open;
    return ar() ? st.ar : st.en;
  };

  /* ================= 3) محرك الحساب (قراءة فقط — يوم مستقل لكل تاريخ) ================= */
  function computeAll() {
    const reservations = Store.getAll('reservations');
    const transfers = Store.getAll('transfers');
    const cancellations = Store.getAll('cancellations');

    const snapshot = new Map();
    const ensureRes = (r) => {
      if (!snapshot.has(r.id)) {
        snapshot.set(r.id, {
          id: r.id, seq: r.seq, reservation: r,
          items: new Map(),
          totals: { required: 0, transferred: 0, cancelled: 0, remaining: 0, estWeight: 0 },
          transfersIn: [], transfersOut: [], cancellations: [],
        });
      }
      return snapshot.get(r.id);
    };
    for (const r of reservations) ensureRes(r);

    for (const tr of transfers) {
      const s = snapshot.get(tr.fromReservationId);
      if (s) s.transfersOut.push(tr);
      if (tr.toReservationId && snapshot.has(tr.toReservationId)) snapshot.get(tr.toReservationId).transfersIn.push(tr);
    }
    for (const c of cancellations) {
      const s = snapshot.get(c.reservationId);
      if (s) s.cancellations.push(c);
    }

    /* تفاصيل كل بند: المطلوب / المحوّل / الملغى / المتبقي — بلا أي احتساب مخزني */
    for (const r of reservations) {
      const s = snapshot.get(r.id);
      (r.items || []).forEach((it) => {
        const required = CALC.round6(Number(it.qtyRequired) || 0);
        const transferred = CALC.round6(s.transfersOut
          .filter((x) => x.itemId === it.id && x.status === 'active')
          .reduce((sum, x) => sum + (Number(x.qty) || 0), 0));
        const cancelled = CALC.round6(s.cancellations
          .filter((x) => x.itemId === it.id)
          .reduce((sum, x) => sum + (Number(x.qty) || 0), 0));
        const remaining = Math.max(0, CALC.round6(required - transferred - cancelled));
        s.items.set(it.id, {
          item: it, required, transferred, cancelled, remaining,
          estWeightTotal: CALC.productWeight(it.size, required, App.state.settings.weightFactor),
        });
      });
      for (const st of s.items.values()) {
        s.totals.required += st.required;
        s.totals.transferred += st.transferred;
        s.totals.cancelled += st.cancelled;
        s.totals.remaining += st.remaining;
        s.totals.estWeight += st.estWeightTotal;
      }
      for (const k of Object.keys(s.totals)) s.totals[k] = CALC.round6(s.totals[k]);
      if (r.cancelled) s.status = 'cancelled';
      else if (s.totals.remaining <= 0) s.status = (s.totals.transferred > 0 ? 'transferred' : 'cancelled');
      else s.status = 'open';
      /* الكميات المستلمة عبر التحويل لهذا العميل (عرض مستقل بلا دمج) */
      s.receivedViaTransfers = CALC.round6(transfers
        .filter((x) => x.status === 'active' && App.canonicalCustomer(x.toCustomer || '') === App.canonicalCustomer(r.customer || ''))
        .reduce((sum, x) => sum + (Number(x.qty) || 0), 0));
    }

    const active = reservations.filter((r) => !r.cancelled);
    return {
      reservations, transfers, cancellations, snapshot,
      activeCount: active.length,
      grand: {
        reservations: reservations.length,
        requested: CALC.round6([...snapshot.values()].filter((s) => !s.reservation.cancelled).reduce((sum, s) => sum + s.totals.required, 0)),
        transferred: CALC.round6(transfers.filter((x) => x.status === 'active').reduce((sum, x) => sum + (Number(x.qty) || 0), 0)),
        cancelled: CALC.round6(cancellations.reduce((sum, x) => sum + (Number(x.qty) || 0), 0)),
      },
    };
  }
  App.reservationsCompute = computeAll;

  /* ================= 3.5) الكشف الموحّد (شاشة + طباعة) =================
     جدول واحد مصدر بيانات واحد: صف لكل بند حجز بأعمدة ثابتة (اسم العميل /
     النوع / الجرام / المقاس / عدد البكر). عدد البكر = المطلوب − الملغى
     (الكمية المحوّلة تبقى في عدد صاحب الحجز الأصلي — لا صفوف إضافية
     للعميل المستلم حتى لا تتضاعف الإجماليات). الحجز الملغى بالكامل لا
     يظهر إطلاقًا. دالة واحدة للشاشة والطباعة — لا حسابات ثانية. */
  function reservationReportRows(customerKeys, dateFilter) {
    const S = computeAll();
    const rows = [];
    for (const r of S.reservations) {
      if (r.cancelled) continue; /* حجز ملغى بالكامل: مستبعد نهائيًا */
      if (dateFilter && String(r.date || '') !== String(dateFilter)) continue; /* يوم مستقل */
      const s = S.snapshot.get(r.id);
      const custKey = App.canonicalCustomer(r.customer || '');
      if (customerKeys && !customerKeys.has(custKey)) continue;
      for (const st of s.items.values()) {
        const qty = CALC.round6(st.required - st.cancelled);
        if (qty <= 0) continue; /* بند ملغى بالكامل */
        rows.push({
          reservationId: r.id, seq: r.seq, createdAt: String(r.createdAt || ''),
          customer: r.customer || '', customerKey: custKey, date: r.date,
          codeFrom: r.codeFrom || '', codeTo: r.codeTo || '',
          itemId: st.item.id,
          quality: App.productFamily(st.item.quality),
          gsm: st.item.gsm, size: st.item.size,
          qty, transferred: st.transferred,
        });
      }
    }
    rows.sort((a, b) =>
      a.customerKey.localeCompare(b.customerKey, 'ar') ||
      String(a.createdAt || '').localeCompare(String(b.createdAt || '')) ||
      (Number(a.seq) || 0) - (Number(b.seq) || 0));
    return rows;
  }

  /* الإجماليات تُحسب من نفس صفوف الكشف المعروضة فقط — لا مصدر ثانٍ */
  function reservationReportTotals(rows) {
    return (rows || []).reduce((acc, x) => ({
      qty: CALC.round6(acc.qty + (Number(x.qty) || 0)),
      count: acc.count + 1,
    }), { qty: 0, count: 0 });
  }

  /* باني الجدول الموحّد — نفس العنصر للشاشة والطباعة. عمود الإجراءات يظهر
     على الشاشة فقط ويُخفى عند الطباعة عبر css/print.css. الفلترة والترتيب
     بأسلوب Excel تُدار عبر js/table-filters.js على الجدول المعروض نفسه. */
  function unifiedTableHtml(rows, opts) {
    const withActions = !opts || opts.actions !== false;
    const totals = reservationReportTotals(rows);
    const cols = withActions ? 6 : 5;
    const L = {
      customer: ar() ? 'اسم العميل' : 'Customer',
      type: ar() ? 'النوع' : 'Type',
      gsm: ar() ? 'الجرام' : 'GSM',
      size: ar() ? 'المقاس' : 'Size',
      qty: ar() ? 'عدد البكر' : 'Reels',
      actions: t('actions'),
      total: ar() ? 'الإجمالي' : 'Total',
      items: ar() ? 'بند' : 'items',
      empty: ar() ? 'لا توجد حجوزات في هذا اليوم — سجّل حجزًا جديدًا' : 'No reservations for this date',
      details: ar() ? 'تفاصيل الحجز' : 'Details',
      trf: ar() ? 'تحويل كمية لعميل آخر' : 'Transfer',
      cnl: ar() ? 'إلغاء كمية/حجز' : 'Cancel',
    };
    return `<table class="data-table resv-unified-table" id="rv-unified-table">
      <thead><tr>
        <th>${L.customer}</th><th>${L.type}</th>
        <th class="num">${L.gsm}</th><th class="num">${L.size}</th>
        <th class="num">${L.qty}</th>
        ${withActions ? `<th class="resv-actions-col">${L.actions}</th>` : ''}
      </tr></thead>
      <tbody>${(rows || []).length ? rows.map((x) => `
        <tr>
          <td data-label="${L.customer}" class="resv-cust"><button class="voucher-no" data-open="${esc(x.reservationId)}" title="${L.details}">${esc(x.customer)}</button></td>
          <td data-label="${L.type}">${esc(x.quality)}</td>
          <td class="num" data-label="${L.gsm}">${fmtNum(x.gsm)}</td>
          <td class="num" data-label="${L.size}">${fmtNum(x.size)}</td>
          <td class="num" data-label="${L.qty}">${fmtNum(x.qty)}</td>
          ${withActions ? `<td class="actions-cell">
            <button class="icon-btn" data-open="${esc(x.reservationId)}" title="${L.details}">👁</button>
            <button class="icon-btn" data-trf="${esc(x.reservationId)}" data-trf-item="${esc(x.itemId || '')}" title="${L.trf}">⇄</button>
            <button class="icon-btn danger" data-cnl="${esc(x.reservationId)}" data-cnl-item="${esc(x.itemId || '')}" title="${L.cnl}">🚫</button>
            <button class="icon-btn" data-edit="${esc(x.reservationId)}" title="${t('edit')}">✎</button>
            <button class="icon-btn danger" data-del="${esc(x.reservationId)}" title="${ar() ? 'حذف الحجز (إن لم يكن عليه سجلات)' : 'Delete reservation'}">🗑</button>
          </td>` : ''}
        </tr>`).join('') : `<tr><td colspan="${cols}" class="empty">${L.empty}</td></tr>`}</tbody>
      <tfoot><tr>
        <td colspan="4">${L.total} (${fmtNum(totals.count)} ${L.items})</td>
        <td class="num">${fmtNum(totals.qty)}</td>
        ${withActions ? '<td></td>' : ''}
      </tr></tfoot>
    </table>`;
  }
  App.reservationReportRows = reservationReportRows;
  App.reservationReportTotals = reservationReportTotals;
  App.renderResvUnifiedTable = unifiedTableHtml;

  /* تسميات التقرير الرسمية — الاسم الرسمي للشركة في كل رؤوس الطباعة */
  const REPORT_LABELS = {
    ar: {
      company: App.OFFICIAL_COMPANY,
      daily: 'تقرير متابعة البكر اليومية',
      combined: 'كشف متابعة حجوزات البكر للعملاء',
      resDate: 'تاريخ الحجز',
      printedAt: 'تاريخ الطباعة',
      sign1: 'توقيع المسؤول', sign2: 'توقيع أمين المخزن',
    },
    en: {
      company: 'Agrima Company',
      daily: 'Daily Reel Reservations Report',
      combined: 'Customer Reel Reservations Follow-up Statement',
      resDate: 'Reservation date',
      printedAt: 'Printed on',
      sign1: 'Manager signature', sign2: 'Storekeeper signature',
    },
  };
  App.reservationReportLabels = () => (ar() ? REPORT_LABELS.ar : REPORT_LABELS.en);
  const RL = () => App.reservationReportLabels();

  /* قائمة العملاء المتاح طباعتهم/فلترتهم — من الكشف الموحّد نفسه (قراءة فقط) */
  function customerList() {
    const seen = new Map();
    for (const r of App.state.transactions) {
      const raw = String(r.customer || '').trim();
      if (!raw) continue;
      const key = App.canonicalCustomer(raw);
      if (!seen.has(key)) seen.set(key, key);
    }
    for (const p of App.state.permits || []) {
      if (p.customer && !seen.has(p.customer)) seen.set(p.customer, p.customer);
    }
    for (const r of Store.getAll('reservations')) {
      const c = String(r.customer || '').trim();
      if (c && !seen.has(c)) seen.set(c, c);
    }
    return [...seen.keys()].filter((k) => k !== 'الإنتاج').sort((a, b) => a.localeCompare(b, 'ar'));
  }

  /* ================= 4) لوحة الحجوزات اليومية (#reservations) ================= */
  function renderReservations(host) {
    /* التاريخ المحدد: اليوم افتراضيًا — ويُحفظ بين عمليات إعادة الرسم */
    if (!App.resvSelectedDate) App.resvSelectedDate = todayISO();
    const selDate = () => App.resvSelectedDate || todayISO();
    const customers = customerList();
    const S = computeAll();

    host.innerHTML = `
      <div class="page-head"><h2>${ar() ? 'متابعة البكر اليومية للعملاء' : 'Daily customer reel reservations'}</h2>
        <div class="head-actions">
          <button class="btn btn-primary" id="rv-new">+ ${ar() ? 'حجز جديد' : 'New reservation'}</button>
          <button class="btn btn-ghost" id="rv-history-toggle">▤ ${ar() ? 'سجل كل الحجوزات السابقة' : 'All reservation history'}</button>
          <button class="btn btn-primary resv-multi-print-btn" id="rv-print-multi" title="${ar() ? 'طباعة كشف مجمّع لعملاء محددين' : 'Print combined statement for selected customers'}">▤ ${ar() ? 'طباعة كشف مجمّع' : 'Print combined report'}</button>
          <button class="btn btn-ghost resv-print-btn" id="rv-print">▤ ${ar() ? 'طباعة هذا اليوم' : 'Print this day'}</button>
          <button class="btn btn-ghost" id="rv-trf-log">${ar() ? 'سجل التحويلات' : 'Transfer history'}</button>
          <button class="btn btn-ghost" id="rv-cnl-log">${ar() ? 'سجل الإلغاءات' : 'Cancellation history'}</button>
        </div></div>
      <div class="card notice-card resv-notice">
        <strong>${ar() ? 'نظام حجوزات يومي — يوم مستقل لكل تاريخ' : 'Daily reservation register'}</strong>
        <div class="small muted">${ar()
          ? 'اختر التاريخ لعرض أو تسجيل حجوزات ذلك اليوم. كل يوم له حجوزاته وسجلاته المستقلة، ولا يُرحَّل أي حجز تلقائيًا إلى يوم آخر، وتبقى حجوزات الأيام السابقة سجلًا تاريخيًا. الحجوزات متابعة فقط — لا تخصم ولا تضيف من المخزون.'
          : 'Pick a date to view or register that day’s reservations. Each day is independent; nothing is carried over automatically. Reservations are tracking-only and never change inventory.'}</div>
      </div>
      <div class="card filters resv-day-filters">
        <label class="fl"><span>${ar() ? 'تاريخ الحجز' : 'Reservation date'}</span>
          <input type="date" id="rv-date" value="${esc(selDate())}"></label>
        <label class="fl"><span>${ar() ? 'العميل' : 'Customer'}</span>
          <select id="rv-cust"><option value="">${ar() ? 'الكل' : 'All'}</option>
            ${customers.map((c) => `<option value="${esc(c)}" ${selectedCustomer() === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
          </select></label>
        <button class="btn btn-ghost" id="rv-clear">${t('reset')}</button>
      </div>
      <div class="card resv-history-card" id="rv-history-card" hidden>
        <div class="card-head-row"><h3>${ar() ? 'سجل كل الحجوزات السابقة' : 'All reservations history'}</h3>
          <span class="muted small" id="rv-history-count"></span></div>
        <div class="filters resv-history-filters">
          <label class="fl"><span>${ar() ? 'بحث باسم العميل' : 'Search customer'}</span>
            <input type="search" id="rv-history-search" placeholder="${ar() ? 'اكتب اسم العميل...' : 'Customer name...'}"></label>
          <label class="fl"><span>${ar() ? 'من تاريخ' : 'From date'}</span><input type="date" id="rv-history-from"></label>
          <label class="fl"><span>${ar() ? 'إلى تاريخ' : 'To date'}</span><input type="date" id="rv-history-to"></label>
          <button class="btn btn-ghost" id="rv-history-reset">${t('reset')}</button>
        </div>
        <div class="table-wrap" id="rv-history-table-host"></div>
      </div>
      <div class="stats-grid resv-stats" id="rv-stats"></div>
      <div class="card resv-daily-production-card">
        <div class="card-head-row"><strong>${ar() ? 'إجمالي إنتاج اليوم' : 'Daily production total'}</strong><span class="muted small">${ar() ? 'قيمة يدوية مستقلة لكل تاريخ' : 'Manual value saved per date'}</span></div>
        <div class="form-grid">
          <label class="field"><span>${ar() ? 'إجمالي الإنتاج بالطن' : 'Total production (tons)'}</span>
            <input id="rv-production-ton" type="number" min="0" step="0.001" inputmode="decimal" placeholder="0.000" value="${esc(getDailyProductionTons(selDate()))}"></label>
          <div class="field" style="align-self:end"><button class="btn btn-primary" id="rv-save-production-ton" type="button">${ar() ? 'حفظ إجمالي الإنتاج' : 'Save production total'}</button></div>
        </div>
      </div>
      <div class="card resv-report-card" id="rv-report-card">
        <div class="card-head-row"><h3 id="rv-day-title"></h3></div>
        <div class="table-wrap" id="rv-table-host"></div>
      </div>`;

    function renderHistory() {
      const card = host.querySelector('#rv-history-card');
      const tableHost = host.querySelector('#rv-history-table-host');
      if (!card || card.hidden || !tableHost) return;
      const query = String(host.querySelector('#rv-history-search').value || '').trim().toLocaleLowerCase();
      const from = host.querySelector('#rv-history-from').value;
      const to = host.querySelector('#rv-history-to').value;
      const all = computeAll();
      const historyRows = [];
      for (const reservation of all.reservations) {
        const date = String(reservation.date || String(reservation.createdAt || '').slice(0, 10));
        if (from && date < from) continue;
        if (to && date > to) continue;
        if (query && !String(reservation.customer || '').toLocaleLowerCase().includes(query)) continue;
        const snap = all.snapshot.get(reservation.id);
        for (const item of (reservation.items || [])) {
          const state = snap && snap.items.get(item.id);
          historyRows.push({
            reservation, date, item,
            qty: state ? state.required : Number(item.qtyRequired) || 0,
            status: reservation.cancelled ? (ar() ? 'ملغى' : 'Cancelled')
              : (state && state.remaining <= 0 ? (ar() ? 'مكتمل/مغلق' : 'Closed') : (ar() ? 'مفتوح' : 'Open')),
          });
        }
      }
      historyRows.sort((a,b) => b.date.localeCompare(a.date) ||
        String(b.reservation.createdAt || '').localeCompare(String(a.reservation.createdAt || '')));
      const uniqueReservations = new Set(historyRows.map(x => x.reservation.id));
      const count = host.querySelector('#rv-history-count');
      if (count) count.textContent = ar()
        ? `${fmtNum(uniqueReservations.size)} حجز · ${fmtNum(historyRows.length)} بند`
        : `${uniqueReservations.size} reservations · ${historyRows.length} items`;
      tableHost.innerHTML = `<table class="data-table resv-history-table">
        <thead><tr><th>${ar() ? 'التاريخ' : 'Date'}</th><th>${ar() ? 'رقم الحجز' : 'Reservation #'}</th>
        <th>${ar() ? 'اسم العميل' : 'Customer'}</th><th>${ar() ? 'النوع' : 'Type'}</th>
        <th class="num">${ar() ? 'الجرام' : 'GSM'}</th><th class="num">${ar() ? 'المقاس' : 'Size'}</th>
        <th class="num">${ar() ? 'عدد البكر' : 'Reels'}</th><th>${ar() ? 'الحالة' : 'Status'}</th><th>${t('actions')}</th></tr></thead>
        <tbody>${historyRows.length ? historyRows.map(x => `<tr>
          <td>${fmtDate(x.date)}</td><td>#${fmtNum(x.reservation.seq)}</td>
          <td>${esc(x.reservation.customer)}</td><td>${esc(App.productFamily(x.item.quality))}</td>
          <td class="num">${fmtNum(x.item.gsm)}</td><td class="num">${fmtNum(x.item.size)}</td>
          <td class="num">${fmtNum(x.qty)}</td><td>${esc(x.status)}</td>
          <td class="actions-cell"><button class="btn btn-sm btn-ghost" data-history-day="${esc(x.date)}">${ar() ? 'عرض اليوم' : 'View day'}</button>
          <button class="icon-btn" data-history-open="${esc(x.reservation.id)}" title="${ar() ? 'تفاصيل الحجز' : 'Details'}">👁</button>
          ${!x.reservation.cancelled ? `<button class="icon-btn" data-history-edit="${esc(x.reservation.id)}" title="${t('edit')}">✎</button>` : ''}
          </td></tr>`).join('') : `<tr><td colspan="9" class="empty">${ar() ? 'لا توجد حجوزات مطابقة للبحث' : 'No matching reservations'}</td></tr>`}</tbody>
      </table>`;
      tableHost.querySelectorAll('[data-history-day]').forEach(btn => btn.addEventListener('click', () => {
        App.resvSelectedDate = btn.dataset.historyDay;
        App.resvSelectedCustomer = '';
        const dateInput = host.querySelector('#rv-date');
        const customerInput = host.querySelector('#rv-cust');
        if (dateInput) dateInput.value = App.resvSelectedDate;
        if (customerInput) customerInput.value = '';
        refreshRows();
        card.hidden = true;
        host.classList.remove('resv-history-open');
        host.querySelector('#rv-history-toggle').textContent = ar() ? '▤ سجل كل الحجوزات السابقة' : '▤ All reservation history';
      }));
      tableHost.querySelectorAll('[data-history-open]').forEach(btn => btn.addEventListener('click', () => {
        App.pendingReservationId = btn.dataset.historyOpen;
        App.navigate('reservation-details');
      }));
      tableHost.querySelectorAll('[data-history-edit]').forEach(btn => btn.addEventListener('click', () => {
        App.pendingReservationEdit = btn.dataset.historyEdit;
        App.navigate('reservation-form');
      }));
    }

    function selectedCustomer() { return App.resvSelectedCustomer || ''; }

    let rows = [];
    let tblf = null;

    function refreshRows() {
      const cust = selectedCustomer();
      const custSet = cust ? new Set([App.canonicalCustomer(cust)]) : null;
      rows = App.reservationReportRows(custSet, selDate());
      renderRows();
      renderStats();
      const tonInput = host.querySelector('#rv-production-ton');
      if (tonInput) tonInput.value = getDailyProductionTons(selDate());
    }

    function renderStats() {
      const box = host.querySelector('#rv-stats');
      if (!box) return;
      /* لقطة حية في كل تحديث — لا استخدام لقطة قديمة من وقت فتح الشاشة */
      const S2 = computeAll();
      const tot = App.reservationReportTotals(rows);
      const dayReservations = new Set(rows.map((x) => x.reservationId)).size;
      const dayCustomers = new Set(rows.map((x) => x.customerKey)).size;
      const I = global.UI.ICON;
      box.innerHTML = [
        { icon: I.products, num: fmtNum(dayReservations), label: ar() ? 'حجوزات هذا اليوم' : 'Reservations on this date', accent: 'teal' },
        { icon: I.add, num: fmtNum(tot.qty), label: ar() ? 'عدد البكر المحجوزة هذا اليوم' : 'Reels reserved on this date', accent: 'green' },
        { icon: I.balance, num: fmtNum(dayCustomers), label: ar() ? 'عدد العملاء هذا اليوم' : 'Customers on this date', accent: 'teal' },
        { icon: I.countOut, num: fmtNum(S2.grand.transferred), label: ar() ? 'محوّلة بين العملاء (تراكمي)' : 'Transferred (all time)', accent: 'amber' },
        { icon: I.out, num: fmtNum(S2.grand.cancelled), label: ar() ? 'ملغاة (تراكمي)' : 'Cancelled (all time)', accent: 'red' },
      ].map((c) => `<div class="stat-card accent-${c.accent}">
          <div class="stat-icon">${c.icon}</div>
          <div class="stat-num">${c.num}</div>
          <div class="stat-label">${esc(c.label)}</div>
        </div>`).join('');
      const title = host.querySelector('#rv-day-title');
      if (title) title.textContent = ar()
        ? `حجوزات يوم ${fmtDate(selDate())}${selectedCustomer() ? ' — ' + selectedCustomer() : ''}`
        : `Reservations of ${fmtDate(selDate())}`;
    }

    /* نفس باني الجدول الموحّد المستخدم في الطباعة — لا جدول ثانٍ */
    function renderRows() {
      const host2 = host.querySelector('#rv-table-host');
      if (!host2) return;
      host2.innerHTML = unifiedTableHtml(rows, { actions: true });
      if (tblf) tblf.destroy();
      tblf = global.TBLF.attach({
        table: host2.querySelector('#rv-unified-table'),
        skipCols: [5],
        onTotals(visibleTrs) {
          let qty = 0, count = 0;
          for (const tr of visibleTrs) {
            const td = tr.cells[4];
            if (!td) continue;
            const n = global.TBLF.cellNumber(td.textContent);
            if (Number.isFinite(n)) qty += n;
            count++;
          }
          const tfoot = host2.querySelector('#rv-unified-table tfoot');
          if (tfoot) {
            const tds = tfoot.rows[0].cells;
            tds[0].textContent = (ar() ? 'الإجمالي' : 'Total') + ` (${fmtNum(count)} ${ar() ? 'بند' : 'items'})`;
            tds[1].textContent = fmtNum(global.CALC.round6(qty));
          }
        },
      });
      host2.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => { App.pendingReservationId = b.dataset.open; App.navigate('reservation-details'); }));
      host2.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => { App.pendingReservationEdit = b.dataset.edit; App.navigate('reservation-form'); }));
      host2.querySelectorAll('[data-trf]').forEach((b) => b.addEventListener('click', () => openTransferModal(b.dataset.trf, b.dataset.trfItem || null, () => refreshRows())));
      host2.querySelectorAll('[data-cnl]').forEach((b) => b.addEventListener('click', () => openCancelModal(b.dataset.cnl, b.dataset.cnlItem || null, () => refreshRows())));
      host2.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => deleteReservation(b.dataset.del, () => refreshRows())));
    }


    host.querySelector('#rv-history-toggle').addEventListener('click', () => {
      const card = host.querySelector('#rv-history-card');
      card.hidden = !card.hidden;
      host.classList.toggle('resv-history-open', !card.hidden);
      host.querySelector('#rv-history-toggle').textContent = card.hidden
        ? (ar() ? '▤ سجل كل الحجوزات السابقة' : '▤ All reservation history')
        : (ar() ? 'إخفاء السجل الشامل' : 'Hide history');
      if (!card.hidden) renderHistory();
    });
    ['#rv-history-search', '#rv-history-from', '#rv-history-to'].forEach(selector => {
      host.querySelector(selector).addEventListener('input', renderHistory);
      host.querySelector(selector).addEventListener('change', renderHistory);
    });
    host.querySelector('#rv-history-reset').addEventListener('click', () => {
      host.querySelector('#rv-history-search').value = '';
      host.querySelector('#rv-history-from').value = '';
      host.querySelector('#rv-history-to').value = '';
      renderHistory();
    });

    host.querySelector('#rv-new').addEventListener('click', () => {
      App.pendingReservationEdit = null;
      App.pendingReservationFormDate = selDate(); /* الحجز يُسجل على اليوم المعروض */
      App.navigate('reservation-form');
    });
    host.querySelector('#rv-trf-log').addEventListener('click', () => openTransfersLog());
    host.querySelector('#rv-cnl-log').addEventListener('click', () => openCancellationsLog());
    host.querySelector('#rv-print').addEventListener('click', () => {
      if (typeof App.printReservationsDay === 'function') App.printReservationsDay(selDate());
      else toast(ar() ? 'وحدة الطباعة لم تُحمّل بعد' : 'Print module not loaded yet', 'warn');
    });
    host.querySelector('#rv-print-multi').addEventListener('click', () => {
      if (typeof App.openCombinedResvPicker === 'function') App.openCombinedResvPicker();
      else toast(ar() ? 'وحدة الطباعة لم تُحمّل بعد' : 'Print module not loaded yet', 'warn');
    });
    host.querySelector('#rv-save-production-ton').addEventListener('click', () => {
      const input = host.querySelector('#rv-production-ton');
      const raw = input.value.trim();
      if (raw === '' || !Number.isFinite(Number(raw)) || Number(raw) < 0) {
        toast(ar() ? 'أدخل إجمالي الإنتاج بالطن كرقم صحيح أو اتركه فارغًا' : 'Enter a valid non-negative production tonnage', 'err');
        return;
      }
      if (saveDailyProductionTons(selDate(), raw)) toast(ar() ? 'تم حفظ إجمالي إنتاج اليوم' : 'Daily production total saved', 'ok');
    });
    host.querySelector('#rv-date').addEventListener('change', (e) => {
      App.resvSelectedDate = e.target.value || todayISO();
      refreshRows();
    });
    host.querySelector('#rv-cust').addEventListener('change', (e) => {
      App.resvSelectedCustomer = e.target.value || '';
      refreshRows();
    });
    host.querySelector('#rv-clear').addEventListener('click', () => {
      App.resvSelectedDate = todayISO();
      App.resvSelectedCustomer = '';
      host.querySelector('#rv-date').value = App.resvSelectedDate;
      host.querySelector('#rv-cust').value = '';
      refreshRows();
    });
    refreshRows();
  }

  /* حذف حجز: مسموح فقط للحجز الذي ليس عليه أي سجلات (تحويل/إلغاء) —
     الحجز الذي له سجلات يُلغى بدلًا من حذفه حفاظًا على السجل التاريخي.
     الحذف لا يلمس المخزون ولا الإنتاج إطلاقًا (الحجوزات تتبع فقط). */
  function deleteReservation(reservationId, onDone) {
    const res = Store.find('reservations', reservationId);
    if (!res) return;
    const hasRecords = Store.getAll('transfers').some((x) => x.fromReservationId === reservationId)
      || Store.getAll('cancellations').some((x) => x.reservationId === reservationId);
    if (hasRecords) {
      toast(ar()
        ? 'لا يمكن حذف حجز عليه سجلات تحويل أو إلغاء — استخدم «إلغاء كمية/حجز» للحفاظ على السجل التاريخي'
        : 'Reservation has records — use cancellation instead', 'err');
      return;
    }
    confirmDialog({
      title: ar() ? 'حذف الحجز' : 'Delete reservation',
      message: ar()
        ? `حذف حجز #${fmtNum(res.seq)} للعميل ${res.customer} بتاريخ ${fmtDate(res.date)} نهائيًا؟\nالحجوزات متابعة فقط — الحذف لا يلمس المخزون أو الإنتاج أو أذون الصرف.`
        : 'Delete this reservation permanently? Inventory is never affected.',
      danger: true,
    }).then((ok) => {
      if (!ok) return;
      Store.removeOne('reservations', reservationId);
      audit('delete', `حذف حجز #${res.seq} (${res.customer}) بتاريخ ${res.date} — ${res.items.length} بند`, { reservationId });
      toast(ar() ? 'تم حذف الحجز — لا تأثير على المخزون' : 'Reservation deleted (no inventory effect)', 'ok');
      if (typeof onDone === 'function') onDone();
    });
  }

  /* ================= 5) سجل التحويلات العام ================= */
  function openTransfersLog() {
    const S = computeAll();
    const list = S.transfers.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const node = el(`<div class="resv-log">
      ${list.length ? `<div class="table-wrap"><table class="data-table">
        <thead><tr><th>${ar() ? 'التاريخ' : 'Date'}</th><th>${ar() ? 'من الحجز' : 'From'}</th>
        <th>${ar() ? 'العميل الأصلي' : 'Original customer'}</th><th>${ar() ? 'إلى عميل' : 'To customer'}</th>
        <th>${ar() ? 'الصنف' : 'Product'}</th><th class="num">${ar() ? 'الجرام' : 'GSM'}</th>
        <th class="num">${ar() ? 'المقاس' : 'Size'}</th><th class="num">${ar() ? 'الكمية' : 'Qty'}</th>
        <th>${ar() ? 'الحالة' : 'Status'}</th><th>${t('notes')}</th></tr></thead>
        <tbody>${list.map((x) => `
          <tr>
            <td data-label="${t('date')}">${fmtDate(x.date)}</td>
            <td data-label="${ar() ? 'من الحجز' : 'From'}"><button class="voucher-no" data-jump="${esc(x.fromReservationId)}">حجز #${fmtNum(x.fromReservationSeq)}</button></td>
            <td data-label="${ar() ? 'الأصلي' : 'Original'}">${esc(x.fromCustomer)}</td>
            <td data-label="${ar() ? 'إلى' : 'To'}">${esc(x.toCustomer)}</td>
            <td data-label="${ar() ? 'الصنف' : 'Product'}">${esc(App.productFamily(x.quality))}</td>
            <td class="num" data-label="${t('gsm')}">${fmtNum(x.gsm)}</td>
            <td class="num" data-label="${t('size')}">${fmtNum(x.size)}</td>
            <td class="num" data-label="${ar() ? 'الكمية' : 'Qty'}"><strong>${fmtNum(x.qty)}</strong></td>
            <td data-label="${ar() ? 'الحالة' : 'Status'}">${x.status === 'active'
              ? `<span class="resv-chip resv-st-open">${ar() ? 'ساري' : 'active'}</span>`
              : `<span class="resv-chip resv-st-cancelled">${ar() ? 'ملغي' : 'cancelled'}${x.cancelReason ? ' — ' + esc(x.cancelReason) : ''}</span>`}</td>
            <td data-label="${t('notes')}">${esc(x.notes || '—')}</td>
          </tr>`).join('')}</tbody>
      </table></div>`
      : `<div class="empty" style="padding:1.2rem">${ar() ? 'لا توجد تحويلات بعد' : 'No transfers yet'}</div>`}
    </div>`);
    node.querySelectorAll('[data-jump]').forEach((b) => b.addEventListener('click', () => {
      closeModal(); App.pendingReservationId = b.dataset.jump; App.navigate('reservation-details');
    }));
    openModal(node, { title: ar() ? 'سجل التحويلات بين العملاء (تتبع فقط)' : 'Transfer history', wide: true });
  }

  /* ================= 6) سجل الإلغاءات العام ================= */
  function openCancellationsLog() {
    const S = computeAll();
    const list = S.cancellations.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const node = el(`<div class="resv-log">
      ${list.length ? `<div class="table-wrap"><table class="data-table">
        <thead><tr><th>${ar() ? 'التاريخ' : 'Date'}</th><th>${ar() ? 'الحجز' : 'Reservation'}</th>
        <th>${ar() ? 'العميل' : 'Customer'}</th><th>${ar() ? 'الصنف' : 'Product'}</th>
        <th class="num">${ar() ? 'الجرام' : 'GSM'}</th><th class="num">${ar() ? 'المقاس' : 'Size'}</th>
        <th class="num">${ar() ? 'الكمية الملغاة' : 'Cancelled qty'}</th><th>${ar() ? 'النطاق' : 'Scope'}</th>
        <th>${ar() ? 'السبب' : 'Reason'}</th></tr></thead>
        <tbody>${list.map((x) => {
          const s = S.snapshot.get(x.reservationId);
          return `<tr>
            <td data-label="${t('date')}">${fmtDate(x.date)}</td>
            <td data-label="${ar() ? 'الحجز' : 'Reservation'}">${s ? `<button class="voucher-no" data-jump="${esc(x.reservationId)}">حجز #${fmtNum(s.reservation.seq)}</button>` : '—'}</td>
            <td data-label="${ar() ? 'العميل' : 'Customer'}">${esc(x.customer || (s ? s.reservation.customer : ''))}</td>
            <td data-label="${ar() ? 'الصنف' : 'Product'}">${esc(App.productFamily(x.quality))}</td>
            <td class="num" data-label="${t('gsm')}">${fmtNum(x.gsm)}</td>
            <td class="num" data-label="${t('size')}">${fmtNum(x.size)}</td>
            <td class="num" data-label="${ar() ? 'الملغاة' : 'Cancelled'}"><strong>${fmtNum(x.qty)}</strong></td>
            <td data-label="${ar() ? 'النطاق' : 'Scope'}">${x.level === 'reservation' ? (ar() ? 'إلغاء حجز كامل' : 'whole reservation') : (x.level === 'item' ? (ar() ? 'بند كامل' : 'whole item') : (ar() ? 'جزء من بند' : 'partial'))}</td>
            <td data-label="${ar() ? 'السبب' : 'Reason'}">${esc(x.reason || '—')}</td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>`
      : `<div class="empty" style="padding:1.2rem">${ar() ? 'لا توجد إلغاءات' : 'No cancellations'}</div>`}
    </div>`);
    node.querySelectorAll('[data-jump]').forEach((b) => b.addEventListener('click', () => {
      closeModal(); App.pendingReservationId = b.dataset.jump; App.navigate('reservation-details');
    }));
    openModal(node, { title: ar() ? 'سجل الإلغاءات (لا يؤثر على المخزون أو الإنتاج)' : 'Cancellation history', wide: true });
  }
  /* ================= 7) حوار التحويل بين العملاء =================
     سجل مستقل فقط: لا يخصم/يضيف مخزونًا — الكمية تبقى مرتبطة بالحجز الأصلي */
  function openTransferModal(reservationId, itemId, onDone) {
    const S = computeAll();
    const candidates = S.reservations.filter((r) => !r.cancelled && S.snapshot.get(r.id).totals.remaining > 0);
    if (!candidates.length) { toast(ar() ? 'لا توجد حجوزات نشطة بكمية متبقية للتحويل' : 'No active reservations with remaining qty', 'warn'); return; }
    if (reservationId && !candidates.some((r) => r.id === reservationId)) {
      toast(ar() ? 'لا توجد كمية متبقية في هذا الحجز للتحويل' : 'No remaining qty in this reservation', 'warn');
      return;
    }
    const customers = customerList();
    const node = el(`<div class="resv-form">
      <p class="muted small form-sub">${ar()
        ? 'تحويل جزء من حجز عميل إلى عميل آخر — تسجيل تتبع فقط: لا يخصم أو يضيف من المخزون، وتبقى الكمية مرتبطة بالحجز الأصلي في السجل.'
        : 'Transfer part of a reservation to another customer — tracking record only; no inventory change.'}</p>
      <div class="form-grid">
        <label class="field"><span>${ar() ? 'الحجز المصدر' : 'Source reservation'} *</span>
          <select id="trf-res">${candidates.map((r) => {
            const s = S.snapshot.get(r.id);
            return `<option value="${esc(r.id)}" ${r.id === reservationId ? 'selected' : ''}>حجز #${fmtNum(r.seq)} — ${esc(r.customer)} (${ar() ? 'متبقي' : 'remaining'} ${fmtNum(s.totals.remaining)})</option>`;
          }).join('')}</select></label>
        <label class="field"><span>${ar() ? 'البند' : 'Item'} *</span>
          <select id="trf-item"></select></label>
        <label class="field"><span>${ar() ? 'الكمية المحوّلة (بكر)' : 'Transfer qty (reels)'} *</span>
          <input type="number" id="trf-qty" min="1" step="1" value="1"></label>
        <label class="field"><span>${ar() ? 'العميل المستلم' : 'Receiving customer'} *</span>
          <input type="text" id="trf-to" list="trf-cust-list" placeholder="${ar() ? 'اسم العميل المستلم' : 'customer name'}">
          <datalist id="trf-cust-list">${customers.map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist></label>
        <label class="field"><span>${t('date')} *</span>
          <input type="date" id="trf-date" value="${esc(todayISO())}"></label>
        <label class="field field-wide"><span>${t('notes')}</span>
          <input type="text" id="trf-notes"></label>
      </div>
      <div class="form-hint" id="trf-hint"></div>
      <div class="form-error" id="trf-error" role="alert"></div>
      <div class="confirm-actions">
        <button class="btn btn-primary" id="trf-save">${t('save')}</button>
        <button class="btn btn-ghost" id="trf-cancel">${t('cancel')}</button>
      </div></div>`);

    const resSel = node.querySelector('#trf-res');
    const itemSel = node.querySelector('#trf-item');
    const qtyIn = node.querySelector('#trf-qty');
    const hint = node.querySelector('#trf-hint');
    const fillItems = () => {
      const s = S.snapshot.get(resSel.value);
      if (!s) return;
      const items = [...s.items.values()].filter((st) => st.remaining > 0);
      itemSel.innerHTML = items.map((st) =>
        `<option value="${esc(st.item.id)}" ${st.item.id === itemId ? 'selected' : ''}>${esc(App.productFamily(st.item.quality))} — ${ar() ? 'جرام' : 'gsm'} ${fmtNum(st.item.gsm)} — ${ar() ? 'مقاس' : 'size'} ${fmtNum(st.item.size)} (${ar() ? 'متبقي' : 'remaining'} ${fmtNum(st.remaining)})</option>`
      ).join('') || `<option value="">${ar() ? 'لا بنود متبقية' : 'no items with remaining qty'}</option>`;
      updateHint();
    };
    const currentSt = () => {
      const s = S.snapshot.get(resSel.value);
      return s ? s.items.get(itemSel.value) : null;
    };
    const updateHint = () => {
      const st = currentSt();
      if (!st) { hint.innerHTML = ''; return; }
      hint.innerHTML = `${ar() ? 'المطلوب' : 'Required'}: <strong>${fmtNum(st.required)}</strong>
        &nbsp;•&nbsp; ${ar() ? 'محوّل سابقًا' : 'Transferred'}: <strong>${fmtNum(st.transferred)}</strong>
        &nbsp;•&nbsp; ${ar() ? 'ملغى' : 'Cancelled'}: <strong>${fmtNum(st.cancelled)}</strong>
        &nbsp;•&nbsp; ${ar() ? 'المتبقي القابل للتحويل' : 'Remaining'}: <strong>${fmtNum(st.remaining)}</strong>`;
      qtyIn.max = String(st.remaining);
    };
    resSel.addEventListener('change', fillItems);
    itemSel.addEventListener('change', updateHint);
    fillItems();

    node.querySelector('#trf-cancel').addEventListener('click', closeModal);
    node.querySelector('#trf-save').addEventListener('click', () => {
      const err = node.querySelector('#trf-error');
      err.textContent = '';
      const st = currentSt();
      const res = Store.find('reservations', resSel.value);
      const qty = Math.floor(Number(qtyIn.value) || 0);
      const to = node.querySelector('#trf-to').value.trim();
      const date = node.querySelector('#trf-date').value;
      const notes = node.querySelector('#trf-notes').value.trim();
      if (!res || !st) { err.textContent = ar() ? 'اختر الحجز والبند' : 'Select reservation and item'; return; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { err.textContent = ar() ? 'التاريخ مطلوب' : 'Date required'; return; }
      if (!to) { err.textContent = ar() ? 'اسم العميل المستلم مطلوب' : 'Receiving customer required'; return; }
      if (!qty || qty <= 0) { err.textContent = ar() ? 'أدخل كمية أكبر من صفر' : 'Qty must be greater than zero'; return; }
      if (qty > st.remaining) { err.textContent = ar()
        ? `الكمية أكبر من المتبقي (${fmtNum(st.remaining)}) — لا يمكن تحويل كميات ملغاة`
        : `Qty exceeds remaining (${fmtNum(st.remaining)})`; return; }
      if (App.canonicalCustomer(to) === App.canonicalCustomer(res.customer)) {
        err.textContent = ar() ? 'العميل المستلم هو نفسه عميل الحجز' : 'Receiver equals the reservation customer';
        return;
      }
      const rec = {
        id: uid('trf'),
        fromReservationId: res.id, fromReservationSeq: res.seq, fromCustomer: res.customer,
        toCustomer: to, toReservationId: null,
        itemId: st.item.id, quality: st.item.quality, gsm: st.item.gsm, size: st.item.size,
        qty, date, notes, status: 'active', cancelReason: '',
        createdAt: new Date().toISOString(),
      };
      Store.saveOne('transfers', rec);
      audit('transfer', `تحويل ${qty} بكرة من حجز #${res.seq} (${res.customer}) إلى ${to} — مقاس ${st.item.size} / جرام ${st.item.gsm}`, { reservationId: res.id });
      closeModal();
      toast(ar() ? `تم تسجيل تحويل ${fmtNum(qty)} بكرة إلى ${to} — تتبع فقط دون تغيير المخزون` : 'Transfer recorded (tracking only)', 'ok');
      if (typeof onDone === 'function') onDone();
    });
    openModal(node, { title: ar() ? 'تحويل كمية حجز إلى عميل آخر' : 'Transfer reservation qty' });
  }

  /* ================= 8) حوار الإلغاء (حجز / بند / جزء) =================
     الإلغاء تتبع فقط — الحد الأقصى هو الكمية المتبقية غير المحوّلة */
  function openCancelModal(reservationId, itemId, onDone) {
    const S = computeAll();
    const res = Store.find('reservations', reservationId);
    if (!res) return;
    const s = S.snapshot.get(reservationId);
    if (res.cancelled) { toast(ar() ? 'الحجز ملغى بالكامل مسبقًا' : 'Reservation already cancelled', 'info'); return; }
    const items = [...s.items.values()].filter((st) => st.remaining > 0);
    if (!items.length) { toast(ar() ? 'لا توجد كمية متبقية قابلة للإلغاء' : 'Nothing remaining to cancel', 'info'); return; }

    const node = el(`<div class="resv-form">
      <p class="muted small form-sub">${ar()
        ? 'الإلغاء تتبع فقط: لا يعدل المخزون أو الإنتاج أو أذون الصرف. الحد الأقصى للإلغاء هو الكمية المتبقية.'
        : 'Cancellation is tracking only. Max is the remaining quantity.'}</p>
      <div class="form-grid">
        <label class="field"><span>${ar() ? 'نطاق الإلغاء' : 'Scope'} *</span>
          <select id="cnl-scope">
            ${itemId ? '' : `<option value="reservation">${ar() ? 'إلغاء الحجز بالكامل (كل البنود المتبقية)' : 'Whole reservation'}</option>`}
            ${items.map((st) => `<option value="${esc(st.item.id)}" ${st.item.id === itemId ? 'selected' : ''}>${esc(App.productFamily(st.item.quality))} — ${ar() ? 'جرام' : 'gsm'} ${fmtNum(st.item.gsm)} — ${ar() ? 'مقاس' : 'size'} ${fmtNum(st.item.size)} (${ar() ? 'متبقي' : 'remaining'} ${fmtNum(st.remaining)})</option>`).join('')}
          </select></label>
        <label class="field"><span>${ar() ? 'الكمية الملغاة (بكر)' : 'Cancelled qty (reels)'}</span>
          <input type="number" id="cnl-qty" min="1" step="1"></label>
        <label class="field"><span>${t('date')} *</span>
          <input type="date" id="cnl-date" value="${esc(todayISO())}"></label>
        <label class="field field-wide"><span>${ar() ? 'سبب الإلغاء (اختياري)' : 'Reason (optional)'}</span>
          <input type="text" id="cnl-reason"></label>
      </div>
      <div class="form-hint" id="cnl-hint"></div>
      <div class="form-error" id="cnl-error" role="alert"></div>
      <div class="confirm-actions">
        <button class="btn btn-danger" id="cnl-save">${ar() ? 'تسجيل الإلغاء' : 'Record cancellation'}</button>
        <button class="btn btn-ghost" id="cnl-cancel">${t('cancel')}</button>
      </div></div>`);

    const scopeSel = node.querySelector('#cnl-scope');
    const qtyIn = node.querySelector('#cnl-qty');
    const hint = node.querySelector('#cnl-hint');
    const currentSt = () => s.items.get(scopeSel.value);
    const updateHint = () => {
      const st = currentSt();
      if (!st) { hint.innerHTML = ''; qtyIn.value = ''; return; }
      hint.innerHTML = `${ar() ? 'المطلوب' : 'Required'}: <strong>${fmtNum(st.required)}</strong>
        &nbsp;•&nbsp; ${ar() ? 'محوّل سابقًا' : 'Transferred'}: <strong>${fmtNum(st.transferred)}</strong>
        &nbsp;•&nbsp; ${ar() ? 'الحد الأقصى للإلغاء (المتبقي)' : 'Max cancellable (remaining)'}: <strong>${fmtNum(st.remaining)}</strong>`;
      qtyIn.max = String(st.remaining);
      qtyIn.value = String(st.remaining);
    };
    scopeSel.addEventListener('change', updateHint);
    updateHint();

    node.querySelector('#cnl-cancel').addEventListener('click', closeModal);
    node.querySelector('#cnl-save').addEventListener('click', () => {
      const err = node.querySelector('#cnl-error');
      err.textContent = '';
      const date = node.querySelector('#cnl-date').value;
      const reason = node.querySelector('#cnl-reason').value.trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { err.textContent = ar() ? 'التاريخ مطلوب' : 'Date required'; return; }
      const whole = scopeSel.value === 'reservation';
      const targets = whole ? items : [currentSt()].filter(Boolean);
      if (!targets.length) { err.textContent = ar() ? 'اختر نطاق الإلغاء' : 'Select scope'; return; }
      const qty = whole ? 0 : (Math.floor(Number(qtyIn.value) || 0));
      for (const st of targets) {
        const q = whole ? st.remaining : qty;
        if (!q || q <= 0) { err.textContent = ar() ? 'أدخل كمية أكبر من صفر' : 'Qty must be greater than zero'; return; }
        if (q > st.remaining) { err.textContent = ar()
          ? `الكمية أكبر من المتبقي (${fmtNum(st.remaining)})`
          : `Qty exceeds remaining (${fmtNum(st.remaining)})`;
          return; }
      }
      const msg = whole
        ? ar() ? `إلغاء الحجز بالكامل؟ سيتم إلغاء الكميات المتبقية (${targets.map((x) => fmtNum(x.remaining)).join(' + ')} بكرة) مع الحفاظ على الكميات المحوّلة كما هي.`
          : 'Cancel the whole reservation (remaining quantities)?'
        : ar() ? `إلغاء ${fmtNum(qty)} بكرة من البند المحدد؟` : `Cancel ${qty} reel(s)?`;
      confirmDialog({ title: ar() ? 'تأكيد الإلغاء' : 'Confirm cancellation', message: msg, danger: true })
        .then((ok) => {
          if (!ok) return;
          const now = new Date().toISOString();
          for (const st of targets) {
            const q = whole ? st.remaining : qty;
            Store.saveOne('cancellations', {
              id: uid('cnl'), reservationId: res.id, reservationSeq: res.seq,
              customer: res.customer, itemId: st.item.id,
              level: whole ? 'reservation' : (q === st.remaining ? 'item' : 'partial'),
              quality: st.item.quality, gsm: st.item.gsm, size: st.item.size,
              qty: q, date, reason, createdAt: now,
            });
            audit('cancel', `إلغاء ${q} بكرة من حجز #${res.seq} (${res.customer}) — مقاس ${st.item.size} / جرام ${st.item.gsm}${reason ? ' — السبب: ' + reason : ''}`, { reservationId: res.id });
          }
          if (whole) {
            const fresh = Store.find('reservations', res.id);
            fresh.cancelled = true;
            fresh.cancelDate = date;
            fresh.cancelReason = reason;
            fresh.updatedAt = now;
            Store.saveOne('reservations', fresh);
            audit('cancel-reservation', `إلغاء الحجز #${res.seq} (${res.customer}) بالكامل`, { reservationId: res.id });
          }
          closeModal();
          toast(ar() ? 'تم تسجيل الإلغاء — لا تأثير على المخزون أو الإنتاج أو الأذون' : 'Cancellation recorded (no inventory effect)', 'ok');
          if (typeof onDone === 'function') onDone();
        });
    });
    openModal(node, { title: ar() ? 'إلغاء كمية / حجز' : 'Cancel quantity / reservation' });
  }

  /* ================= 9) نموذج حجز جديد / تعديل حجز ================= */
  function familyOptionsRes() { return App.productFamilies(); }

  function renderReservationForm(host) {
    const editId = App.pendingReservationEdit || null;
    App.pendingReservationEdit = null;
    const existing = editId ? Store.find('reservations', editId) : null;
    if (editId && !existing) { host.innerHTML = '<div class="card error-card">الحجز غير موجود.</div>'; return; }
    const families = familyOptionsRes();
    const customers = customerList();
    const gsmList = App.knownGsms(null);
    const formDate = existing ? existing.date : (App.pendingReservationFormDate || App.resvSelectedDate || todayISO());
    App.pendingReservationFormDate = null;
    /* البنود المرجعية: هل البند عليه سجلات؟ (يمنع حذفه عند التعديل) */
    const lockedItems = existing ? new Set((() => {
      const set = new Set();
      for (const tr of Store.getAll('transfers')) if (tr.fromReservationId === existing.id) set.add(tr.itemId);
      for (const c of Store.getAll('cancellations')) if (c.reservationId === existing.id) set.add(c.itemId);
      return set;
    })()) : new Set();
    const usedQty = (itId) => {
      if (!existing) return 0;
      const s = computeAll().snapshot.get(existing.id);
      const st = s ? s.items.get(itId) : null;
      return st ? CALC.round6(st.transferred + st.cancelled) : 0;
    };

    host.innerHTML = `
      <div class="page-head"><h2>${existing
        ? (ar() ? `تعديل حجز #${fmtNum(existing.seq)} — ${esc(existing.customer)}` : 'Edit reservation')
        : (ar() ? 'حجز عميل جديد' : 'New customer reservation')}</h2>
        <div class="head-actions"><button class="btn btn-ghost" id="rf-back">← ${ar() ? 'حجوزات العملاء' : 'Reservations'}</button></div></div>
      <div class="card form-card">
        <p class="muted small form-sub">${ar()
          ? 'سجل طلب عميل من البكر على تاريخ محدد: العميل والتاريخ وملاحظات وبنود (الصنف/الجرام/المقاس/الكمية المطلوبة). كل يوم له حجوزاته المستقلة، والوزن التقديري = المقاس × الكمية × المعامل — للتتبع فقط دون أي عملية مخزنية.'
          : 'Register a customer reel request for a specific date — tracking only.'}</p>
        <form id="rf-form" novalidate>
          <div class="form-grid">
            <label class="field"><span>${ar() ? 'اسم العميل' : 'Customer name'} *</span>
              <input type="text" id="rf-customer" list="rf-cust-list" required placeholder="${ar() ? 'مثال: أحمد عوض' : 'customer'}" value="${esc(existing ? existing.customer : '')}">
              <datalist id="rf-cust-list">${customers.map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist></label>
            <label class="field"><span>${ar() ? 'تاريخ الحجز (يوم مستقل)' : 'Reservation date (independent day)'} *</span>
              <input type="date" id="rf-date" required value="${esc(formDate)}"></label>
            <label class="field"><span>${ar() ? 'الكود من' : 'Code from'}</span>
              <input type="text" id="rf-code-from" value="${esc(existing ? (existing.codeFrom || '') : '')}" placeholder="${ar() ? 'بداية الكود' : 'Start code'}"></label>
            <label class="field"><span>${ar() ? 'الكود إلى' : 'Code to'}</span>
              <input type="text" id="rf-code-to" value="${esc(existing ? (existing.codeTo || '') : '')}" placeholder="${ar() ? 'نهاية الكود' : 'End code'}"></label>
            <label class="field field-wide"><span>${t('notes')}</span>
              <input type="text" id="rf-notes" value="${esc(existing ? (existing.notes || '') : '')}"></label>
          </div>
          <section class="field field-wide">
            <div class="card-head-row"><strong>${ar() ? 'بنود الحجز — يمكن تكرار المقاس بجرام أو صنف مختلف' : 'Items'}</strong>
              <button type="button" class="btn btn-ghost" id="rf-add-item">+ ${ar() ? 'إضافة بند' : 'Add item'}</button></div>
            <div id="rf-items"></div>
            <div class="resv-form-totals muted small" id="rf-totals"></div>
          </section>
          <div class="form-error" id="rf-error" role="alert"></div>
          <div class="form-actions">
            <button type="submit" class="btn btn-primary">${t('save')}</button>
            <button type="button" class="btn btn-ghost" id="rf-cancel">${t('cancel')}</button>
          </div>
        </form>
      </div>`;

    host.querySelector('#rf-back').addEventListener('click', () => App.navigate('reservations'));
    host.querySelector('#rf-cancel').addEventListener('click', () => App.navigate('reservations'));
    const itemsHost = host.querySelector('#rf-items');

    const addItemRow = (it) => {
      const d = it || { quality: families[0] || '', gsm: '', size: '', qtyRequired: '' };
      const locked = it && lockedItems.has(it.id);
      const row = document.createElement('div');
      row.className = 'resv-item-row' + (locked ? ' resv-item-locked' : '');
      row.innerHTML = `
        <label class="field"><span>${ar() ? 'الصنف' : 'Product'} *</span>
          <select class="ri-quality">${families.map((f) => `<option value="${esc(App.productStorageName(f))}" ${App.productStorageName(d.quality) === App.productStorageName(f) ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select></label>
        <label class="field"><span>${t('gsm')} *</span>
          <input class="ri-gsm" type="number" min="1" step="any" list="rf-gsm-list" placeholder="125" value="${esc(d.gsm == null ? '' : d.gsm)}"></label>
        <label class="field"><span>${ar() ? 'المقاس' : 'Size'} *</span>
          <input class="ri-size" type="number" min="1" step="any" placeholder="140" value="${esc(d.size == null ? '' : d.size)}"></label>
        <label class="field"><span>${ar() ? 'عدد البكر المطلوب' : 'Qty required'} *</span>
          <input class="ri-qty" type="number" min="1" step="1" placeholder="10" value="${esc(d.qtyRequired == null ? '' : d.qtyRequired)}"></label>
        <div class="field resv-est"><span>${ar() ? 'الوزن التقديري' : 'Estimated weight'}</span>
          <div class="resv-est-val muted small">—</div></div>
        <div class="field resv-est"><span>${ar() ? 'المحوّل + الملغى' : 'Transferred + cancelled'}</span>
          <div class="resv-used-val muted small">—</div></div>
        <div class="resv-item-actions">
          ${locked ? `<span class="badge badge-warn" title="${ar() ? 'عليه سجلات تحويل/إلغاء — لا يمكن حذف البند، ويمكن تخفيض الكمية حتى المقدار المستخدم' : 'has records'}">${ar() ? 'مثبّت' : 'locked'}</span>` : ''}
          <button type="button" class="btn btn-ghost resv-remove-item" ${locked ? 'disabled title="' + (ar() ? 'عليه سجلات — لا يمكن الحذف' : 'has records') + '"' : ''}>✕</button>
        </div>`;
      if (it) row.dataset.id = it.id;
      itemsHost.appendChild(row);
      const refresh = () => {
        const size = Number(row.querySelector('.ri-size').value);
        const qty = Number(row.querySelector('.ri-qty').value) || 0;
        const estEl = row.querySelector('.resv-est-val');
        estEl.textContent = size > 0 && qty > 0
          ? `≈ ${fmtNum(CALC.productWeight(size, qty, App.state.settings.weightFactor), 2)} ${t('kg')} (${ar() ? 'المقاس × الكمية ×' : 'size × qty ×'} ${App.state.settings.weightFactor})`
          : '—';
        if (it) {
          const used = usedQty(it.id);
          row.querySelector('.resv-used-val').textContent = used > 0
            ? `${ar() ? 'مستخدم (محوّل/ملغى)' : 'used'}: ${fmtNum(used)}`
            : '—';
        }
      };
      row.querySelectorAll('input').forEach((inp) => inp.addEventListener('input', () => { refresh(); updateTotals(); }));
      row.querySelector('.resv-remove-item').addEventListener('click', () => {
        row.remove(); updateTotals();
      });
      refresh();
      return row;
    };

    host.querySelector('#rf-add-item').addEventListener('click', () => addItemRow(null));
    const gsmDatalist = el(`<div><datalist id="rf-gsm-list">${gsmList.map((x) => `<option value="${esc(x)}"></option>`).join('')}</datalist></div>`);
    host.appendChild(gsmDatalist);

    if (existing) (existing.items || []).forEach((it) => addItemRow(it));
    else addItemRow(null);

    function updateTotals() {
      let qty = 0, weight = 0, n = 0;
      itemsHost.querySelectorAll('.resv-item-row').forEach((row) => {
        const size = Number(row.querySelector('.ri-size').value);
        const q = Number(row.querySelector('.ri-qty').value) || 0;
        if (size > 0 && q > 0) { n++; qty += q; weight += CALC.productWeight(size, q, App.state.settings.weightFactor); }
      });
      host.querySelector('#rf-totals').innerHTML = n
        ? `${ar() ? 'عدد البنود' : 'Items'}: <strong>${fmtNum(n)}</strong>
           &nbsp;•&nbsp; ${t('totalRolls')}: <strong>${fmtNum(CALC.round6(qty))}</strong>
           &nbsp;•&nbsp; ${ar() ? 'إجمالي الوزن التقديري' : 'Total est. weight'}: <strong>${fmtNum(CALC.round6(weight), 2)}</strong> ${t('kg')}`
        : '';
    }
    updateTotals();

    host.querySelector('#rf-form').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const err = host.querySelector('#rf-error');
      err.textContent = '';
      const customer = host.querySelector('#rf-customer').value.trim();
      const date = host.querySelector('#rf-date').value;
      const codeFrom = host.querySelector('#rf-code-from').value.trim();
      const codeTo = host.querySelector('#rf-code-to').value.trim();
      const notes = host.querySelector('#rf-notes').value.trim();
      const items = [];
      itemsHost.querySelectorAll('.resv-item-row').forEach((row) => {
        const quality = row.querySelector('.ri-quality').value;
        const gsm = row.querySelector('.ri-gsm').value === '' ? null : Number(row.querySelector('.ri-gsm').value);
        const size = row.querySelector('.ri-size').value === '' ? null : Number(row.querySelector('.ri-size').value);
        const qtyRequired = Math.floor(Number(row.querySelector('.ri-qty').value) || 0);
        if (quality && gsm > 0 && size > 0 && qtyRequired > 0) {
          items.push({ id: row.dataset.id || uid('itm'), quality, gsm, size, qtyRequired });
        }
      });
      const problems = [];
      if (!customer) problems.push(ar() ? 'اسم العميل مطلوب' : 'Customer name required');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) problems.push(ar() ? 'تاريخ الحجز مطلوب' : 'Date required');
      if (!items.length) problems.push(ar() ? 'أدخل بندًا واحدًا على الأقل كاملًا (الصنف والجرام والمقاس والكمية)' : 'At least one complete item is required');
      /* تكرار نفس التركيبة داخل الحجز — لا يُسمح (المقاس نفسه بجرام مختلف مسموح) */
      const seen = new Set();
      for (const it of items) {
        const k = CALC.comboKey(it.quality, it.gsm, it.size);
        if (seen.has(k)) problems.push(ar()
          ? `التركيبة (${esc(App.productFamily(it.quality))} — جرام ${fmtNum(it.gsm)} — مقاس ${fmtNum(it.size)}) مكررة — اجمع كميتها في بند واحد`
          : 'Duplicate (product, gsm, size) combination — combine quantities');
        seen.add(k);
      }
      /* عند التعديل: الكمية الجديدة لا تقل عن المحوّل + الملغى */
      if (existing) {
        const s = computeAll().snapshot.get(existing.id);
        for (const it of items) {
          const st = s ? s.items.get(it.id) : null;
          if (st && it.qtyRequired < st.transferred + st.cancelled) {
            problems.push(ar()
              ? `بند مقاس ${fmtNum(it.size)} / جرام ${fmtNum(it.gsm)}: الكمية الجديدة (${fmtNum(it.qtyRequired)}) أقل من المحوّل+الملغى (${fmtNum(CALC.round6(st.transferred + st.cancelled))})`
              : 'Qty below already transferred/cancelled');
          }
        }
      }
      if (problems.length) {
        err.innerHTML = problems.map((p) => `• ${esc(p)}`).join('<br>');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      const now = new Date().toISOString();
      if (existing) {
        const fresh = Store.find('reservations', existing.id);
        const oldById = new Map((fresh.items || []).map((x) => [x.id, x]));
        fresh.items = items.map((it) => {
          const old = oldById.get(it.id);
          return old ? Object.assign({}, old, { quality: it.quality, gsm: it.gsm, size: it.size, qtyRequired: it.qtyRequired })
            : Object.assign({ createdAt: now }, it);
        });
        fresh.customer = customer; fresh.date = date;
        fresh.codeFrom = codeFrom; fresh.codeTo = codeTo; fresh.notes = notes;
        fresh.updatedAt = now;
        Store.saveOne('reservations', fresh);
        audit('edit', `تعديل حجز #${fresh.seq} (${customer}) — ${items.length} بند — تاريخ ${date}`, { reservationId: fresh.id });
        toast(ar() ? 'تم حفظ التعديل — السجلات التاريخية محفوظة' : 'Reservation updated', 'ok');
        App.resvSelectedDate = date;
        App.pendingReservationId = fresh.id;
        App.navigate('reservation-details');
      } else {
        const all = Store.getAll('reservations');
        const rec = {
          id: uid('res'), seq: nextSeq(all), customer, date, codeFrom, codeTo, notes,
          cancelled: false, cancelDate: null, cancelReason: '',
          createdAt: now, updatedAt: now,
          items: items.map((it) => Object.assign({ createdAt: now }, it)),
        };
        Store.saveOne('reservations', rec);
        audit('create', `حجز جديد #${rec.seq} للعميل ${customer} بتاريخ ${date} — ${items.length} بند / ${items.reduce((s, x) => s + x.qtyRequired, 0)} بكرة`, { reservationId: rec.id });
        toast(ar() ? `تم حفظ الحجز #${fmtNum(rec.seq)} على ${date} — تتبع فقط دون أي تأثير على المخزون` : 'Reservation saved (tracking only)', 'ok');
        App.resvSelectedDate = date; /* يفتح يوم الحجز الجديد بعد الحفظ */
        App.pendingReservationId = rec.id;
        App.navigate('reservation-details');
      }
    });
  }

  /* ================= 10) شاشة تفاصيل الحجز ================= */
  function renderReservationDetails(host) {
    const id = App.pendingReservationId;
    App.pendingReservationId = null;
    const res = id ? Store.find('reservations', id) : null;
    if (!res) {
      host.innerHTML = `<div class="card error-card">${ar() ? 'لا يوجد حجز محدد — ارجع إلى قائمة الحجوزات.' : 'No reservation selected.'}
        <div style="margin-top:.6rem"><button class="btn btn-primary" id="rd-back0">← ${ar() ? 'حجوزات العملاء' : 'Reservations'}</button></div></div>`;
      const b0 = host.querySelector('#rd-back0'); if (b0) b0.addEventListener('click', () => App.navigate('reservations'));
      return;
    }
    const S = computeAll();
    const s = S.snapshot.get(res.id);
    const tt = s.totals;
    const estTotal = tt.estWeight;
    const reload = () => { App.pendingReservationId = res.id; App.resvSelectedDate = res.date || App.resvSelectedDate; App.rerender(); };

    host.innerHTML = `
      <div class="page-head"><h2>${ar() ? `حجز #${fmtNum(res.seq)} — ${esc(res.customer)}` : `Reservation #${fmtNum(res.seq)}`}</h2>
        <div class="head-actions">
          <button class="btn btn-ghost" id="rd-back">← ${ar() ? 'حجوزات العملاء' : 'Reservations'}</button>
          ${!res.cancelled ? `<button class="btn btn-ghost" id="rd-edit">✎ ${t('edit')}</button>` : ''}
          ${!res.cancelled ? `<button class="btn btn-danger" id="rd-del">🗑 ${ar() ? 'حذف الحجز' : 'Delete'}</button>` : ''}
        </div></div>
      ${res.cancelled ? `<div class="card notice-card resv-notice">
        <strong>${ar() ? 'الحجز ملغى بالكامل' : 'Reservation cancelled'}</strong>
        <div class="small muted">${ar() ? 'تاريخ الإلغاء' : 'Cancelled on'}: ${fmtDate(res.cancelDate)}${res.cancelReason ? ' — ' + esc(res.cancelReason) : ''}
        — ${ar() ? 'الكميات المحوّلة قبل الإلغاء محفوظة في السجل كما هي' : ''}</div></div>` : ''}
      <div class="resv-meta-grid">
        <div class="card resv-meta"><div class="muted small">${ar() ? 'العميل' : 'Customer'}</div><div class="resv-meta-val">${esc(res.customer)}</div></div>
        <div class="card resv-meta"><div class="muted small">${ar() ? 'تاريخ الحجز (يوم مستقل)' : 'Reservation date'}</div><div class="resv-meta-val">${fmtDate(res.date)}</div></div>
        <div class="card resv-meta"><div class="muted small">${ar() ? 'الكود من' : 'Code from'}</div><div class="resv-meta-val">${esc(res.codeFrom || '—')}</div></div>
        <div class="card resv-meta"><div class="muted small">${ar() ? 'الكود إلى' : 'Code to'}</div><div class="resv-meta-val">${esc(res.codeTo || '—')}</div></div>
        <div class="card resv-meta"><div class="muted small">${ar() ? 'الحالة' : 'Status'}</div><div class="resv-meta-val"><span class="resv-chip resv-st-${esc(s.status)}">${esc(resStatusLabel(s.status))}</span></div></div>
        <div class="card resv-meta"><div class="muted small">${t('notes')}</div><div class="resv-meta-val resv-notes">${esc(res.notes || '—')}</div></div>
      </div>
      <div class="stats-grid resv-stats resv-stats-sm">
        ${[
          { num: fmtNum(tt.required), label: ar() ? 'البكر المطلوبة أصلًا' : 'Requested', accent: 'green' },
          { num: fmtNum(tt.transferred), label: ar() ? 'محوّلة لعملاء آخرين' : 'Transferred out', accent: 'amber' },
          { num: fmtNum(tt.cancelled), label: ar() ? 'ملغاة' : 'Cancelled', accent: 'red' },
          { num: fmtNum(tt.remaining), label: ar() ? 'المتبقية للعميل' : 'Remaining', accent: 'teal' },
          { num: `${fmtNum(estTotal, 2)}`, label: `${ar() ? 'الوزن التقديري (كجم)' : 'Est. weight (kg)'}`, accent: 'teal' },
        ].map((c) => `<div class="stat-card accent-${c.accent}">
          <div class="stat-num">${c.num}</div>
          <div class="stat-label">${esc(c.label)}</div>
        </div>`).join('')}
      </div>
      ${s.receivedViaTransfers > 0 ? `<div class="card weight-line">${ar() ? 'مستلم عبر تحويلات من حجوزات عملاء آخرين (عرض مستقل — لا يُدمج مع المطلوب):' : 'Received via transfers (displayed separately):'} <strong>${fmtNum(s.receivedViaTransfers)}</strong> ${t('rolls')}</div>` : ''}

      <div class="card">
        <div class="card-head-row"><h3>${ar() ? 'بنود الحجز والمتابعة' : 'Reservation items'}</h3>
          <div class="btn-row">
            ${!res.cancelled && tt.remaining > 0 ? `<button class="btn btn-primary" id="rd-transfer">⇄ ${ar() ? 'تحويل كمية' : 'Transfer qty'}</button>
            <button class="btn btn-warn" id="rd-cancel">🚫 ${ar() ? 'إلغاء كمية/حجز' : 'Cancel qty'}</button>` : ''}
          </div></div>
        <div class="table-wrap"><table class="data-table resv-items-table">
          <thead><tr>
            <th>${ar() ? 'الصنف' : 'Product'}</th><th class="num">${t('gsm')}</th><th class="num">${t('size')}</th>
            <th class="num">${ar() ? 'المطلوبة' : 'Required'}</th>
            <th class="num">${ar() ? 'محوّلة' : 'Transferred'}</th>
            <th class="num">${ar() ? 'ملغاة' : 'Cancelled'}</th>
            <th class="num">${ar() ? 'المتبقية' : 'Remaining'}</th>
            <th>${ar() ? 'الوزن التقديري' : 'Est. weight'}</th>
            <th>${t('actions')}</th>
          </tr></thead>
          <tbody>${[...s.items.values()].map((st) => `
            <tr>
              <td data-label="${ar() ? 'الصنف' : 'Product'}">${esc(App.productFamily(st.item.quality))}</td>
              <td class="num" data-label="${t('gsm')}">${fmtNum(st.item.gsm)}</td>
              <td class="num" data-label="${t('size')}">${fmtNum(st.item.size)}</td>
              <td class="num" data-label="${ar() ? 'المطلوبة' : 'Required'}">${fmtNum(st.required)}</td>
              <td class="num" data-label="${ar() ? 'محوّلة' : 'Transferred'}">${fmtNum(st.transferred)}</td>
              <td class="num" data-label="${ar() ? 'ملغاة' : 'Cancelled'}">${fmtNum(st.cancelled)}</td>
              <td class="num" data-label="${ar() ? 'المتبقية' : 'Remaining'}"><strong>${fmtNum(st.remaining)}</strong></td>
              <td data-label="${ar() ? 'الوزن التقديري' : 'Est. weight'}" class="small muted">≈ ${fmtNum(st.estWeightTotal, 2)} ${t('kg')}</td>
              <td class="actions-cell">
                ${st.remaining > 0 && !res.cancelled ? `
                  <button class="icon-btn" data-trf="${esc(st.item.id)}" title="${ar() ? 'تحويل كمية من هذا البند' : 'Transfer from item'}">⇄</button>
                  <button class="icon-btn danger" data-cnl="${esc(st.item.id)}" title="${ar() ? 'إلغاء كمية (كاملة/جزئية)' : 'Cancel qty'}">🚫</button>`
                : '<span class="muted small">—</span>'}
              </td>
            </tr>`).join('')}</tbody>
        </table></div>
      </div>

      <div class="card">
        <div class="card-head-row"><h3>${ar() ? 'سجل التحويلات المرتبطة (صادر/وارد)' : 'Transfer history'}</h3></div>
        <div class="table-wrap"><table class="data-table">
          <thead><tr><th>${t('date')}</th><th>${ar() ? 'الاتجاه' : 'Direction'}</th><th>${ar() ? 'الطرف الآخر' : 'Other party'}</th>
          <th>${ar() ? 'الصنف' : 'Product'}</th><th class="num">${t('gsm')}</th><th class="num">${t('size')}</th>
          <th class="num">${ar() ? 'الكمية' : 'Qty'}</th><th>${ar() ? 'الحالة' : 'Status'}</th><th>${t('notes')}</th><th></th></tr></thead>
          <tbody>${(() => {
            const out = s.transfersOut.map((x) => ({ x, dir: 'out' }));
            const inn = s.transfersIn.map((x) => ({ x, dir: 'in' }));
            const list = out.concat(inn).sort((a, b) => String(b.x.createdAt || '').localeCompare(String(a.x.createdAt || '')));
            if (!list.length) return `<tr><td colspan="10" class="empty">${ar() ? 'لا تحويلات' : 'No transfers'}</td></tr>`;
            return list.map(({ x, dir }) => `<tr>
              <td data-label="${t('date')}">${fmtDate(x.date)}</td>
              <td data-label="${ar() ? 'الاتجاه' : 'Direction'}">${dir === 'out'
                ? `<span class="badge badge-tax">${ar() ? 'محوّل إلى' : 'To'}</span>`
                : `<span class="badge badge-nontax">${ar() ? 'مستلم من' : 'From'}</span>`}</td>
              <td data-label="${ar() ? 'الطرف' : 'Party'}">${dir === 'out' ? esc(x.toCustomer) : esc(x.fromCustomer)} ${dir === 'out' ? `(${ar() ? 'حجز أصلي' : 'source'}: #${fmtNum(x.fromReservationSeq)})` : ''}</td>
              <td data-label="${ar() ? 'الصنف' : 'Product'}">${esc(App.productFamily(x.quality))}</td>
              <td class="num" data-label="${t('gsm')}">${fmtNum(x.gsm)}</td>
              <td class="num" data-label="${t('size')}">${fmtNum(x.size)}</td>
              <td class="num" data-label="${ar() ? 'الكمية' : 'Qty'}"><strong>${fmtNum(x.qty)}</strong></td>
              <td data-label="${ar() ? 'الحالة' : 'Status'}">${x.status === 'active'
                ? `<span class="resv-chip resv-st-open">${ar() ? 'ساري' : 'active'}</span>`
                : `<span class="resv-chip resv-st-cancelled">${ar() ? 'ملغي' : 'cancelled'}</span>`}</td>
              <td data-label="${t('notes')}">${esc(x.notes || '—')}</td>
              <td class="actions-cell">${x.status === 'active' ? `<button class="icon-btn danger" data-ctrf="${esc(x.id)}" title="${ar() ? 'إلغاء هذا التحويل' : 'Cancel transfer'}">🚫</button>` : ''}</td>
            </tr>`).join('');
          })()}</tbody>
        </table></div>
      </div>

      <div class="card">
        <div class="card-head-row"><h3>${ar() ? 'سجل الإلغاءات المرتبطة' : 'Cancellation history'}</h3></div>
        <div class="table-wrap"><table class="data-table">
          <thead><tr><th>${t('date')}</th><th>${ar() ? 'الصنف' : 'Product'}</th>
          <th class="num">${t('gsm')}</th><th class="num">${t('size')}</th>
          <th class="num">${ar() ? 'الكمية الملغاة' : 'Cancelled qty'}</th>
          <th>${ar() ? 'النطاق' : 'Scope'}</th><th>${ar() ? 'السبب' : 'Reason'}</th></tr></thead>
          <tbody>${(() => {
            const list = s.cancellations.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
            if (!list.length) return `<tr><td colspan="7" class="empty">${ar() ? 'لا إلغاءات' : 'No cancellations'}</td></tr>`;
            return list.map((x) => `<tr>
              <td data-label="${t('date')}">${fmtDate(x.date)}</td>
              <td data-label="${ar() ? 'الصنف' : 'Product'}">${esc(App.productFamily(x.quality))}</td>
              <td class="num" data-label="${t('gsm')}">${fmtNum(x.gsm)}</td>
              <td class="num" data-label="${t('size')}">${fmtNum(x.size)}</td>
              <td class="num" data-label="${ar() ? 'الملغاة' : 'Cancelled'}"><strong>${fmtNum(x.qty)}</strong></td>
              <td data-label="${ar() ? 'النطاق' : 'Scope'}">${x.level === 'reservation' ? (ar() ? 'حجز كامل' : 'whole reservation') : (x.level === 'item' ? (ar() ? 'بند كامل' : 'whole item') : (ar() ? 'جزء من بند' : 'partial'))}</td>
              <td data-label="${ar() ? 'السبب' : 'Reason'}">${esc(x.reason || '—')}</td>
            </tr>`).join('');
          })()}</tbody>
        </table></div>
      </div>`;

    host.querySelector('#rd-back').addEventListener('click', () => App.navigate('reservations'));
    const editBtn = host.querySelector('#rd-edit');
    if (editBtn) editBtn.addEventListener('click', () => { App.pendingReservationEdit = res.id; App.navigate('reservation-form'); });
    const delBtn = host.querySelector('#rd-del');
    if (delBtn) delBtn.addEventListener('click', () => deleteReservation(res.id, () => App.navigate('reservations')));
    const trfBtn = host.querySelector('#rd-transfer');
    if (trfBtn) trfBtn.addEventListener('click', () => openTransferModal(res.id, null, reload));
    const cnlBtn = host.querySelector('#rd-cancel');
    if (cnlBtn) cnlBtn.addEventListener('click', () => openCancelModal(res.id, null, reload));
    host.querySelectorAll('[data-trf]').forEach((b) => b.addEventListener('click', () => openTransferModal(res.id, b.dataset.trf, reload)));
    host.querySelectorAll('[data-cnl]').forEach((b) => b.addEventListener('click', () => openCancelModal(res.id, b.dataset.cnl, reload)));
    host.querySelectorAll('[data-ctrf]').forEach((b) => b.addEventListener('click', () => cancelTransfer(b.dataset.ctrf, reload)));
  }

  /* إلغاء تحويل (تصحيح تتبع — السجل يبقى) */
  function cancelTransfer(transferId, onDone) {
    const tr = Store.find('transfers', transferId);
    if (!tr || tr.status !== 'active') return;
    confirmDialog({
      title: ar() ? 'إلغاء التحويل' : 'Cancel transfer',
      message: ar()
        ? `إلغاء تحويل ${fmtNum(tr.qty)} بكرة من ${tr.fromCustomer} إلى ${tr.toCustomer}؟\nيُسجل الإلغاء ويبقى السجل التاريخي — لا تأثير على المخزون.`
        : 'Record transfer cancellation? History is preserved.',
      danger: true, yesLabel: ar() ? 'إلغاء التحويل' : 'Cancel transfer',
    }).then((ok) => {
      if (!ok) return;
      const fresh = Store.find('transfers', transferId);
      fresh.status = 'cancelled';
      fresh.cancelledAt = new Date().toISOString();
      Store.saveOne('transfers', fresh);
      audit('cancel-transfer', `إلغاء تحويل ${fmtNum(tr.qty)} بكرة من حجز #${tr.fromReservationSeq} إلى ${tr.toCustomer}`, { reservationId: tr.fromReservationId });
      toast(ar() ? 'تم إلغاء التحويل — المخزون لم يتغير' : 'Transfer cancelled (no inventory change)', 'ok');
      if (typeof onDone === 'function') onDone();
    });
  }

  /* ================= 11) التسجيل في المسارات والتحديث الحي ================= */
  /* Read-only provider for daily production reports. Counts are based on the
     original active reservation quantities; this API never writes reservations. */
  App.getReservationDailyProductionTons = (date) => getDailyProductionTons(date);
  App.getDailyProductionReservationRows = () => {
    const data = computeAll();
    const rows = [];
    for (const reservation of data.reservations) {
      if (reservation.cancelled) continue;
      const snap = data.snapshot.get(reservation.id);
      for (const item of (reservation.items || [])) {
        const state = snap && snap.items.get(item.id);
        if (!state || state.cancelled >= state.required) continue;
        rows.push({
          reservationId: reservation.id,
          reservationDate: reservation.date || String(reservation.createdAt || '').slice(0, 10),
          customer: String(reservation.customer || '').trim(),
          quality: item.quality,
          gsm: Number(item.gsm),
          size: Number(item.size),
          // Match the customer reservation report: transferred reels remain
          // counted under the original reservation and are never double-counted.
          qty: Math.max(0, (Number(state.required) || Number(item.qtyRequired) || 0) - (Number(state.cancelled) || 0)),
          transferred: Number(state.transferred) || 0,
          cancelled: Number(state.cancelled) || 0,
        });
      }
    }
    return rows;
  };


  /* Read-only customer activity provider: exposes existing reservation data
     without duplicating it or changing its independent LocalStorage keys. */
  App.getCustomerReservationData = () => {
    const data = computeAll();
    return {
      reservations: data.reservations.map((r) => {
        const s = data.snapshot.get(r.id);
        return {
          id: r.id, seq: r.seq, date: r.date || String(r.createdAt || '').slice(0, 10),
          customer: r.customer || '', cancelled: !!r.cancelled, status: s ? s.status : 'open',
          notes: r.notes || '',
          items: s ? [...s.items.values()].map((st) => ({
            id: st.item.id, quality: st.item.quality, gsm: st.item.gsm, size: st.item.size,
            required: st.required, transferred: st.transferred, cancelled: st.cancelled,
            remaining: st.remaining,
          })) : [],
        };
      }),
      transfers: data.transfers.map((x) => ({
        id: x.id, date: x.date, fromCustomer: x.fromCustomer, toCustomer: x.toCustomer,
        quality: x.quality, gsm: x.gsm, size: x.size, qty: x.qty, status: x.status,
        fromReservationSeq: x.fromReservationSeq, notes: x.notes || '',
      })),
    };
  };

  App.registerView('reservations', renderReservations);
  App.registerView('reservation-form', renderReservationForm);
  App.registerView('reservation-details', renderReservationDetails);
  App.openReservationDetails = (id) => { App.pendingReservationId = id; App.navigate('reservation-details'); };

  /* إعادة عرض القسم عند تحديث البيانات القائمة (إنتاج جديد / اعتماد إذن)
     — قراءة فقط: الحساب يعاد تلقائيًا من أحدث بيانات المخزون والإنتاج */
  EventBus.on('data', () => {
    const r = App.currentRoute();
    if (r === 'reservations' || r === 'reservation-details') App.rerender();
  });
  EventBus.on('lang', () => {
    const r = App.currentRoute();
    if (r === 'reservations' || r === 'reservation-details' || r === 'reservation-form') App.rerender();
  });

  /* Node export for automated tests */
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { KEYS, Store, computeAll, uid, reservationReportRows, reservationReportTotals, unifiedTableHtml };
  }

})(typeof window !== 'undefined' ? window : globalThis);
