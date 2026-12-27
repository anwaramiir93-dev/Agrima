/* =========================================================================
   inventory.js — رصيد المخزن (بحث/فلترة/ترتيب) + إدارة الأصناف + تفاصيل الصنف
   Hierarchy: Product → GSM → Roll Weight (KG) → Size → Quantity.
   Balances are computed per (product, gsm, roll-weight, size) bucket —
   two rolls with different weights are never combined. Legacy rows
   without a weight show as bucket «—». Zero-balance items are hidden.
   ========================================================================= */
(function (global) {
  'use strict';
  const { t, el, esc, fmtNum, toast, confirmDialog, openModal, closeModal } = global.UI;
  const App = global.App;
  const lang = () => global.UI.getLang() === 'ar';
  const familyOf = (name) => App.productFamily(name);


  /* ================= Inventory view ================= */
  async function renderInventory(host) {
    let tblf = null; /* فلترة بأسلوب Excel على الجدول المعروض */
    let shownQty = null, shownWeight = null; /* آخر إجمالي معروض — العدّاد يشتغل على التغيير فقط */
    let revealed = false;
    const familyOrder = App.productFamilies();
    const reels = await global.DB.getAll('reels');
    const qualityIssues = await global.DB.getAll('qualityissues');
    /* Match the warehouse report exactly: one row per product + GSM + size.
       Roll weights are deliberately NOT a grouping dimension here. */
    const reportBalances = global.CALC.computeBalances(App.state.transactions);
    const rowsBase = [...reportBalances.values()]
      .filter((b) => Number(b.net) > 0)
      .map((b) => ({
        quality: b.quality, family: familyOf(b.quality), gsm: b.gsm, size: b.size,
        add: b.add, out: b.out, net: b.net,
        estWeight: global.CALC.productWeight(b.size, b.net, App.state.settings.weightFactor),
        key: global.CALC.comboKey(b.quality, b.gsm, b.size),
      }))
      .sort((a, b) => {
        const ia = familyOrder.indexOf(a.family), ib = familyOrder.indexOf(b.family);
        const oa = ia < 0 ? familyOrder.length : ia, ob = ib < 0 ? familyOrder.length : ib;
        return oa - ob || a.family.localeCompare(b.family, 'ar') ||
          Number(a.gsm) - Number(b.gsm) || Number(a.size) - Number(b.size);
      });
    const families = familyOrder.filter((f) => rowsBase.some((b) => b.family === f));

    host.innerHTML = `
      <div class="page-head"><h2>${esc(t('inventory'))}</h2>
        <div class="head-actions"><button class="btn btn-ghost" id="inv-export">${t('exportExcel')}</button></div></div>
      <div class="card filters inv-filters">
        <div class="inv-filters-row">
          <input type="text" id="inv-search" placeholder="${lang() ? 'بحث باسم الصنف…' : 'Search product…'}">
          <select id="inv-family"><option value="">${lang() ? 'الصنف' : 'Product'}</option>
            ${families.map((f) => `<option value="${esc(f)}">${esc(f)}</option>`).join('')}</select>
          <select id="inv-gsm"><option value="">${t('gsm')}</option></select>
          <select id="inv-size"><option value="">${t('size')}</option></select>
        </div>
        <div class="inv-aux-row">
          <select id="inv-sort">
            <option value="name">${lang() ? 'ترتيب: الصنف' : 'Sort: name'}</option>
            <option value="bal-desc">${lang() ? 'الرصيد (تنازلي)' : 'balance (high→low)'}</option>
            <option value="bal-asc">${lang() ? 'الرصيد (تصاعدي)' : 'balance (low→high)'}</option>
            <option value="weight-desc">${lang() ? 'الوزن التقريبي (تنازلي)' : 'estimated weight (high→low)'}</option>
          </select>
          <button class="btn btn-ghost" id="inv-clear">${t('reset')}</button>
        </div>
      </div>
      <div class="card table-wrap" id="inv-table"></div>`;

    const gsms = [...new Set(rowsBase.map((b) => String(b.gsm)))].sort((a, b) => Number(a) - Number(b));
    const sizes = [...new Set(rowsBase.map((b) => String(b.size)))].sort((a, b) => Number(a) - Number(b));
    host.querySelector('#inv-gsm').innerHTML += gsms.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
    host.querySelector('#inv-size').innerHTML += sizes.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('');

    function matchingReels(row) {
      return reels.filter((r) =>
        global.CALC.comboKey(r.quality, r.gram, r.size) === row.key &&
        r.status === 'available'
      ).sort((a, b) => Number(a.rollNo) - Number(b.rollNo) || Number(a.reelNo) - Number(b.reelNo));
    }

    /* إجمالي بيتعدّ لرقمه الجديد؛ نفس الرقم السابق ما بيتعدّش تاني */
    function countAttr(value, previous, decimals) {
      if (previous != null && Number(previous) === Number(value)) return '';
      return ` data-count="${value}" data-decimals="${decimals}"`;
    }

    function draw() {
      const q = host.querySelector('#inv-search').value.trim().toLowerCase();
      const fam = host.querySelector('#inv-family').value;
      const gsm = host.querySelector('#inv-gsm').value;
      const size = host.querySelector('#inv-size').value;
      const sort = host.querySelector('#inv-sort').value;
      /* «البكر المتاحة في المخزن فقط» أُزيلت بطلب المستخدم — لا بديل لها */
      let rows = rowsBase.map((r) => Object.assign({}, r, {
        estWeight: global.CALC.productWeight(r.size, r.net, App.state.settings.weightFactor),
        availableReels: matchingReels(r),
        qualityAlerts: matchingReels(r).filter((reel) => qualityIssues.some((issue) => issue.reelId === reel.id && issue.status !== 'resolved')),
      }));
      if (q) rows = rows.filter((r) => r.quality.toLowerCase().includes(q) || r.family.toLowerCase().includes(q));
      if (fam) rows = rows.filter((r) => r.family === fam);
      if (gsm) rows = rows.filter((r) => String(r.gsm) === gsm);
      if (size) rows = rows.filter((r) => String(r.size) === size);

      if (sort === 'bal-desc') rows.sort((a, b) => b.net - a.net);
      else if (sort === 'bal-asc') rows.sort((a, b) => a.net - b.net);
      else if (sort === 'weight-desc') rows.sort((a, b) => b.estWeight - a.estWeight);

      const totalQty = global.CALC.round6(rows.reduce((sum, r) => sum + r.net, 0));
      const totalWeight = global.CALC.round6(rows.reduce((sum, r) => sum + r.estWeight, 0));
      host.querySelector('#inv-table').innerHTML = `
        <table class="data-table sticky-head" id="inv-data-table">
          <thead><tr>
            <th>${t('quality')}</th><th>${t('gsm')}</th><th>${t('size')}</th>
            <th class="num">${t('addQty')}</th><th class="num">${t('outQty')}</th>
            <th class="num">${t('balance')}</th><th>تنبيه الجودة</th><th class="num">${lang() ? 'الوزن التقريبي (كجم)' : 'Estimated weight (kg)'}</th>
            <th>${t('actions')}</th>
          </tr></thead>
          <tbody>${rows.length ? rows.map((r) => `
            <tr>
              <td data-label="${t('quality')}">${esc(r.family)}</td>
              <td data-label="${t('gsm')}">${fmtNum(r.gsm)}</td>
              <td data-label="${t('size')}">${fmtNum(r.size)}</td>
              <td class="num pos" data-label="${t('addQty')}">${fmtNum(r.add)}</td>
              <td class="num neg" data-label="${t('outQty')}">${fmtNum(r.out)}</td>
              <td data-label="${t('balance')}"><span class="badge bal-pos">${fmtNum(r.net)}</span></td>
              <td data-label="تنبيه الجودة">${r.qualityAlerts.length ? '<span class="badge badge-gold">⚠ '+fmtNum(r.qualityAlerts.length)+' بكرة</span>' : '<span class="muted">—</span>'}</td>
              <td class="num" data-label="${lang() ? 'الوزن التقريبي' : 'Estimated weight'}">${fmtNum(r.estWeight, 2)}</td>
              <td><button class="link-btn" data-view="${esc(r.key)}">${t('details')}</button></td>
            </tr>`).join('') : `<tr><td colspan="9" class="empty">${lang() ? 'لا توجد أصناف برصيد مطابقة للبحث' : 'no items match'}</td></tr>`}</tbody>
          <tfoot><tr>
            <td colspan="6">${t('total')} (${fmtNum(rows.length)} ${lang() ? 'مقاس' : 'sizes'})</td>
            <td class="num"${countAttr(totalQty, shownQty, 0)}>${fmtNum(totalQty)}</td>
            <td class="num"${countAttr(totalWeight, shownWeight, 2)}>${fmtNum(totalWeight, 2)}</td><td></td>
          </tr></tfoot>
        </table>`;
      shownQty = totalQty; shownWeight = totalWeight;
      if (global.MOTION) {
        global.MOTION.countAll(host.querySelector('#inv-table'));
        if (!revealed) { revealed = true; global.MOTION.reveal(host); }
      }
      host.querySelectorAll('[data-view]').forEach((btn) =>
        btn.addEventListener('click', () => openDetails(btn.dataset.view)));
      /* فلترة وترتيب بأسلوب Excel — تعمل على الجدول المعروض، والبيانات
         الأصلية والأرصدة لا تتغير، والإجماليات تُعاد من الصفوف الظاهرة فقط */
      if (tblf) tblf.destroy();
      tblf = global.TBLF.attach({
        table: host.querySelector('#inv-data-table'),
        skipCols: [6, 8],
        numericCols: [1, 2, 3, 4, 5, 7],
        onTotals(visibleTrs) {
          let add = 0, out = 0, net = 0, w = 0, n = 0;
          for (const tr of visibleTrs) {
            const c = tr.cells;
            if (!c || c.length < 9) continue;
            add += global.TBLF.cellNumber(c[3].textContent) || 0;
            out += global.TBLF.cellNumber(c[4].textContent) || 0;
            net += global.TBLF.cellNumber(c[5].textContent) || 0;
            w += global.TBLF.cellNumber(c[7].textContent) || 0;
            n++;
          }
          const tds = host.querySelector('#inv-data-table tfoot tr').cells;
          tds[0].textContent = `${t('total')} (${fmtNum(n)} ${lang() ? 'مقاس' : 'sizes'})`;
          tds[1].textContent = fmtNum(global.CALC.round6(net));
          tds[2].textContent = fmtNum(global.CALC.round6(w), 2);
        },
      });
    }

    function openDetails(key) {
      const row = rowsBase.find((r) => r.key === key);
      if (!row) return;
      const list = matchingReels(row);
      const codesHtml = list.length ? list.map((r) => `
        <tr><td>${fmtNum(r.rollNo)}</td><td>${fmtNum(r.reelNo)}</td>
          <td>${r.size == null ? '—' : fmtNum(r.size)}</td>
          <td>${r.weight == null ? '—' : fmtNum(r.weight, 3)}</td>
          <td>${r.status === 'available' ? (lang() ? 'متاحة' : 'Available') : esc(r.status || '—')}</td></tr>`).join('')
        : `<tr><td colspan="5" class="empty">${lang() ? 'لا توجد أكواد بكر مسجلة كمتاحة لهذا المقاس' : 'No available reel codes recorded for this size'}</td></tr>`;
      const node = el(`<div>
        <div class="details-head"><div><h4>${esc(row.family)}</h4>
          <p class="muted">${t('gsm')}: <strong>${fmtNum(row.gsm)}</strong> — ${t('size')}: <strong>${fmtNum(row.size)}</strong></p></div>
          <div class="details-balance">
            <div class="stat-mini"><span>${t('balance')}</span><strong class="pos">${fmtNum(row.net)}</strong></div>
            <div class="stat-mini"><span>${lang() ? 'الوزن التقريبي' : 'Estimated weight'}</span><strong>${fmtNum(row.estWeight, 2)} ${t('kg')}</strong></div>
            <div class="stat-mini"><span>${lang() ? 'عدد الأكواد المسجلة' : 'Recorded reel codes'}</span><strong>${fmtNum(list.length)}</strong></div>
          </div></div>
        <h4>${lang() ? 'أكواد البكر الموجودة بالمخزن' : 'Available reel codes'}</h4>
        <div class="table-wrap scroll-tall"><table class="data-table">
          <thead><tr><th>${lang() ? 'كود الرول' : 'Roll code'}</th><th>${lang() ? 'كود البكرة' : 'Reel code'}</th>
            <th>${t('size')}</th><th>${lang() ? 'وزن البكرة (كجم)' : 'Reel weight (kg)'}</th><th>${lang() ? 'الحالة' : 'Status'}</th></tr></thead>
          <tbody>${codesHtml}</tbody></table></div>
      </div>`);
      openModal(node, { title: lang() ? 'تفاصيل المقاس وأكواد البكر' : 'Size details & reel codes', wide: true });
    }

    /* نفس قاعدة شاشة أذون الصرف: الترتيب ومسح الفلاتر في سطر الفلاتر على
       الشاشات الواسعة، وفي سطر ثانٍ على الموبايل */
    const invSort = host.querySelector('#inv-sort');
    const invClear = host.querySelector('#inv-clear');
    const invRow = host.querySelector('.inv-filters-row');
    const invAux = host.querySelector('.inv-aux-row');
    const wideInv = () => !global.matchMedia || global.matchMedia('(min-width: 561px)').matches;
    const placeInvAux = () => {
      const target = wideInv() ? invRow : invAux;
      [invSort, invClear].forEach((el) => { if (el && el.parentElement !== target) target.appendChild(el); });
    };
    placeInvAux();
    try {
      const mq2 = global.matchMedia && global.matchMedia('(min-width: 561px)');
      if (mq2) { if (mq2.addEventListener) mq2.addEventListener('change', placeInvAux); else if (mq2.addListener) mq2.addListener(placeInvAux); }
    } catch (e3) { /* ignore */ }
    host.querySelector('#inv-search').addEventListener('input', draw);
    ['#inv-family','#inv-gsm','#inv-size','#inv-sort'].forEach((selector) =>
      host.querySelector(selector).addEventListener('change', draw));
    host.querySelector('#inv-clear').addEventListener('click', () => {
      ['#inv-search','#inv-family','#inv-gsm','#inv-size'].forEach((selector) => { host.querySelector(selector).value = ''; });

      host.querySelector('#inv-sort').value = 'name';
      draw();
    });
    host.querySelector('#inv-export').addEventListener('click', () => {
      const exportRows = rowsBase.map((r) => ({
        quality: r.quality, gsm: r.gsm, size: r.size, add: r.add, out: r.out, net: r.net,
        weight: null, estWeight: global.CALC.productWeight(r.size, r.net, App.state.settings.weightFactor),
      }));
      global.EXCEL.exportInventoryBuckets(exportRows, App.state.settings.weightFactor);
      toast(lang() ? 'تم تنزيل ملف رصيد المخزن' : 'inventory Excel downloaded', 'ok');
    });
    draw();
  }

  /* ================= Product management ================= */
  function renderProducts(host) {
    host.innerHTML = `
      <div class="page-head pr-head"><h2>${esc(t('products'))}</h2>
        <button class="btn btn-primary pr-add" id="pr-add">+ ${lang() ? 'مقاس جديد' : 'New size'}</button></div>
      <section class="card pr-types">
        <div class="pr-types-head">
          <div class="pr-types-title">
            <h3>${lang() ? 'أنواع الورق المعتمدة' : 'Paper types'}</h3>
            <button class="btn btn-ghost btn-sm pr-types-add" id="pf-add">+ ${lang() ? 'إضافة نوع ورق' : 'Add paper type'}</button>
          </div>
          <p class="muted small">${lang() ? 'أضف أنواعًا جديدة أو عدّل أسماءها أو أوقف استخدامها دون حذف الحركات القديمة.' : 'Add, rename or disable types without deleting historical movements.'}</p>
        </div>
        <div id="pf-list" class="pt-list"></div>
      </section>
      <section class="card pr-card">
        <div class="pr-toolbar">
          <label class="chk pr-all"><input type="checkbox" id="pr-all"> ${lang() ? 'إظهار كل المقاسات (حتى الرصيد الصفر)' : 'show all sizes (incl. zero)'}</label>
        </div>
        <div class="table-wrap pr-table"><table class="data-table">
          <thead><tr><th>${t('gsm')}</th><th>${t('size')}</th>
            <th class="num">${t('balance')}</th><th>${lang() ? 'المصدر' : 'Source'}</th><th class="pr-act-h">${t('actions')}</th></tr></thead>
          <tbody id="pr-rows"></tbody></table></div>
      </section>`;

    function draw() {
      const showAll = host.querySelector('#pr-all').checked;
      const rows = App.state.products.filter((p) => {
        if (showAll) return true;
        const balance = App.state.balances.get(p.combo);
        return balance && Number(balance.net) !== 0;
      }).slice().sort((a, b) => {
        const fa = familyOf(a.quality), fb = familyOf(b.quality);
        const order = App.productFamilies();
        const ia = order.indexOf(fa), ib = order.indexOf(fb);
        const oa = ia < 0 ? order.length : ia, ob = ib < 0 ? order.length : ib;
        return oa - ob || fa.localeCompare(fb, 'ar') || Number(a.gsm) - Number(b.gsm) || Number(a.size) - Number(b.size);
      });
      const shownFamilies = new Set();
      host.querySelector('#pr-rows').innerHTML = rows.length ? rows.map((p) => {
        const b = App.state.balances.get(p.combo);
        const family = familyOf(p.quality);
        const showFamily = !shownFamilies.has(family);
        shownFamilies.add(family);
        const net = b ? Number(b.net) : 0;
        return `${showFamily ? `<tr class="pr-group"><td colspan="5">${esc(family)}</td></tr>` : ''}<tr class="pr-row">
          <td class="pr-gsm" data-label="${t('gsm')}">${fmtNum(p.gsm)}</td>
          <td class="pr-size" data-label="${t('size')}">${fmtNum(p.size)}</td>
          <td class="pr-bal num${net > 0 ? ' pos' : net < 0 ? ' neg' : ''}" data-label="${t('balance')}">${fmtNum(net)}</td>
          <td class="pr-src" data-label="${lang() ? 'المصدر' : 'Source'}">${p.source ? `<span class="badge badge-src-excel">${esc(p.source)}</span>` : ''}</td>
          <td class="actions-cell">
            <button class="icon-btn" data-edit="${p.id}" title="${t('edit')}">✎</button>
            <button class="icon-btn danger" data-del="${p.id}" title="${t('del')}">🗑</button>
          </td></tr>`;
      }).join('') : `<tr><td colspan="5" class="empty">${lang() ? 'لا توجد أصناف برصيد — فعّل الإظهار الكل' : 'no items with stock'}</td></tr>`;
      host.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => editProduct(Number(b.dataset.edit))));
      host.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
        const p = App.state.products.find((x) => x.id === Number(b.dataset.del));
        if (!p) return;
        const hasTx = App.state.transactions.some((r) => global.CALC.sameCombo(r, p.quality, p.gsm, p.size));
        const msg = hasTx
          ? (lang()
            ? `⚠ هذا الصنف له حركات مسجلة (${fmtNum(App.state.transactions.filter((r) => global.CALC.sameCombo(r, p.quality, p.gsm, p.size)).length)} حركة). حذف الصنف لن يحذف الحركات لكن لن يظهر في قائمة الأصناف. متابعة؟`
            : 'This product has transactions. Delete it from the product list? Transactions are kept.')
          : (lang() ? `حذف الصنف "${p.quality} / ${p.gsm} / ${p.size}"؟` : `Delete "${p.quality} / ${p.gsm} / ${p.size}"?`);
        const ok = await confirmDialog({ title: lang() ? 'حذف صنف' : 'Delete product', message: msg, danger: true });
        if (!ok) return;
        await global.DB.del('products', p.id);
        await global.DB.logAudit({ entity: 'product', action: 'delete', entityId: p.id, before: p, after: null });
        toast(lang() ? 'تم الحذف' : 'deleted', 'ok');
        await App.refresh();
      }));
    }

    function editProduct(id) {
      const p = App.state.products.find((x) => x.id === id);
      const isNew = !p;
      const currentFamily = p ? familyOf(p.quality) : '';
      /* أنواع الورق النشطة، مع إبقاء الصنف الحالي ظاهرًا عند تعديل سجل قديم */
      const options = [...new Set(App.productFamilies().concat(currentFamily ? [currentFamily] : []))];
      const node = el(`<div class="edit-prod">
        <label class="field"><span>${t('quality')} *</span>
          <select id="p-q">${options.map((o) => `<option value="${esc(App.productStorageName(o))}" ${p && App.productStorageName(o) === App.productStorageName(p.quality) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>
        <label class="field"><span>${t('gsm')} *</span><input id="p-g" type="number" step="any" value="${esc(p && p.gsm != null ? p.gsm : '')}"></label>
        <label class="field"><span>${t('size')} *</span><input id="p-s" type="number" step="any" value="${esc(p && p.size != null ? p.size : '')}"></label>
        <div class="form-error" id="p-err"></div>
        <div class="confirm-actions">
          <button class="btn btn-primary" id="p-save">${t('save')}</button>
          <button class="btn btn-ghost" id="p-cancel">${t('cancel')}</button>
        </div></div>`);
      openModal(node, { title: isNew ? (lang() ? 'مقاس جديد' : 'New size') : (lang() ? 'تعديل صنف' : 'Edit product') });
      node.querySelector('#p-cancel').addEventListener('click', closeModal);
      node.querySelector('#p-save').addEventListener('click', async () => {
      if (!global.PERM.requireWrite()) return;
        const q = node.querySelector('#p-q').value.trim();
        const g = node.querySelector('#p-g').value;
        const s = node.querySelector('#p-s').value;
        const err = node.querySelector('#p-err');
        if (!q || g === '' || s === '') { err.textContent = lang() ? 'أكمل جميع الحقول' : 'fill all fields'; return; }
        const combo = global.CALC.comboKey(q, g, s);
        const clash = App.state.products.find((x) => x.combo === combo && (!p || x.id !== p.id));
        if (clash) { err.textContent = lang() ? 'يوجد صنف بنفس المواصفات' : 'duplicate combo exists'; return; }
        const rec = { quality: q, gsm: Number(g), size: Number(s), combo, source: p ? p.source : 'manual', createdAt: p ? p.createdAt : new Date().toISOString() };
        if (p) {
          await global.DB.put('products', Object.assign({ id: p.id }, rec));
          await global.DB.logAudit({ entity: 'product', action: 'edit', entityId: p.id, before: p, after: rec });
        } else {
          await global.DB.add('products', rec);
          await global.DB.logAudit({ entity: 'product', action: 'add', entityId: null, before: null, after: rec });
        }
        closeModal();
        toast(lang() ? 'تم الحفظ' : 'saved', 'ok');
        await App.refresh();
      });
    }

    function drawFamilyList() {
      const rows = Array.isArray(App.state.settings.productFamilies) ? App.state.settings.productFamilies.map((x) => typeof x === 'string' ? { name: x, active: true } : x) : [];
      const box = host.querySelector('#pf-list');
      if (!box) return;
      box.innerHTML = rows.length ? rows.map((r, i) => `<div class="pt-row">
        <div class="pt-name"><strong>${esc(r.name)}</strong><span class="badge${r.active === false ? ' badge-void' : ''}">${r.active === false ? (lang() ? 'موقوف' : 'Inactive') : (lang() ? 'نشط' : 'Active')}</span></div>
        <div class="pt-actions"><button class="btn btn-ghost btn-sm" data-pf-edit="${i}">${lang() ? 'تعديل' : 'Rename'}</button>
        <button class="btn btn-ghost btn-sm" data-pf-toggle="${i}">${r.active === false ? (lang() ? 'تفعيل' : 'Enable') : (lang() ? 'إيقاف' : 'Disable')}</button></div></div>`).join('') : '<span class="muted small">—</span>';
      box.querySelectorAll('[data-pf-edit]').forEach((b) => b.addEventListener('click', () => editFamily(Number(b.dataset.pfEdit))));
      box.querySelectorAll('[data-pf-toggle]').forEach((b) => b.addEventListener('click', async () => {
        const list = rows.map((x) => Object.assign({}, x)), i = Number(b.dataset.pfToggle);
        if (!list[i]) return;
        list[i].active = list[i].active === false;
        App.state.settings.productFamilies = list;
        await global.DB.setSetting('productFamilies', list);
        drawFamilyList();
        toast(lang() ? 'تم تحديث حالة نوع الورق' : 'Paper type status updated', 'ok');
      }));
    }
    function editFamily(index) {
      const rows = (App.state.settings.productFamilies || []).map((x) => typeof x === 'string' ? { name: x, active: true } : Object.assign({}, x));
      const current = index == null ? null : rows[index];
      const node = el(`<div><label class="field"><span>${lang() ? 'اسم نوع الورق' : 'Paper type name'} *</span>
        <input id="pf-name" maxlength="60" value="${esc(current ? current.name : '')}" placeholder="${lang() ? 'اكتب اسم النوع' : 'Enter type name'}"></label>
        <div class="form-error" id="pf-error"></div><div class="confirm-actions">
        <button class="btn btn-primary" id="pf-save">${t('save')}</button><button class="btn btn-ghost" id="pf-cancel">${t('cancel')}</button></div></div>`);
      openModal(node, { title: current ? (lang() ? 'تعديل نوع الورق' : 'Rename paper type') : (lang() ? 'إضافة نوع ورق' : 'Add paper type') });
      node.querySelector('#pf-cancel').addEventListener('click', closeModal);
      node.querySelector('#pf-save').addEventListener('click', async () => {
      if (!global.PERM.requireWrite()) return;
        const name = node.querySelector('#pf-name').value.trim(), err = node.querySelector('#pf-error');
        if (!name) { err.textContent = lang() ? 'اسم النوع مطلوب' : 'Name is required'; return; }
        if (rows.some((x, i) => i !== index && String(x.name).toLowerCase() === name.toLowerCase())) {
          err.textContent = lang() ? 'نوع الورق موجود بالفعل' : 'This type already exists'; return;
        }
        if (current && current.name !== name) {
          const aliases = Object.assign({}, App.state.settings.productAliases || {});
          aliases[current.name] = name;
          App.state.settings.productAliases = aliases;
          await global.DB.setSetting('productAliases', aliases);
          rows[index] = Object.assign({}, current, { name });
        } else if (current) rows[index] = Object.assign({}, current, { name });
        else rows.push({ name, active: true });
        App.state.settings.productFamilies = rows;
        await global.DB.setSetting('productFamilies', rows);
        closeModal(); drawFamilyList();
        toast(lang() ? 'تم حفظ نوع الورق' : 'Paper type saved', 'ok');
      });
    }
    host.querySelector('#pf-add').addEventListener('click', () => { if (global.PERM.requireWrite()) editFamily(null); });
    drawFamilyList();

    host.querySelector('#pr-add').addEventListener('click', () => { if (global.PERM.requireWrite()) editProduct(null); });
    host.querySelector('#pr-all').addEventListener('change', draw);
    draw();
  }

  global.App.registerView('inventory', renderInventory);
  global.App.registerView('products', renderProducts);
})(window);
