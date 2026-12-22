/* =========================================================================
   daily-production-comparison.js — Daily production vs approved dispatch
   Read-only report: uses registered rolls/reels and approved issue vouchers.
   ========================================================================= */
(function (global) {
  'use strict';
  const App = global.App, UI = global.UI;
  const esc = UI.esc, fmt = UI.fmtNum;
  const key = (...parts) => parts.map(x => String(x == null ? '' : x).trim().toLowerCase()).join('|');
  const round = n => global.CALC.round6(Number(n) || 0);
  const ton = kg => round((Number(kg) || 0) / 1000);
  const localToday = () => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  const shiftDate = (value, amount) => {
    const d = new Date(value + 'T12:00:00');
    d.setDate(d.getDate() + amount);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };

  function render(host) {
    host.innerHTML = `
      <div class="page-head">
        <h2>مقارنة الإنتاج والصرف اليومية</h2>
        <div class="head-actions">
          <button class="btn btn-ghost" id="dpc-excel">تصدير Excel</button>
          <button class="btn btn-primary" id="dpc-print">طباعة التقرير A4</button>
        </div>
      </div>
      <div class="card mp-filter dpc-filter">
        <button class="btn btn-ghost" id="dpc-prev" type="button">اليوم السابق</button>
        <label class="field"><span>تاريخ التقرير</span><input type="date" id="dpc-date" value="${localToday()}"></label>
        <button class="btn btn-ghost" id="dpc-next" type="button">اليوم التالي</button>
        <label class="field"><span>من كود رول</span><input type="number" id="dpc-from-code" inputmode="numeric" placeholder="تلقائي"></label>
        <label class="field"><span>إلى كود رول</span><input type="number" id="dpc-to-code" inputmode="numeric" placeholder="تلقائي"></label>
        <button class="btn btn-primary" id="dpc-refresh" type="button">عرض التقرير</button>
      </div>
      <div id="dpc-content"></div>`;
    const content = host.querySelector('#dpc-content');
    let lastModel = null, requestNo = 0, codeDate = '';
    const dateInput = host.querySelector('#dpc-date');
    const fromCodeInput = host.querySelector('#dpc-from-code');
    const toCodeInput = host.querySelector('#dpc-to-code');

    async function build(resetCodes) {
      const request = ++requestNo;
      const date = dateInput.value;
      if (!date) {
        content.innerHTML = '<p class="mp-note">اختر تاريخًا صحيحًا لعرض التقرير.</p>';
        return;
      }
      const [allRolls, allReels] = await Promise.all([global.DB.getAll('rolls'), global.DB.getAll('reels')]);
      if (request !== requestNo || !host.querySelector('#dpc-date')) return;
      const dayRolls = (allRolls || []).filter(r =>
        String(r.date || '').slice(0, 10) === date && r.rollNo != null && String(r.rollNo).trim() !== ''
      ).sort((a, b) => Number(a.rollNo) - Number(b.rollNo));
      if (resetCodes || codeDate !== date) {
        fromCodeInput.value = dayRolls.length ? String(dayRolls[0].rollNo) : '';
        toCodeInput.value = dayRolls.length ? String(dayRolls[dayRolls.length - 1].rollNo) : '';
        codeDate = date;
      }
      const codeFrom = fromCodeInput.value.trim() === '' ? -Infinity : Number(fromCodeInput.value);
      const codeTo = toCodeInput.value.trim() === '' ? Infinity : Number(toCodeInput.value);
      if (Number.isNaN(codeFrom) || Number.isNaN(codeTo) || codeFrom > codeTo) {
        content.innerHTML = '<p class="mp-note">راجع نطاق الأكواد؛ كود البداية يجب ألا يتجاوز كود النهاية.</p>';
        return;
      }
      const selectedRolls = dayRolls.filter(r => Number(r.rollNo) >= codeFrom && Number(r.rollNo) <= codeTo);
      const selectedRollNos = new Set(selectedRolls.map(r => String(r.rollNo)));
      const productionMap = new Map();
      let productionKg = 0, productionBales = 0;
      (allReels || []).filter(r => selectedRollNos.has(String(r.rollNo)) &&
        Number(r.size) > 0 && Number(r.gram) > 0 && Number(r.weight) > 0 && r.quality).forEach(r => {
          const quality = App.productFamily(r.quality || '') || String(r.quality || '');
          const gsm = Number(r.gram) || 0, size = Number(r.size) || 0, kg = Number(r.weight) || 0;
          const k = key(quality, gsm, size);
          if (!productionMap.has(k)) productionMap.set(k, { quality, gsm, size, kg: 0, bales: 0, rolls: new Set() });
          const row = productionMap.get(k);
          row.kg += kg; row.bales++; row.rolls.add(String(r.rollNo));
          productionKg += kg; productionBales++;
        });

      const vouchers = typeof App.collectIssueDocs === 'function'
        ? App.collectIssueDocs(App.state.transactions || []) : [];
      const shippedMap = new Map();
      let shippedKg = 0, shippedBales = 0, estimatedLines = 0, weightlessBales = 0;
      vouchers.filter(v => v.status === 'approved' && String(v.date || '').slice(0, 10) === date).forEach(v => {
        const lines = (v.lines || []).filter(l => (Number(l.qty) || 0) > 0);
        /* قاعدة المستخدم: الإجمالي بالأوزان المسجلة فقط. الوزن التقديري يظهر
           كملاحظة على السطر ولا يدخل في أي مجموع. */
        const raw = lines.map(line => {
          const exact = line.weightKg != null && Number.isFinite(Number(line.weightKg)) && Number(line.weightKg) > 0;
          const est = Math.max(0, Number(global.CALC.productWeight(line.size, line.qty, App.state.settings.weightFactor)) || 0);
          return { line, kg: exact ? Math.max(0, Number(line.weightKg)) : 0, est, exact };
        });
        raw.forEach(x => {
          const line = x.line, kg = x.kg, qty = Number(line.qty) || 0;
          if (!x.exact) { estimatedLines++; weightlessBales += qty; }
          const quality = App.productFamily(line.quality || '');
          const gsm = Number(line.gsm) || 0;
          const customer = App.canonicalCustomer(v.customer || '') || 'غير محدد';
          const k = key(customer, quality, gsm);
          if (!shippedMap.has(k)) shippedMap.set(k, { customer, quality, gsm, bales: 0, kg: 0, est: 0, estimated: false });
          const row = shippedMap.get(k);
          row.bales += qty; row.kg += kg;
          if (!x.exact) row.est += x.est;
          row.estimated = row.estimated || !x.exact;
          shippedKg += kg; shippedBales += qty;
        });
      });

      const byProduct = [...productionMap.values()].sort((a,b) =>
        a.quality.localeCompare(b.quality, 'ar') || a.gsm-b.gsm || a.size-b.size);
      const byCustomer = [...shippedMap.values()].sort((a,b) =>
        a.customer.localeCompare(b.customer, 'ar') || a.quality.localeCompare(b.quality, 'ar') || a.gsm-b.gsm);
      const productionTons = ton(productionKg), shippedTons = ton(shippedKg);
      const differenceKg = productionKg - shippedKg, differenceTons = ton(differenceKg);
      const dispatchRate = productionKg > 0 ? shippedKg / productionKg * 100 : 0;
      const dayLabel = UI.fmtDate(date);
      const firstCode = fromCodeInput.value || '—', lastCode = toCodeInput.value || '—';
      const prodRows = byProduct.map(x => [x.quality, fmt(x.size), fmt(x.gsm), fmt(x.bales), fmt(x.kg, 2), fmt(ton(x.kg), 3), fmt(x.rolls.size)]);
      const shipRows = byCustomer.map(x => [x.customer, x.quality, fmt(x.gsm), fmt(x.bales), fmt(x.kg, 2), fmt(ton(x.kg), 3),
        x.estimated ? ('تقديري غير محسوب' + (x.est > 0 ? ' (≈ ' + fmt(x.est, 2) + ' كجم)' : '')) : 'فعلي']);

      content.innerHTML = `
        <div class="mp-summary-grid">
          <div class="mp-stat"><span>إجمالي الإنتاج الفعلي</span><strong>${fmt(productionTons,3)} <small>طن</small></strong><em>${fmt(productionBales)} بكرة · ${fmt(productionKg,2)} كجم</em></div>
          <div class="mp-stat"><span>إجمالي الصرف المعتمد (أوزان مسجلة)</span><strong>${fmt(shippedTons,3)} <small>طن</small></strong><em>${fmt(shippedBales)} بكرة · ${fmt(shippedKg,2)} كجم${weightlessBales?' · '+fmt(weightlessBales)+' بكرة بلا وزن مسجل':''}</em></div>
          <div class="mp-stat"><span>الفرق بين الإنتاج والصرف</span><strong>${fmt(differenceTons,3)} <small>طن</small></strong><em>${fmt(differenceKg,2)} كجم · إنتاج اليوم − صرف اليوم</em></div>
          <div class="mp-stat"><span>نسبة الصرف إلى الإنتاج</span><strong>${fmt(dispatchRate,1)}%</strong><em>على أساس الأوزان المسجلة</em></div>
        </div>
        <div class="card mp-section">
          <div class="mp-section-head"><h3>الإنتاج حسب الصنف والمقاس والجرام</h3><span>${esc(dayLabel)}</span></div>
          <div class="mp-code-range"><div><span>أول كود رول في اليوم</span><strong>${esc(firstCode)}</strong></div><div><span>آخر كود رول في اليوم</span><strong>${esc(lastCode)}</strong></div><p>من كود ${esc(firstCode)} إلى كود ${esc(lastCode)}</p></div>
          <div class="table-wrap"><table><thead><tr><th>الصنف</th><th>المقاس</th><th>الجرام</th><th>عدد البكر</th><th>الوزن (كجم)</th><th>الإنتاج (طن)</th><th>عدد الرولات</th></tr></thead>
          <tbody>${prodRows.length?prodRows.map(r=>'<tr>'+r.map(c=>'<td>'+esc(c)+'</td>').join('')+'</tr>').join(''):'<tr><td colspan="7" class="muted">لا توجد بكر مسجلة في إدارة الرولات في هذا اليوم أو نطاق الأكواد</td></tr>'}</tbody>
          <tfoot><tr><th colspan="3">إجمالي الإنتاج</th><th>${fmt(productionBales)}</th><th>${fmt(productionKg,2)}</th><th>${fmt(productionTons,3)}</th><th>${fmt(selectedRolls.length)}</th></tr></tfoot></table></div>
        </div>
        <div class="card mp-section">
          <div class="mp-section-head"><h3>الصرف حسب الشركة / العميل</h3><span>أذون الصرف المعتمدة بتاريخ اليوم</span></div>
          <div class="table-wrap"><table><thead><tr><th>الشركة / العميل</th><th>الصنف</th><th>الجرام</th><th>عدد البكر</th><th>الوزن (كجم)</th><th>الوزن (طن)</th><th>مصدر الوزن</th></tr></thead>
          <tbody>${shipRows.length?shipRows.map(r=>'<tr>'+r.map(c=>'<td>'+esc(c)+'</td>').join('')+'</tr>').join(''):'<tr><td colspan="7" class="muted">لا توجد أذون صرف معتمدة في هذا اليوم</td></tr>'}</tbody>
          <tfoot><tr><th colspan="3">إجمالي الصرف (مسجل)</th><th>${fmt(shippedBales)}</th><th>${fmt(shippedKg,2)}</th><th>${fmt(shippedTons,3)}</th><th>${weightlessBales?fmt(weightlessBales)+' بلا وزن':''}</th></tr></tfoot></table></div>
        </div>
        <div class="card mp-section dpc-difference">
          <div class="mp-section-head"><h3>ملخص الفرق اليومي</h3><span>الإنتاج الفعلي ناقص الصرف المعتمد</span></div>
          <div class="dpc-diff-grid"><div><span>إنتاج اليوم</span><strong>${fmt(productionTons,3)} طن</strong></div><div><span>صرف اليوم</span><strong>${fmt(shippedTons,3)} طن</strong></div><div><span>الفرق</span><strong>${fmt(differenceTons,3)} طن</strong></div><div><span>الفرق بالكيلوجرام</span><strong>${fmt(differenceKg,2)} كجم</strong></div></div>
        </div>
        ${weightlessBales?'<p class="mp-note">'+fmt(weightlessBales)+' بكرة بلا وزن مسجل ('+fmt(estimatedLines)+' سطر) — غير محسوبة في إجمالي الصرف. عمود «مصدر الوزن» يبيّن الوزن التقديري للمعلومة فقط.</p>':''}
        <p class="mp-footnote">الإنتاج من البكر المسجلة في إدارة الرولات ضمن تاريخ ونطاق الأكواد المحددين. الصرف من أذون الصرف المعتمدة فقط. التقرير للمتابعة والمقارنة ولا يغيّر أرصدة المخزون.</p>`;

      const headerSub = ['التاريخ: ' + dayLabel, 'نطاق الأكواد: من ' + firstCode + ' إلى ' + lastCode, 'الشركة: ' + App.companyName()];
      lastModel = {
        prodModel: {
          title: 'تقرير الإنتاج اليومي',
          subtitle: headerSub.slice(),
          summary: ['إجمالي الإنتاج: ' + fmt(productionTons,3) + ' طن (' + fmt(productionBales) + ' بكرة — ' + fmt(productionKg,2) + ' كجم)'],
          headers: ['الصنف','المقاس','الجرام','عدد البكر','الوزن (كجم)','الإنتاج (طن)','عدد الرولات'],
          rows: prodRows,
          totalsRow: ['إجمالي الإنتاج','','',fmt(productionBales),fmt(productionKg,2),fmt(productionTons,3),fmt(selectedRolls.length)]
        },
        dispModel: {
          title: 'تقرير الصرف اليومي',
          subtitle: headerSub.slice(),
          summary: ['إجمالي الصرف المعتمد (أوزان مسجلة): ' + fmt(shippedTons,3) + ' طن (' + fmt(shippedBales) + ' بكرة — ' + fmt(shippedKg,2) + ' كجم)' + (weightlessBales ? ' — ' + fmt(weightlessBales) + ' بكرة بلا وزن مسجل' : '')],
          headers: ['الشركة / العميل','الصنف','الجرام','عدد البكر','الوزن (كجم)','الوزن (طن)','مصدر الوزن'],
          rows: shipRows,
          totalsRow: ['إجمالي الصرف','','',fmt(shippedBales),fmt(shippedKg,2),fmt(shippedTons,3),weightlessBales ? fmt(weightlessBales) + ' بلا وزن' : '']
        },
        title: 'تقرير الإنتاج والصرف اليومي',
        subtitle: headerSub.slice(),
        summary: [
          'إجمالي الإنتاج: ' + fmt(productionTons,3) + ' طن (' + fmt(productionBales) + ' بكرة)',
          'إجمالي الصرف المعتمد: ' + fmt(shippedTons,3) + ' طن (' + fmt(shippedBales) + ' بكرة)',
          'الفرق بين الإنتاج والصرف (الإنتاج − الصرف): ' + fmt(differenceTons,3) + ' طن (' + fmt(differenceKg,2) + ' كجم)',
          'نسبة الصرف إلى الإنتاج: ' + fmt(dispatchRate,1) + '%'
        ],
        headers: ['النوع','الشركة / الصنف','المقاس / الجرام','عدد البكر','الوزن (طن)','ملاحظات'],
        rows: [
          ...byProduct.map(x => ['إنتاج', x.quality, fmt(x.size) + ' / ' + fmt(x.gsm), fmt(x.bales), fmt(ton(x.kg),3), fmt(x.rolls.size) + ' رول']),
          ...byCustomer.map(x => ['صرف', x.customer + ' — ' + x.quality, fmt(x.gsm), fmt(x.bales), fmt(ton(x.kg),3), x.estimated ? 'تقديري غير محسوب' : 'وزن فعلي'])
        ],
        totalsRow: ['الإجمالي', '', '', fmt(productionBales) + ' إنتاج / ' + fmt(shippedBales) + ' صرف', fmt(productionTons,3) + ' / ' + fmt(shippedTons,3), 'طن إنتاج / طن صرف']
      };
    }

    host.querySelector('#dpc-refresh').addEventListener('click', () => build(false));
    dateInput.addEventListener('change', () => build(true));
    fromCodeInput.addEventListener('change', () => build(false));
    toCodeInput.addEventListener('change', () => build(false));
    host.querySelector('#dpc-prev').addEventListener('click', () => { dateInput.value = shiftDate(dateInput.value, -1); build(true); });
    host.querySelector('#dpc-next').addEventListener('click', () => { dateInput.value = shiftDate(dateInput.value, 1); build(true); });
    host.querySelector('#dpc-excel').addEventListener('click', () => {
      if (!lastModel) return UI.toast('اعرض التقرير أولاً', 'err');
      global.EXCEL.exportReportAOA(lastModel.title, lastModel.headers, lastModel.rows, lastModel.totalsRow, 'تقرير_الإنتاج_والصرف_اليومي');
    });
    host.querySelector('#dpc-print').addEventListener('click', () => {
      if (!lastModel) return UI.toast('اعرض التقرير أولاً', 'err');
      if (typeof App.paginateReport !== 'function' || !lastModel.prodModel) { App.printModel(lastModel); return; }
      let root = document.getElementById('print-root-model');
      if (!root) { root = document.createElement('div'); root.id = 'print-root-model'; }
      root.innerHTML = '';
      App.paginateReport(lastModel.prodModel).forEach((p) => root.appendChild(p));
      const brk = document.createElement('div');
      brk.className = 'dpc-page-break';
      root.appendChild(brk);
      App.paginateReport(lastModel.dispModel).forEach((p) => root.appendChild(p));
      if (!root.isConnected) document.body.appendChild(root);
      document.body.classList.add('model-printing');
      const done = () => {
        document.body.classList.remove('model-printing');
        global.removeEventListener('afterprint', done);
        setTimeout(() => { root.innerHTML = ''; }, 400);
      };
      global.addEventListener('afterprint', done);
      setTimeout(() => window.print(), 60);
    });
    build(true);
  }

  App.registerView('daily-production-comparison', render);
})(window);
