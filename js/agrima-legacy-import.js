/* =========================================================================
   agrima-legacy-import.js — bring data across from the OLD app
   -------------------------------------------------------------------------
   The old build's "تنزيل نسخة احتياطية" cannot carry everything: its exporter
   omits the daily-production figures (agrima_daily_production_reports,
   agrima_reservation_daily_production_tons, agrima_daily_production_settings)
   and cuts the activity log to its newest 200 rows. Importing only that file
   would replace the database with a file that never held those records, and
   would report success while they were gone.

   This screen fixes the migration instead of the app:
     - it takes the old backup file (the database stores) AND a dump of the
       old address's browser storage (every agrima_* key), in any combination;
     - it shows a reconciliation — dataset, rows found, rows on this device,
       rows that will be written — before anything is replaced;
     - it names the datasets that are missing from the files it was given, so
       nobody can run a replace believing something came across when it did
       not;
     - it keeps a safety copy of the current state, then replaces (never
       merges), exactly like the normal restore.
   ========================================================================= */
(function (global) {
  'use strict';

  const STORES = [
    'products', 'transactions', 'rolls', 'reels', 'permits', 'customers',
    'importlog', 'suppliers', 'purchases', 'receives', 'supreturns',
    'qualityissues', 'audit'
  ];

  /* every browser-storage dataset the app's screens keep, by name */
  const LS_DATASETS = [
    { key: 'agrima_customer_reservations', label: 'حجوزات العملاء' },
    { key: 'agrima_reservation_transfers', label: 'تحويلات الحجوزات' },
    { key: 'agrima_reservation_cancellations', label: 'إلغاءات الحجوزات' },
    { key: 'agrima_reservation_delivery_links', label: 'روابط التسليم' },
    { key: 'agrima_reservation_audit_log', label: 'سجل الحجوزات' },
    { key: 'agrima_daily_production_reports', label: 'إنتاج يومي (التقرير اليومي/الشهري)' },
    { key: 'agrima_reservation_daily_production_tons', label: 'إنتاج يومي (شاشة الحجوزات)' },
    { key: 'agrima_daily_production_settings', label: 'إعدادات الإنتاج اليومي' }
  ];

  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const countOf = (v) => (Array.isArray(v) ? v.length : (isObj(v) ? Object.keys(v).length : (v == null ? 0 : 1)));

  /* ---------- reading the files (pure) ---------- */
  function readFiles(parsedList) {
    const out = { stores: {}, ls: {}, sources: [] };
    parsedList.forEach((raw) => {
      if (!isObj(raw)) return;
      if (raw.app === 'agrima-localstorage-dump' && isObj(raw.data)) {
        Object.keys(raw.data).forEach((k) => {
          if (k.indexOf('agrima_') === 0) out.ls[k] = raw.data[k];
        });
        if (isObj(raw.stores)) {
          STORES.forEach((s2) => { if (Array.isArray(raw.stores[s2])) out.stores[s2] = raw.stores[s2]; });
        }
        out.sources.push('dump');
        return;
      }
      if (raw.app === 'inventory-pwa') {
        STORES.forEach((s) => {
          if (Array.isArray(raw[s])) out.stores[s] = raw[s];
        });
        if (isObj(raw.reservationData)) {
          Object.keys(raw.reservationData).forEach((k) => { out.ls[k] = raw.reservationData[k]; });
        }
        out.sources.push('backup');
      }
    });
    return out;
  }

  /* ---------- reconciliation (pure) ---------- */
  async function currentCounts() {
    const out = { stores: {}, ls: {} };
    for (const s of STORES) {
      try { out.stores[s] = await global.DB.count(s); } catch (e) { out.stores[s] = 0; }
    }
    LS_DATASETS.forEach((d) => {
      try {
        const raw = global.localStorage.getItem(d.key);
        out.ls[d.key] = raw == null ? 0 : countOf(JSON.parse(raw));
      } catch (e) { out.ls[d.key] = 0; }
    });
    return out;
  }

  function reconcile(parsed, current) {
    const rows = [];
    STORES.forEach((s) => {
      const found = Array.isArray(parsed.stores[s]) ? parsed.stores[s].length : null;
      rows.push({
        kind: 'store', key: s, label: s,
        found: found, current: current.stores[s] || 0,
        toWrite: found == null ? 0 : found, missing: found == null
      });
    });
    LS_DATASETS.forEach((d) => {
      const has = Object.prototype.hasOwnProperty.call(parsed.ls, d.key);
      const found = has ? countOf(parsed.ls[d.key]) : null;
      rows.push({
        kind: 'ls', key: d.key, label: d.label,
        found: found, current: current.ls[d.key] || 0,
        toWrite: has ? found : 0, missing: !has
      });
    });
    return rows;
  }

  /* ---------- applying (replace, never merge) ---------- */
  function downloadSafetyCopy() {
    try {
      if (!global.BACKUP || !global.BACKUP.buildBackupPayload) return Promise.resolve();
      return global.BACKUP.buildBackupPayload().then((payload) => {
        const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'agrima-before-legacy-import-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.json';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
      });
    } catch (e) { return Promise.resolve(); }
  }

  /* أرقام المستندات لا تنزل أبدًا: لو الملف القديم فيه رقم أقل أو فاضي،
     نُبقي الرقم الموجود على الجهاز. الرقم اللي طلع على ورق مش ممكن يتكرر. */
  const COUNTER_KEYS = ['docSeqTax', 'docSeqNontax', 'rollSeq', 'purchaseSeq', 'supplierSeq', 'returnSeq', 'reelSeq', 'txSeq'];
  const asNumber = (v) => {
    if (v == null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  async function readCounters() {
    const out = {};
    try {
      const rows = (await global.DB.getAll('settings')) || [];
      rows.forEach((row) => {
        if (row && COUNTER_KEYS.indexOf(String(row.key)) !== -1) out[String(row.key)] = row.value;
      });
    } catch (e) { /* no settings yet */ }
    return out;
  }
  async function keepCounters(existing) {
    const keys = Object.keys(existing || {});
    if (!keys.length) return;
    for (const key of keys) {
      const before = asNumber(existing[key]);
      let row = null;
      try { row = await global.DB.get('settings', key); } catch (e) { row = null; }
      const after = row ? asNumber(row.value) : null;
      if (before == null) continue;
      if (after == null || after < before) {
        await global.DB.put('settings', Object.assign({}, row || {}, { key: key, value: before }));
      }
    }
  }

  async function apply(parsed) {
    await downloadSafetyCopy();
    const counters = await readCounters();
    await global.DB.wipeAll();
    for (const s of STORES) {
      const rows = parsed.stores[s];
      if (!Array.isArray(rows) || !rows.length) continue;
      if (s === 'audit') {
        await global.DB.bulkPut('audit', rows.map((r) => { const c = Object.assign({}, r); delete c.id; return c; }));
      } else {
        await global.DB.bulkPut(s, rows);
      }
    }
    if (Array.isArray(parsed.stores.settings)) {
      for (const row of parsed.stores.settings) await global.DB.put('settings', row);
    }
    await keepCounters(counters);
    Object.keys(parsed.ls).forEach((k) => {
      try { global.localStorage.setItem(k, JSON.stringify(parsed.ls[k])); } catch (e) { /* quota */ }
    });
    try {
      await global.DB.logAudit({
        entity: 'database', action: 'restore', entityId: null, before: null, after: null,
        details: 'legacy import: stores=' + STORES.filter((s) => Array.isArray(parsed.stores[s])).join(',') +
                 ' ls=' + Object.keys(parsed.ls).join(',')
      });
    } catch (e) { /* the log is not worth failing the import */ }
    if (global.App && global.App.refresh) await global.App.refresh();
  }

  /* ---------- screen ---------- */
  function cardHTML() {
    return '' +
      '<div class="card" id="legacy-card">' +
        '<div class="card-header"><h3>الاستيراد من النسخة القديمة</h3></div>' +
        '<div class="card-body">' +
          '<p class="muted small">' +
            'النسخة الاحتياطية القديمة ناقصة: مش فيها إنتاج يومي ولا إنتاج يومي للحجوزات، وسجل العمليات مقصوص عند ٢٠٠ سطر. ' +
            'اختار ملف النسخة القديمة وملف بيانات المتصفح من العنوان القديم مع بعض، وشوف الجدول قبل أي استبدال.' +
          '</p>' +
          '<input type="file" id="legacy-files" accept="application/json,.json" multiple>' +
          '<div class="head-actions" style="margin-top:.7rem">' +
            '<button class="btn btn-ghost" id="legacy-check" type="button">فحص الملفات</button>' +
            '<button class="btn btn-warn" id="legacy-run" type="button" disabled>تنفيذ الاستيراد</button>' +
          '</div>' +
          '<div id="legacy-report" style="margin-top:.8rem"></div>' +
        '</div>' +
      '</div>';
  }

  function paintReport(host, rows, sources) {
    const bad = rows.filter((r) => r.missing);
    host.innerHTML =
      '<p class="small">المصادر: ' + (sources.length ? sources.join(' + ') : 'لا شيء') + '</p>' +
      (bad.length
        ? '<p class="small" style="color:#B3261E">ناقص من الملفات: ' + bad.map((r) => r.label).join(' · ') + '</p>'
        : '<p class="small" style="color:#2F7D57">كل البيانات موجودة في الملفات.</p>') +
      '<table class="data-table"><thead><tr><th>البيانات</th><th>موجود في الملف</th><th>على الجهاز</th><th>هيتكتب</th></tr></thead><tbody>' +
      rows.map((r) => '<tr' + (r.missing ? ' style="background:#FFF1F0"' : '') + '>' +
        '<td>' + r.label + '</td>' +
        '<td>' + (r.missing ? 'غير موجود' : r.found) + '</td>' +
        '<td>' + r.current + '</td>' +
        '<td>' + r.toWrite + '</td></tr>').join('') +
      '</tbody></table>';
  }

  async function mount() {
    if (location.hash.replace('#', '') !== 'backup') return;
    const view = document.getElementById('view');
    if (!view || document.getElementById('legacy-card')) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = cardHTML();
    const card = wrap.firstChild;
    view.insertBefore(card, view.firstChild);
    let parsed = null;

    const files = card.querySelector('#legacy-files');
    const report = card.querySelector('#legacy-report');
    const runBtn = card.querySelector('#legacy-run');

    card.querySelector('#legacy-check').addEventListener('click', async () => {
      const list = Array.from(files.files || []);
      if (!list.length) { report.innerHTML = '<p class="small" style="color:#B3261E">اختار ملف أول.</p>'; return; }
      const parsedList = [];
      for (const f of list) {
        try { parsedList.push(JSON.parse(await f.text())); } catch (e) { /* skip unreadable */ }
      }
      parsed = readFiles(parsedList);
      const current = await currentCounts();
      const rows = reconcile(parsed, current);
      paintReport(report, rows, parsed.sources);
      runBtn.disabled = !(parsed.sources.length);
      runBtn.dataset.rows = String(rows.reduce((n, r) => n + r.toWrite, 0));
    });

    runBtn.addEventListener('click', async () => {
    if (!global.PERM.requireWrite()) return;
      if (!parsed) return;
      const total = runBtn.dataset.rows || '0';
      if (!global.confirm('هيتم استبدال كل البيانات على هذا الجهاز بمحتوى الملفات (' + total + ' سطر). ' +
        'هيتم تنزيل نسخة أمان من الحالة الحالية الأول. نكمل؟')) return;
      runBtn.disabled = true;
      runBtn.textContent = 'جاري الاستيراد…';
      try {
        await apply(parsed);
        report.insertAdjacentHTML('afterbegin', '<p class="small" style="color:#2F7D57">تم الاستيراد. راجع الشاشات، والبيانات هتترفع للسحابة لوحدها.</p>');
        if (global.UI && global.UI.toast) global.UI.toast('تم الاستيراد من النسخة القديمة', 'ok');
      } catch (e) {
        report.insertAdjacentHTML('afterbegin', '<p class="small" style="color:#B3261E">فشل الاستيراد: ' + (e && e.message ? e.message : e) + '</p>');
      } finally {
        runBtn.textContent = 'تنفيذ الاستيراد';
        runBtn.disabled = false;
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    mount();
    global.addEventListener('hashchange', () => setTimeout(mount, 60));
  });

  global.LEGACY = { readFiles: readFiles, reconcile: reconcile, LS_DATASETS: LS_DATASETS, STORES: STORES };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.LEGACY;
})(typeof window !== 'undefined' ? window : globalThis);
