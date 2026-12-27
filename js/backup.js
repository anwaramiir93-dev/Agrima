/* =========================================================================
   backup.js — النسخ الاحتياطي والاستعادة + استيراد الإكسل + الإعدادات
   ========================================================================= */
(function (global) {
  'use strict';
  const { t, el, esc, fmtNum, toast, confirmDialog, openModal, closeModal } = global.UI;
  const App = global.App;
  const lang = () => global.UI.getLang() === 'ar';

  /* ================= Excel import dialog with preview ================= */

  function openImportDialog() {
    const node = el(`<div class="import-dialog">
      <p class="muted">${lang()
        ? 'ارفع ملف «الرصيد 2025.xlsx». سيُقرأ الملف كاملًا، ثم ترى بالأسفل ما سيُكتب وما سيُزال قبل أن تضغط الزر.'
        : 'Upload the balance file. It is read in full, and below you see what will be written and what will be removed before you press the button.'}</p>
      <p class="import-note">${lang()
        ? 'الاستبدال يمسح الحركات والأصناف على هذا الجهاز وعلى الخادم، ويكتب محتوى الملف كما هو. الرولات والبكر وأذون الصرف والعملاء والمشتريات لا تُمسّ.'
        : 'Replace clears the movements and products on this device and on the server, then writes exactly what the file holds. Rolls, reels, permits, customers and procurement are not touched.'}</p>
      <div class="import-zone" id="imp-zone">
        <input type="file" id="imp-file" accept=".xlsx,.xls" hidden>
        <div class="drop-hint">📁 ${lang() ? 'اختر ملف الإكسل أو اسحبه هنا' : 'Choose the Excel file or drop it here'}</div>
        <div class="file-name" id="imp-name"></div>
      </div>
      <div id="imp-preview"></div>
      <div class="form-error" id="imp-error"></div>
      <div class="confirm-actions">
        <button class="btn btn-primary" id="imp-commit" disabled>${lang() ? 'استبدال بيانات الرصيد بهذا الملف' : 'Replace balance data with this file'}</button>
        <button class="btn btn-ghost" id="imp-cancel">${t('cancel')}</button>
      </div></div>`);
    openModal(node, {
      title: lang() ? 'استيراد ملف الرصيد' : 'Import the balance file',
      wide: true,
    });

    const zone = node.querySelector('#imp-zone');
    const fileIn = node.querySelector('#imp-file');
    const commitBtn = node.querySelector('#imp-commit');
    let parsed = null, cls = null, existing = null;

    zone.addEventListener('click', () => fileIn.click());
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drag'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('drag'));
    zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('drag'); if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]); });
    fileIn.addEventListener('change', () => { if (fileIn.files[0]) handleFile(fileIn.files[0]); });
    node.querySelector('#imp-cancel').addEventListener('click', closeModal);

    async function handleFile(file) {
      const errBox = node.querySelector('#imp-error');
      errBox.textContent = '';
      node.querySelector('#imp-name').textContent = file.name;
      try {
        const buf = await file.arrayBuffer();
        /* بصمة الملف لمنع الاستيراد المكرر (SHA-256 للمحتوى الفعلي) */
        const fingerprint = await global.EXCEL.fileFingerprint(buf);
        /* NOTE: read WITHOUT cellDates → date cells arrive as Excel serial
           numbers, which excelDateToStr converts deterministically in UTC
           (no timezone drift). */
        const wb = global.XLSX.read(buf);
        parsed = global.EXCEL.parseWorkbook(wb);
        parsed.sheetsInfo = global.EXCEL.describeWorkbook(wb);
        parsed.fileFingerprint = fingerprint;
        parsed.fileName = file.name;
        existing = {
          tx: await global.DB.getAll('transactions'),
          prod: await global.DB.getAll('products'),
        };
        cls = global.EXCEL.classifyImport(parsed.transactions, parsed.products, existing.tx, existing.prod);
        renderPreview();
        commitBtn.disabled = false;
      } catch (e) {
        console.error(e);
        errBox.textContent = lang() ? `فشل قراءة الملف: ${e.message}` : `Failed to read file: ${e.message}`;
      }
    }

    function renderPreview() {
      const s = parsed.stats;
      const box = node.querySelector('#imp-preview');
      const roleLabel = (r) => ({
        movements: lang() ? 'الحركات والأصناف' : 'Movements and products',
        balance: lang() ? 'أرصدة الأصناف' : 'Product balances',
        unknown: lang() ? 'لا تنتمي لأي مجموعة معروفة — لن تُقرأ' : 'Not a dataset the app knows — it will not be read',
        empty: lang() ? 'ورقة فارغة' : 'Empty sheet',
      }[r] || r);
      const sheetsHtml = (parsed.sheetsInfo || []).map((sh) => {
        const head = `<tr><td><strong>${esc(sh.sheet)}</strong></td><td>${esc(roleLabel(sh.role))}</td><td class="num">${fmtNum(sh.rows)}</td></tr>`;
        const sample = (sh.role === 'movements' || sh.role === 'balance') && sh.headers.length
          ? `<tr><td colspan="3" class="sheet-sample">${[sh.headers].concat(sh.sample || []).map((r) =>
              '<div class="sheet-row">' + r.map((c) => `<span>${esc(c)}</span>`).join('') + '</div>').join('')}</td></tr>`
          : '';
        return head + sample;
      }).join('');
      const sheetsTable = `
        <table class="data-table imp-sheets">
          <thead><tr><th>${lang() ? 'الورقة في الملف' : 'Sheet in the file'}</th><th>${lang() ? 'تُقرأ كـ' : 'Read as'}</th><th class="num">${lang() ? 'عدد الصفوف' : 'Rows'}</th></tr></thead>
          <tbody>${sheetsHtml}</tbody>
        </table>`;
      const willRemoveTx = Math.max(0, existing.tx.length - cls.dupTx.length);
      const willRemoveProd = Math.max(0, existing.prod.length - cls.existingProdKept.length);
      box.innerHTML = sheetsTable + `
        <table class="data-table imp-recon">
          <thead><tr><th></th><th class="num">${lang() ? 'في الملف' : 'In the file'}</th><th class="num">${lang() ? 'على هذا الجهاز الآن' : 'On this device now'}</th><th class="num">${lang() ? 'بعد الاستبدال' : 'After replace'}</th></tr></thead>
          <tbody>
            <tr><td>${lang() ? 'الحركات' : 'Movements'}</td><td class="num">${fmtNum(parsed.transactions.length)}</td><td class="num">${fmtNum(existing.tx.length)}</td><td class="num"><strong>${fmtNum(parsed.transactions.length)}</strong></td></tr>
            <tr><td>${lang() ? 'الأصناف' : 'Products'}</td><td class="num">${fmtNum(parsed.products.length)}</td><td class="num">${fmtNum(existing.prod.length)}</td><td class="num"><strong>${fmtNum(parsed.products.length)}</strong></td></tr>
          </tbody>
        </table>
        <p class="muted small imp-remove">${lang()
          ? `سيُزال من هذا الجهاز ما لا يوجد في الملف: ${fmtNum(willRemoveTx)} حركة و ${fmtNum(willRemoveProd)} صنفًا.`
          : `Removed from this device because the file does not contain it: ${fmtNum(willRemoveTx)} movements and ${fmtNum(willRemoveProd)} products.`}</p>
        <div class="import-stats">
          <div class="imp-line"><strong>${lang() ? 'الورق المكتشفة' : 'Sheets found'}:</strong> ${s.sheets.map(esc).join(' · ')}
            ${s.balanceSheetFound ? '✓' : '⚠'} ${s.txSheetFound ? '✓' : '⚠'}</div>
          <div class="imp-grid">
            <div class="stat-mini"><span>${lang() ? 'أصناف في الملف' : 'Products in file'}</span><strong>${fmtNum(parsed.products.length)}</strong></div>
            <div class="stat-mini"><span>${lang() ? 'حركات في الملف' : 'Transactions in file'}</span><strong>${fmtNum(parsed.transactions.length)}</strong></div>
            <div class="stat-mini ok"><span>${lang() ? 'جديدة (ستُحفظ)' : 'New (to save)'}</span><strong>${fmtNum(cls.newTx.length)}</strong></div>
            <div class="stat-mini warn"><span>${lang() ? 'مكررة (موجودة في القاعدة)' : 'Duplicates (already in DB)'}</span><strong>${fmtNum(cls.dupTx.length)}</strong></div>
            <div class="stat-mini warn"><span>${lang() ? 'صفوف متطابقة داخل الملف (تُحفظ كسجلات منفصلة)' : 'Identical rows in file (kept as separate records)'}</span><strong>${fmtNum(cls.inFileDup.length)}</strong></div>
            <div class="stat-mini"><span>${lang() ? 'حركات ملغاة (لاغي)' : 'Void rows'}</span><strong>${fmtNum(s.voidTx)}</strong></div>
            <div class="stat-mini"><span>${lang() ? 'حركات ناقصة (بدون جرام/مقاس)' : 'Incomplete rows'}</span><strong>${fmtNum(s.incompleteTx)}</strong></div>
            <div class="stat-mini"><span>${lang() ? 'أصناف جديدة' : 'New products'}</span><strong>${fmtNum(cls.newProd.length)}</strong></div>
          </div>
          ${s.warnings.length ? `<div class="imp-warnings">${s.warnings.map((w) => `<div>⚠ ${esc(w)}</div>`).join('')}</div>` : ''}
          <details class="imp-sample"><summary>${lang() ? 'معاينة أول 5 حركات جديدة' : 'Preview first 5 new transactions'}</summary>
            <div class="table-wrap"><table class="data-table">
              <thead><tr><th>${t('date')}</th><th>${t('quality')}</th><th>${t('gsm')}</th><th>${t('size')}</th><th>${t('customer')}</th><th>${t('addQty')}</th><th>${t('outQty')}</th></tr></thead>
              <tbody>${cls.newTx.slice(0, 5).map((r) => `<tr><td>${esc(r.date)}</td><td>${esc(r.quality)}</td><td>${esc(r.gsm == null ? '—' : r.gsm)}</td><td>${esc(r.size == null ? '—' : r.size)}</td><td>${esc(r.customer || '')}</td><td>${fmtNum(r.addQty)}</td><td>${fmtNum(r.outQty)}</td></tr>`).join('')}</tbody>
            </table></div>
          </details>
        </div>`;
    }

    commitBtn.addEventListener('click', async () => {
      if (!parsed) return;
      /* بوابة الجهاز: الاستيراد العادي (بدون استبدال) لا يُسمح به إذا كان هذا
         الجهاز لا يطابق الخادم، لأن الفرق بينهما يُنتج صفوفًا مكرّرة لا يمكن
         تمييزها لاحقًا. الاستبدال يبقى مسموحًا لأنه يمحو النطاق أولًا. */
      {
        const ok = await confirmDialog({
          title: lang() ? '⚠ استبدال بيانات الرصيد' : 'Replace balance data',
          message: lang()
            ? `سيتم استبدال الأصناف والحركات (${fmtNum(existing.tx.length)} حركة و ${fmtNum(existing.prod.length)} صنف) بمحتوى الملف فقط. تفاصيل الرولات والبكر وأذون الصرف والعملاء وبيانات المشتريات والموردون كلها تبقى كما هي. متابعة؟`
            : `Movements (${existing.tx.length}) and products (${existing.prod.length}) are replaced by the file. Rolls, reels, permits, customers and procurement data are kept. Continue?`,
          danger: true,
        });
        if (!ok) return;
      }
      commitBtn.disabled = true;
      try {
        const res = await global.EXCEL.commitImport(parsed, existing.tx, existing.prod, true);
        closeModal();
        toast(lang()
          ? `تم الاستيراد: ${fmtNum(res.importedTx)} حركة جديدة، ${fmtNum(res.importedProd)} صنف جديد — تم تخطي التكرارات`
          : `Imported ${res.importedTx} new transactions, ${res.importedProd} new products — duplicates skipped`, 'ok');
        await App.refresh();
      } catch (e) {
        console.error(e);
        toast(lang() ? `فشل الحفظ: ${e.message}` : `Save failed: ${e.message}`, 'err');
        commitBtn.disabled = false;
      }
    });
  }
  global.BACKUP = { openImportDialog };

  /* ================= JSON backup payload + schema validation =================
     Module-scope pure helpers (v9): testable from Node and reused by the
     backup view. The payload covers EVERY store — v2 inventory stores and
     the v3 procurement stores (suppliers / purchases / receives /
     supreturns) — plus the independent LocalStorage reservation keys. */
  const BACKUP_STORES = [
    'products', 'transactions', 'settings', 'rolls', 'reels', 'permits',
    'customers', 'importlog', 'suppliers', 'purchases', 'receives', 'supreturns', 'qualityissues',
  ];

  async function buildBackupPayload() {
    const [products, transactions, settings, audit, rolls, reels, permits, customers, importlog,
      suppliers, purchases, receives, supreturns, qualityissues] = await Promise.all([
      global.DB.getAll('products'), global.DB.getAll('transactions'),
      global.DB.getAll('settings'), global.DB.getAll('audit'),
      global.DB.getAll('rolls'), global.DB.getAll('reels'),
      global.DB.getAll('permits'), global.DB.getAll('customers'),
      global.DB.getAll('importlog'),
      global.DB.getAll('suppliers'), global.DB.getAll('purchases'),
      global.DB.getAll('receives'), global.DB.getAll('supreturns'), global.DB.getAll('qualityissues'),
    ]);
    return {
      app: 'inventory-pwa', schema: 4, exportedAt: new Date().toISOString(),
      products, transactions, settings, audit,
      rolls, reels, permits, customers, importlog,
      suppliers, purchases, receives, supreturns, qualityissues,
      reservationData: collectReservationData(),
    };
  }

  /* فحص سلامة صفوف المتاجر قبل الكتابة — يمنع ملفًا تالفًا من كسر الشاشات */
  function rowsAreSane(rows, store) {
    if (!Array.isArray(rows)) return false;
    const mustHave = {
      products: ['quality'], transactions: ['date', 'quality'],
      settings: ['key'], rolls: ['rollNo'], reels: ['id'], permits: ['id'],
      customers: ['name'], importlog: ['key'],
      suppliers: ['name'], purchases: ['id', 'lines'], receives: ['id', 'purchaseId'],
      supreturns: ['id', 'lines'], qualityissues: ['id', 'date', 'size', 'gram', 'qty', 'quality', 'problem', 'company'],
    }[store];
    if (!mustHave) return true; /* مخزن مستقبلي غير معروف: مقبول كما هو */
    return rows.every((r) => r && typeof r === 'object' && mustHave.every((k) => r[k] !== undefined));
  }
  function validateBackupSchema(data) {
    const errs = [];
    if (!data || typeof data !== 'object') { errs.push('الملف ليس نسخة احتياطية صالحة'); return { errors: errs, unknown: [] }; }
    if (data.app !== 'inventory-pwa') errs.push('وسم التطبيق غير مطابق (app !== inventory-pwa)');
    if (!Array.isArray(data.transactions)) errs.push('سجل الحركات مفقود أو غير صالح');
    const known = new Set(BACKUP_STORES.concat(['audit', 'reservationData', 'schema', 'exportedAt', 'app']));
    const unknown = Object.keys(data || {}).filter((k) => !known.has(k));
    for (const s of BACKUP_STORES) {
      if (data[s] === undefined) continue; /* نسخة قديمة بلا متاجر جديدة — مقبولة */
      if (!rowsAreSane(data[s], s)) errs.push(`بيانات غير سليمة في مخزن «${s}»`);
    }
    return { errors: errs, unknown };
  }

  const RESV_LS_KEYS = [
    'agrima_customer_reservations',
    'agrima_reservation_transfers',
    'agrima_reservation_cancellations',
    'agrima_reservation_delivery_links',
    'agrima_reservation_audit_log',
    /* daily production figures the daily/monthly reports and the reservation
       screen keep in localStorage rather than in the database */
    'agrima_daily_production_reports',
    'agrima_reservation_daily_production_tons',
  ];
  function collectReservationData() {
    const out = {};
    for (const k of RESV_LS_KEYS) {
      try {
        const raw = global.localStorage.getItem(k);
        if (raw != null) out[k] = JSON.parse(raw);
      } catch (e) { /* تخطي المفتاح التالف بأمان — بقية البيانات سليمة */ }
    }
    return out;
  }

  global.BACKUP.buildBackupPayload = buildBackupPayload;
  global.BACKUP.validateBackupSchema = validateBackupSchema;
  global.BACKUP.BACKUP_STORES = BACKUP_STORES;

  async function downloadBackup() {
    const payload = await global.BACKUP.buildBackupPayload();
    const blob = new Blob([JSON.stringify(payload, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    const d = new Date(); const pad = (n) => String(n).padStart(2, '0');
    a.href = URL.createObjectURL(blob);
    a.download = `inventory_backup_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    await global.DB.logAudit({ entity: 'database', action: 'backup', entityId: null, before: null, after: null,
      details: `tx=${payload.transactions.length}, purchases=${payload.purchases.length}, suppliers=${payload.suppliers.length}` });
    toast(lang() ? `تم تنزيل النسخة الاحتياطية (${fmtNum(payload.transactions.length)} حركة — ${fmtNum(payload.purchases.length)} فاتورة شراء)` : `backup downloaded (${payload.transactions.length} transactions)`, 'ok');
    return payload;
  }

  async function restoreBackup(file) {
    try {
      const text = await file.text();
      let data;
      try { data = JSON.parse(text); } catch (e) {
        toast(lang() ? 'الملف ليس JSON صالحًا' : 'Not a valid JSON file', 'err');
        return;
      }
      /* فحص المخطط أولًا — قبل أي تنزيل أو استبدال */
      const check = global.BACKUP.validateBackupSchema(data);
      if (check.errors.length) {
        toast(lang()
          ? `ملف النسخة الاحتياطية غير صالح: ${check.errors.join(' — ')}`
          : `Invalid backup file: ${check.errors.join(' — ')}`, 'err', 7000);
        return;
      }
      if (check.unknown.length) {
        toast(lang()
          ? `ملاحظة: ملف النسخة يحتوي مفاتيح غير معروفة لهذا الإصدار ولن تُستعاد: ${check.unknown.join('، ')} — الملف الأصلي محفوظ لديك كما هو.`
          : `Note: unknown keys are not restored: ${check.unknown.join(', ')}`, 'info', 8000);
      }
      /* تحذير + نسخة من البيانات الحالية قبل الاستبدال */
      toast(lang() ? 'سيتم أولًا تنزيل نسخة تلقائية من بياناتك الحالية قبل الاستبدال…' : 'Downloading an automatic backup of current data first…', 'info', 5000);
      await downloadBackup();
      const ok = await confirmDialog({
        title: lang() ? 'استعادة نسخة احتياطية' : 'Restore backup',
        message: lang()
          ? `⚠ تحذير: سيتم استبدال جميع البيانات الحالية بمحتوى النسخة (${fmtNum(data.transactions.length)} حركة، ${fmtNum((data.products || []).length)} صنف، ${fmtNum((data.rolls || []).length)} رول، ${fmtNum((data.permits || []).length)} إذن، ${fmtNum((data.purchases || []).length)} فاتورة شراء، ${fmtNum((data.suppliers || []).length)} مورد). تم تنزيل نسخة تلقائية من بياناتك الحالية الآن. متابعة؟`
          : `Replace ALL current data with the backup? An automatic backup was downloaded first. Continue?`,
        danger: true, yesLabel: lang() ? 'استبدال البيانات' : 'Replace data',
      });
      if (!ok) return;
      await global.DB.wipeAll();
      await global.DB.bulkPut('products', data.products || []);
      await global.DB.bulkPut('transactions', data.transactions || []);
      await global.DB.bulkPut('rolls', data.rolls || []);
      await global.DB.bulkPut('reels', data.reels || []);
      await global.DB.bulkPut('permits', data.permits || []);
      await global.DB.bulkPut('customers', data.customers || []);
      await global.DB.bulkPut('importlog', data.importlog || []);
      /* v9: متاجر المشتريات — اختيارية للتوافق مع النسخ القديمة */
      await global.DB.bulkPut('suppliers', data.suppliers || []);
      await global.DB.bulkPut('purchases', data.purchases || []);
      await global.DB.bulkPut('receives', data.receives || []);
      await global.DB.bulkPut('supreturns', data.supreturns || []);
      await global.DB.bulkPut('qualityissues', data.qualityissues || []);
      /* the activity log is part of the backup too: append it without its
         device-local row numbers */
      await global.DB.bulkPut('audit', (data.audit || []).map((r) => {
        const row = Object.assign({}, r);
        delete row.id;
        return row;
      }));
      if (data.reservationData) restoreReservationData(data.reservationData);
      for (const s of data.settings || []) await global.DB.put('settings', s);
      await global.DB.logAudit({
        entity: 'database', action: 'restore', entityId: null, before: null, after: null,
        details: `tx=${(data.transactions || []).length}, prod=${(data.products || []).length}, purchases=${(data.purchases || []).length}, suppliers=${(data.suppliers || []).length}`,
      });
      toast(lang() ? 'تمت الاستعادة بنجاح — كل المتاجر القديمة والجديدة محفوظة' : 'restore complete', 'ok');
      await App.refresh();
    } catch (e) {
      console.error(e);
      toast(lang() ? `فشل الاستعادة: ${e.message}` : `Restore failed: ${e.message}`, 'err');
    }
  }

  /* ================= Backup & Restore view ================= */
  function renderBackup(host) {
    /* الدمج: النسخ الاحتياطي والاستيراد والتصدير شاشة واحدة (#data).
       الرابط القديم #backup ما زال يعمل ويحوّل إليها. */
    host.innerHTML = '<div class="card"><p class="muted">' + (lang() ? 'انتقلت هذه الشاشة إلى قسم البيانات.' : 'This screen moved into the Data section.') + '</p></div>';
    setTimeout(() => { location.hash = '#data'; }, 10);
  }

  /* ================= Settings view ================= */
  function renderSettings(host) {
    host.innerHTML = `
      <div class="page-head"><h2>${esc(t('settings'))}</h2></div>

      <h3 class="data-h">١. ${lang() ? 'الشركة وترقيم المستندات' : 'Company and document numbering'}</h3>
      <div class="card set-card">
        <div class="set-row">
          <div class="set-label">
            <strong>${lang() ? 'اسم الشركة' : 'Company name'}</strong>
            <span class="muted small">${lang() ? 'يظهر في رؤوس كل التقارير المطبوعة. إن تُرك فارغًا تُستخدم الهوية الرسمية «اجريماسترز للاستثمار والتنمية الزراعية».' : 'Shown in every printed report header. Left empty, the official company name is used.'}</span>
          </div>
          <div class="set-control">
            <input id="set-company" type="text" value="${esc(App.state.settings.companyName)}" placeholder="${lang() ? 'اجريماسترز للاستثمار والتنمية الزراعية' : 'Company name'}">
            <button class="btn btn-primary" id="set-save-co">${t('save')}</button>
          </div>
        </div>
        <div class="set-row">
          <div class="set-label">
            <strong>${lang() ? 'الرقم القادم لأذون الصرف' : 'Next issue-document number'}</strong>
            <span class="muted small">${lang() ? 'تسلسلان مستقلان: ضريبي وغير ضريبي. تغيير الرقم هنا لا يعدّل أي إذن محفوظ، والتكرار داخل التصنيف يُرفض عند الحفظ.' : 'Two independent sequences, tax and non-tax. Changing a number never edits saved documents; duplicates within a classification are rejected on save.'}</span>
          </div>
          <div class="set-control">
            <label class="set-mini"><span>${lang() ? 'ضريبي' : 'Tax'}</span><input id="set-seq-tax" type="number" min="1" step="1"></label>
            <label class="set-mini"><span>${lang() ? 'غير ضريبي' : 'Non-tax'}</span><input id="set-seq-nontax" type="number" min="1" step="1"></label>
            <button class="btn btn-primary" id="set-save-seq">${lang() ? 'حفظ الترقيم' : 'Save numbering'}</button>
          </div>
        </div>
      </div>

      <h3 class="data-h">٢. ${lang() ? 'الوحدات والافتراضات' : 'Units and defaults'}</h3>
      <div class="card set-card">
        <div class="set-row">
          <div class="set-label">
            <strong>${lang() ? 'معامل الوزن' : 'Weight factor'}</strong>
            <span class="muted small">${lang() ? 'الوزن = المقاس × الرصيد × المعامل. القيمة الأصلية في ملف الإكسل 7.5 — لا تغيّرها إلا إذا تغيّرت طريقة الحساب.' : 'Weight = size × balance × factor. Original Excel value 7.5 — change it only if the calculation itself changed.'}</span>
          </div>
          <div class="set-control">
            <input id="set-wf" type="number" step="0.1" min="0" value="${App.state.settings.weightFactor}">
            <button class="btn btn-primary" id="set-save-wf">${t('save')}</button>
          </div>
        </div>
      </div>

      <h3 class="data-h">٣. ${lang() ? 'المظهر واللغة' : 'Appearance and language'}</h3>
      <div class="card set-card">
        <div class="set-row">
          <div class="set-label">
            <strong>${lang() ? 'لغة الواجهة' : 'Interface language'}</strong>
            <span class="muted small">${lang() ? 'الأرقام تُعرض دائمًا بالأرقام الغربية في اللغتين، لضمان دقة القيود.' : 'Numbers always use western digits in both languages.'}</span>
          </div>
          <div class="set-control">
            <select id="set-lang">
              <option value="ar" ${UI.getLang() === 'ar' ? 'selected' : ''}>العربية (RTL)</option>
              <option value="en" ${UI.getLang() === 'en' ? 'selected' : ''}>English (LTR)</option>
            </select>
          </div>
        </div>
        <div class="set-row">
          <div class="set-label">
            <strong>${lang() ? 'الوضع الليلي' : 'Dark mode'}</strong>
            <span class="muted small">${lang() ? 'نفس المفتاح الموجود في الشريط العلوي — من هنا أو من هناك، الحالة واحدة.' : 'The same switch as the top bar: either one changes the same setting.'}</span>
          </div>
          <div class="set-control">
            <button class="btn btn-ghost" id="set-theme">${document.documentElement.dataset.theme === 'dark' ? (lang() ? 'الوضع النهاري' : 'Light mode') : (lang() ? 'الوضع الليلي' : 'Dark mode')}</button>
          </div>
        </div>
      </div>

      <h3 class="data-h">٤. ${lang() ? 'الحساب وكلمة المرور' : 'Account and password'}</h3>
      <div class="card set-card">
        <div class="set-row">
          <div class="set-label">
            <strong>${lang() ? 'الحساب الحالي' : 'Signed-in account'}</strong>
            <span class="muted small">${lang() ? 'اسم المستخدم الذي سجّلت به الدخول ودوره في النظام.' : 'The username you signed in with and its role.'}</span>
          </div>
          <div class="set-control"><span class="set-static" id="set-account">—</span></div>
        </div>
        <div class="set-row">
          <div class="set-label">
            <strong>${lang() ? 'كلمة المرور' : 'Password'}</strong>
            <span class="muted small">${lang() ? 'تُكتب من إدارة المستخدمين، ولا تعرضها أي شاشة. كلمة مرورك لا تمر عبر هذه الشاشة.' : 'Written from user management; no screen shows a password.'}</span>
          </div>
          <div class="set-control"><a class="btn btn-ghost" href="#users">${lang() ? 'إدارة المستخدمين' : 'User management'}</a></div>
        </div>
      </div>

      <h3 class="data-h danger-h">٥. ${lang() ? 'حذف البيانات نهائيًا' : 'Permanent deletion'}</h3>
      <div class="card set-card danger-zone">
        <div class="set-row">
          <div class="set-label">
            <strong>${lang() ? 'حذف كل البيانات' : 'Delete all data'}</strong>
            <span class="muted small">${lang() ? 'لا يُحذف أي شيء تلقائيًا. هذا الزر يدوي ويتطلب كتابة كلمة التأكيد. نزّل نسخة احتياطية أولًا.' : 'Nothing is deleted automatically. Manual only, and it asks you to type a confirmation word. Download a backup first.'}</span>
          </div>
          <div class="set-control"><button class="btn btn-danger" id="set-wipe">${lang() ? 'حذف كل البيانات' : 'Delete all data'}</button></div>
        </div>
      </div>`;

    /* document numbering sequences (independent tax / non-tax) */
    global.TX.nextDocNumbers().then((n) => {
      const taxIn = host.querySelector('#set-seq-tax');
      const nonIn = host.querySelector('#set-seq-nontax');
      if (taxIn) taxIn.value = n.tax;
      if (nonIn) nonIn.value = n.nontax;
    });
    host.querySelector('#set-save-seq').addEventListener('click', async () => {
    if (!global.PERM.requireWrite()) return;
      const taxIn = host.querySelector('#set-seq-tax');
      const nonIn = host.querySelector('#set-seq-nontax');
      const setSeq = async (key, input, cls) => {
        const v = Number(input.value);
        if (!Number.isFinite(v) || v < 1) return;
        const all = await global.DB.getAll('transactions');
        let max = 0;
        for (const r of all) {
          if ((Number(r.outQty) || 0) <= 0 || (r.settlement || '') !== cls) continue;
          const n2 = parseInt(String(r.permitNo || '').trim(), 10);
          if (Number.isFinite(n2) && n2 > max) max = n2;
        }
        if (v <= max) {
          const ok = await confirmDialog({
            title: lang() ? 'تأكيد الرقم' : 'Confirm number',
            message: lang()
              ? `توجد أذون في تصنيف «${cls === 'ض' ? 'ضريبي' : 'غير ضريبي'}» بأرقام تصل إلى ${max}. الرقم الذي اخترته قد يسبب تكرارًا — سيظل الحفظ يرفض الأرقام المكررة. متابعة؟`
              : `Documents in this classification already reach number ${max}. Saving will still reject duplicates. Continue?`,
            danger: true,
          });
          if (!ok) return;
        }
        await global.DB.setSetting(key, Math.round(v));
      };
      await setSeq('docSeqTax', taxIn, 'ض');
      await setSeq('docSeqNontax', nonIn, 'غ');
      const n = await global.TX.nextDocNumbers();
      taxIn.value = n.tax; nonIn.value = n.nontax;
      toast(lang() ? 'تم حفظ تسلسل الترقيم' : 'numbering saved', 'ok');
    });

    host.querySelector('#set-save-co').addEventListener('click', async () => {
    if (!global.PERM.requireWrite()) return;
      await global.DB.setSetting('companyName', host.querySelector('#set-company').value.trim());
      App.state.settings.companyName = host.querySelector('#set-company').value.trim();
      toast(lang() ? 'تم الحفظ' : 'saved', 'ok');
    });
    host.querySelector('#set-lang').addEventListener('change', async (e) => {
      const nl = e.target.value;
      UI.setLang(nl);
      await global.DB.setSetting('lang', nl);
      App.navigate(App.currentRoute());
    });
    host.querySelector('#set-save-wf').addEventListener('click', async () => {
    if (!global.PERM.requireWrite()) return;
      const v = Number(host.querySelector('#set-wf').value);
      if (!v || v <= 0) { toast(lang() ? 'قيمة غير صالحة' : 'invalid value', 'err'); return; }
      await global.DB.setSetting('weightFactor', v);
      App.state.settings.weightFactor = v;
      toast(lang() ? 'تم تحديث معامل الوزن' : 'saved', 'ok');
    });
    host.querySelector('#set-wipe').addEventListener('click', async () => {
    if (!global.PERM.requireWrite()) return;
      const word = lang() ? 'احذف' : 'DELETE';
      const node = el(`<div>
        <p class="confirm-msg">${lang()
          ? `اكتب "${word}" للتأكيد. سيتم حذف ${fmtNum(App.state.transactions.length)} حركة و ${fmtNum(App.state.products.length)} صنف نهائيًا. نزّل نسخة احتياطية أولًا!`
          : `Type "${word}" to confirm. ${App.state.transactions.length} transactions will be deleted permanently. Download a backup first!`}</p>
        <input id="wipe-word" type="text" placeholder="${word}">
        <div class="confirm-actions">
          <button class="btn btn-danger" id="wipe-yes" disabled>${t('yes')}</button>
          <button class="btn btn-ghost" id="wipe-no">${t('no')}</button>
        </div></div>`);
      openModal(node, { title: lang() ? '⚠️ حذف نهائي' : 'Permanent deletion' });
      const input = node.querySelector('#wipe-word');
      input.addEventListener('input', () => { node.querySelector('#wipe-yes').disabled = input.value.trim() !== word; });
      node.querySelector('#wipe-no').addEventListener('click', closeModal);
      node.querySelector('#wipe-yes').addEventListener('click', async () => {
      if (!global.PERM.requireWrite()) return;
        await global.DB.wipeAll();
        await global.DB.logAudit({ entity: 'database', action: 'delete', entityId: null, before: null, after: null, details: 'wipe all' });
        closeModal();
        toast(lang() ? 'تم حذف جميع البيانات' : 'all data deleted', 'ok');
        await App.refresh();
      });
    });
    /* account label: who is signed in, and which role */
    (async () => {
      const out = host.querySelector('#set-account');
      if (!out) return;
      try {
        let p = null;
        try { p = JSON.parse(global.localStorage.getItem('agrima.cloud.profile') || 'null'); } catch (e) { p = null; }
        const name = (p && (p.username || p.full_name || String(p.email || '').split('@')[0])) || '';
        const role = (p && p.role) || '';
        const roleText = role === 'admin' ? (lang() ? 'مدير النظام' : 'administrator') : role;
        out.textContent = [name, roleText].filter(Boolean).join(' · ') || '—';
      } catch (e) { out.textContent = '—'; }
    })();

    /* dark mode: the same switch as the top bar, not a second copy of the state */
    host.querySelector('#set-theme').addEventListener('click', () => {
      const btn = document.querySelector('.topbar .theme-toggle');
      if (btn) btn.click();
      const nowDark = document.documentElement.dataset.theme === 'dark';
      host.querySelector('#set-theme').textContent = nowDark
        ? (lang() ? 'الوضع النهاري' : 'Light mode')
        : (lang() ? 'الوضع الليلي' : 'Dark mode');
    });
  }

  /* ================= الاستيراد والتصدير ================= */
  function renderImportExport(host) {
    host.innerHTML = `
      <div class="page-head"><h2>${lang() ? 'البيانات' : 'Data'}</h2></div>

      <h3 class="data-h">١. ${lang() ? 'إدخال البيانات' : 'Bring data in'}</h3>
      <div class="grid-2">
        <div class="card">
          <h3>📥 ${lang() ? 'ملف «الرصيد 2025» — الحركات والأصناف' : 'Balance file — movements and products'}</h3>
          <p class="muted small">${lang()
            ? 'يستبدل الحركات والأصناف فقط بمحتوى الملف. الرولات والبكر والأذون والعملاء والمشتريات لا تُمسّ.'
            : 'Replaces movements and products only with what the file holds. Rolls, reels, permits, customers and procurement are untouched.'}</p>
          <div class="btn-row">
            <button class="btn btn-warn" id="ie-bal-replace">♻️ ${lang() ? 'استيراد ملف الرصيد' : 'Import the balance file'}</button>
          </div>
        </div>
        <div class="card">
          <h3>🗂 ${lang() ? 'ملف «اجمالي المخزن 2025» — تفاصيل الرولات والبكر' : 'Warehouse file — roll and reel details'}</h3>
          <p class="muted small">${lang()
            ? 'يقرأ شيت «اجمالي الاكواد»: رقم الرول/البكرة، المقاس، الوزن، الجرام، تاريخ الإنتاج. تفاصيل فقط — لا تُضاف إلى الرصيد.'
            : 'Reads the codes sheet: roll/reel number, size, weight, gram, production date. Details only — never added to the balance.'}</p>
          <div class="btn-row">
            <button class="btn btn-primary" id="ie-wh">🗂 ${lang() ? 'إضافة الرولات الناقصة' : 'Add the missing rolls'}</button>
            <button class="btn btn-warn" id="ie-wh-update">✎ ${lang() ? 'تحديث الرولات من الملف' : 'Update rolls from the file'}</button>
          </div>
          <div id="ie-lastwh" class="muted small"></div>
        </div>
      </div>

      <h3 class="data-h">٢. ${lang() ? 'إخراج البيانات' : 'Take data out'}</h3>
      <div class="card">
        <h3>📊 ${lang() ? 'نسخة إكسل كاملة' : 'A full Excel copy'}</h3>
        <p class="muted small">${lang()
          ? 'ملف واحد بورقة لكل مجموعة: الحركات، الأصناف، الرولات والبكر، أذون الصرف، العملاء، الموردون، المشتريات، الاستلام، المرتجعات، سجل العمليات — وأول ورقة تشرح محتوى الملف وتاريخه. للقراءة والحفظ، وليست صيغة استعادة.'
          : 'One workbook with a sheet per dataset — movements, products, rolls and reels, permits, customers, suppliers, purchases, receives, returns and the activity log — with a first sheet explaining what is inside and when it was taken. For reading and keeping; it is not the restore format.'}</p>
        <div class="btn-row">
          <button class="btn btn-primary" id="ie-exp-all">📊 ${lang() ? 'تنزيل نسخة إكسل كاملة' : 'Download the full Excel copy'}</button>
        </div>
      </div>

      <h3 class="data-h">٣. ${lang() ? 'النسخ الاحتياطي والاستعادة' : 'Backup and restore'}</h3>
      <div class="grid-2">
        <div class="card">
          <h3>💾 ${lang() ? 'نسخة كاملة (JSON)' : 'Full backup (JSON)'}</h3>
          <p class="muted small">${lang()
            ? 'تحتوي كل شيء: الحركات والأصناف والرولات والبكر والأذون والعملاء والمشتريات والإعدادات.'
            : 'Contains everything: movements, products, rolls, reels, permits, customers, procurement and settings.'}</p>
          <div class="btn-row">
            <button class="btn btn-primary" id="ie-dl">💾 ${lang() ? 'تنزيل نسخة احتياطية' : 'Download a backup'}</button>
          </div>
        </div>
        <div class="card">
          <h3>♻️ ${lang() ? 'استعادة من نسخة احتياطية' : 'Restore from a backup'}</h3>
          <p class="muted small">${lang()
            ? 'تستبدل كل البيانات الحالية بمحتوى النسخة. ليست استيراد الرصيد أعلاه: ذاك يمسّ الحركات والأصناف فقط.'
            : 'Replaces all current data with the contents of the backup. It is not the balance import above: that one touches movements and products only.'}</p>
          <div class="btn-row">
            <button class="btn btn-warn" id="ie-restore">♻️ ${lang() ? 'استعادة من ملف' : 'Restore from a file'}</button>
            <input type="file" id="ie-file" accept=".json" hidden>
          </div>
        </div>
      </div>

      <h3 class="data-h">٤. ${lang() ? 'المزامنة' : 'Sync'}</h3>
      <div class="card" id="ie-sync-card">
        <div class="sync-head"><strong id="ie-sync-pct">—</strong><span class="muted small" id="ie-sync-state">${lang() ? 'جارٍ العدّ…' : 'counting…'}</span></div>
        <div class="sync-bar"><span id="ie-sync-fill" style="width:0%"></span></div>
        <div class="muted small" id="ie-sync-counts"></div>
      </div>

      <p class="muted small data-links">${lang() ? 'سجل العمليات في شاشته: ' : 'The activity log has its own screen: '}<a href="#audit">${lang() ? 'سجل العمليات' : 'Activity log'}</a> · ${lang() ? 'حذف البيانات نهائيًا من ' : 'Permanent deletion lives in '}<a href="#settings">${lang() ? 'الإعدادات' : 'Settings'}</a>.</p>`;
    host.querySelector('#ie-dl').addEventListener('click', downloadBackup);
    host.querySelector('#ie-restore').addEventListener('click', () => host.querySelector('#ie-file').click());
    host.querySelector('#ie-file').addEventListener('change', (e) => {
      if (!global.PERM.requireWrite()) return;
      if (e.target.files[0]) restoreBackup(e.target.files[0]);
    });

    /* شريط المزامنة: نسبة الصفوف التي وصلت الخادم فعلًا، لا نسبة الطلبات */
    let syncTimer = null;
    async function paintSync() {
      if (!host.querySelector('#ie-sync-pct')) { if (syncTimer) { clearInterval(syncTimer); syncTimer = null; } return; }
      if (!global.CLOUD || !global.CLOUD.syncProgress) return;
      let p = null;
      try { p = await global.CLOUD.syncProgress(); } catch (e) { return; }
      if (!p || !host.querySelector('#ie-sync-pct')) return;
      const pct = host.querySelector('#ie-sync-pct');
      const ARNAME = { rolls: 'الرولات', reels: 'البكر', transactions: 'الحركات', products: 'الأصناف' };
      const note = (p.excluded && p.excluded.length)
        ? (lang() ? ' · غير محسوب: ' + p.excluded.map((x) => (ARNAME[x] || x)).join('، ')
                  : ' · not counted: ' + p.excluded.join(', '))
        : '';
      /* جداول لا يملك هذا الحساب حقّ قراءتها: لا ينطبق عليه، وليست عجزًا في العدّ */
      const naNote = (p.na && p.na.length)
        ? (lang() ? ' · لا ينطبق على هذا الحساب: ' + p.na.map((x) => (ARNAME[x] || x)).join('، ')
                  : ' · not applicable to this account: ' + p.na.join(', '))
        : '';
      const fill = host.querySelector('#ie-sync-fill');
      const st = host.querySelector('#ie-sync-state');
      const cnt = host.querySelector('#ie-sync-counts');
      const bar = fill.parentNode;
      const total = (p.server || 0) + (p.queued || 0);
      if (p.queued > 0) {
        /* صفوف في الانتظار: الشريط يعرض نسبة ما وصل فعلاً */
        const done = total > 0 ? Math.round(((p.server || 0) / total) * 100) : 0;
        bar.style.display = '';
        fill.style.width = done + '%';
        pct.textContent = done + '%';
        st.textContent = lang() ? 'جارٍ الرفع…' : 'uploading…';
        cnt.textContent = (lang()
          ? `في الانتظار: ${fmtNum(p.queued)} · وصل إلى الخادم: ${fmtNum(p.server)}`
          : `Queued: ${fmtNum(p.queued)} · Reached the server: ${fmtNum(p.server)}`) + note;
      } else if (p.syncing) {
        /* أثناء السحب أو إعادة البناء: لا نقول «تم» قبل أن ينتهي فعلًا */
        bar.style.display = 'none';
        pct.textContent = '…';
        st.textContent = lang() ? 'جارٍ التحقق من الخادم…' : 'checking the server…';
        cnt.textContent = (lang() ? `وصل إلى الخادم: ${fmtNum(p.server)}` : `Reached the server: ${fmtNum(p.server)}`) + note;
      } else {
        /* خامل: لا شريط متجمّد عند 100% — وقت آخر مزامنة بدلاً منه */
        bar.style.display = 'none';
        const complete = !p.excluded || p.excluded.length === 0;
        /* «تم» و«كل الصفوف» لا تُقال إلا إذا عُدّت كل الجداول فعلًا */
        pct.textContent = complete ? (lang() ? 'تم' : 'Done') : (lang() ? 'جزئي' : 'Partial');
        st.textContent = p.lastSync
          ? (lang() ? 'آخر مزامنة: ' + new Date(p.lastSync).toLocaleString('ar-EG') : 'Last sync: ' + new Date(p.lastSync).toLocaleString())
          : (lang() ? 'لا شيء في الانتظار' : 'Nothing waiting');
        cnt.textContent = (complete
          ? (lang() ? `كل الصفوف على الخادم: ${fmtNum(p.server)}` : `All rows are on the server: ${fmtNum(p.server)}`)
          : (lang()
              ? `الصفوف المحسوبة: ${fmtNum(p.server)} — تعذّر عدّ: ${p.excluded.map((x) => (ARNAME[x] || x)).join('، ')}`
              : `Counted rows: ${fmtNum(p.server)} — could not count: ${p.excluded.join(', ')}`)) + naNote;
      }
    }
    paintSync();
    syncTimer = setInterval(paintSync, 4000);

    global.DB.getSetting('lastWarehouseImport', null).then((li) => {
      const box = host.querySelector('#ie-lastwh');
      if (li && box) {
        box.textContent = lang()
          ? `آخر استيراد تفاصيل: ${new Date(li.at).toLocaleString('ar-EG')} — ${li.fileName} — رولات: ${li.rolls} — بكر: ${li.reels}`
          : `Last details import: ${li.at} — ${li.fileName}`;
      }
    });
    host.querySelector('#ie-bal-replace').addEventListener('click', () => { if (global.PERM.requireWrite()) openImportDialog(); });
    host.querySelector('#ie-wh').addEventListener('click', () => { if (global.PERM.requireWrite()) openWarehouseDialog(); });
    host.querySelector('#ie-wh-update').addEventListener('click', () => { if (global.PERM.requireWrite()) openRollUpdateDialog(); });
    host.querySelector('#ie-exp-all').addEventListener('click', async () => {
      const btn = host.querySelector('#ie-exp-all');
      if (btn) btn.disabled = true;
      try {
        const res = await global.EXCEL.exportFullWorkbook();
        toast(lang()
          ? `تم تنزيل نسخة إكسل: ${fmtNum(res.sheets.length)} ورقة`
          : `Excel copy downloaded: ${res.sheets.length} sheets`, 'ok', 6000);
      } catch (e) {
        toast(lang() ? `فشل التصدير: ${e.message}` : `Export failed: ${e.message}`, 'err');
      } finally {
        if (btn) btn.disabled = false;
      }
    });
    function ar_() { return lang(); }
  }

  /* ---------- استيراد ملف اجمالي المخزن (تفاصيل الرولات والبكر) ---------- */
  /* تحديث الرولات من الملف: يقارن بالكود ويعرض ما سيختلف قبل أن يكتب. */
  function openRollUpdateDialog() {
    const node = el(`<div class="import-dialog">
      <p class="muted">${lang()
        ? 'ارفع ملف «اجمالي المخزن 2025.xlsx» لتصحيح رولات موجودة. تُقارن كل رول بكوّدها: المقاس والوزن والجرام والصنف والتاريخ. لا يُكتب شيء قبل أن ترى القائمة.'
        : 'Upload the register to correct rolls that already exist. Each roll is matched by its code and compared on size, weight, gram, quality and date. Nothing is written until you have seen the list.'}</p>
      <div class="import-zone" id="ru-zone">
        <input type="file" id="ru-file" accept=".xlsx,.xls" hidden>
        <div class="drop-hint">📁 ${lang() ? 'اختر الملف أو اسحبه هنا' : 'Choose the file or drop it here'}</div>
        <div class="file-name" id="ru-name"></div>
      </div>
      <div id="ru-preview"></div>
      <div class="form-error" id="ru-error"></div>
      <div class="confirm-actions">
        <button class="btn btn-warn" id="ru-commit" disabled>${lang() ? 'تطبيق التحديثات' : 'Apply the updates'}</button>
        <button class="btn btn-ghost" id="ru-cancel">${t('cancel')}</button>
      </div></div>`);
    openModal(node, { title: lang() ? 'تحديث الرولات من الملف' : 'Update rolls from the file', wide: true });
    const zone = node.querySelector('#ru-zone');
    const fileIn = node.querySelector('#ru-file');
    const commitBtn = node.querySelector('#ru-commit');
    let diff = null;
    zone.addEventListener('click', () => fileIn.click());
    node.querySelector('#ru-cancel').addEventListener('click', closeModal);
    fileIn.addEventListener('change', () => { if (fileIn.files[0]) handle(fileIn.files[0]); });
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drag'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('drag'));
    zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('drag'); if (e.dataTransfer.files[0]) handle(e.dataTransfer.files[0]); });

    async function handle(file) {
      const errBox = node.querySelector('#ru-error');
      errBox.textContent = '';
      node.querySelector('#ru-name').textContent = file.name;
      try {
        const buf = await file.arrayBuffer();
        const wb = global.XLSX.read(buf);
        const parsed = global.EXCEL.parseWarehouseWorkbook(wb);
        const [rolls, reels] = await Promise.all([global.DB.getAll('rolls'), global.DB.getAll('reels')]);
        diff = global.EXCEL.diffRolls(parsed.rolls, rolls, reels);
        const fld = (f) => ({ size: lang() ? 'المقاس' : 'size', weight: lang() ? 'الوزن' : 'weight', gram: lang() ? 'الجرام' : 'gram', quality: lang() ? 'الصنف' : 'quality', date: lang() ? 'التاريخ' : 'date' }[f] || f);
        const rows = diff.changes.slice(0, 20).map((c) =>
          `<tr><td>${esc(c.code)}</td><td>${esc(fld(c.field))}</td><td class="num">${esc(c.oldValue)}</td><td class="num">${esc(c.newValue)}</td></tr>`).join('');
        node.querySelector('#ru-preview').innerHTML = `
          <div class="import-stats">
            <div class="imp-grid">
              <div class="stat-mini"><span>${lang() ? 'حقول ستتغير' : 'Fields to change'}</span><strong>${fmtNum(diff.changes.length)}</strong></div>
              <div class="stat-mini ok"><span>${lang() ? 'رولات مطابقة' : 'Rolls already correct'}</span><strong>${fmtNum(diff.sameRolls)}</strong></div>
              <div class="stat-mini ok"><span>${lang() ? 'بكر مطابقة' : 'Reels already correct'}</span><strong>${fmtNum(diff.sameReels)}</strong></div>
              <div class="stat-mini warn"><span>${lang() ? 'رولات غير موجودة (تُضاف من زر الإضافة)' : 'Not in the account (use the add button)'}</span><strong>${fmtNum(diff.newRolls)}</strong></div>
              <div class="stat-mini warn"><span>${lang() ? 'بكر غير موجودة' : 'Reels not in the account'}</span><strong>${fmtNum(diff.newReels)}</strong></div>
            </div>
          </div>
          ${diff.changes.length ? `<table class="data-table imp-recon">
            <thead><tr><th>${lang() ? 'الكود' : 'Code'}</th><th>${lang() ? 'الحقل' : 'Field'}</th><th class="num">${lang() ? 'الحالي' : 'Now'}</th><th class="num">${lang() ? 'الجديد' : 'New'}</th></tr></thead>
            <tbody>${rows}</tbody></table>
            ${diff.changes.length > 20 ? `<p class="muted small">${lang() ? `وأول ${fmtNum(20)} فقط معروضة من ${fmtNum(diff.changes.length)}.` : `Showing the first 20 of ${fmtNum(diff.changes.length)}.`}</p>` : ''}`
          : `<p class="muted small">${lang() ? 'لا فرق: كل ما في الملف مطابق لما في الحساب.' : 'No differences: everything in the file matches the account.'}</p>`}`;
        commitBtn.disabled = !diff.changes.length;
      } catch (e) {
        console.error(e);
        errBox.textContent = (lang() ? 'فشل قراءة الملف: ' : 'Failed to read: ') + e.message;
      }
    }

    commitBtn.addEventListener('click', async () => {
      if (!diff || !diff.changes.length) return;
      commitBtn.disabled = true;
      commitBtn.textContent = lang() ? 'جارٍ التطبيق…' : 'Applying…';
      try {
        const res = await global.TX.applyRollDiffs(diff.changes);
        await global.DB.logAudit({ entity: 'database', action: 'rolls-update', entityId: null, before: null, after: null,
          details: `fields=${diff.changes.length}, rows=${res.updated}` });
        closeModal();
        toast(lang() ? `تم تحديث ${fmtNum(res.updated)} صفًا` : `Updated ${fmtNum(res.updated)} rows`, 'ok', 6000);
        await App.refresh();
      } catch (e) {
        commitBtn.disabled = false;
        commitBtn.textContent = lang() ? 'تطبيق التحديثات' : 'Apply the updates';
        node.querySelector('#ru-error').textContent = (lang() ? 'فشل التطبيق: ' : 'Apply failed: ') + e.message;
      }
    });
  }

  function openWarehouseDialog() {
    const node = el(`<div class="import-dialog">
      <p class="muted">${lang()
        ? 'ارفع ملف «اجمالي المخزن 2025.xlsx». ستُعرض معاينة (عدد الرولات والبكر وأعلى رقم رول) قبل الحفظ. التفاصيل لا تدخل الرصيد إطلاقًا.'
        : 'Upload the warehouse details file. A preview is shown before saving. Details never touch the balance.'}</p>
      <div class="import-zone" id="wh-zone">
        <input type="file" id="wh-file" accept=".xlsx,.xls" hidden>
        <div class="drop-hint">📁 ${lang() ? 'اختر الملف أو اسحبه هنا' : 'Choose or drop the file'}</div>
        <div class="file-name" id="wh-name"></div>
      </div>
      <div id="wh-preview"></div>
      <div class="form-error" id="wh-error" role="alert"></div>
      <div class="confirm-actions">
        <button class="btn btn-primary" id="wh-commit" disabled>${lang() ? 'حفظ التفاصيل' : 'Save details'}</button>
        <button class="btn btn-ghost" id="wh-cancel">${t('cancel')}</button>
      </div></div>`);
    openModal(node, { title: lang() ? 'استيراد تفاصيل الرولات والبكر' : 'Import rolls & reels details', wide: true });

    const zone = node.querySelector('#wh-zone');
    const fileIn = node.querySelector('#wh-file');
    const commitBtn = node.querySelector('#wh-commit');
    const errBox = node.querySelector('#wh-error');
    let parsed = null, fingerprint = null;

    zone.addEventListener('click', () => fileIn.click());
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drag'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('drag'));
    zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('drag'); if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]); });
    fileIn.addEventListener('change', () => { if (fileIn.files[0]) handleFile(fileIn.files[0]); });
    node.querySelector('#wh-cancel').addEventListener('click', closeModal);

    async function handleFile(file) {
      errBox.textContent = '';
      node.querySelector('#wh-name').textContent = file.name;
      try {
        const buf = await file.arrayBuffer();
        fingerprint = await global.EXCEL.fileFingerprint(buf);
        const already = await global.EXCEL.checkFileImported(fingerprint);
        if (already) {
          errBox.textContent = lang()
            ? `⛔ هذا الملف نفسه تم استيراده سابقًا (${new Date(already.at).toLocaleString('ar-EG')}). لا حاجة لإعادة الاستيراد — التفاصيل موجودة في «إدارة الرولات والبكر».`
            : 'This exact file was already imported.';
          commitBtn.disabled = true;
          return;
        }
        const wb = global.XLSX.read(buf);
        parsed = global.EXCEL.parseWarehouseWorkbook(wb);
        const s = parsed.stats;
        node.querySelector('#wh-preview').innerHTML = `
          <div class="import-stats">
            <div class="imp-line"><strong>${lang() ? 'الشيتات' : 'Sheets'}:</strong> ${s.sheets.map(esc).join(' · ')}</div>
            <div class="imp-grid">
              <div class="stat-mini"><span>${lang() ? 'رولات في الملف' : 'Rolls in file'}</span><strong>${fmtNum(parsed.rolls.length)}</strong></div>
              <div class="stat-mini"><span>${lang() ? 'بكر في الملف' : 'Reels in file'}</span><strong>${fmtNum(s.reels)}</strong></div>
              <div class="stat-mini"><span>${lang() ? 'أعلى رقم رول' : 'Max roll no.'}</span><strong>${s.maxRollNo == null ? '—' : fmtNum(s.maxRollNo)}</strong></div>
              <div class="stat-mini"><span>${lang() ? 'إجمالي الوزن (كجم)' : 'Total weight (kg)'}</span><strong>${fmtNum(s.totalWeightKg, 0)}</strong></div>
              <div class="stat-mini warn"><span>${lang() ? 'بكر بلا صنف' : 'Reels without type'}</span><strong>${fmtNum(s.emptyTypeRows)}</strong></div>
              <div class="stat-mini"><span>${lang() ? 'الفترة' : 'Date range'}</span><strong>${s.minDate || '—'} → ${s.maxDate || '—'}</strong></div>
            </div>
            <div class="imp-warnings">
              <div>ℹ️ ${lang() ? 'ستُحفظ كل البكر بحالة «غير محددة» — سجل تفاصيل فقط لا يدخل الرصيد، ولن يُضاعف المخزون.' : 'All reels saved as «undefined» — details only.'}</div>
              ${s.badCodes ? `<div>⚠ ${lang() ? 'أكواد غير مفهومة تم تخطيها' : 'skipped codes'}: ${fmtNum(s.badCodes)}</div>` : ''}
            </div>
          </div>`;
        commitBtn.disabled = false;
      } catch (e) {
        console.error(e);
        errBox.textContent = lang() ? `فشل قراءة الملف: ${e.message}` : `Failed to read: ${e.message}`;
      }
    }

    commitBtn.addEventListener('click', async () => {
      if (!parsed) return;
      commitBtn.disabled = true;
      commitBtn.textContent = lang() ? 'جاري الحفظ…' : 'Saving…';
      try {
        const res = await global.TX.importRolls(parsed.rolls, parsed.stats.sheets.join(' / '));
        await global.EXCEL.logFileImport(fingerprint, node.querySelector('#wh-name').textContent, 'warehouse', {
          rolls: res.rolls, reels: res.reels, skipped: res.skipped,
        });
        await global.DB.setSetting('lastWarehouseImport', {
          at: new Date().toISOString(),
          fileName: node.querySelector('#wh-name').textContent,
          rolls: res.rolls, reels: res.reels,
        });
        await global.DB.logAudit({
          entity: 'database', action: 'import-warehouse', entityId: null, before: null, after: null,
          details: `استيراد التفاصيل: رولات ${res.rolls}، بكر ${res.reels}، متخطى ${res.skipped}`,
        });
        closeModal();
        toast(lang()
          ? `تم استيراد التفاصيل: ${fmtNum(res.rolls)} رول و ${fmtNum(res.reels)} بكرة بحالة «غير محددة» — الرصيد لم يتغير${res.skipped ? ` (تم تخطي ${fmtNum(res.skipped)} رول موجود مسبقًا)` : ''}`
          : `Imported ${res.rolls} rolls / ${res.reels} reels as details`, 'ok', 6000);
        await App.refresh();
      } catch (e) {
        console.error(e);
        errBox.innerHTML = (e && e.errors ? e.errors : [String(e.message || e)]).map((x) => `• ${esc(x)}`).join('<br>');
        commitBtn.disabled = false;
      }
    });
  }

  if (global.App && global.App.registerView) {
    global.App.registerView('data', renderImportExport);
    global.App.registerView('import', renderBackup);
    global.App.registerView('backup', renderBackup);
    global.App.registerView('settings', renderSettings);
  }
})(typeof window !== 'undefined' ? window : globalThis);
/* Node export for automated tests */
if (typeof module !== 'undefined' && module.exports) module.exports = global.BACKUP;
