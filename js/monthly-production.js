/* =========================================================================
   monthly-production.js — Monthly production vs dispatched report
   Reads daily production reports + approved issue vouchers; never writes
   inventory, transaction, reservation, or report records.
   ========================================================================= */
(function (global) {
  'use strict';
  const App = global.App, UI = global.UI;
  const esc = UI.esc, fmt = UI.fmtNum;
  const REPORTS_KEY = 'agrima_daily_production_reports';
  const monthNow = () => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  };
  const readProductionReports = () => {
    try {
      const rows = JSON.parse(localStorage.getItem(REPORTS_KEY) || '[]');
      return Array.isArray(rows) ? rows : [];
    } catch (_) { return []; }
  };
  const monthBounds = (month) => ({
    from: month + '-01',
    to: month + '-' + String(new Date(Number(month.slice(0,4)), Number(month.slice(5,7)), 0).getDate()).padStart(2, '0')
  });
  const key = (...parts) => parts.map(x => String(x == null ? '' : x).trim().toLowerCase()).join('|');
  const round = n => global.CALC.round6(Number(n) || 0);
  const ton = kg => round((Number(kg) || 0) / 1000);

  function render(host) {
    host.innerHTML = `
      <div class="page-head"><h2>تقرير الإنتاج الشهري</h2>
        <div class="head-actions">
          <button class="btn btn-ghost" id="mp-excel">تصدير Excel</button>
          <button class="btn btn-primary" id="mp-print">طباعة التقرير A4</button>
        </div>
      </div>
      <div class="card mp-filter">
        <label class="field"><span>من تاريخ</span><input type="date" id="mp-from-date" value="${monthBounds(monthNow()).from}"></label>
        <label class="field"><span>إلى تاريخ</span><input type="date" id="mp-to-date" value="${monthBounds(monthNow()).to}"></label>
        <label class="field"><span>من كود رول</span><input type="number" id="mp-from-code" inputmode="numeric" placeholder="تلقائي"></label>
        <label class="field"><span>إلى كود رول</span><input type="number" id="mp-to-code" inputmode="numeric" placeholder="تلقائي"></label>
        <button class="btn btn-primary" id="mp-refresh">عرض التقرير</button>
      </div>
      <div id="mp-content"></div>`;
    let lastModel = null, lastPrintHtml = '';
    const content = host.querySelector('#mp-content');
    let buildRequest = 0;
    const build = async () => {
      const request = ++buildRequest;
      const from = host.querySelector('#mp-from-date').value;
      const to = host.querySelector('#mp-to-date').value;
      const fromCodeInput = host.querySelector('#mp-from-code');
      const toCodeInput = host.querySelector('#mp-to-code');
      if (!from || !to || from > to) {
        content.innerHTML = '<p class="mp-note">حدد فترة صحيحة: تاريخ البداية يجب ألا يتجاوز تاريخ النهاية.</p>';
        return;
      }
      const [allRolls, allReels] = await Promise.all([global.DB.getAll('rolls'), global.DB.getAll('reels')]);
      if (request !== buildRequest || !host.querySelector('#mp-from-date')) return;
      const periodRolls = (allRolls || []).filter(r => {
        const d = String(r.date || '').slice(0,10);
        return d >= from && d <= to && r.rollNo != null && String(r.rollNo).trim() !== '';
      }).sort((a,b) => Number(a.rollNo) - Number(b.rollNo));
      const autoFrom = periodRolls.length ? String(periodRolls[0].rollNo) : '';
      const autoTo = periodRolls.length ? String(periodRolls[periodRolls.length-1].rollNo) : '';
      const dateKey = from + '|' + to;
      if (fromCodeInput.dataset.dateKey !== dateKey) {
        fromCodeInput.value = autoFrom;
        toCodeInput.value = autoTo;
        fromCodeInput.dataset.dateKey = dateKey;
      }
      const codeFrom = fromCodeInput.value.trim() === '' ? -Infinity : Number(fromCodeInput.value);
      const codeTo = toCodeInput.value.trim() === '' ? Infinity : Number(toCodeInput.value);
      if (Number.isNaN(codeFrom) || Number.isNaN(codeTo) || codeFrom > codeTo) {
        content.innerHTML = '<p class="mp-note">راجع نطاق الأكواد؛ كود البداية يجب ألا يتجاوز كود النهاية.</p>';
        return;
      }
      const selectedRolls = periodRolls.filter(r => Number(r.rollNo) >= codeFrom && Number(r.rollNo) <= codeTo);
      const selectedRollNos = new Set(selectedRolls.map(r => String(r.rollNo)));
      const productionMap = new Map();
      let productionKg = 0, productionBales = 0;
      (allReels || []).filter(r => selectedRollNos.has(String(r.rollNo)) &&
        Number(r.size) > 0 && Number(r.gram) > 0 && Number(r.weight) > 0 && r.quality).forEach(r => {
          const quality = App.productFamily(r.quality || '') || String(r.quality || '');
          const gsm = Number(r.gram) || 0, size = Number(r.size) || 0, kg = Number(r.weight) || 0;
          const k = key(quality, gsm);
          if (!productionMap.has(k)) productionMap.set(k, {quality,gsm,kg:0,bales:0,rolls:new Set()});
          const x = productionMap.get(k);
          x.kg += kg; x.bales++; x.rolls.add(String(r.rollNo));
          productionKg += kg; productionBales++;
        });
      const productionTons = ton(productionKg);
      const productionRollCount = selectedRolls.length;
      const byProduct = [...productionMap.values()].sort((a,b)=>a.quality.localeCompare(b.quality,'ar')||a.gsm-b.gsm);
      const vouchers = typeof App.collectIssueDocs === 'function'
        ? App.collectIssueDocs(App.state.transactions || [])
        : [];
      const shippedMap = new Map();
      let shippedKg = 0, shippedBales = 0, missingWeightLines = 0;
      const addShipped = (customerName, qtyValue, weightValue, missingWeight) => {
        const qty = Math.max(0, Number(qtyValue) || 0);
        const kg = Math.max(0, Number(weightValue) || 0);
        if (!qty && !kg) return;
        const customer = App.canonicalCustomer(customerName || '') || customerName || 'غير محدد';
        const k = key(customer);
        if (!shippedMap.has(k)) shippedMap.set(k,{customer,bales:0,kg:0,missingWeight:false});
        const row = shippedMap.get(k);
        row.bales += qty; row.kg += kg; row.missingWeight = row.missingWeight || !!missingWeight;
        shippedKg += kg; shippedBales += qty;
      };
      vouchers.filter(v => v.status === 'approved').forEach(v => {
        const customer = App.canonicalCustomer(v.customer || '') || v.customer || 'غير محدد';
        if (v.kind === 'derived' && Array.isArray(v.rows) && v.rows.length) {
          /* Filter original movements by their own dates; count actual weights only. */
          const rows = v.rows.filter(r => {
            const d = String(r.date || '').slice(0,10);
            return d >= from && d <= to && !r.void && (Number(r.outQty) || 0) > 0;
          });
          let qtyTotal = 0, actualKg = 0, missing = false;
          rows.forEach(r => {
            qtyTotal += Number(r.outQty) || 0;
            const exact = r.weight != null && r.weight !== '' && Number.isFinite(Number(r.weight));
            if (exact) actualKg += Math.max(0, Number(r.weight) || 0);
            else { missing = true; missingWeightLines++; }
          });
          addShipped(customer, qtyTotal, actualKg, missing);
          return;
        }
        /* Native permit: use its approved actual-weight snapshot when present;
           otherwise sum only explicitly stored line weights. Never estimate. */
        const permitDate = String(v.date || '').slice(0,10);
        if (permitDate < from || permitDate > to) return;
        const lines = (v.lines || []).filter(l => (Number(l.qty) || 0) > 0);
        const qtyTotal = lines.reduce((sum,l)=>sum+(Number(l.qty)||0),0);
        const snapshotTotal = v.totalWeightKg != null && v.totalWeightKg !== '' && Number.isFinite(Number(v.totalWeightKg))
          ? Math.max(0, Number(v.totalWeightKg)) : null;
        let actualKg = 0, missing = false;
        if (snapshotTotal != null) {
          actualKg = snapshotTotal;
        } else {
          lines.forEach(l => {
            const exact = l.weightKg != null && l.weightKg !== '' && Number.isFinite(Number(l.weightKg));
            if (exact) actualKg += Math.max(0, Number(l.weightKg) || 0);
            else { missing = true; missingWeightLines++; }
          });
        }
        addShipped(customer, qtyTotal, actualKg, missing);
      });
      const byCustomer = [...shippedMap.values()].sort((a,b)=>a.customer.localeCompare(b.customer,'ar'));
      const prodRows = byProduct.map(x=>[x.quality,fmt(x.gsm),fmt(x.bales),fmt(x.kg,2),fmt(ton(x.kg),3),fmt(x.rolls.size)]);
      const shipRows = byCustomer.map(x=>[x.customer,fmt(x.bales),fmt(x.kg,2),fmt(ton(x.kg),3)]);
      const closingTons = round(productionTons - ton(shippedKg));
      const periodLabel = UI.fmtDate(from) + ' — ' + UI.fmtDate(to);
      const firstCode = fromCodeInput.value || '—', lastCode = toCodeInput.value || '—';
      content.innerHTML = `
        <div class="mp-summary-grid">
          <div class="mp-stat"><span>إجمالي الإنتاج</span><strong>${fmt(productionTons,3)} <small>طن</small></strong><em>${fmt(productionBales)} بكرة</em></div>
          <div class="mp-stat"><span>إجمالي الصرف المعتمد</span><strong>${fmt(ton(shippedKg),3)} <small>طن</small></strong><em>${fmt(shippedBales)} بكرة · ${fmt(shippedKg,2)} كجم</em></div>
          <div class="mp-stat"><span>الفرق بين الإنتاج والصرف</span><strong>${fmt(closingTons,3)} <small>طن</small></strong><em>إنتاج الفترة − صرف الفترة</em></div>
          <div class="mp-stat"><span>نسبة الصرف إلى الإنتاج</span><strong>${productionTons>0?fmt((ton(shippedKg)/productionTons)*100,1):'0'}%</strong><em>على أساس الأوزان المسجلة</em></div>
        </div>
        <div class="card mp-section">
          <div class="mp-section-head"><h3>الإنتاج حسب الصنف والجرام</h3><span>${esc(periodLabel)}</span></div>
          <div class="mp-code-range"><div><span>أول كود في الفترة</span><strong>${esc(firstCode)}</strong></div><div><span>آخر كود في الفترة</span><strong>${esc(lastCode)}</strong></div><p>من كود ${esc(firstCode)} إلى كود ${esc(lastCode)}</p></div>
          <div class="table-wrap"><table><thead><tr><th>الصنف</th><th>الجرام</th><th>عدد البكر</th><th>الوزن (كجم)</th><th>الإنتاج (طن)</th><th>عدد الرولات</th></tr></thead>
          <tbody>${prodRows.length?prodRows.map(r=>'<tr>'+r.map(c=>'<td>'+esc(c)+'</td>').join('')+'</tr>').join(''):'<tr><td colspan="6" class="muted">لا توجد بكر مسجلة في إدارة الرولات خلال الفترة المحددة</td></tr>'}</tbody>
          <tfoot><tr><th colspan="2">الإجمالي</th><th>${fmt(productionBales)}</th><th>${fmt(productionKg,2)}</th><th>${fmt(productionTons,3)}</th><th>${fmt(productionRollCount)}</th></tr></tfoot></table></div>
        </div>
        <div class="card mp-section">
          <div class="mp-section-head"><h3>الصرف حسب العميل</h3><span>إجمالي الصرف الفعلي المعتمد لكل عميل خلال الفترة — جميع الجرامات والأصناف مجمعة</span></div>
          <div class="table-wrap"><table><thead><tr><th>العميل</th><th>عدد البكر المحمّلة</th><th>الوزن (كجم)</th><th>الوزن (طن)</th></tr></thead>
          <tbody>${shipRows.length?shipRows.map(r=>'<tr>'+r.map(c=>'<td>'+esc(c)+'</td>').join('')+'</tr>').join(''):'<tr><td colspan="4" class="muted">لا توجد أذون صرف معتمدة خلال الفترة</td></tr>'}</tbody>
          <tfoot><tr><th>الإجمالي</th><th>${fmt(shippedBales)}</th><th>${fmt(shippedKg,2)}</th><th>${fmt(ton(shippedKg),3)}</th></tr></tfoot></table></div>
        </div>
        ${missingWeightLines?'<p class="mp-note">تنبيه: '+fmt(missingWeightLines)+' سطر صرف لا يحتوي على وزن فعلي مسجل؛ تم استبعاده من إجمالي الوزن دون تقدير.</p>':''}
        <p class="mp-footnote">الإنتاج محسوب مباشرة من البكر المسجلة في إدارة الرولات خلال الفترة ونطاق الأكواد المحددين. الصرف من أذون الصرف المعتمدة فقط.</p>`;
      lastModel = {
        title:'تقرير الإنتاج الشهري',
        subtitle:['الفترة: '+periodLabel, 'نطاق الأكواد: من '+firstCode+' إلى '+lastCode, 'الشركة: '+App.companyName()],
        summary:['إجمالي الإنتاج: '+fmt(productionTons,3)+' طن ('+fmt(productionBales)+' بكرة)','إجمالي الصرف المعتمد: '+fmt(ton(shippedKg),3)+' طن ('+fmt(shippedBales)+' بكرة)','الفرق بين الإنتاج والصرف (الإنتاج − الصرف): '+fmt(closingTons,3)+' طن','نسبة الصرف إلى الإنتاج: '+(productionTons>0?fmt((ton(shippedKg)/productionTons)*100,1):'0')+'%'],
        headers:['القسم','الصنف / العميل','الجرام / التفاصيل','عدد البكر','الوزن (كجم)','الوزن (طن)','ملاحظات'],
        rows:[
          ...byProduct.map(x=>['إنتاج',x.quality,fmt(x.gsm)+' جرام',fmt(x.bales),fmt(x.kg,2),fmt(ton(x.kg),3),fmt(x.rolls.size)+' رول']),
          ...byCustomer.map(x=>['صرف فعلي معتمد',x.customer,'جميع الجرامات والأصناف',fmt(x.bales),fmt(x.kg,2),fmt(ton(x.kg),3),x.missingWeight?'بعض الأوزان غير مسجلة':'وزن فعلي مسجل'])
        ],
        totalsRow:['الإجمالي','', '',fmt(productionBales)+' إنتاج / '+fmt(shippedBales)+' صرف',fmt(productionKg,2)+' / '+fmt(shippedKg,2),fmt(productionTons,3)+' / '+fmt(ton(shippedKg),3),'طن إنتاج / طن صرف']
      };
      const prodPrintRows = byProduct.map(x=>'<tr><td>'+esc(x.quality)+'</td><td>'+fmt(x.gsm)+'</td><td>'+fmt(x.bales)+'</td><td>'+fmt(x.kg,2)+'</td><td>'+fmt(ton(x.kg),3)+'</td><td>'+fmt(x.rolls.size)+'</td></tr>').join('');
      lastPrintHtml = `
        <div class="mp-print-page mp-print-production">
          <header class="mp-print-head">
            <h1>${esc(App.companyName())}</h1>
            <h2>تقرير الإنتاج الشهري</h2>
            <div>الفترة: ${esc(periodLabel)} — من كود ${esc(firstCode)} إلى كود ${esc(lastCode)}</div>
          </header>
          <div class="mp-print-summary mp-print-summary-production">
            <div><b>إجمالي الإنتاج</b><strong>${fmt(productionTons,3)} طن</strong><span>${fmt(productionBales)} بكرة</span></div>
            <div><b>عدد الرولات</b><strong>${fmt(productionRollCount)}</strong><span>رول خلال الفترة</span></div>
          </div>
          <section class="mp-print-section">
            <h3>بيان الإنتاج حسب الصنف والجرام</h3>
            <table class="mp-print-data-table mp-print-production-table">
              <thead><tr><th>الصنف / العميل</th><th>الجرام</th><th>عدد البكر</th><th>الوزن (كجم)</th><th>الوزن (طن)</th><th>عدد الرولات</th></tr></thead>
              <tbody>${prodPrintRows||'<tr><td colspan="6">لا توجد بيانات إنتاج خلال الفترة</td></tr>'}</tbody>
              <tfoot><tr><th colspan="2">إجمالي الإنتاج</th><th>${fmt(productionBales)}</th><th>${fmt(productionKg,2)}</th><th>${fmt(productionTons,3)}</th><th>${fmt(productionRollCount)}</th></tr></tfoot>
            </table>
          </section>
          <p class="mp-print-footnote">تم استخراج بيانات الإنتاج من البكر المسجلة في إدارة الرولات خلال الفترة ونطاق الأكواد المحددين.</p>
          <footer class="mp-print-footer">${esc(App.copyrightLine())}</footer>
        </div>
        <div class="mp-print-page mp-print-sales">
          <header class="mp-print-head">
            <h1>${esc(App.companyName())}</h1>
            <h2>تقرير الصرف (المبيعات) الشهري</h2>
            <div>الفترة: ${esc(periodLabel)}</div>
          </header>
          <div class="mp-print-summary mp-print-summary-sales">
            <div><b>عدد البكر المباعة</b><strong>${fmt(shippedBales)}</strong><span>بكرة</span></div>
            <div><b>إجمالي الوزن</b><strong>${fmt(ton(shippedKg),3)} طن</strong><span>${fmt(shippedKg,2)} كجم</span></div>
          </div>
          <section class="mp-print-section">
            <h3>بيان المبيعات حسب العميل</h3>
            <table class="mp-print-data-table mp-print-sales-table">
              <thead><tr><th>العميل</th><th>عدد البكر</th><th>الوزن (كجم)</th><th>الوزن (طن)</th></tr></thead>
              <tbody>${byCustomer.map(x=>'<tr><td>'+esc(x.customer)+'</td><td>'+fmt(x.bales)+'</td><td>'+fmt(x.kg,2)+'</td><td>'+fmt(ton(x.kg),3)+'</td></tr>').join('')||'<tr><td colspan="4">لا توجد أذون صرف معتمدة خلال الفترة</td></tr>'}</tbody>
              <tfoot><tr><th>إجمالي الصرف</th><th>${fmt(shippedBales)}</th><th>${fmt(shippedKg,2)}</th><th>${fmt(ton(shippedKg),3)}</th></tr></tfoot>
            </table>
          </section>
          ${missingWeightLines?'<p class="mp-print-note">تنبيه: '+fmt(missingWeightLines)+' سطر صرف لا يحتوي على وزن فعلي مسجل؛ تم استبعاده من إجمالي الوزن دون تقدير.</p>':''}
          <footer class="mp-print-footer">${esc(App.copyrightLine())}</footer>
        </div>`;

    };
    const exportExcel = () => {
      if (!lastModel) build();
      if (lastModel) global.EXCEL.exportReportAOA(lastModel.title,lastModel.headers,lastModel.rows,lastModel.totalsRow,'تقرير_الإنتاج_الشهري');
    };
    host.querySelector('#mp-refresh').addEventListener('click',build);
    const refreshCodes = async () => {
      const from = host.querySelector('#mp-from-date').value, to = host.querySelector('#mp-to-date').value;
      if (from && to && from <= to) {
        const rolls = await global.DB.getAll('rolls');
        const matches = (rolls || []).filter(r => String(r.date || '').slice(0,10) >= from && String(r.date || '').slice(0,10) <= to).sort((a,b)=>Number(a.rollNo)-Number(b.rollNo));
        host.querySelector('#mp-from-code').value = matches.length ? String(matches[0].rollNo) : '';
        host.querySelector('#mp-to-code').value = matches.length ? String(matches[matches.length-1].rollNo) : '';
        host.querySelector('#mp-from-code').dataset.dateKey = from + '|' + to;
      }
      build();
    };
    host.querySelector('#mp-from-date').addEventListener('change',refreshCodes);
    host.querySelector('#mp-to-date').addEventListener('change',refreshCodes);
    host.querySelector('#mp-from-code').addEventListener('change',build);
    host.querySelector('#mp-to-code').addEventListener('change',build);
    host.querySelector('#mp-excel').addEventListener('click',exportExcel);
    host.querySelector('#mp-print').addEventListener('click',async()=>{
      if (!lastModel) await build();
      if (!lastModel || !lastPrintHtml) return;
      let root = document.getElementById('mp-print-root');
      if (!root) { root = document.createElement('div'); root.id = 'mp-print-root'; document.body.appendChild(root); }
      root.innerHTML = lastPrintHtml;
      document.body.classList.add('mp-printing');
      const cleanup = () => { document.body.classList.remove('mp-printing'); root.innerHTML = ''; window.removeEventListener('afterprint', cleanup); };
      window.addEventListener('afterprint', cleanup);
      window.print();
    });
    build();
  }
  App.registerView('monthly-production', render);
})(window);
