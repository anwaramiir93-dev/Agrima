/* =========================================================================
   backup.js — النسخ الاحتياطي والاستعادة + استيراد الإكسل + الإعدادات
   ========================================================================= */
(function (global) {
  'use strict';
  const { t, el, esc, fmtNum, toast, confirmDialog, openModal, closeModal } = global.UI;
  const App = global.App;
  const lang = () => global.UI.getLang() === 'ar';

  /* ================= Excel import dialog with preview ================= */

  function openImportDialog(replaceMode) {
    const node = el(`<div class="import-dialog">
      <p class="muted">${lang()
        ? 'ارفع ملف الإكسل (نفس بنية ملف "الرصيد 2025.xlsx"). سيتم كشف التكرارات تلقائيًا وعرض معاينة قبل الحفظ.'
        : 'Upload the Excel file (same structure as the original). Duplicates are detected and a preview is shown before saving.'}</p>
      <div class="import-zone" id="imp-zone">
        <input type="file" id="imp-file" accept=".xlsx,.xls" hidden>
        <div class="drop-hint">📁 ${lang() ? 'اختر ملف الإكسل أو اسحبه هنا' : 'Choose the Excel file or drop it here'}</div>
        <div class="file-name" id="imp-name"></div>
      </div>
      <div id="imp-preview"></div>
      <div class="form-error" id="imp-error"></div>
      <div class="confirm-actions">
        <button class="btn btn-primary" id="imp-commit" disabled>${replaceMode ? (lang() ? 'استبدال بيانات الرصيد' : 'Replace balance data') : (lang() ? 'حفظ السجلات الجديدة' : 'Save new records')}</button>
        <button class="btn btn-ghost" id="imp-cancel">${t('cancel')}</button>
      </div></div>`);
    openModal(node, {
      title: replaceMode ? (lang() ? 'استيراد مع استبدال بيانات الرصيد' : 'Import (replace balance data)') : (lang() ? 'استيراد ملف الإكسل' : 'Import Excel file'),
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
        const already = await global.EXCEL.checkFileImported(fingerprint);
        if (already && !replaceMode) {
          errBox.textContent = lang()
            ? `⛔ هذا الملف نفسه تم استيراده سابقًا (${new Date(already.at).toLocaleString('ar-EG')}): ${already.fileName}. الاستيراد المتكرر يمنع مضاعفة الرصيد — لتحديث الحركات استخدم الملف المحدّث (بصمته مختلفة) وسيُضاف الجديد فقط.`
            : 'This exact file was already imported. Re-importing the same file is blocked to prevent stock duplication.';
          commitBtn.disabled = true;
          return;
        }
        /* NOTE: read WITHOUT cellDates → date cells arrive as Excel serial
           numbers, which excelDateToStr converts deterministically in UTC
           (no timezone drift). */
        const wb = global.XLSX.read(buf);
        parsed = global.EXCEL.parseWorkbook(wb);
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
      box.innerHTML = `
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
      if (!replaceMode) {
        if (fingerprint) {
          let prev = null;
          try { prev = await global.EXCEL.checkFileImported(fingerprint); } catch (e) { prev = null; }
          if (prev) {
            toast(lang()
              ? `هذا الملف نفسه استُورد من قبل (${String(prev.at || '').slice(0, 16).replace('T', ' ')}). استخدم «استيراد مع الاستبدال» إن أردت إعادة تطبيقه.`
              : `This exact file was already imported (${String(prev.at || '').slice(0, 16).replace('T', ' ')}). Use Import and replace to apply it again.`, 'err', 9000);
            return;
          }
        }
        if (global.CLOUD && global.CLOUD.checkCountsNow) {
          commitBtn.disabled = true;
          let bad = null;
          try { bad = await global.CLOUD.checkCountsNow(); } catch (e) { bad = null; }
          commitBtn.disabled = false;
          const keys = bad ? Object.keys(bad) : [];
          if (keys.length) {
            const detail = keys.map((k) => `${k} ${fmtNum(bad[k].local)}/${fmtNum(bad[k].server)}`).join('، ');
            toast(lang()
              ? `الجهاز لا يطابق الخادم (${detail}). استخدم «استيراد مع الاستبدال»، أو أفرغ بيانات الجهاز ثم أعد المزامنة قبل الاستيراد.`
              : `This device does not match the server (${detail}). Use Import and replace, or clear this device and sync before importing.`, 'err', 12000);
            return;
          }
        }
      }
      if (replaceMode) {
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
        const res = await global.EXCEL.commitImport(parsed, existing.tx, existing.prod, replaceMode);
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

  /* ================= Backup & Restore view ================= */
  function renderBackup(host) {
    host.innerHTML = `
      <div class="page-head"><h2>${esc(t('backup'))}</h2></div>
      <div class="grid-2">
        <div class="card">
          <h3>📥 ${lang() ? 'استيراد ملف الإكسل' : 'Import Excel file'}</h3>
          <p class="muted">${lang() ? 'استيراد الملف الأصلي أو ملفات محدثة — مع كشف التكرارات ومعاينة قبل الحفظ. لا يتم حذف أي سجل تاريخي.' : 'Import the original or updated files — duplicates are detected, preview before saving. Historical records are never deleted.'}</p>
          <div class="btn-row">
            <button class="btn btn-primary" id="bk-import">📥 ${lang() ? 'استيراد وإضافة' : 'Import & merge'}</button>
            <button class="btn btn-warn" id="bk-import-replace">♻️ ${lang() ? 'استيراد مع الاستبدال' : 'Import & replace'}</button>
          </div>
          <div id="bk-lastimport" class="muted small"></div>
        </div>
        <div class="card">
          <h3>📤 ${lang() ? 'تصدير الإكسل' : 'Excel export'}</h3>
          <p class="muted">${lang() ? 'تصدير رصيد المخزن أو سجل الحركات كاملًا بصيغة إكسل.' : 'Export inventory balances or the full transaction log.'}</p>
          <div class="btn-row">
            <button class="btn btn-primary" id="bk-exp-inv">📊 ${lang() ? 'تصدير الأرصدة' : 'Export balances'}</button>
            <button class="btn btn-primary" id="bk-exp-tx">🧾 ${lang() ? 'تصدير الحركات' : 'Export transactions'}</button>
          </div>
        </div>
        <div class="card">
          <h3>💾 ${lang() ? 'نسخة احتياطية كاملة (JSON)' : 'Full JSON backup'}</h3>
          <p class="muted">${lang() ? `تشمل: الرصيد الافتتاحي، الحركات، الرولات، البكر وحالاتها، أذون الصرف والتسلسلين، العملاء، الأصناف، الإعدادات، الموردين وفواتير الشراء وروابط الاستلام والمرتجعات (${fmtNum(App.state.transactions.length)} حركة — ${(App.state.permits || []).length} إذن).` : `Full backup of every store.`}</p>
          <div class="btn-row">
            <button class="btn btn-primary" id="bk-dl">💾 ${lang() ? 'تنزيل نسخة احتياطية' : 'Download backup'}</button>
            <button class="btn btn-warn" id="bk-restore">♻️ ${lang() ? 'استعادة من ملف' : 'Restore from file'}</button>
            <input type="file" id="bk-file" accept=".json" hidden>
          </div>
        </div>
        <div class="card">
          <h3>🗂 ${lang() ? 'سجل التدقيق' : 'Audit log'}</h3>
          <p class="muted">${lang() ? 'آخر العمليات المسجلة (إضافة/تعديل/حذف/استيراد).' : 'Latest recorded operations.'}</p>
          <div id="bk-audit" class="audit-list small"></div>
        </div>
      </div>`;

    host.querySelector('#bk-import').addEventListener('click', () => openImportDialog(false));
    host.querySelector('#bk-import-replace').addEventListener('click', () => openImportDialog(true));
    host.querySelector('#bk-exp-inv').addEventListener('click', () => {
      global.EXCEL.exportInventoryBuckets([...App.state.balancesW.values()], App.state.settings.weightFactor);
      toast(lang() ? 'تم التنزيل' : 'downloaded', 'ok');
    });
    host.querySelector('#bk-exp-tx').addEventListener('click', () => {
      global.EXCEL.exportTransactions(App.state.transactions);
      toast(lang() ? 'تم التنزيل' : 'downloaded', 'ok');
    });
    host.querySelector('#bk-dl').addEventListener('click', downloadBackup);
    host.querySelector('#bk-restore').addEventListener('click', () => host.querySelector('#bk-file').click());
    host.querySelector('#bk-file').addEventListener('change', (e) => { if (e.target.files[0]) restoreBackup(e.target.files[0]); });

    /* last import info */
    global.DB.getSetting('lastImport', null).then((li) => {
      const box = host.querySelector('#bk-lastimport');
      if (li) box.textContent = lang()
        ? `آخر استيراد: ${new Date(li.at).toLocaleString('ar-EG')} — جديد: ${li.newTx} — تكرار تم تخطيه: ${li.dupTx + li.inFileDup} — أصناف جديدة: ${li.newProd}`
        : `Last import: ${li.at} — new: ${li.newTx} — duplicates skipped: ${li.dupTx + li.inFileDup}`;
    });

    /* audit log */
    global.DB.getAudit(12).then((rows) => {
      const box = host.querySelector('#bk-audit');
      box.innerHTML = rows.length ? rows.map((r) => {
        const act = { add: '➕', edit: '✎', delete: '🗑', import: '📥', 'import-replace': '♻️', restore: '♻️', backup: '💾' }[r.action] || '•';
        const entity = { transaction: lang() ? 'حركة' : 'tx', movement: lang() ? 'حركة مجمعة' : 'movement', product: lang() ? 'صنف' : 'product', database: lang() ? 'قاعدة البيانات' : 'database' }[r.entity] || r.entity;
        return `<div class="audit-row">${act} ${esc(entity)} — ${esc(r.action)} — ${new Date(r.at).toLocaleString('ar-EG')} ${r.details ? `<span class="muted">${esc(r.details)}</span>` : ''}</div>`;
      }).join('') : `<div class="muted">${lang() ? 'لا توجد عمليات بعد' : 'no operations yet'}</div>`;
    });

    /* ---------- JSON backup / restore ----------
       v9 (schema 4): uses the shared module helpers BACKUP.buildBackupPayload
       and BACKUP.validateBackupSchema — every store (old + procurement) is
       included, the schema is validated BEFORE anything is replaced, an
       automatic backup of current data is downloaded first, old backups
       (schema 1/2/3 without the new stores) restore fine, and unknown keys
       are reported — never silently discarded. */
    function restoreReservationData(resv) {
      if (!resv || typeof resv !== 'object') return;
      for (const k of RESV_LS_KEYS) {
        if (resv[k] === undefined) continue;
        try { global.localStorage.setItem(k, JSON.stringify(resv[k])); } catch (e2) { /* تجاهل بأمان */ }
      }
    }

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
  }

  /* ================= Settings view ================= */
  function renderSettings(host) {
    host.innerHTML = `
      <div class="page-head"><h2>${esc(t('settings'))}</h2></div>
      <div class="grid-2">
        <div class="card">
          <h3>🏢 ${lang() ? 'بيانات الشركة (تظهر في التقارير)' : 'Company name (used in reports)'}</h3>
          <label class="field"><span>${lang() ? 'اسم الشركة' : 'Company name'}</span>
            <input id="set-company" type="text" value="${esc(App.state.settings.companyName)}" placeholder="${lang() ? 'افتراضي: اجريماسترز للاستثمار والتنمية الزراعية' : 'Default: اجريماسترز للاستثمار والتنمية الزراعية'}"></label>
          <p class="muted small">${lang() ? 'إن تُرك فارغًا تُستخدم الهوية الرسمية «اجريماسترز للاستثمار والتنمية الزراعية» في رؤوس كل التقارير المطبوعة.' : 'When empty, the official name اجريماسترز للاستثمار والتنمية الزراعية is used in printed report headers.'}</p>
          <button class="btn btn-primary" id="set-save-co">${t('save')}</button>
        </div>
        <div class="card">
          <h3>🌐 ${lang() ? 'اللغة' : 'Language'}</h3>
          <label class="field"><span>${lang() ? 'لغة الواجهة' : 'UI language'}</span>
            <select id="set-lang">
              <option value="ar" ${UI.getLang() === 'ar' ? 'selected' : ''}>العربية (RTL)</option>
              <option value="en" ${UI.getLang() === 'en' ? 'selected' : ''}>English (LTR)</option>
            </select></label>
          <p class="muted small">${lang() ? 'الأرقام تُعرض بالأرقام الغربية لضمان دقة القيود.' : 'Numbers use western digits for accuracy.'}</p>
        </div>
        <div class="card">
          <h3>⚖️ ${lang() ? 'معامل الوزن' : 'Weight factor'}</h3>
          <p class="muted small">${lang() ? 'الوزن = المقاس × الرصيد × المعامل. القيمة الأصلية من ملف الإكسل هي 7.5 — لا تغيّرها إلا إذا تغيّرت طريقة الحساب.' : 'Weight = size × balance × factor. Original Excel value: 7.5.'}</p>
          <label class="field"><span>${lang() ? 'المعامل' : 'Factor'}</span>
            <input id="set-wf" type="number" step="0.1" min="0" value="${App.state.settings.weightFactor}"></label>
          <button class="btn btn-primary" id="set-save-wf">${t('save')}</button>
        </div>
        <div class="card">
          <h3>🔢 ${lang() ? 'ترقيم أذون الصرف' : 'Issue document numbering'}</h3>
          <p class="muted small">${lang()
            ? 'تسلسلان مستقلان تمامًا: الرقم المقترح لكل تصنيف = القيمة المحفوظة هنا (تُبدأ تلقائيًا من أكبر رقم تاريخي + 1). تغييرها لا يعدّل أي إذن محفوظ، والتكرار داخل نفس التصنيف يُرفض عند الحفظ.'
            : 'Two fully independent sequences: the suggested number per classification = the stored value (initialized from the largest historical number + 1). Changing it never modifies saved documents; duplicates within one classification are rejected on save.'}</p>
          <div class="form-grid">
            <label class="field"><span>${lang() ? 'الرقم القادم — ضريبي' : 'Next number — tax'}</span>
              <input id="set-seq-tax" type="number" min="1" step="1"></label>
            <label class="field"><span>${lang() ? 'الرقم القادم — غير ضريبي' : 'Next number — non-tax'}</span>
              <input id="set-seq-nontax" type="number" min="1" step="1"></label>
          </div>
          <button class="btn btn-primary" id="set-save-seq">${t('save')}</button>
        </div>
        <div class="card danger-zone">
          <h3>⚠️ ${lang() ? 'منطقة الخطر' : 'Danger zone'}</h3>
          <p class="muted small">${lang() ? 'حذف كل البيانات نهائيًا. لا يتم أبدًا حذف البيانات تلقائيًا — هذا الزر يدوي فقط ويتطلب كتابة كلمة التأكيد.' : 'Delete all data permanently. Requires typing a confirmation word.'}</p>
          <button class="btn btn-danger" id="set-wipe">🗑 ${lang() ? 'حذف كل البيانات' : 'Delete all data'}</button>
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
      const v = Number(host.querySelector('#set-wf').value);
      if (!v || v <= 0) { toast(lang() ? 'قيمة غير صالحة' : 'invalid value', 'err'); return; }
      await global.DB.setSetting('weightFactor', v);
      App.state.settings.weightFactor = v;
      toast(lang() ? 'تم تحديث معامل الوزن' : 'saved', 'ok');
    });
    host.querySelector('#set-wipe').addEventListener('click', async () => {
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
        await global.DB.wipeAll();
        await global.DB.logAudit({ entity: 'database', action: 'delete', entityId: null, before: null, after: null, details: 'wipe all' });
        closeModal();
        toast(lang() ? 'تم حذف جميع البيانات' : 'all data deleted', 'ok');
        await App.refresh();
      });
    });
  }

  /* ================= الاستيراد والتصدير ================= */
  function renderImportExport(host) {
    host.innerHTML = `
      <div class="page-head"><h2>${lang() ? 'الاستيراد والتصدير' : 'Import & Export'}</h2></div>
      <div class="grid-2">
        <div class="card">
          <h3>📥 ${lang() ? 'ملف «الرصيد 2025» — مصدر الرصيد الافتتاحي والحركات' : 'Balance file (opening + movements)'}</h3>
          <p class="muted small">${lang() ? 'يستورد شيت «انتاج و مبيعات» كاملًا (رصيد أول المدة + الإنتاج + الصرف) وشيت «الرصيد» كقائمة أصناف مرجعية. الرصيد يُحسب من الحركات ولا يُجمع أبدًا مع ملف التفاصيل. بصمة الملف تمنع إعادة استيراد الملف نفسه، والصفوف المكررة تُتخطى تلقائيًا.'
            : 'Imports the movements sheet (opening + production + dispatch). Balance is computed from movements only.'}</p>
          <div class="btn-row">
            <button class="btn btn-primary" id="ie-bal">📥 ${lang() ? 'استيراد وإضافة' : 'Import & merge'}</button>
            <button class="btn btn-warn" id="ie-bal-replace">♻️ ${lang() ? 'استيراد مع الاستبدال' : 'Import & replace'}</button>
          </div>
        </div>
        <div class="card">
          <h3>🗂 ${lang() ? 'ملف «اجمالي المخزن 2025» — تفاصيل الرولات والبكر' : 'Warehouse details file (rolls & reels)'}</h3>
          <p class="muted small">${lang() ? 'يقرأ شيت «اجمالي الاكواد»: رقم الرول/البكرة، المقاس، الوزن (كجم)، الجرام، الصنف، تاريخ الإنتاج. يُخزن كسجل تفاصيل فقط بحالة «غير محددة» — لا يضاف إلى الرصيد مرة أخرى (قاعدة منع مضاعفة المخزون). البكر التي يتعذر ربطها برصيد افتتاحي تبقى غير محددة.'
            : 'Parses all sheets into roll/reel detail records with status «undefined» — never added to the balance.'}</p>
          <div class="btn-row">
            <button class="btn btn-primary" id="ie-wh">🗂 ${lang() ? 'استيراد التفاصيل' : 'Import details'}</button>
          </div>
          <div id="ie-lastwh" class="muted small"></div>
        </div>
        <div class="card">
          <h3>📤 ${lang() ? 'تصدير Excel' : 'Excel export'}</h3>
          <p class="muted">${lang() ? 'تصدير الأرصدة أو سجل الحركات أو الرولات والبكر أو أذون الصرف.' : 'Export balances, movements, rolls & reels or permits.'}</p>
          <div class="btn-row">
            <button class="btn btn-primary" id="ie-exp-inv">📊 ${lang() ? 'الأرصدة' : 'Balances'}</button>
            <button class="btn btn-primary" id="ie-exp-tx">🧾 ${lang() ? 'الحركات' : 'Movements'}</button>
            <button class="btn btn-primary" id="ie-exp-rolls">🗂 ${lang() ? 'الرولات والبكر' : 'Rolls & reels'}</button>
          </div>
        </div>
        <div class="card">
          <h3>ℹ️ ${lang() ? 'قاعدة منع مضاعفة المخزون' : 'No-double-count rule'}</h3>
          <p class="muted small">${lang() ? 'الرصيد 2025 = مصدر الرصيد الافتتاحي والحركات. اجمالي المخزن 2025 = مصدر تفاصيل الرولات والبكر فقط. لا يجمع التطبيق عدد البكر في الملفين أبدًا، والبكر القديمة غير القابلة للربط تبقى «غير محددة» ولا تضاف للرصيد تلقائيًا.'
            : 'The balance file is the only balance source; the details file never adds stock.'}</p>
        </div>
      </div>`;
    global.DB.getSetting('lastWarehouseImport', null).then((li) => {
      const box = host.querySelector('#ie-lastwh');
      if (li && box) {
        box.textContent = lang()
          ? `آخر استيراد تفاصيل: ${new Date(li.at).toLocaleString('ar-EG')} — ${li.fileName} — رولات: ${li.rolls} — بكر: ${li.reels}`
          : `Last details import: ${li.at} — ${li.fileName}`;
      }
    });
    host.querySelector('#ie-bal').addEventListener('click', () => openImportDialog(false));
    host.querySelector('#ie-bal-replace').addEventListener('click', () => openImportDialog(true));
    host.querySelector('#ie-wh').addEventListener('click', () => openWarehouseDialog());
    host.querySelector('#ie-exp-inv').addEventListener('click', () => {
      global.EXCEL.exportInventoryBuckets([...App.state.balancesW.values()], App.state.settings.weightFactor);
      toast(lang() ? 'تم التنزيل' : 'downloaded', 'ok');
    });
    host.querySelector('#ie-exp-tx').addEventListener('click', () => {
      global.EXCEL.exportTransactions(App.state.transactions);
      toast(lang() ? 'تم التنزيل' : 'downloaded', 'ok');
    });
    host.querySelector('#ie-exp-rolls').addEventListener('click', async () => {
      const [rolls, reels] = await Promise.all([global.DB.getAll('rolls'), global.DB.getAll('reels')]);
      const byRoll = new Map();
      for (const r of reels) {
        if (!byRoll.has(r.rollNo)) byRoll.set(r.rollNo, []);
        byRoll.get(r.rollNo).push(r);
      }
      const rows = [];
      rolls.slice().sort((a, b) => a.rollNo - b.rollNo).forEach((roll) => {
        (byRoll.get(roll.rollNo) || []).sort((a, b) => a.reelNo - b.reelNo).forEach((x) => {
          rows.push([roll.rollNo, roll.date || '', x.reelNo, x.size == null ? '' : x.size,
            x.weight == null ? '' : x.weight, x.gram == null ? '' : x.gram,
            x.quality || '', global.TX.REEL_STATUS[x.status] || x.status, x.source === 'excel' ? (lang() ? 'مستوردة' : 'imported') : (lang() ? 'تسجيل بكر' : 'app')]);
        });
      });
      global.EXCEL.exportReportAOA(lang() ? 'الرولات والبكر' : 'Rolls & reels',
        [lang() ? 'رقم الرول' : 'Roll', lang() ? 'تاريخ الرول' : 'Roll date', lang() ? 'رقم البكرة' : 'Reel',
         t('size'), `${ar_() ? 'الوزن (كجم)' : 'Weight (kg)'}`, t('gsm'), t('quality'), lang() ? 'الحالة' : 'Status', lang() ? 'المصدر' : 'Source'],
        rows, null, 'الرولات_والبكر');
      toast(lang() ? 'تم التنزيل' : 'downloaded', 'ok');
    });
    function ar_() { return lang(); }
  }

  /* ---------- استيراد ملف اجمالي المخزن (تفاصيل الرولات والبكر) ---------- */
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
    global.App.registerView('import', renderImportExport);
    global.App.registerView('backup', renderBackup);
    global.App.registerView('settings', renderSettings);
  }
})(typeof window !== 'undefined' ? window : globalThis);
/* Node export for automated tests */
if (typeof module !== 'undefined' && module.exports) module.exports = global.BACKUP;
