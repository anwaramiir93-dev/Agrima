/* =========================================================================
   issuedocs.js — أذون الصرف: مسودة ← اعتماد، اختيار البكر، تجميع المتكرر
   -------------------------------------------------------------------------
   القواعد المنفذة هنا:
   • الإذن مستند مستقل (رقم، نوع ضريبي/غير ضريبي بتسلسلين مستقلين، عميل،
     تاريخ، تفاصيل، عدد البكر، الوزن، ملاحظات، حالة الإذن معتمد/مسودة).
   • الحفظ كمسودة لا يخصم شيئًا؛ الاعتماد يتحقق من الرصيد ومن حالة كل بكرة
     (منع صرف بكرة مرتين) ويخصم ذريًا مع تحديث حالتها إلى «مصروفة».
   • جدول الإذن بترتيب إلزامي: العدد | المقاس | الجرام | الصنف، ونهايته
     إجمالي عدد البكر + إجمالي الوزن. الأوزان الفعلية من البكر المحددة،
     وإلا وزن الحركة الأصلي، وإلا وزن تقديري مُميّز بوضوح.
   • الأذون المستوردة (من انتاج و مبيعات) تُجمع تحت إذن واحد لكل
     (رقم + تصنيف + عميل) مع جمع كل المقاسات والكميات، اعتماد أحدث تاريخ
     والاحتفاظ بكل الأسطر. اختلاف العميل لنفس الرقم والتصنيف = تعارض
     يُعرض للمراجعة ولا يُدمج تلقائيًا. التكرار بين ضريبي وغير ضريبي
     يُعالج بشكل مستقل.
   • الطباعة من اللقطة المحفوظة نفسها (لا تتأثر بتغييرات لاحقة للمخزون)،
     والمسودة تُطبع بعلامة «مسودة — غير معتمدة».
   ========================================================================= */
