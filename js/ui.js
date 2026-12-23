/* =========================================================================
   ui.js — عناصر الواجهة المشتركة: ترجمة، تنبيهات، حوارات، تنسيق
   ========================================================================= */
(function (global) {
  'use strict';

  /* ---------------- i18n ---------------- */
  const I18N = {
    ar: {
      appName: 'AMIRIX — نظام إدارة مصانع الورق المتكامل',
      dashboard: 'لوحة التحكم', inventory: 'الرصيد الحالي', addtx: 'تعديل حركة',
      baker: 'إدارة الرولات والبكر', bakerAdd: 'تسجيل البكر', bakerIssue: 'إذن صرف جديد',
      reelsAdd: 'تسجيل البكر', rolls: 'إدارة الرولات والبكر', production: 'سجل الإنتاج',
      outlog: 'سجل حركات الصرف', customers: 'العملاء', importExport: 'الاستيراد والتصدير',
      issuedocs: 'أذون الصرف', issuedoc: 'عرض إذن صرف',
      reservations: 'متابعة البكر اليومية', reservationDetails: 'تفاصيل الحجز', reservationForm: 'حجز عميل جديد',
      additions: 'إنتاج وإضافات', withdrawals: 'الصرف والمبيعات', history: 'سجل الحركات',
      reports: 'التقارير', products: 'إدارة الأصناف', backup: 'النسخ الاحتياطي',
      settings: 'الإعدادات',
      /* v9: قسم المشتريات والموردين + فك تعارض مفتاح rolls (كان يعني الوحدة
         «بكرة» فكسر عنوان القسم بعد تبديل اللغة — audit fix V3) */
      rollsRoute: 'إدارة الرولات والبكر', rollsShort: 'الرولات',
      suppliers: 'الموردون', purchases: 'المشتريات',
      purchaseForm: 'فاتورة شراء', purchaseDetails: 'تفاصيل فاتورة الشراء',
      purchaseReports: 'تقارير المشتريات',
      /* v50: مفاتيح مسارات كانت بلا ترجمة فكانت تُسقط في عنوان المستند
         والشريط العلوي على اسم النظام الاحتياطي (audit v50 — T2) */
      dailyProduction: 'تقارير الإنتاج اليومية', monthlyLoading: 'خطة تحميل الشهر',
      qualityIssues: 'مشاكل جودة البكر', auditLog: 'سجل العمليات',
      // issue documents
      rollWeight: 'وزن البكرة (كجم)', classification: 'التصنيف',
      tax: 'ضريبي', nontax: 'غير ضريبي', docNo: 'رقم الإذن',
      addGroup: 'إضافة مجموعة', addSizeRow: 'إضافة مقاس',
      totalRolls: 'إجمالي البكر', voucherWeight: 'الوزن الإجمالي',
      viewDoc: 'عرض الإذن', printDoc: 'طباعة الإذن',
      deliverer: 'المُسلِّم (أمين المخزن)', receiver: 'المستلم (العميل)',
      newest: 'الأحدث أولًا', oldest: 'الأقدم أولًا',
      productionNote: 'تسجيل إنتاج جديد بمقاسات متعددة تحت نفس الجرام والوزن',
      issueNote: 'إصدار إذن صرف لعميل بترقيم تلقائي مستقل (ضريبي / غير ضريبي)',
      lowStock: 'أصناف منتهية أو سالبة', byProduct: 'الرصيد حسب الصنف',
      // dashboard
      totalProducts: 'إجمالي الأصناف', totalBalance: 'إجمالي رصيد المخزن',
      totalAdd: 'إجمالي الإضافات', totalOut: 'إجمالي المنصرف',
      countAdd: 'عدد حركات الإنتاج', countOut: 'عدد أذون الصرف',
      recentTx: 'أحدث الحركات', monthlyMovement: 'الإضافات والصرف الشهري',
      topProducts: 'أعلى 10 أصناف بالرصيد', viewAll: 'عرض الكل',
      // common
      quality: 'اسم الصنف', gsm: 'الجرام', size: 'المقاس', balance: 'رصيد المخزن',
      weight: 'الوزن', date: 'التاريخ', customer: 'العميل / الجهة', permit: 'رقم إذن الصرف',
      addQty: 'الكمية المضافة', outQty: 'الكمية المنصرفة', settlement: 'تصفيه',
      notes: 'ملاحظات', net: 'الصافي', actions: 'إجراءات', search: 'بحث',
      save: 'حفظ', cancel: 'إلغاء', edit: 'تعديل', del: 'حذف', details: 'تفاصيل',
      print: 'طباعة', exportExcel: 'تصدير Excel', add: 'إضافة', out: 'صرف',
      all: 'الكل', from: 'من تاريخ', to: 'إلى تاريخ', type: 'نوع الحركة',
      close: 'إغلاق', confirm: 'تأكيد', yes: 'نعم', no: 'لا', filter: 'تصفية',
      reset: 'مسح الفلاتر', total: 'الإجمالي', page: 'صفحة',
      // misc
      rolls: 'بكرة', kg: 'كجم', txCount: 'عدد الحركات',
      install: 'تثبيت التطبيق', online: 'متصل', offline: 'غير متصل — يعمل بدون إنترنت',
      emptyState: 'لا توجد بيانات بعد — ابدأ باستيراد ملف الإكسل',
      importExcel: 'استيراد ملف الإكسل',
    },
    en: {
      appName: 'AMIRIX — Paper Manufacturing ERP',
      dashboard: 'Dashboard', inventory: 'Current balance', addtx: 'Edit movement',
      baker: 'Rolls & reels', bakerAdd: 'Register reels', bakerIssue: 'New issue permit',
      reelsAdd: 'Register reels', rolls: 'Rolls & reels', production: 'Production log',
      outlog: 'Withdrawal log', customers: 'Customers', importExport: 'Import & Export',
      issuedocs: 'Issue permits', issuedoc: 'Issue document view',
      reservations: 'Daily reel reservations', reservationDetails: 'Reservation details', reservationForm: 'New reservation',
      additions: 'Additions', withdrawals: 'Withdrawals', history: 'History',
      reports: 'Reports', products: 'Products', backup: 'Backup & Restore',
      settings: 'Settings',
      rollsRoute: 'Rolls & reels', rollsShort: 'Reels',
      suppliers: 'Suppliers', purchases: 'Purchases',
      purchaseForm: 'Purchase invoice', purchaseDetails: 'Purchase invoice details',
      purchaseReports: 'Purchases & suppliers reports',
      dailyProduction: 'Daily production reports', monthlyLoading: 'Monthly loading plan',
      qualityIssues: 'Reel quality issues', auditLog: 'Audit log',
      rollWeight: 'Bale weight (kg)', classification: 'Classification',
      tax: 'Tax', nontax: 'Non-tax', docNo: 'Voucher No.',
      addGroup: 'Add group', addSizeRow: 'Add size',
      totalRolls: 'Total bales', voucherWeight: 'Total weight',
      viewDoc: 'View voucher', printDoc: 'Print voucher',
      deliverer: 'Delivered by (storekeeper)', receiver: 'Received by (customer)',
      newest: 'Newest first', oldest: 'Oldest first',
      productionNote: 'Record new production with multiple sizes under one GSM and weight',
      issueNote: 'Issue to a customer with independent auto numbering (tax / non-tax)',
      lowStock: 'Zero or negative items', byProduct: 'Stock by product',
      totalProducts: 'Total products', totalBalance: 'Total stock balance',
      totalAdd: 'Total additions', totalOut: 'Total withdrawals',
      countAdd: 'Production movements', countOut: 'Issue documents',
      recentTx: 'Recent transactions', monthlyMovement: 'Monthly additions vs withdrawals',
      topProducts: 'Top 10 products by balance', viewAll: 'View all',
      quality: 'Product', gsm: 'GSM', size: 'Size', balance: 'Balance',
      weight: 'Weight', date: 'Date', customer: 'Customer / Party', permit: 'Permit No.',
      addQty: 'Added qty', outQty: 'Withdrawn qty', settlement: 'Settlement',
      notes: 'Notes', net: 'Net', actions: 'Actions', search: 'Search',
      save: 'Save', cancel: 'Cancel', edit: 'Edit', del: 'Delete', details: 'Details',
      print: 'Print', exportExcel: 'Export Excel', add: 'Add', out: 'Issue',
      all: 'All', from: 'From date', to: 'To date', type: 'Type',
      close: 'Close', confirm: 'Confirm', yes: 'Yes', no: 'No', filter: 'Filter',
      reset: 'Clear filters', total: 'Total', page: 'Page',
      rolls: 'bales', kg: 'kg', txCount: 'Transactions',
      install: 'Install app', online: 'Online', offline: 'Offline — working locally',
      emptyState: 'No data yet — start by importing the Excel file',
      importExcel: 'Import Excel file',
    },
  };

  let lang = 'ar';

  function setLang(l) {
    lang = l === 'en' ? 'en' : 'ar';
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.querySelectorAll('[data-i18n]').forEach((elm) => {
      const k = elm.getAttribute('data-i18n');
      if (I18N[lang][k] !== undefined) elm.textContent = I18N[lang][k];
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((elm) => {
      const k = elm.getAttribute('data-i18n-placeholder');
      if (I18N[lang][k] !== undefined) elm.setAttribute('placeholder', I18N[lang][k]);
    });
    try { localStorage.setItem('inv_lang', lang); } catch (e) { /* private mode */ }
    global.EventBus && global.EventBus.emit('lang', lang);
  }
  function getLang() { return lang; }
  function t(key) { return (I18N[lang] && I18N[lang][key]) || I18N.ar[key] || key; }

  /* ---------------- formatting ---------------- */
  function fmtNum(n, decimals) {
    if (n === null || n === undefined || isNaN(n)) return '';
    const d = decimals === undefined ? (Number.isInteger(n) ? 0 : 3) : decimals;
    return Number(n).toLocaleString('en-US', { maximumFractionDigits: d });
  }

  /* أسماء الأيام العربية — تُستخرج دائمًا من التاريخ نفسه (لا تُخزَّن منفصلة).
     الحساب من مكوّنات التاريخ Y-M-D عبر توقيت المتصفح المحلي (توقيت مصر
     للمستخدم المصري) دون أي تحويل UTC يزيح اليوم. */
  const WEEKDAYS_AR = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  function dayName(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return '';
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
    if (isNaN(d.getTime())) return '';
    return WEEKDAYS_AR[d.getDay()];
  }
  /* تنسيق العرض الموحد: «الثلاثاء 01/12/2026» — اسم اليوم + التاريخ.
     opts.noDay يعيد الصيغة المختصرة فقط (للاستخدامات الضيقة). */
  function fmtDate(iso, opts) {
    if (!iso) return '';
    const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return String(iso);
    const base = `${m[3]}/${m[2]}/${m[1]}`;
    if (opts && opts.noDay) return base;
    const day = dayName(iso);
    return day ? `${day} ${base}` : base;
  }
  function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /* ---------------- tiny DOM helper ---------------- */
  function el(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = String(html).trim();
    return tpl.content.firstElementChild;
  }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* ---------------- toasts ---------------- */
  let toastHost = null;
  function toast(msg, type, duration) {
    if (!toastHost) {
      toastHost = el('<div id="toast-host" aria-live="polite"></div>');
      document.body.appendChild(toastHost);
    }
    const node = el(`<div class="toast toast-${esc(type || 'info')}">${esc(msg)}</div>`);
    toastHost.appendChild(node);
    requestAnimationFrame(() => node.classList.add('show'));
    setTimeout(() => { node.classList.remove('show'); setTimeout(() => node.remove(), 300); }, duration || 4200);
  }

  /* ---------------- inline SVG icons (small, professional) ----------------
     24×24 grid, stroke-based, inherit currentColor — used on stat cards
     and section headers instead of emoji for a business-like look. */
  const svg = (paths, sw) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="${sw || 1.8}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  const ICON = {
    products: svg('<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>'),
    balance: svg('<path d="M12 3v18"/><path d="M5 7h14"/><path d="M5 7l-3 6a3.5 3.5 0 0 0 6 0L5 7z"/><path d="M19 7l-3 6a3.5 3.5 0 0 0 6 0l-3-6z"/>'),
    add: svg('<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>'),
    out: svg('<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>'),
    countAdd: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h6M7 13h10M7 17h7"/>'),
    countOut: svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/>'),
    chart: svg('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
    print: svg('<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/>'),
  };

  /* ---------------- modal + confirm ---------------- */
  function openModal(contentNode, opts) {
    closeModal();
    const overlay = el(`<div class="modal-overlay" role="dialog" aria-modal="true">
       <div class="modal ${opts && opts.wide ? 'modal-wide' : ''}"></div></div>`);
    const box = overlay.querySelector('.modal');
    if (opts && opts.title) {
      box.appendChild(el(`<div class="modal-head"><h3>${esc(opts.title)}</h3>
        <button class="icon-btn modal-x" aria-label="close">✕</button></div>`));
      box.querySelector('.modal-x').addEventListener('click', closeModal);
    }
    box.appendChild(contentNode);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });
    document.body.appendChild(overlay);
    document.body.classList.add('modal-open');
    return overlay;
  }
  function closeModal() {
    document.querySelectorAll('.modal-overlay').forEach((n) => n.remove());
    document.body.classList.remove('modal-open');
  }

  function confirmDialog(opts) {
    return new Promise((resolve) => {
      const node = el(`<div class="confirm-body">
        <p class="confirm-msg">${esc(opts.message || '')}</p>
        ${opts.extra ? `<div class="confirm-extra">${opts.extra}</div>` : ''}
        <div class="confirm-actions">
          <button class="btn btn-${opts.danger ? 'danger' : 'primary'} confirm-yes">${esc(opts.yesLabel || t('confirm'))}</button>
          <button class="btn btn-ghost confirm-no">${esc(opts.noLabel || t('cancel'))}</button>
        </div></div>`);
      openModal(node, { title: opts.title || t('confirm') });
      node.querySelector('.confirm-yes').addEventListener('click', () => { closeModal(); resolve(true); });
      node.querySelector('.confirm-no').addEventListener('click', () => { closeModal(); resolve(false); });
      node.querySelector('.confirm-no').focus();
    });
  }

  /* simple pub/sub for cross-module updates */
  const listeners = {};
  const EventBus = {
    on(evt, fn) { (listeners[evt] = listeners[evt] || []).push(fn); },
    emit(evt, data) { (listeners[evt] || []).forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } }); },
  };

  global.UI = { I18N, setLang, getLang, t, fmtNum, fmtDate, dayName, todayISO, el, esc, toast, openModal, closeModal, confirmDialog, EventBus, ICON };
  /* v50 audit fix (T1): setLang يبث أحداث اللغة على global.EventBus بينما كان
     EventBus مصدَّرًا داخل global.UI فقط — فكان البث صامتًا ولا يُعيد رسم أي
     قسم عند تبديل اللغة (حجوزات البكر مثلاً بثبت لغتها القديمة حتى التنقل). */
  global.EventBus = EventBus;
  if (typeof module !== 'undefined' && module.exports) module.exports = global.UI;
})(typeof window !== 'undefined' ? window : globalThis);
