/* =========================================================================
   reservations-print.js — طباعة متابعات البكر (اليومية + الكشف المجمّع)
   -------------------------------------------------------------------------
   القاعدة: آلية طباعة موحدة لكل التقارير — النماذج تُبنى هنا ثم تُطبع
   عبر App.printModel (محرك A4 الموحد في app.js/reports.js) الذي يقسم
   الصفحات فعليًا، يكرر ترويسة الجدول في كل صفحة، ويضع الإجمالي والتوقيعات
   في نهاية الكشف فقط.
   مصدر الأرقام واحد: reservationReportRows من reservations.js — لا نسخة
   طباعة مستقلة ولا حساب ثانٍ.
   • «طباعة هذا اليوم»: متابعات اليوم المحدد فقط (تاريخ الحجز في الترويسة).
   • «طباعة كشف مجمّع»: اختيار عميل واحد أو عدة عملاء أو الكل — ثم تُطبع
     جميع بنود متابعات العملاء المحددين (المتابعات الملغاة مستبعدة).
   القراءة والطباعة فقط — لا تعديل أي بيانات.
   ========================================================================= */
(function (global) {
  'use strict';

  const LABELS = {
    ar: {
      print: 'طباعة هذا اليوم', multi: 'طباعة كشف مجمّع', choose: 'اختيار العملاء للطباعة',
      chooseSub: 'يُطبع الكشف المجمّع لجميع بنود متابعات العملاء المحددين — المتابعات الملغاة بالكامل مستبعدة.',
      all: 'تحديد الكل', none: 'إلغاء التحديد', run: 'طباعة المحدد', cancel: 'إلغاء',
      noRes: 'لا توجد متابعات متاحة للطباعة.',
      noItems: 'لا توجد بنود متابعات للطباعة بهذه المعايير.',
      selectOne: 'حدد عميلًا واحدًا على الأقل.',
      resDate: 'تاريخ الحجز', printedAt: 'تاريخ الطباعة',
    },
    en: {
      print: 'Print this day', multi: 'Print combined report', choose: 'Select customers to print',
      chooseSub: 'Prints all reservation items of the selected customers — fully cancelled reservations are excluded.',
      all: 'Select all', none: 'Clear selection', run: 'Print selected', cancel: 'Cancel',
      noRes: 'No active reservations to print.',
      noItems: 'No reservation items for these criteria.',
      selectOne: 'Select at least one customer.',
      resDate: 'Reservation date', printedAt: 'Printed on',
    },
  };

  const ar = () => !global.UI || typeof global.UI.getLang !== 'function' || global.UI.getLang() === 'ar';
  const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  const L = () => (ar() ? LABELS.ar : LABELS.en);

  function dateText() {
    try {
      const d = new Date();
      /* التاريخ بالصيغة الموحدة: اسم اليوم + التاريخ + وقت الطباعة */
      if (global.UI && typeof global.UI.fmtDate === 'function') {
        const t0 = typeof global.UI.todayISO === 'function' ? global.UI.todayISO() : d.toISOString().slice(0, 10);
        const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        return `${global.UI.fmtDate(t0)} — ${time}`;
      }
      return new Intl.DateTimeFormat(ar() ? 'ar-EG' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(d);
    } catch (e) { return new Date().toLocaleString(); }
  }
  function isoLabel(iso) {
    /* اسم اليوم + التاريخ — مستخرج من التاريخ الفعلي عبر UI.fmtDate */
    if (global.UI && typeof global.UI.fmtDate === 'function') return global.UI.fmtDate(iso);
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || '');
  }

  /* قائمة العملاء المتاح طباعتهم — من مصدر الكشف الموحّد نفسه (قراءة فقط) */
  function getCustomerChoices() {
    const app = global.App;
    if (!app || typeof app.reservationReportRows !== 'function') return [];
    const rows = app.reservationReportRows(null, null);
    const map = new Map();
    for (const x of rows) {
      const cur = map.get(x.customerKey) || { key: x.customerKey, name: x.customer || x.customerKey, reservations: new Set(), items: 0 };
      cur.reservations.add(x.reservationId);
      cur.items += 1;
      map.set(x.customerKey, cur);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }

  function openCombinedPicker() {
    const labels = L();
    const choices = getCustomerChoices();
    if (!choices.length) { global.alert(labels.noRes); return; }
    const overlay = global.document.createElement('div');
    overlay.className = 'resv-print-picker-overlay';
    overlay.innerHTML = '<div class="resv-print-picker" role="dialog" aria-modal="true">' +
      '<h3>' + labels.choose + '</h3>' +
      '<p class="resv-print-picker-sub">' + labels.chooseSub + '</p>' +
      '<div class="resv-print-picker-actions"><button type="button" data-select="all">' + labels.all + '</button>' +
      '<button type="button" data-select="none">' + labels.none + '</button></div>' +
      '<div class="resv-print-picker-list">' + choices.map((c) =>
        '<label><input type="checkbox" value="' + esc(c.key) + '" checked><span>' + esc(c.name) +
        '</span><small>' + esc(String(c.reservations.size)) + ' ' + esc(ar() ? 'حجز' : 'reservations') +
        ' — ' + esc(String(c.items)) + ' ' + esc(ar() ? 'بند' : 'items') + '</small></label>'
      ).join('') + '</div>' +
      '<div class="resv-print-picker-footer"><button type="button" data-cancel>' + labels.cancel + '</button>' +
      '<button type="button" class="primary" data-print>' + labels.run + '</button></div></div>';
    global.document.body.appendChild(overlay);
    overlay.addEventListener('click', (event) => { if (event.target === overlay || event.target.closest('[data-cancel]')) overlay.remove(); });
    overlay.querySelector('[data-select="all"]').addEventListener('click', () => overlay.querySelectorAll('input[type="checkbox"]').forEach((x) => { x.checked = true; }));
    overlay.querySelector('[data-select="none"]').addEventListener('click', () => overlay.querySelectorAll('input[type="checkbox"]').forEach((x) => { x.checked = false; }));
    overlay.querySelector('[data-print]').addEventListener('click', () => {
      const keys = new Set(Array.from(overlay.querySelectorAll('input[type="checkbox"]:checked')).map((x) => x.value));
      if (!keys.size) { global.alert(labels.selectOne); return; }
      overlay.remove();
      printReservations({ customerKeys: keys });
    });
  }

  /**
   * الطباعة عبر المحرك الموحد App.printModel — نموذج واحد: ترويسة رسمية
   * باسم الشركة، تاريخ الحجز، الجدول بالأعمدة الإلزامية، إجمالي عدد البكر.
   * @param {Object} opts { date, customerKeys, title, subtitle }
   */
  function printReservations(opts) {
    const app = global.App;
    const labels = L();
    if (!app || typeof app.reservationReportRows !== 'function' || typeof app.printModel !== 'function') {
      global.alert(ar() ? 'افتح قسم متابعات العملاء أولًا للطباعة.' : 'Open the reservations section first.');
      return;
    }
    const rows = app.reservationReportRows(opts.customerKeys || null, opts.date || null);
    if (!rows.length) { global.alert(labels.noItems); return; }
    const totals = app.reservationReportTotals(rows);
    const isDaily = !!opts.date;
    const title = opts.title || (isDaily
      ? (app.reservationReportLabels ? app.reservationReportLabels().daily : 'تقرير متابعة البكر اليومية')
      : (app.reservationReportLabels ? app.reservationReportLabels().combined : 'كشف متابعات البكر للعملاء'));
    const subtitle = [];
    if (isDaily) {
      subtitle.push(labels.resDate + ': ' + isoLabel(opts.date));
      const dailyTons = typeof app.getReservationDailyProductionTons === 'function' ? app.getReservationDailyProductionTons(opts.date) : '';
      if (dailyTons !== '' && dailyTons != null) subtitle.push((ar() ? 'إجمالي الإنتاج بالطن: ' : 'Total production (tons): ') + num(dailyTons));
    }
    else {
      const names = getCustomerChoices().filter((c) => opts.customerKeys && opts.customerKeys.has(c.key)).map((c) => c.name);
      if (names.length && names.length <= 6) subtitle.push((ar() ? 'العملاء: ' : 'Customers: ') + names.join('، '));
      else if (names.length) subtitle.push((ar() ? 'عدد العملاء: ' : 'Customers: ') + names.length);
    }
    const codeRanges = [...new Map(rows
      .filter((x) => String(x.codeFrom || '').trim() || String(x.codeTo || '').trim())
      .map((x) => {
        const from = String(x.codeFrom || '').trim();
        const to = String(x.codeTo || '').trim();
        return [from + '\\u0000' + to, (ar() ? 'من ' : 'From ') + (from || '—') + (ar() ? ' إلى ' : ' to ') + (to || '—')];
      })).values()];
    if (codeRanges.length) {
      subtitle.push((ar() ? 'نطاق الكود: ' : 'Code range: ') + codeRanges.join(' — '));
    }
    /* الكمية المحوّلة التي حُسبت في حجز العميل المستلم لا تُحسب مرتين في الإجمالي */
    if (totals.moved > 0) {
      subtitle.push((ar() ? 'منها ' : 'incl. ') + global.UI.fmtNum(totals.moved)
        + (ar() ? ' بكرة محوّلة لعميل آخر — محسوبة في حجز العميل المستلم' : ' reels transferred to another customer — counted in the receiver booking'));
    }
    subtitle.push(labels.printedAt + ': ' + dateText());

    const num = (v) => global.UI.fmtNum(v);
    app.printModel({
      title,
      subtitle,
      headers: [ar() ? 'اسم العميل' : 'Customer', ar() ? 'النوع' : 'Type', ar() ? 'الجرام' : 'GSM', ar() ? 'المقاس' : 'Size', ar() ? 'عدد البكر' : 'Reels'],
      rows: rows.map((x) => [x.customer || '', x.quality || '', x.gsm == null ? '' : num(x.gsm), x.size == null ? '' : num(x.size), num(x.qty)]),
      totalsRow: [
        (ar() ? 'الإجمالي' : 'Total') + ` (${num(totals.count)} ${ar() ? 'بند' : 'items'})`,
        '', '', '', num(totals.qty),
      ],
    });
  }

  /* طباعة يوم محدد (زر «طباعة هذا اليوم» في لوحة المتابعات) */
  function printDay(dateIso) {
    printReservations({ date: dateIso });
  }

  global.App = global.App || {};
  global.App.openCombinedResvPicker = openCombinedPicker;
  global.App.printReservationsDay = printDay;
})(window);