(function (global) {
  'use strict';
  const { t, el, esc, fmtNum, fmtDate, todayISO, toast, confirmDialog, openModal, closeModal } = global.UI;
  const App = global.App;
  const PERM = global.PERM || { can: () => true };
  const lang = () => global.UI.getLang() === 'ar';
  const ar = lang;
  const familyOf = (name) => App.productFamily(name);
  const CLS_LABEL = global.TX.CLS_LABEL;
  /* قاعدة المستخدم: أي إذن رقمه من 1 إلى 50 غير ضريبي — تُطبَّق عند القراءة فقط،
     ولا تغيّر أي صف محفوظ. التصنيف المسجّل (ض/غ) يبقى كما هو. */
  const deriveCls = (no, stored) => {
    const s = String(stored == null ? '' : stored).trim();
    if (s === 'ض' || s === 'غ') return s;
    const n = Number(String(no == null ? '' : no).replace(/[^0-9]/g, ''));
    if (Number.isFinite(n) && n > 0) return n <= 50 ? 'غ' : 'ض';
    return s;
  };
  const P_PREFIX = global.TX.PERMIT_GROUP_PREFIX;

  /* ================= voucher collector ================= */
  /**
   * موحّد العرض: أذون التطبيق (مسودات ومعتمدة) + الأذون المشتقة من الحركات.
   * كل عنصر شكل موحد للقائمة والعرض والطباعة.
   */
  function collectVouchers(transactions, permits) {
    const out = [];
    const permitGroupIds = new Set();
    for (const p of permits || []) {
      if (p.groupId) permitGroupIds.add(p.groupId);
      const lines = (p.lines || []).map((l) => ({
        quality: l.quality, family: familyOf(l.quality),
        gsm: l.gsm, weight: l.weight || null, size: l.size,
        qty: Number(l.qty) || 0,
        reelCount: (l.reelIds || []).length,
        reelIds: l.reelIds || [],
        weightKg: l.weightKg != null ? l.weightKg : null,
        weightEstimated: l.weightKg == null && !(l.reelIds || []).length && !(Number(l.weight) > 0),
      }));
      const totalRolls = lines.reduce((s, l) => s + l.qty, 0);
      const knownWeight = lines.some((l) => l.weightKg != null);
      /* الوزن من اللقطة المعتمدة نفسها (p.totals) إن وُجد — نفس ما تطبعه
           الشاشة، لا تناقص بين القائمة والطباعة للأوزان اليدوية (audit V7) */
      const approvedTotals = (p.status === 'approved' && p.totals) ? p.totals : null;
      const totalWeightKg = approvedTotals && approvedTotals.weightKg != null
        ? global.CALC.round6(approvedTotals.weightKg)
        : (knownWeight
          ? global.CALC.round6(lines.reduce((s, l) => s + (l.weightKg || 0), 0))
          : null);
      out.push({
        key: 'PT|' + p.id,
        kind: 'permit',
        permitId: p.id,
        status: p.status,
        permitNo: p.permitNo,
        cls: deriveCls(p.permitNo, p.cls),
        customer: p.customer,
        date: p.date,
        notes: p.notes || '',
        dateFrom: p.date, dateTo: p.date,
        lines,
        rows: [],
        rowIds: [],
        groupId: p.groupId || null,
        source: p.source || 'permit',
        totalRolls,
        totalWeightKg,
        weightEstimated: approvedTotals ? !!approvedTotals.weightEstimated
          : (totalWeightKg == null && totalRolls > 0),
        minId: 0,
        createdAt: p.createdAt,
      });
    }
    /* derived vouchers from movement rows (imported + old app-saved) */
    const outRows = transactions.filter((r) => (Number(r.outQty) || 0) > 0 && !r.void && !permitGroupIds.has(r.groupId));
    const groupHasAdd = new Set();
    for (const r of transactions) {
      if (r.groupId && (Number(r.addQty) || 0) > 0) groupHasAdd.add(r.groupId);
    }
    const map = new Map();
    for (const r of outRows) {
      const permit = String(r.permitNo || '').trim();
      const customer = App.canonicalCustomer(r.customer) || r.customer || '';
      const cls = (r.settlement === 'ض' || r.settlement === 'غ') ? r.settlement : '';
      /* هوية الإذن = الرقم + التصنيف + العميل + التاريخ.
         الرقم وحده كان يجمع أذونًا من أيام مختلفة في إذن واحد بتاريخ واحد،
         فتبدو سطورها «داخلة في بعض» وتُحسب إذنًا واحدًا. */
      const key = permit
        ? 'DV|' + cls + '|' + permit + '|' + customer + '|' + (r.date || '')
        : (r.groupId ? 'DG:' + r.groupId : 'DS:' + (r.id || 0));
      let g = map.get(key);
      if (!g) {
        g = {
          key, kind: 'derived', permitId: null, status: 'approved',
          groupId: r.groupId || null,
          legacyId: permit ? null : (r.groupId ? null : r.id),
          permitNo: permit, customer, cls,
          notes: r.notes || '', source: r.source,
          rows: [], rowIds: [], dates: new Set(),
        };
        map.set(key, g);
      }
      g.rows.push(r);
      if (r.id != null) g.rowIds.push(r.id);
      if (r.date) g.dates.add(r.date);
    }
    const derived = [...map.values()];
    for (const g of derived) {
      if (g.groupId && (!g.rows.every((r) => r.groupId === g.groupId) || groupHasAdd.has(g.groupId))) {
        g.groupId = null;
      }
      /* أحدث تاريخ عند تكرار الرقم — مع الاحتفاظ بكل الأسطر */
      g.date = [...g.dates].sort().pop() || '';
      g.multiDate = g.dates.size > 1;
      const notes = new Map();
      for (const r of g.rows) { const n = String(r.notes || '').trim(); if (n && !/^رول \d+/.test(n)) notes.set(n, (notes.get(n) || 0) + 1); }
      if (notes.size) g.notes = [...notes.entries()].sort((a, b) => b[1] - a[1])[0][0];
      /* sub-groups: (product, gsm, roll-weight) — same sizes combined */
      const subMap = new Map();
      for (const r of g.rows) {
        const key = global.CALC.comboGroupWOf(r);
        if (!subMap.has(key)) subMap.set(key, { quality: r.quality, family: familyOf(r.quality), gsm: r.gsm, weight: r.weight, sizes: [], sizeMap: new Map() });
        const sg = subMap.get(key);
        const sk = String(r.size);
        const qty = Number(r.outQty) || 0;
        const cur = sg.sizeMap.get(sk);
        if (cur) { cur.qty = global.CALC.round6(cur.qty + qty); cur.ids.push(r.id); if (r.weight != null) cur.weights.push(Number(r.weight)); }
        else { const line = { size: r.size, qty, ids: [r.id], weights: r.weight != null ? [Number(r.weight)] : [] }; sg.sizeMap.set(sk, line); sg.sizes.push(line); }
      }
      g.docGroups = [...subMap.values()].map((sg) => {
        delete sg.sizeMap;
        sg.sizes.sort((a, b) => (Number(a.size) || 0) - (Number(b.size) || 0));
        sg.total = sg.sizes.reduce((s, x) => s + x.qty, 0);
        sg.totalWeight = sg.weights && sg.weights.length ? global.CALC.round6(sg.weights.reduce((a, b) => a + b, 0)) : null;
        return sg;
      });
      g.docGroups.sort((a, b) => String(a.family).localeCompare(String(b.family), 'ar') ||
        (Number(a.gsm) || 0) - (Number(b.gsm) || 0) ||
        ((a.weight == null ? -1 : a.weight) - (b.weight == null ? -1 : b.weight)));
      g.lines = [];
      for (const sg of g.docGroups) {
        for (const s of sg.sizes) {
          g.lines.push({
            quality: sg.quality, family: sg.family, gsm: sg.gsm, weight: sg.weight,
            size: s.size, qty: s.qty, reelCount: 0, reelIds: [],
            weightKg: s.weights && s.weights.length ? global.CALC.round6(s.weights.reduce((a, b) => a + b, 0)) : null,
            weightEstimated: !(s.weights && s.weights.length),
          });
        }
      }
      g.totalRolls = g.rows.reduce((s, r) => s + (Number(r.outQty) || 0), 0);
      const wKnown = g.rows.reduce((sum, row) => sum + (Number(row.weight) || 0), 0);
      g.totalWeightKg = g.rows.some((row) => row.weight != null && row.weight !== '') ? global.CALC.round6(wKnown) : null;
      g.weightEstimated = g.totalWeightKg == null;
      g.minId = g.rowIds.length ? Math.min(...g.rowIds) : 0;
      g.cls = g.cls || '';
      g.status = 'approved';
      out.push(g);
    }
    /* تعارض العملاء: نفس الرقم + نفس التصنيف عبر عملاء مختلفين — لا دمج */
    const byKey = new Map();
    for (const v of out) {
      if (!v.permitNo) continue;
      const k = (v.cls || '') + '|' + String(v.permitNo).trim();
      if (!byKey.has(k)) byKey.set(k, new Set());
      byKey.get(k).add(v.customer);
    }
    /* v73: حُذف علم تعارض العميل الميت — لا شيء يعرضه بعد إزالة الشارة. */
    return out;
  }
  App.collectVouchers = collectVouchers;
  /* توافق قديم: التقارير ولوحة التحكم تستدعي collectIssueDocs */
  App.collectIssueDocs = function (transactions) {
    return collectVouchers(transactions, App.state.permits || [])
      .filter((v) => v.kind === 'derived' || v.status === 'approved');
  };

  const clsBadge = (cls) => {
    if (!cls) return `<span class="muted small">—</span>`;
    return `<span class="badge ${cls === 'ض' ? 'badge-tax' : 'badge-nontax'}">${CLS_LABEL[cls] || '—'}</span>`;
  };
  const statusBadge = (st) => st === 'draft'
    ? `<span class="badge badge-draft">${ar() ? 'مسودة — غير معتمدة' : 'draft'}</span>`
    : `<span class="badge badge-approved">${ar() ? 'معتمد' : 'approved'}</span>`;
  const conflictBadge = (v) => false ? '' : '';

  /* ================= أذون الصرف — list page ================= */
  function renderIssuedocs(host) {
    host.innerHTML = `
      <div class="page-head"><h2>${esc(t('issuedocs'))}</h2>
        <div class="head-actions">
          ${PERM.can('add') || PERM.can('addPermit') ? `<button class="btn btn-primary" id="docs-new">+ ${ar() ? 'إذن صرف جديد' : 'New issue permit'}</button>` : ''}
          ${PERM.can('importExport') ? `<button class="btn btn-ghost" id="docs-exp">${t('exportExcel')}</button>` : ''}
          <button class="btn btn-ghost" id="docs-both-print" type="button">${ar() ? 'عرض وطباعة (إنتاج + صرف)' : 'View & print (production + dispatch)'}</button>
        </div></div>
      <div class="card filters">
        <input type="text" id="doc-q" placeholder="${ar() ? 'بحث برقم الإذن أو اسم العميل…' : 'Search voucher no. / customer…'}">
        <div class="doc-code-range" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <input type="number" inputmode="numeric" id="doc-code-from" placeholder="${ar() ? 'من كود' : 'From code'}" style="max-width:120px">
          <span class="muted">—</span>
          <input type="number" inputmode="numeric" id="doc-code-to" placeholder="${ar() ? 'لـ كود' : 'To code'}" style="max-width:120px">
        </div>
        <div class="doc-day-controls" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <button class="btn btn-ghost" type="button" id="doc-prev-day" title="${ar() ? 'اليوم السابق' : 'Previous day'}">‹</button>
          <input type="date" id="doc-day" title="${ar() ? 'تاريخ الأذون' : 'Permits date'}" value="${todayISO()}">
          <button class="btn btn-ghost" type="button" id="doc-next-day" title="${ar() ? 'اليوم التالي' : 'Next day'}">›</button>
          <button class="btn btn-ghost" type="button" id="doc-view-toggle">${ar() ? 'عرض السجل بالكامل' : 'Show full history'}</button>
        </div>
        <input type="date" id="doc-from" title="${t('from')}" style="display:none">
        <input type="date" id="doc-to" title="${t('to')}" style="display:none">
        <select id="doc-cls">
          <option value="">${t('classification')}: ${t('all')}</option>
          <option value="ض">${t('tax')}</option>
          <option value="غ">${t('nontax')}</option>
        </select>
        <select id="doc-status">
          <option value="">${ar() ? 'الحالة: الكل' : 'Status: all'}</option>
          <option value="approved">${ar() ? 'معتمد' : 'approved'}</option>
          <option value="draft">${ar() ? 'مسودة' : 'draft'}</option>
        </select>
        <select id="doc-sort">
          <option value="new">${t('newest')}</option>
          <option value="old">${t('oldest')}</option>
        </select>
        <button class="btn btn-ghost" id="doc-clear">${t('reset')}</button>
      </div>
      <div class="card table-wrap" id="doc-table-host"></div>`;

    let docs = [], page = 0;
    let docsViewMode = 'day';
    const PAGE_SIZE = 60;
    /* فلترة وترتيب بأسلوب Excel على مستوى البيانات (كل الصفحات) */
    let allDocs = [];
    let tblf = null;
    let colFilter = {};
    let colSort = { col: -1, dir: 1 };
    const NUM_COLS = new Set([5, 6]); /* عدد البكر / الوزن */

    function docDisplayValue(d, i) {
      switch (i) {
        case 0: return d.permitNo || '—';
        case 1: return d.customer || '';
        case 2: return d.date || '';
        case 3: return (d.cls && CLS_LABEL[d.cls]) || '—';
        case 4: return d.kind === 'permit' ? (d.status === 'draft' ? 'مسودة — غير معتمدة' : 'معتمد') : 'مستورد';
        case 5: return String(d.totalRolls || 0);
        case 6: return d.totalWeightKg == null ? 'تقديري' : String(d.totalWeightKg);
        default: return '';
      }
    }
    function applyColumnFilter(list) {
      let out = list.slice();
      for (const [idxS, st] of Object.entries(colFilter)) {
        const i = Number(idxS);
        if (!st || (!st.search && !st.values)) continue;
        out = out.filter((d) => {
          const v = docDisplayValue(d, i);
          if (st.search && !v.toLowerCase().includes(st.search)) return false;
          if (st.values && !st.values.has(v)) return false;
          return true;
        });
      }
      if (colSort.col >= 0) {
        const numeric = NUM_COLS.has(colSort.col);
        out.sort((a, b) => global.TBLF.compareValues(
          docDisplayValue(a, colSort.col), docDisplayValue(b, colSort.col), numeric, colSort.dir));
      }
      return out;
    }

    function applyFilters() {
      const q = host.querySelector('#doc-q').value.trim().toLowerCase();
      const day = host.querySelector('#doc-day').value || todayISO();
      const from = docsViewMode === 'day' ? day : host.querySelector('#doc-from').value;
      const to = docsViewMode === 'day' ? day : host.querySelector('#doc-to').value;
      const cls = host.querySelector('#doc-cls').value;
      const status = host.querySelector('#doc-status').value;
      const sort = host.querySelector('#doc-sort').value;
      const cFrom = (host.querySelector('#doc-code-from') || {}).value || '';
      const cTo = (host.querySelector('#doc-code-to') || {}).value || '';
      const cLo = cFrom.trim() === '' || !Number.isFinite(Number(cFrom)) ? null : Number(cFrom);
      const cHi = cTo.trim() === '' || !Number.isFinite(Number(cTo)) ? null : Number(cTo);
      allDocs = App.collectVouchers(App.state.transactions, App.state.permits).filter((d) =>
        (!from || d.date >= from) && (!to || d.date <= to) &&
        (!cls || d.cls === cls) &&
        (!status || d.status === status) &&
        (cLo === null || Number(String(d.permitNo || '').replace(/\D/g, '') || 0) >= cLo) &&
        (cHi === null || Number(String(d.permitNo || '').replace(/\D/g, '') || 0) <= cHi) &&
        (!q || String(d.permitNo || '').toLowerCase().includes(q) || String(d.customer || '').toLowerCase().includes(q)));
      docs = applyColumnFilter(allDocs);
      if (colSort.col < 0) {
        docs.sort((a, b) => {
          const ta = `${a.date}|${a.minId || 0}`, tb = `${b.date}|${b.minId || 0}`;
          const cmp = ta < tb ? 1 : ta > tb ? -1 : 0;
          return sort === 'old' ? -cmp : cmp;
        });
      }
      page = 0;
      renderRows();
    }

    function renderRows() {
      const host2 = host.querySelector('#doc-table-host');
      const total = docs.length;
      const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
      if (page >= pages) page = pages - 1;
      if (page < 0) page = 0;
      const slice = docs.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
      const rolls = docs.reduce((s, d) => s + d.totalRolls, 0);
      const weights = docs.reduce((s, d) => s + (d.totalWeightKg || 0), 0);
      host2.innerHTML = `
        <table class="data-table">
          <thead><tr>
            <th>${t('docNo')}</th><th>${t('customer')}</th><th>${t('date')}</th>
            <th>${t('classification')}</th><th>${ar() ? 'الحالة' : 'Status'}</th>
            <th class="num">${t('totalRolls')}</th><th class="num">${t('voucherWeight')} (${t('kg')})</th>
            <th class="actions-cell">${t('actions')}</th>
          </tr></thead>
          <tbody>${slice.length ? slice.map(docRowHtml).join('') :
            `<tr><td colspan="8" class="empty">${ar() ? 'لا توجد أذون صرف مطابقة' : 'No matching issue permits'}</td></tr>`}</tbody>
          <tfoot><tr>
            <td colspan="5">${t('total')} (${fmtNum(total)} ${ar() ? 'إذن' : 'permits'})</td>
            <td class="num">${fmtNum(rolls)}</td>
            <td class="num">${fmtNum(weights, 3)}</td><td></td>
          </tr></tfoot>
        </table>
        ${pages > 1 ? `<div class="pager">
          <button class="btn btn-ghost" id="dpg-prev" ${page === 0 ? 'disabled' : ''}>‹</button>
          <span>${t('page')} ${page + 1} / ${fmtNum(pages)}</span>
          <button class="btn btn-ghost" id="dpg-next" ${page >= pages - 1 ? 'disabled' : ''}>›</button>
        </div>` : ''}`;

      /* فلترة بأسلوب Excel: تُطبَّق على كامل الأذون ثم يعاد رسم الجدول */
      if (tblf) tblf.rebind(host2.querySelector('table'));
      else tblf = global.TBLF.attach({
        table: host2.querySelector('table'),
        remote: true,
        skipCols: [7],
        numericCols: [5, 6],
        getValues(colIdx) {
          const seen = new Map();
          for (const d of allDocs) {
            const v = docDisplayValue(d, colIdx);
            if (!seen.has(v)) seen.set(v, 1); else seen.set(v, seen.get(v) + 1);
          }
          return [...seen.entries()];
        },
        onApply(state, sort) { colFilter = state; colSort = sort; applyFilters(); },
      });

      host2.querySelectorAll('[data-act]').forEach((btn) => btn.addEventListener('click', async () => {
        const doc = docs.find((d) => d.key === btn.dataset.key);
        if (!doc) return;
        const act = btn.dataset.act;
        if (act === 'view') { App.pendingDoc = doc; App.autoPrintDoc = false; App.navigate('issuedoc'); }
        else if (act === 'print') { App.pendingDoc = doc; App.autoPrintDoc = true; App.navigate('issuedoc'); }
        else if (act === 'edit') { App.pendingEdit = doc; App.navigate('baker-issue'); }
        else if (act === 'approve') {
          const ok = await confirmDialog({
            title: ar() ? 'اعتماد إذن الصرف' : 'Approve permit',
            message: ar()
              ? `اعتماد الإذن "${doc.permitNo}" للعميل ${doc.customer} (${fmtNum(doc.totalRolls)} بكرة)؟\nسيتم التحقق من الرصيد، وخصم الكميات، وتحديث حالة البكر المحددة إلى «مصروفة» — داخل عملية واحدة لا يمكن أن تنصف.`
              : `Approve permit "${doc.permitNo}"?`,
            yesLabel: ar() ? 'اعتماد' : 'Approve',
          });
          if (!ok) return;
          try {
            await global.TX.approvePermit(doc.permitId);
            toast(ar() ? `تم اعتماد الإذن ${doc.permitNo} وخصم ${fmtNum(doc.totalRolls)} بكرة من الرصيد` : 'permit approved', 'ok');
            await App.refresh();
          } catch (e) {
            openModal(el(`<div><div class="form-error">${(e && e.errors ? e.errors : [String(e.message || e)]).map((x) => `<div>• ${esc(x)}</div>`).join('')}</div>
              <div class="confirm-actions"><button class="btn btn-primary" onclick="document.querySelectorAll('.modal-overlay').forEach(n=>n.remove())">${t('close')}</button></div></div>`),
              { title: ar() ? 'تعذر الاعتماد' : 'Approval failed' });
          }
        } else if (act === 'del') {
          const ok = await confirmDialog({
            title: ar() ? 'حذف إذن الصرف' : 'Delete issue permit',
            message: doc.kind === 'permit' && doc.status === 'draft'
              ? ar() ? `حذف مسودة الإذن "${doc.permitNo}"؟ المسودة لا تؤثر على الرصيد وستحذف نهائيًا.`
              : ''
              : ar()
                ? `سيتم حذف الإذن "${doc.permitNo || 'بدون رقم'}" بكل أسطره (${fmtNum(doc.totalRolls)} بكرة) نهائيًا، وستُعاد كمياته وحالة بكره إلى الرصيد تلقائيًا.\nالعميل: ${doc.customer} — التاريخ: ${fmtDate(doc.date)}`
                : '',
            danger: true,
          });
          if (!ok) return;
          if (doc.kind === 'permit') {
            await global.TX.deletePermit(doc.permitId);
          } else {
            await global.TX.deleteIssueVoucher(doc);
          }
          toast(ar() ? 'تم الحذف وإعادة الكميات إلى الرصيد' : 'deleted, quantities restored', 'ok');
          await App.refresh();
        }
      }));
      const bind = (id, fn) => { const b = host2.querySelector(id); if (b) b.addEventListener('click', () => { fn(); renderRows(); }); };
      bind('#dpg-prev', () => { page--; });
      bind('#dpg-next', () => { page++; });
    }

    function docRowHtml(d) {
      /* إذن بلا بكر محددة وبلا وزن مسجل: يُعرض تقديري لا صفر مضلل */
      const estOnly = d.totalWeightKg == null || (Number(d.totalWeightKg) === 0 && d.weightEstimated);
      const weightCell = estOnly
        ? `<span class="muted">${ar() ? 'تقديري' : 'est.'}</span>`
        : `${fmtNum(d.totalWeightKg, 3)}${d.weightEstimated ? ` <span class="muted small">(${ar() ? 'جزئي' : 'partial'})</span>` : ''}`;
      const actions = [];
      actions.push(`<button class="icon-btn" data-act="view" data-key="${esc(d.key)}" title="${t('viewDoc')}">👁</button>`);
      actions.push(`<button class="icon-btn" data-act="print" data-key="${esc(d.key)}" title="${t('printDoc')}">🖨</button>`);
      /* التعديل والاعتماد والحذف لمدير النظام فقط — أمين المخزن يرى العرض
         والطباعة (وإنشاء إذن جديد من زر الشاشة) دون أي زر كتابة على السجلات. */
      if (PERM.can('edit')) {
        actions.push(`<button class="icon-btn" data-act="edit" data-key="${esc(d.key)}" title="${t('edit')}">✎</button>`);
      }
      if (d.kind === 'permit' && d.status === 'draft' && PERM.can('approve')) {
        actions.push(`<button class="icon-btn approve" data-act="approve" data-key="${esc(d.key)}" title="${ar() ? 'اعتماد الإذن وخصم الرصيد' : 'Approve'}">✔</button>`);
      }
      if (PERM.can('delete')) {
        actions.push(`<button class="icon-btn danger" data-act="del" data-key="${esc(d.key)}" title="${t('del')}">🗑</button>`);
      }
      return `<tr class="voucher-row ${d.kind === 'permit' && d.status === 'draft' ? 'row-draft' : ''}">
        <td data-label="${t('docNo')}"><button class="voucher-no" data-act="view" data-key="${esc(d.key)}" title="${t('viewDoc')}">${esc(d.permitNo || '—')}</button>
          ${d.multiDate ? `<span class="badge badge-multi" title="${ar() ? 'الإذن له أكثر من تاريخ — المعتمد الأحدث' : ''}">${ar() ? 'أحدث تاريخ' : 'latest date'}</span>` : ''}</td>
        <td data-label="${t('customer')}">${esc(d.customer || '')} ${conflictBadge(d)}</td>
        <td data-label="${t('date')}">${fmtDate(d.date)}</td>
        <td data-label="${t('classification')}">${clsBadge(d.cls)}</td>
        <td data-label="${ar() ? 'الحالة' : 'Status'}">${d.kind === 'permit' ? statusBadge(d.status) : `<span class="badge badge-imported">${ar() ? 'مستورد' : 'imported'}</span>`}</td>
        <td class="num" data-label="${t('totalRolls')}"><strong>${fmtNum(d.totalRolls)}</strong></td>
        <td class="num" data-label="${t('voucherWeight')}">${weightCell}</td>
        <td class="actions-cell">${actions.join('')}</td></tr>`;
    }

    const dayInput = host.querySelector('#doc-day');
    const toggleViewBtn = host.querySelector('#doc-view-toggle');
    function syncDocsViewControls() {
      dayInput.style.display = docsViewMode === 'day' ? '' : 'none';
      host.querySelector('#doc-prev-day').style.display = docsViewMode === 'day' ? '' : 'none';
      host.querySelector('#doc-next-day').style.display = docsViewMode === 'day' ? '' : 'none';
      host.querySelector('#doc-from').style.display = docsViewMode === 'all' ? '' : 'none';
      host.querySelector('#doc-to').style.display = docsViewMode === 'all' ? '' : 'none';
      toggleViewBtn.textContent = docsViewMode === 'day'
        ? (ar() ? 'عرض السجل بالكامل' : 'Show full history')
        : (ar() ? 'عرض اليوم المحدد' : 'Show selected day');
    }
    host.querySelector('#doc-prev-day').addEventListener('click', () => {
      const d = new Date((dayInput.value || todayISO()) + 'T12:00:00');
      d.setDate(d.getDate() - 1);
      dayInput.value = global.CALC.toISODate ? global.CALC.toISODate(d) : [
        d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')
      ].join('-');
      applyFilters();
    });
    host.querySelector('#doc-next-day').addEventListener('click', () => {
      const d = new Date((dayInput.value || todayISO()) + 'T12:00:00');
      d.setDate(d.getDate() + 1);
      dayInput.value = [
        d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')
      ].join('-');
      applyFilters();
    });
    dayInput.addEventListener('change', applyFilters);
    toggleViewBtn.addEventListener('click', () => {
      docsViewMode = docsViewMode === 'day' ? 'all' : 'day';
      syncDocsViewControls();
      applyFilters();
    });
    syncDocsViewControls();
    host.querySelector('#doc-q').addEventListener('input', applyFilters);
    host.querySelector('#doc-from').addEventListener('change', applyFilters);
    host.querySelector('#doc-to').addEventListener('change', applyFilters);
    host.querySelector('#doc-cls').addEventListener('change', applyFilters);
    host.querySelector('#doc-status').addEventListener('change', applyFilters);
    host.querySelector('#doc-sort').addEventListener('change', applyFilters);
    host.querySelector('#doc-code-from').addEventListener('input', applyFilters);
    host.querySelector('#doc-code-to').addEventListener('input', applyFilters);
    host.querySelector('#doc-clear').addEventListener('click', () => {
      ['#doc-q', '#doc-from', '#doc-to', '#doc-cls', '#doc-status', '#doc-code-from', '#doc-code-to'].forEach((s) => { host.querySelector(s).value = ''; });
      dayInput.value = todayISO();
      docsViewMode = 'day';
      syncDocsViewControls();
      host.querySelector('#doc-sort').value = 'new';
      colFilter = {}; colSort = { col: -1, dir: 1 };
      if (tblf) tblf.clearAll();
      applyFilters();
    });
    const newBtn = host.querySelector('#docs-new');
    if (newBtn) newBtn.addEventListener('click', () => { App.pendingEdit = null; App.navigate('baker-issue'); });

    /* v74: «عرض وطباعة» — ورقة واحدة فيها تقرير الصرف وتقرير الإنتاج لنفس اليوم */
    const bothBtn = host.querySelector('#docs-both-print');
    if (bothBtn) bothBtn.addEventListener('click', async () => {
      const day = dayInput.value || todayISO();
      const [allRolls, allReels] = await Promise.all([global.DB.getAll('rolls'), global.DB.getAll('reels')]);
      const dayRolls = (allRolls || []).filter(r => String(r.date || '').slice(0, 10) === day && r.rollNo != null && String(r.rollNo).trim() !== '')
        .sort((a, b) => Number(a.rollNo) - Number(b.rollNo));
      const firstRoll = dayRolls.length ? String(dayRolls[0].rollNo) : '—';
      const lastRoll = dayRolls.length ? String(dayRolls[dayRolls.length - 1].rollNo) : '—';
      const rollNos = new Set(dayRolls.map(r => String(r.rollNo)));
      const reels = (allReels || []).filter(r => rollNos.has(String(r.rollNo)) && Number(r.size) > 0 && Number(r.gram) > 0 && Number(r.weight) > 0 && r.quality);
      const pMap = new Map();
      reels.forEach(r => {
        const quality = App.productFamily(r.quality || '') || String(r.quality || '');
        const k = quality + '|' + Number(r.gram) + '|' + Number(r.size);
        if (!pMap.has(k)) pMap.set(k, { quality, gsm: Number(r.gram), size: Number(r.size), bales: 0, kg: 0 });
        const row = pMap.get(k); row.bales++; row.kg += Number(r.weight) || 0;
      });
      const prod = [...pMap.values()].sort((a, b) => a.quality.localeCompare(b.quality, 'ar') || a.gsm - b.gsm || a.size - b.size);
      const pBales = prod.reduce((t2, x) => t2 + x.bales, 0), pKg = prod.reduce((t2, x) => t2 + x.kg, 0);

      const vouchers = App.collectVouchers(App.state.transactions, App.state.permits)
        .filter(v => String(v.date || '').slice(0, 10) === day)
        .sort((a, b) => (parseInt(a.permitNo, 10) || 0) - (parseInt(b.permitNo, 10) || 0));
      let dRows = '', dBales = 0, dKg = 0, dNoW = 0, dCount = 0;
      vouchers.forEach(v => {
        const lines = (v.lines || []).filter(l => (Number(l.qty) || 0) > 0);
        if (!lines.length) return;
        dCount++;
        const span = lines.length;
        let voucherKg = null;
        lines.forEach(l => { if (voucherKg == null && l.weightKg != null && Number(l.weightKg) > 0) voucherKg = Number(l.weightKg); });
        if (voucherKg != null) dKg += voucherKg;
        lines.forEach((l, li) => {
          const qty = Number(l.qty) || 0;
          dBales += qty;
          if (voucherKg == null) dNoW += qty;
          dRows += '<tr>'
            + (li === 0 ? '<td rowspan="' + span + '">' + esc(v.permitNo || '—') + '</td>' : '')
            + '<td class="num">' + fmtNum(qty) + '</td>'
            + '<td class="num">' + fmtNum(Number(l.size) || 0) + '</td>'
            + '<td class="num">' + fmtNum(Number(l.gsm) || 0) + '</td>'
            + (li === 0 ? '<td class="num" rowspan="' + span + '">' + (voucherKg == null ? '—' : fmtNum(voucherKg, 3)) + '</td>' : '')
            + (li === 0 ? '<td rowspan="' + span + '">' + esc(v.customer || '') + '</td>' : '')
            + (li === 0 ? '<td rowspan="' + span + '">' + (v.cls === 'ض' ? 'ضريبي' : v.cls === 'غ' ? 'غير ضريبي' : '—') + '</td>' : '')
            + '</tr>';
        });
      });
      const company = App.companyName ? App.companyName() : '';
      const head = (title, extra) => '<div class="dbp-head"><h2>' + esc(company) + '</h2><h3>' + title + '</h3>'
        + '<div class="dbp-meta"><span>' + (ar() ? 'التاريخ' : 'Date') + ': <b>' + esc(UI.fmtDate(day)) + '</b></span>'
        + '<span>' + (ar() ? 'نطاق الرولات' : 'Rolls range') + ': <b>' + (ar() ? 'من ' : 'from ') + esc(firstRoll) + (ar() ? ' إلى ' : ' to ') + esc(lastRoll) + '</b></span>'
        + (extra ? '<span>' + extra + '</span>' : '') + '</div></div>';
      let box = document.querySelector('.doc-both-print');
      if (!box) { box = document.createElement('div'); box.className = 'doc-both-print'; document.body.appendChild(box); }
      box.innerHTML = head(ar() ? 'تقرير الصرف' : 'Dispatch report',
          (ar() ? 'الأذون: ' : 'Vouchers: ') + fmtNum(dCount) + ' · ' + (ar() ? 'البكر: ' : 'Bales: ') + fmtNum(dBales)
          + ' · ' + (ar() ? 'الوزن المسجل: ' : 'Recorded weight: ') + fmtNum(dKg, 3) + ' ' + t('kg')
          + (dNoW ? ' · ' + fmtNum(dNoW) + (ar() ? ' بلا وزن مسجل' : ' without weight') : ''))
        + '<table class="dbp-table"><thead><tr>'
        + '<th>' + (ar() ? 'رقم الإذن' : 'Voucher') + '</th><th>' + (ar() ? 'العدد' : 'Qty') + '</th><th>' + (ar() ? 'المقاس' : 'Size') + '</th>'
        + '<th>' + (ar() ? 'الجرام' : 'GSM') + '</th><th>' + (ar() ? 'الوزن' : 'Weight') + '</th><th>' + (ar() ? 'العميل' : 'Customer') + '</th>'
        + '<th>' + (ar() ? 'التصنيف' : 'Class') + '</th></tr></thead><tbody>'
        + (dRows || '<tr><td colspan="7">' + (ar() ? 'لا توجد أذون صرف في هذا اليوم' : 'No dispatch vouchers for this day') + '</td></tr>')
        + '</tbody><tfoot><tr><th colspan="1">' + (ar() ? 'الإجمالي' : 'Total') + '</th><th class="num">' + fmtNum(dBales) + '</th><th colspan="2"></th><th class="num">' + fmtNum(dKg, 3) + '</th><th colspan="2">' + (dNoW ? fmtNum(dNoW) + (ar() ? ' بلا وزن' : ' no weight') : '') + '</th></tr></tfoot></table>'
        + '<div class="dbp-break"></div>'
        + head(ar() ? 'تقرير الإنتاج' : 'Production report',
          (ar() ? 'البكر: ' : 'Bales: ') + fmtNum(pBales) + ' · ' + (ar() ? 'الوزن: ' : 'Weight: ') + fmtNum(pKg, 2) + ' ' + t('kg'))
        + '<table class="dbp-table"><thead><tr><th>' + (ar() ? 'الصنف' : 'Product') + '</th><th>' + (ar() ? 'الجرام' : 'GSM') + '</th><th>' + (ar() ? 'المقاس' : 'Size') + '</th>'
        + '<th>' + (ar() ? 'عدد البكر' : 'Bales') + '</th><th>' + (ar() ? 'الوزن (كجم)' : 'Weight (kg)') + '</th></tr></thead><tbody>'
        + (prod.length ? prod.map(x => '<tr><td>' + esc(x.quality) + '</td><td class="num">' + fmtNum(x.gsm) + '</td><td class="num">' + fmtNum(x.size) + '</td><td class="num">' + fmtNum(x.bales) + '</td><td class="num">' + fmtNum(x.kg, 2) + '</td></tr>').join('') : '<tr><td colspan="5">' + (ar() ? 'لا يوجد إنتاج مسجل في هذا اليوم' : 'No production recorded') + '</td></tr>')
        + '</tbody><tfoot><tr><th colspan="3">' + (ar() ? 'إجمالي الإنتاج' : 'Production total') + '</th><th class="num">' + fmtNum(pBales) + '</th><th class="num">' + fmtNum(pKg, 2) + '</th></tr></tfoot></table>';
      document.body.classList.add('doc-both-printing');
      setTimeout(() => { global.print(); document.body.classList.remove('doc-both-printing'); }, 150);
    });

    const expBtn = host.querySelector('#docs-exp');
    if (expBtn) expBtn.addEventListener('click', () => {
      const headers = [t('docNo'), t('customer'), t('date'), t('classification'), ar() ? 'الحالة' : 'Status',
        t('quality'), t('gsm'), t('size'), t('outQty'), `${t('voucherWeight')} (${t('kg')})`];
      const rows = [];
      for (const d of docs) {
        for (const l of d.lines) {
          rows.push([d.permitNo || '', d.customer, d.date, (d.cls && CLS_LABEL[d.cls]) || '',
            d.status === 'draft' ? (ar() ? 'مسودة' : 'draft') : (d.kind === 'permit' ? (ar() ? 'معتمد' : 'approved') : (ar() ? 'مستورد' : 'imported')),
            l.family, l.gsm == null ? '' : l.gsm, l.size, l.qty,
            l.weightKg != null ? l.weightKg : '']);
        }
      }
      global.EXCEL.exportReportAOA(t('issuedocs'), headers, rows, null, 'اذون_الصرف');
      toast(ar() ? 'تم تنزيل ملف الإكسل' : 'Excel downloaded', 'ok');
    });

    applyFilters();
  }

  /* ================= نموذج الإذن (مسودة + اعتماد + اختيار البكر) ================= */
  function bakerIssueForm(host, editTarget) {
    /* editTarget: null → إذن جديد | {kind:'permit', voucher} → مسودة/معتمد | {kind:'legacy', voucher} → إذن قديم مستورد */
    const isEdit = !!editTarget;
    const kind = editTarget ? editTarget.kind : null;
    const voucher = editTarget ? editTarget.voucher : null;
    const families = familyOptionsOf();
    const customers = customerOptionsOf();
    let docNoDirty = false;
    let classification = voucher && voucher.cls ? voucher.cls : 'ض';
    let initialLines = [];

    if (kind === 'permit') {
      initialLines = (voucher.lines || []).map((l) => ({
        quality: l.family || familyOf(l.quality), gsm: l.gsm, weight: l.weight,
        size: l.size, qty: l.qty, reelIds: (l.reelIds || []).slice(),
      }));
    } else if (kind === 'legacy') {
      classification = voucher.cls || 'ض';
      const sub = new Map();
      for (const r of voucher.rows) {
        const key = global.CALC.comboGroupWOf(r);
        if (!sub.has(key)) sub.set(key, { quality: familyOf(r.quality), gsm: r.gsm, weight: r.weight, sizes: [], sizeMap: new Map() });
        const g2 = sub.get(key);
        const sk = String(r.size);
        const qty = Number(r.outQty) || 0;
        const cur = g2.sizeMap.get(sk);
        if (cur) cur.qty = global.CALC.round6(cur.qty + qty);
        else { const line = { size: r.size, qty }; g2.sizeMap.set(sk, line); g2.sizes.push(line); }
      }
      initialLines = [...sub.values()];
      initialLines.forEach((g2) => { delete g2.sizeMap; g2.sizes.sort((a, b) => (Number(a.size) || 0) - (Number(b.size) || 0)); });
    }

    host.innerHTML = `
      <div class="page-head"><h2>${isEdit
        ? (ar() ? `تعديل إذن صرف ${voucher ? esc(voucher.permitNo || '') : ''}` : 'Edit issue permit')
        : `${ar() ? 'إذن صرف جديد' : 'New issue permit'}`}</h2>
        <div class="head-actions"><button class="btn btn-ghost" id="bi-back">← ${t('issuedocs')}</button></div></div>
      <div class="card form-card">
        <p class="muted small form-sub">${ar()
          ? 'نوع الإذن (ضريبي/غير ضريبي) لكل نوع تسلسل مستقل — يُقترح الرقم التالي تلقائيًا ويُمنع التكرار داخل النوع. يمكن حفظ الإذن كمسودة دون أي خصم، ثم اعتماده ليُخصم من الرصيد وتتغير حالة البكر المحددة إلى «مصروفة». عند تحديد بكر فعلية يُحسب الوزن من أوزانها الحقيقية.'
          : 'Tax / non-tax sequences are independent. Save as draft (no deduction) then approve to deduct stock and flip the selected reels to «dispatched».'}</p>
        <form id="bi-form" novalidate>
          <div class="form-grid">
            <label class="field"><span>${t('date')} *</span>
              <input type="date" id="bi-date" required value="${esc(voucher ? voucher.date : todayISO())}"></label>
            <label class="field"><span>${t('customer')} *</span>
              <input type="text" id="bi-customer" list="bi-cust-list" required placeholder="${ar() ? 'اسم العميل' : 'customer name'}"
                value="${esc(voucher ? (voucher.customer || '') : '')}">
              <datalist id="bi-cust-list">${customers.map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist></label>
            <div class="field"><span>${t('classification')} *</span>
              <div class="seg-control" id="bi-cls">
                <button type="button" data-cls="ض" class="${classification === 'ض' ? 'active' : ''}">${t('tax')}</button>
                <button type="button" data-cls="غ" class="${classification === 'غ' ? 'active' : ''}">${t('nontax')}</button>
              </div></div>
            <label class="field"><span>${t('docNo')} *</span>
              <input type="text" id="bi-docno" required autocomplete="off" value="${esc(voucher ? (voucher.permitNo || '') : '')}">
              <span class="muted small" id="bi-docno-hint">${ar() ? 'يُقترح تلقائيًا — يمكن تعديله' : 'suggested automatically — editable'}</span></label>
            <label class="field field-wide"><span>${t('notes')}</span>
              <input type="text" id="bi-notes" value="${esc(voucher ? (voucher.notes || '') : '')}"></label>
          </div>
          <section class="field field-wide" id="bi-groups-section">
            <div class="card-head-row"><strong>${ar() ? 'تفاصيل الصرف — ترتيب الأعمدة: العدد، المقاس، الجرام، الصنف' : 'Issue details'}</strong>
              <button type="button" class="btn btn-ghost" id="bi-add-group">+ ${ar() ? 'إضافة وزن' : 'Add weight'}</button></div>
            <div id="bi-groups"></div>
          </section>
          <div class="form-hint" id="bi-hint"></div>
          <div class="form-error" id="bi-error" role="alert"></div>
          <div class="form-actions">
            <button type="submit" class="btn btn-primary" id="bi-approve">${isEdit && kind === 'permit' && voucher.status === 'approved'
              ? (ar() ? 'حفظ التعديل وإعادة الاعتماد' : 'Save & re-approve')
              : (ar() ? 'اعتماد وصرف من الرصيد' : 'Approve & deduct')}</button>
            <button type="button" class="btn btn-outline" id="bi-draft">${kind === 'legacy'
              ? (ar() ? 'حفظ كإذن (كالوضع القديم)' : 'Save (legacy)')
              : (ar() ? 'حفظ كمسودة (بدون خصم)' : 'Save draft (no deduction)')}</button>
            <button type="button" class="btn btn-ghost" id="bi-cancel">${t('cancel')}</button>
          </div>
        </form>
      </div>`;

    const form = host.querySelector('#bi-form');
    const groupsHost = host.querySelector('#bi-groups');
    const docNoIn = host.querySelector('#bi-docno');
    host.querySelector('#bi-back').addEventListener('click', () => App.navigate('issuedocs'));

    let clsManual = false;
    const suggestDocNo = async () => {
      if (isEdit) return;
      const n = await global.TX.nextDocNumbers((host.querySelector('#bi-date') || {}).value || '');
      docNoIn.value = String(classification === 'ض' ? n.tax : n.nontax);
      docNoDirty = false;
    };
    host.querySelectorAll('#bi-cls button').forEach((b) => b.addEventListener('click', () => {
      classification = b.dataset.cls;
      clsManual = true;
      host.querySelectorAll('#bi-cls button').forEach((x) => x.classList.toggle('active', x === b));
      suggestDocNo();
    }));
    docNoIn.addEventListener('input', () => {
      docNoDirty = true;
      if (clsManual) return;
      const n = Number(String(docNoIn.value || '').replace(/[^0-9]/g, ''));
      if (!Number.isFinite(n) || n <= 0) return;
      const want = n <= 50 ? 'غ' : 'ض';
      if (want === classification) return;
      classification = want;
      host.querySelectorAll('#bi-cls button').forEach((x) => x.classList.toggle('active', x.dataset.cls === want));
    });

    let refreshTotalsFn = null; /* يُربط بعد تعريف refreshTotals — يمنع التدابق */
    /* ---------- سطور الإذن: العدد | المقاس | الجرام | الصنف + اختيار البكر ---------- */
    const makeLineEl = (def) => {
      const d0 = def || { quality: families[0] || '', gsm: '', weight: '', size: '', qty: '', reelIds: [] };
      const g = el(`<div class="issue-line">
        <div class="form-grid issue-line-grid">
          <label class="field"><span>${ar() ? 'العدد (عدد البكر)' : 'Qty (bales)'} *</span>
            <input class="l-qty" type="number" min="1" step="1" placeholder="0" value="${esc(d0.qty == null ? '' : d0.qty)}"></label>
          <label class="field"><span>${t('size')} *</span>
            <input class="l-size" type="number" min="1" step="any" placeholder="100" value="${esc(d0.size == null ? '' : d0.size)}"></label>
          <label class="field"><span>${t('gsm')} *</span>
            <input class="l-gsm" type="number" min="1" step="any" list="bi-gsm-list" placeholder="125" value="${esc(d0.gsm == null ? '' : d0.gsm)}"></label>
          <label class="field"><span>${t('quality')} *</span>
            <select class="l-quality">${families.map((f) => `<option value="${esc(App.productStorageName(f))}" ${App.productStorageName(d0.quality) === App.productStorageName(f) ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select></label>
          <label class="field"><span>${ar() ? 'وزن البكر (اختياري — إجمالي وزن السطر)' : 'Bales weight (optional — line total)'}</span>
            <input class="l-weight" type="number" min="0.001" step="0.001" placeholder="${ar() ? 'تقديري إن تُرك فارغًا' : ''}" value="${esc(d0.weight == null ? '' : d0.weight)}"></label>
          <div class="field line-del"><span>&nbsp;</span>
            <button type="button" class="btn btn-ghost l-remove" title="${ar() ? 'حذف السطر' : 'Remove'}">✕</button>
          </div>
        </div>
        <div class="line-extra">
          <button type="button" class="btn btn-ghost l-pick">${ar() ? 'تحديد البكر من المخزون' : 'Pick reels'}</button>
        </div>
        <div class="reel-picker" hidden></div>
        <div class="line-meta muted small"></div>
      </div>`);

      /* وزن البكر عنوان المجموعة: حقل الوزن داخل السطر يبقى للقراءة فقط ومخفيًا */
      const _wf = g.querySelector('.l-weight');
      if (_wf && _wf.closest('.field')) { _wf.closest('.field').classList.add('wg-hide'); _wf.closest('.field').style.display = 'none'; }

      const picker = g.querySelector('.reel-picker');
      const meta = g.querySelector('.line-meta');
      const readLine = () => ({
        quality: g.querySelector('.l-quality').value,
        gsm: g.querySelector('.l-gsm').value === '' ? null : Number(g.querySelector('.l-gsm').value),
        weight: g.querySelector('.l-weight').value === '' ? null : Number(g.querySelector('.l-weight').value),
        size: g.querySelector('.l-size').value === '' ? null : Number(g.querySelector('.l-size').value),
        qty: Number(g.querySelector('.l-qty').value) || 0,
        reelIds: (g._selectedReels || []).map((r) => r.id),
      });

      /* تحديث ميتا السطر فقط — لا يستدعي refreshTotals إطلاقًا (منع تدابق) */
      const refreshMeta = () => {
        const sel = g._selectedReels || [];
        if (sel.length) {
          const w = global.CALC.round6(sel.reduce((s, r) => s + (Number(r.weight) || 0), 0));
          meta.innerHTML = `${ar() ? 'بكر محددة' : 'Reels selected'}: <strong>${fmtNum(sel.length)}</strong> — ${ar() ? 'الوزن الفعلي' : 'actual weight'}: <strong>${fmtNum(w, 3)}</strong> ${t('kg')} (${ar() ? 'من رولات' : 'from rolls'} ${esc([...new Set(sel.map((r) => r.rollNo))].slice(0, 6).map(fmtNum).join('، '))}${sel.length > 6 ? '…' : ''})`;
          g.querySelector('.l-qty').value = sel.length;
          g.querySelector('.l-qty').readOnly = true;
        } else {
          meta.textContent = '';
          g.querySelector('.l-qty').readOnly = false;
          const l = readLine();
          if (l.quality && l.gsm && l.size) {
            const bal = App.balanceOf(l.quality, l.gsm, l.size);
            let txt = `${ar() ? 'المتاح' : 'Available'}: ${fmtNum(bal.net)}`;
            if (l.qty > bal.net) txt += ` — ${ar() ? 'أكبر من المتاح' : 'exceeds available'}`;
            meta.textContent = txt;
          }
        }
      };

      g.querySelector('.l-remove').addEventListener('click', () => {
        if (groupsHost.querySelectorAll('.issue-line').length === 1) {
          g.querySelectorAll('input').forEach((i) => { i.value = ''; });
          g._selectedReels = [];
        } else {
 const wgEl = g.closest('.issue-wgroup');
 g.remove();
 if (wgEl) {
 const keepW = (wgEl.querySelector('.w-total') || {}).value;
 const firstLeft = wgEl.querySelector('.issue-line');
 if (!firstLeft) { if (groupsHost.querySelectorAll('.issue-wgroup').length > 1) wgEl.remove(); }
 else if (keepW !== undefined && String(keepW).trim() !== '') { setGroupTotal(wgEl, keepW); paintGroupSub(wgEl); }
 }
 }
 refreshTotals();
      });
      ['l-size', 'l-gsm', 'l-qty'].forEach((cls2) => g.querySelector('.' + cls2).addEventListener('input', refreshMeta));
      g.querySelector('.l-quality').addEventListener('change', refreshMeta);

      const showPicker = async () => {
        const l = readLine();
        if (!l.quality || !l.gsm || !l.size) {
          toast(ar() ? 'أكمل الصنف والجرام والمقاس أولًا لعرض البكر المتاحة' : 'Complete product, GSM and size first', 'warn');
          return;
        }
        const reels = await global.TX.findAvailableReels(l.quality, l.gsm, l.size);
        const selected = new Set((g._selectedReels || []).map((r) => r.id));
        picker.hidden = false;
        if (!reels.length) {
          picker.innerHTML = `<div class="muted small" style="padding:.4rem">${ar() ? 'لا توجد بكر متاحة (متتبعة) لهذا الصنف/الجرام/المقاس — يمكنك الصرف كحركة كمية بدون تحديد بكر.' : 'No tracked reels available — issue as quantity movement.'}</div>`;
          return;
        }
        picker.innerHTML = `
          <div class="picker-head">
            <strong>${ar() ? 'البكر المتاحة' : 'Available reels'} (${fmtNum(reels.length)})</strong>
            <span class="muted small">${ar() ? 'حدد البكر لصرفها بأوزانها الفعلية — العدد يُحسب تلقائيًا' : 'select reels for actual weights'}</span>
            <div class="picker-actions">
              <input type="number" class="pk-n" min="1" max="${reels.length}" value="${Math.min(reels.length, Math.max(1, Number(g.querySelector('.l-qty').value) || 1))}" title="${ar() ? 'عدد البكر' : 'count'}">
              <button type="button" class="btn btn-ghost pk-first">${ar() ? 'تحديد أول' : 'Select first'}</button>
              <button type="button" class="btn btn-ghost pk-clear">${ar() ? 'إلغاء التحديد' : 'Clear'}</button>
              <button type="button" class="btn btn-primary pk-done">${t('close')}</button>
            </div>
          </div>
          <div class="picker-list">${reels.map((r) => `
            <label class="pk-item"><input type="checkbox" data-id="${esc(r.id)}" ${selected.has(r.id) ? 'checked' : ''}>
              <span class="pk-code" dir="ltr">${fmtNum(r.rollNo)}/${fmtNum(r.reelNo)}</span>
              <span>${ar() ? 'مقاس' : 'size'} ${fmtNum(r.size)}</span>
              <span>${fmtNum(r.weight, 3)} ${t('kg')}</span>
              <span>${fmtNum(r.gram)} ${t('gsm')}</span>
            </label>`).join('')}</div>`;
        const syncSel = () => {
          const ids = [...picker.querySelectorAll('input[type=checkbox]:checked')].map((c) => c.dataset.id);
          g._selectedReels = reels.filter((r) => ids.includes(r.id));
          refreshMeta();
          if (typeof refreshTotalsFn === 'function') refreshTotalsFn();
        };
        picker.addEventListener('change', (e) => { if (e.target.type === 'checkbox') syncSel(); });
        picker.querySelector('.pk-first').addEventListener('click', () => {
          const n = Math.max(1, Math.min(reels.length, Number(picker.querySelector('.pk-n').value) || 1));
          picker.querySelectorAll('input[type=checkbox]').forEach((c, i) => { c.checked = i < n; });
          syncSel();
        });
        picker.querySelector('.pk-clear').addEventListener('click', () => {
          picker.querySelectorAll('input[type=checkbox]').forEach((c) => { c.checked = false; });
          syncSel();
        });
        picker.querySelector('.pk-done').addEventListener('click', () => { picker.hidden = true; });
      };
      g.querySelector('.l-pick').addEventListener('click', showPicker);

      g._selectedReels = (d0.reelIds || []).map((id) => ({ id })); /* resolved below */
      g._readLine = readLine;
      g._refreshMeta = refreshMeta;
      return g;
    };

    const datalistWrap = el(`<div><datalist id="bi-gsm-list">${App.knownGsms(null).map((x) => `<option value="${esc(x)}"></option>`).join('')}</datalist></div>`);
    host.appendChild(datalistWrap);

    /* resolve preselected reel ids to reel records (edit mode) */
    const preselectReels = async () => {
      if (!initialLines.some((l) => (l.reelIds || []).length)) return;
      const all = await global.DB.getAll('reels');
      const byId = new Map(all.map((r) => [r.id, r]));
      const lineEls = groupsHost.querySelectorAll('.issue-line');
      initialLines.forEach((l, i) => {
        const g = lineEls[i];
        if (!g) return;
        g._selectedReels = (l.reelIds || []).map((id) => byId.get(id)).filter(Boolean);
      });
      refreshTotals();
    };

    const renumber = () => {
      groupsHost.querySelectorAll('.issue-line .l-index').forEach((elm, i) => {
        elm.textContent = `${ar() ? 'سطر' : 'Line'} ${fmtNum(i + 1)}`;
      });
    };
    /* وزن البكر = عنوان مجموعة، وتحته سطوره. السطر الأول يحمل وزن المجموعة
       (نموذج التخزين الحالي: الوزن على أول سطر، وبقية السطور بلا وزن). */
    const setGroupTotal = (wg, val) => {
      const rows = wg.querySelectorAll('.issue-line');
      const first = rows[0];
      if (!first) return;
      const wIn = first.querySelector('.l-weight');
      if (wIn) { wIn.value = val === '' || val == null ? '' : String(val); wIn.dispatchEvent(new Event('input', { bubbles: true })); }
    };
    const paintGroupSub = (wg) => {
      const sub = wg.querySelector('.wg-sub');
      if (!sub) return;
      let bales = 0;
      wg.querySelectorAll('.issue-line').forEach((r) => { bales += Number(r.querySelector('.l-qty').value) || 0; });
      const wEl = wg.querySelector('.w-total');
      const wt = wEl ? wEl.value : '';
      sub.textContent = (ar() ? 'إجمالي البكر: ' : 'bales: ') + fmtNum(bales) + (ar() ? ' بكرة' : '') + (wt !== '' ? (ar() ? ' — الوزن: ' : ' — weight: ') + fmtNum(Number(wt), 3) + ' ' + t('kg') : '');
    };
    const addGroup = (def) => {
      const wg = el(`<div class="issue-wgroup">
        <div class="wg-head">
          <label class="wg-weight"><span>${ar() ? 'وزن البكر' : 'Bales weight'}</span>
            <input class="w-total" type="number" min="0" step="0.001" inputmode="decimal" placeholder="${ar() ? 'إجمالي وزن البكر' : 'total for this weight'}" value="${esc(def && def.weight != null ? def.weight : '')}"></label>
          <div class="wg-actions">
            <button type="button" class="btn btn-ghost wg-add">+ ${ar() ? 'إضافة مقاس' : 'Add size'}</button>
            <button type="button" class="btn btn-ghost wg-del" title="${ar() ? 'حذف الوزن' : 'Remove weight'}">✕</button>
          </div>
        </div>
        <div class="wg-rows"></div>
        <div class="wg-sub muted small"></div>
      </div>`);
      groupsHost.appendChild(wg);
      const rowsHost = wg.querySelector('.wg-rows');
      rowsHost.appendChild(makeLineEl(def));
      wg.querySelector('.w-total').addEventListener('input', (e) => { setGroupTotal(wg, e.target.value); paintGroupSub(wg); refreshTotals(); });
      wg.querySelector('.wg-add').addEventListener('click', () => { rowsHost.appendChild(makeLineEl(null)); paintGroupSub(wg); refreshTotals(); });
      wg.querySelector('.wg-del').addEventListener('click', () => {
        if (groupsHost.querySelectorAll('.issue-wgroup').length === 1) { toast(ar() ? 'الإذن لازم يكون فيه وزن واحد على الأقل' : 'Keep at least one weight', 'warn'); return; }
        wg.remove(); refreshTotals();
      });
      rowsHost.addEventListener('input', () => paintGroupSub(wg));
      paintGroupSub(wg);
      return wg;
    };
    const addLine = (def) => {
      const wgs = groupsHost.querySelectorAll('.issue-wgroup');
      const last = wgs[wgs.length - 1];
      if (!last) return addGroup(def);
      const row = makeLineEl(def);
      last.querySelector('.wg-rows').appendChild(row);
      paintGroupSub(last);
      return row;
    };
    host.querySelector('#bi-add-group').addEventListener('click', () => { addGroup(null); refreshTotals(); });

    if (initialLines.length) initialLines.forEach((l) => addGroup(l));
    else addGroup(null);

    function refreshTotals() {
      let grand = 0, actualW = 0, recordedW = 0, estLines = 0;
      groupsHost.querySelectorAll('.issue-line').forEach((g) => {
        const sel = g._selectedReels || [];
        const qty = sel.length || (Number(g.querySelector('.l-qty').value) || 0);
        if (sel.length) actualW += sel.reduce((s, r) => s + (Number(r.weight) || 0), 0);
        else {
          const w = g.querySelector('.l-weight').value === '' ? null : Number(g.querySelector('.l-weight').value);
          if (w != null) recordedW += w; /* وزن البكر إجمالي السطر */
          else {
 /* سطر داخل مجموعة لها وزن لا يُعدّ "بلا وزن مسجل": الوزن محمول في عنوان مجموعته */
 const wgEl = g.closest('.issue-wgroup');
 const wgW = wgEl ? (wgEl.querySelector('.w-total') || {}).value : '';
 if (qty > 0 && !(wgW !== undefined && String(wgW).trim() !== '')) estLines += qty;
 }
        }
        grand += qty;
      });
      const hint = host.querySelector('#bi-hint');
      if (hint) {
        const estW = Math.round(estLines * 7.5 * 1000) / 1000; /* تقديري بالمعامل الرسمي */
        hint.innerHTML = `${t('totalRolls')}: <strong>${fmtNum(global.CALC.round6(grand))}</strong> ${t('rolls')}
          &nbsp;•&nbsp; ${t('voucherWeight')}: <strong>${fmtNum(global.CALC.round6(actualW + recordedW), 3)}</strong> ${t('kg')}${estLines ? ` <span class="muted small">+ ${ar() ? 'تقديري' : 'estimated'} ${fmtNum(estW, 3)} ${ar() ? 'كجم لـ' : 'for'} ${fmtNum(estLines)} ${ar() ? 'بكرة بلا وزن مسجل' : 'weightless bales'}</span>` : ''}`;
      }
      groupsHost.querySelectorAll('.issue-line').forEach((g) => g._refreshMeta && g._refreshMeta());
    }
    refreshTotalsFn = refreshTotals;
    groupsHost.addEventListener('input', (e) => { if (e.target.matches('input')) refreshTotals(); });
    Promise.resolve().then(() => { preselectReels().then(refreshTotals); });

    /* ---------- read all lines ---------- */
    function readDoc() {
      const lines = [];
      let invalid = false;
      groupsHost.querySelectorAll('.issue-line').forEach((g) => {
        const quality = g.querySelector('.l-quality').value;
        const gsm = g.querySelector('.l-gsm').value === '' ? null : Number(g.querySelector('.l-gsm').value);
        const weight = g.querySelector('.l-weight').value === '' ? null : Number(g.querySelector('.l-weight').value);
        const size = g.querySelector('.l-size').value === '' ? null : Number(g.querySelector('.l-size').value);
        const sel = g._selectedReels || [];
        const qty = sel.length ? sel.length : (Number(g.querySelector('.l-qty').value) || 0);
        const reelIds = sel.map((r) => r.id);
        if (!quality || !Number.isFinite(gsm) || gsm <= 0 || !Number.isFinite(size) || size <= 0 || qty <= 0) invalid = true;
        lines.push({ quality, gsm, weight, size, qty, reelIds, weightKg: sel.length ? global.CALC.round6(sel.reduce((s, r) => s + (Number(r.weight) || 0), 0)) : null });
      });
      return {
        date: host.querySelector('#bi-date').value,
        customer: host.querySelector('#bi-customer').value.trim(),
        notes: host.querySelector('#bi-notes').value.trim(),
        docNo: docNoIn.value.trim(),
        cls: classification,
        lines,
        invalid,
      };
    }

    /* إعادة الإرسال بعد فشل اعتماد سابق تحدّث مسودة المستخدم نفسها
       (نفس الرقم + نفس التصنيف + نفس العميل) بدل رفضها كتكرار */
    const findOwnDraft = (doc) => (App.state.permits || []).find((p) => p.status === 'draft'
      && p.cls === doc.cls
      && String(p.permitNo || '').trim() === doc.docNo
      && (p.customer || '') === doc.customer);

    /* ---------- save: draft / approve / legacy ---------- */
    host.querySelector('#bi-cancel').addEventListener('click', () => App.navigate('issuedocs'));

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const errBox = host.querySelector('#bi-error');
      errBox.textContent = '';
      const doc = readDoc();
      const problems = [];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(doc.date)) problems.push(ar() ? 'التاريخ مطلوب بصيغة صحيحة' : 'Valid date required');
      if (!doc.customer) problems.push(ar() ? 'اسم العميل مطلوب' : 'Customer name required');
      if (!doc.docNo) problems.push(ar() ? 'رقم الإذن مطلوب' : 'Document number required');
      if (!doc.lines.length || doc.invalid) problems.push(ar() ? 'أكمل كل سطر: الصنف والجرام والمقاس وعدد أكبر من صفر' : 'Complete every line');
      const seenKey = new Set();
      for (const l of doc.lines) {
        const k = `${l.quality}|${l.gsm}|${l.size}`;
        if (seenKey.has(k)) problems.push(ar() ? `نفس المجموعة (الصنف/الجرام/المقاس ${l.size}) مكررة — اجمع العدد في سطر واحد` : `Duplicate line (${l.size})`);
        seenKey.add(k);
      }
      if (problems.length) {
        errBox.innerHTML = problems.map((p) => `• ${esc(p)}`).join('<br>');
        return;
      }
      try {
        if (kind === 'legacy') {
          /* إذن قديم مستورد — نفس مسار التوافق القديم */
          const pendingRows = [];
          for (const l of doc.lines) {
            pendingRows.push({
              date: doc.date, quality: l.quality, gsm: l.gsm, size: l.size,
              customer: doc.customer, permitNo: doc.docNo, addQty: 0, outQty: l.qty,
              weight: l.weight, settlement: doc.cls, notes: doc.notes, source: voucher.source || 'excel',
            });
          }
          await global.TX.replaceIssueVoucher(voucher, pendingRows, doc.cls, doc.docNo);
          toast(ar() ? 'تم تحديث الإذن وتحديث الرصيد تلقائيًا' : 'voucher updated', 'ok');
        } else if (kind === 'permit' && voucher.status === 'approved') {
          await global.TX.replacePermit(voucher.permitId, doc);
          toast(ar() ? `تم تعديل الإذن ${doc.docNo} وإعادة احتساب الصرف والرصيد` : 'permit updated & re-approved', 'ok');
        } else {
          /* مسودة جديدة أو تعديل مسودة ثم اعتماد */
          let saved;
          if (kind === 'permit') saved = await global.TX.updatePermitDraft(voucher.permitId, doc);
          else {
            const own = findOwnDraft(doc);
            saved = own ? await global.TX.updatePermitDraft(own.id, doc) : await global.TX.savePermitDraft(doc);
          }
          await global.TX.approvePermit(saved.id);
          toast(ar() ? `تم اعتماد الإذن ${doc.docNo} وخصم ${fmtNum(doc.lines.reduce((s, l) => s + l.qty, 0))} بكرة من الرصيد` : 'permit approved', 'ok');
        }
        await App.refresh();
        App.navigate('issuedocs');
      } catch (e) {
        if (e && e.type === 'validation') {
          errBox.innerHTML = e.errors.map((x) => `• ${esc(x)}`).join('<br>');
        } else {
          errBox.textContent = String(e.message || e);
          console.error(e);
        }
      }
    });

    host.querySelector('#bi-draft').addEventListener('click', async () => {
      const errBox = host.querySelector('#bi-error');
      errBox.textContent = '';
      const doc = readDoc();
      const problems = [];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(doc.date)) problems.push(ar() ? 'التاريخ مطلوب بصيغة صحيحة' : 'Valid date required');
      if (!doc.customer) problems.push(ar() ? 'اسم العميل مطلوب' : 'Customer name required');
      if (!doc.docNo) problems.push(ar() ? 'رقم الإذن مطلوب' : 'Document number required');
      if (!doc.lines.length || doc.invalid) problems.push(ar() ? 'أكمل كل سطر قبل الحفظ' : 'Complete every line');
      if (problems.length) {
        errBox.innerHTML = problems.map((p) => `• ${esc(p)}`).join('<br>');
        return;
      }
      try {
        if (kind === 'permit') {
          const saved = await global.TX.updatePermitDraft(voucher.permitId, doc);
          toast(ar() ? `تم تحديث المسودة ${saved.permitNo} — لا خصم قبل الاعتماد` : 'draft updated', 'ok');
        } else if (kind === 'legacy') {
          /* المسودة غير متاحة للأذون القديمة — استخدم زر الاعتماد */
          errBox.textContent = ar() ? 'الأذون المستوردة تُحفظ مباشرة (كالوضع القديم) — استخدم زر الاعتماد/الحفظ.' : '';
          return;
        } else {
          const own = findOwnDraft(doc);
          const saved = own ? await global.TX.updatePermitDraft(own.id, doc) : await global.TX.savePermitDraft(doc);
          toast(ar() ? `تم حفظ مسودة الإذن ${saved.permitNo} — لا خصم من الرصيد قبل الاعتماد` : 'draft saved', 'ok');
        }
        await App.refresh();
        App.navigate('issuedocs');
      } catch (e) {
        errBox.innerHTML = (e && e.errors ? e.errors : [String(e.message || e)]).map((x) => `• ${esc(x)}`).join('<br>');
      }
    });

    suggestDocNo();
  }

  function familyOptionsOf() { return App.productFamilies(); }
  function customerOptionsOf() {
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
    return [...seen.keys()].filter((k) => k !== 'الإنتاج').sort((a, b) => a.localeCompare(b, 'ar'));
  }

  /* ================= إذن صرف — عرض/طباعة A4 من اللقطة المحفوظة ================= */
  function renderIssuedoc(host) {
    const d = App.pendingDoc;
    if (!d) { host.innerHTML = '<div class="card error-card">لم يتم تحديد إذن — ارجع إلى أذون الصرف.</div>'; return; }
    const company = App.companyName();

    /* جدول الإذن: العدد | المقاس | الجرام | الصنف — مجمّعًا من اللقطة المحفوظة */
    const lineMap = new Map();
    const weightMap = new Map();
    for (const l of d.lines) {
      const lk = [l.family || familyOf(l.quality), String(l.gsm), String(l.size)].join('||');
      const line = lineMap.get(lk) || { family: l.family || familyOf(l.quality), gsm: l.gsm, size: l.size, qty: 0, wKg: 0, estKg: 0, estBales: 0 };
      line.qty += Number(l.qty) || 0;
      /* وزن السطر: أوزان بكراته كما هي مسجلة، وما لا وزن له يُقدَّر ويُعلَّم */
      if (l.weightKg != null) line.wKg += Number(l.weightKg) || 0;
      else if (Number(l.weight) > 0) line.wKg += Number(l.weight) || 0; /* وزن السطر كما أُدخل */
      else {
        line.estBales += Number(l.qty) || 0;
        line.estKg = global.CALC.round6((line.estKg || 0) + (Number(l.qty) || 0) * (Number(l.size) || 0) * (Number(App.state.settings.weightFactor) || 0));
      }
      lineMap.set(lk, line);
      const wk = [l.family || familyOf(l.quality), String(l.gsm)].join('||');
      const wf = App.state.settings.weightFactor;
      const wg = weightMap.get(wk) || { family: l.family || familyOf(l.quality), gsm: l.gsm, bales: 0, weightKg: 0, estBales: 0, estKg: 0 };
      wg.bales += Number(l.qty) || 0;
      if (l.weightKg != null) wg.weightKg += l.weightKg;
      else if (Number(l.weight) > 0) wg.weightKg += Number(l.weight); /* وزن البكر = إجمالي السطر، لا يُضرب في العدد */
      else {
        /* وزن تقديري واضح التمييز: المقاس × الكمية × المعامل (نفس طريقة التطبيق) */
        wg.estBales += Number(l.qty) || 0;
        wg.estKg = global.CALC.round6((wg.estKg || 0) + (Number(l.qty) || 0) * (Number(l.size) || 0) * wf);
      }
      weightMap.set(wk, wg);
    }
    const printGroups = [...weightMap.values()].sort((a, b) =>
      String(a.family).localeCompare(String(b.family), 'ar') || (Number(a.gsm) || 0) - (Number(b.gsm) || 0));
    const printRows = [...lineMap.values()].sort((a, b) =>
      String(a.family).localeCompare(String(b.family), 'ar') ||
      (Number(a.gsm) || 0) - (Number(b.gsm) || 0) ||
      (Number(a.size) || 0) - (Number(b.size) || 0));

    const printTable = `
      <table class="rp-table doc-issue-table">
        <thead><tr>
          <th>${ar() ? 'العدد' : 'Quantity'}</th>
          <th>${t('size')}</th>
          <th>${t('gsm')}</th>
          <th>${ar() ? 'الصنف' : 'Product'}</th>
          <th>${ar() ? 'وزن السطر (كجم)' : 'Line weight (kg)'}</th>
        </tr></thead>
        <tbody>${printRows.map((row) => `<tr>
          <td>${fmtNum(row.qty)}</td><td>${row.size == null ? '—' : fmtNum(row.size)}</td>
          <td>${row.gsm == null ? '—' : fmtNum(row.gsm)}</td><td>${esc(row.family || '—')}</td>
          <td>${((row.wKg || 0) > 0 ? fmtNum(global.CALC.round6(row.wKg), 3) : '—')}${row.estBales ? ' <span class="rp-est">*</span>' : ''}</td>
        </tr>`).join('')}</tbody>
      </table>
      <table class="rp-table doc-gsm-totals">
        <thead><tr>
          <th>${ar() ? 'الجرام' : 'GSM'}</th>
          <th>${ar() ? 'إجمالي عدد البكر' : 'Total bales'}</th>
          <th>${ar() ? 'إجمالي الوزن (طن)' : 'Total weight (tons)'}</th>
        </tr></thead>
        <tbody>${printGroups.map((group) => `<tr>
          <td>${group.gsm == null ? '—' : fmtNum(group.gsm)}</td>
          <td>${fmtNum(group.bales)}</td>
          <td>${fmtNum(group.weightKg / 1000, 4)}${group.estBales ? ' <span class="rp-est">*</span>' : ''}</td>
        </tr>`).join('')}</tbody>
      </table>`;

    const totalBales = printGroups.reduce((sum, group) => sum + group.bales, 0);
    const totalWeightKg = global.CALC.round6(printGroups.reduce((sum, group) => sum + group.weightKg, 0));
    const estBalesTotal = printGroups.reduce((sum2, group) => sum2 + (group.estBales || 0), 0);
    const totalWeightTons = totalWeightKg / 1000;
    const hasEst = printGroups.some((g) => g.estBales > 0);
    const isDraft = d.kind === 'permit' && d.status === 'draft';
    const weightNote = estBalesTotal > 0
      ? `<div class="doc-note-est">* ${ar()
          ? `${fmtNum(estBalesTotal)} بكرة في هذا الإذن بلا وزن مسجل، فلم تُدخل في الإجمالي — الإجمالي أعلاه مجموع الأوزان المسجلة فقط.`
          : `${estBalesTotal} bales have no recorded weight and are not in the total — the total above is recorded weights only.`}</div>`
      : '';

    host.innerHTML = `
      <div class="page-head"><h2>${esc(t('issuedoc'))} ${d.permitNo ? '— ' + esc(d.permitNo) : ''}</h2>
        <div class="head-actions doc-actions">
          <button class="btn btn-primary" id="docv-print">🖨 ${t('printDoc')} (A4)</button>
          ${d.kind === 'permit' && d.status === 'draft' ? `<button class="btn btn-primary" id="docv-approve">✔ ${ar() ? 'اعتماد الإذن' : 'Approve'}</button>` : ''}
          <button class="btn btn-ghost" id="docv-edit">✎ ${t('edit')}</button>
          <button class="btn btn-ghost" id="docv-back">${ar() ? '← رجوع لأذون الصرف' : '← Back'}</button>
        </div></div>
      <div id="print-root">
        <div class="print-page doc-page ${isDraft ? 'doc-draft' : ''}">
          ${isDraft ? `<div class="draft-watermark">${ar() ? 'مسودة — غير معتمدة' : 'DRAFT'}</div>` : ''}
          <div class="rp-head">
            <div class="rp-co">${esc(company)}</div>
            <div class="rp-title">${ar() ? 'إذن صرف مخزني' : 'Stock Issue Voucher'}</div>
            <div class="rp-sub"><div>${t('docNo')}: <strong>${esc(d.permitNo || '—')}</strong> — ${t('classification')}: <strong>${(d.cls && CLS_LABEL[d.cls]) || '—'}</strong> — ${ar() ? 'الحالة' : 'Status'}: <strong>${isDraft ? (ar() ? 'مسودة' : 'DRAFT') : (d.kind === 'permit' ? (ar() ? 'معتمد' : 'APPROVED') : (ar() ? 'مستورد' : 'IMPORTED'))}</strong></div></div>
          </div>
          <table class="doc-meta">
            <tbody><tr>
              <th>${t('customer')}</th><td>${esc(d.customer || '—')}</td>
              <th>${t('date')}</th><td>${fmtDate(d.date)}${d.multiDate ? `<span class="muted small"> (${ar() ? 'أحدث تاريخ' : 'latest of several'})</span>` : ''}</td>
            </tr></tbody>
          </table>
          ${printTable}
          <table class="rp-table doc-total">
            <tbody>
              <tr><td class="doc-total-label">${t('totalRolls')}</td><td class="doc-total-num">${fmtNum(totalBales)} ${t('rolls')}</td></tr>
              <tr><td class="doc-total-label">${ar() ? 'إجمالي الوزن (كجم)' : 'Total weight (kg)'}</td><td class="doc-total-num">${fmtNum(totalWeightKg, 3)}${hasEst ? ' *' : ''}</td></tr>
              <tr><td class="doc-total-label">${ar() ? 'إجمالي الوزن (طن)' : 'Total weight (tons)'}</td><td class="doc-total-num">${fmtNum(totalWeightTons, 4)}${hasEst ? ' *' : ''}</td></tr>
            </tbody>
          </table>
          ${d.notes ? `<div class="doc-notes">${t('notes')}: ${esc(d.notes)}</div>` : ''}
          ${weightNote}
          <div class="rp-foot">
            <div class="sig-row">
              <div class="sig"><span>${t('deliverer')}</span><i></i></div>
              <div class="sig"><span>${t('receiver')}</span><i></i></div>
            </div>
          </div>
        </div>
      </div>`;

    host.querySelector('#docv-print').addEventListener('click', () => window.print());
    host.querySelector('#docv-edit').addEventListener('click', () => { App.pendingEdit = d; App.navigate('baker-issue'); });
    const approveBtn = host.querySelector('#docv-approve');
    if (approveBtn) approveBtn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: ar() ? 'اعتماد إذن الصرف' : 'Approve permit',
        message: ar() ? `اعتماد الإذن "${d.permitNo}" وخصم ${fmtNum(d.totalRolls)} بكرة من الرصيد؟` : 'Approve?',
        yesLabel: ar() ? 'اعتماد' : 'Approve',
      });
      if (!ok) return;
      try {
        await global.TX.approvePermit(d.permitId);
        toast(ar() ? 'تم الاعتماد والخصم' : 'approved', 'ok');
        await App.refresh();
        App.navigate('issuedocs');
      } catch (e) {
        toast((e && e.errors ? e.errors.join(' — ') : String(e.message || e)), 'err');
      }
    });
    host.querySelector('#docv-back').addEventListener('click', () => App.navigate('issuedocs'));
    if (App.autoPrintDoc) {
      App.autoPrintDoc = false;
      setTimeout(() => window.print(), 350);
    }
  }

  App.registerView('issuedocs', renderIssuedocs);
  App.registerView('baker-issue', (host) => {
    const pending = App.pendingEdit; App.pendingEdit = null;
    let target = null;
    if (pending && pending.kind === 'permit') target = { kind: 'permit', voucher: pending };
    else if (pending && pending.permitId) target = { kind: 'permit', voucher: pending };
    else if (pending && pending.groupId != null && !String(pending.groupId || '').startsWith(P_PREFIX) && !pending.permitId) target = { kind: 'legacy', voucher: pending };
    else if (pending && pending.kind === 'legacy') target = { kind: 'legacy', voucher: pending };
    bakerIssueForm(host, target);
  });
  App.registerView('issuedoc', renderIssuedoc);
})(typeof window !== 'undefined' ? window : globalThis);
