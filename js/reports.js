/* =========================================================================
   reports.js — التقارير والطباعة
   «التقرير» (warehouse report) is the primary report: it puts the bales
   PHYSICALLY available in the warehouse first (available → zero → negative),
   computes balances from the original transaction records up to the selected
   as-of date, and never treats already-issued bales as available stock.
   8 report types · A4 pagination with real page numbers · repeated table
   headers on every page · signature spaces · window.print() · Excel export
   Zero and negative stock are excluded from the warehouse report; families show once.
   ========================================================================= */
(function (global) {
  'use strict';
  const { t, el, esc, fmtNum, fmtDate, toast } = global.UI;
  const App = global.App;
  const lang = () => global.UI.getLang() === 'ar';
  const familyOf = (name) => App.productFamily(name);


  const REPORTS = [
    { id: 'warehouse', icon: '📦', name: 'التقرير', en: 'Warehouse report' },
    { id: 'balance', icon: '📊', name: 'تقرير الرصيد الحالي', en: 'Current balance report' },
    { id: 'rolls', icon: '🔄', name: 'تقرير الرولات والبكر', en: 'Rolls & reels report' },
    { id: 'additions', icon: '➕', name: 'تقرير حركة الإضافات', en: 'Additions report' },
    { id: 'withdrawals', icon: '➖', name: 'تقرير حركة الصرف', en: 'Withdrawals report' },
    { id: 'issuedocs', icon: '🧾', name: 'تقرير أذون الصرف', en: 'Issue permits report' },
    { id: 'product', icon: '📋', name: 'تقرير حركة صنف معين', en: 'Product movement report' },
    { id: 'customer', icon: '👤', name: 'تقرير حركة عميل معين', en: 'Customer movement report' },
    { id: 'period', icon: '🗓', name: 'تقرير حركة المخزن خلال فترة محددة', en: 'Period movement report' },
  ];

  /* ---------------- view ---------------- */
  function renderReports(host) {
    host.innerHTML = `
      <div class="page-head"><h2>${esc(t('reports'))}</h2></div>
      <div class="card filters" id="rep-filters"></div>
      <div class="stats-grid rep-cards" id="rep-cards"></div>
      <div class="rep-actions">
        <button class="btn btn-primary" id="rep-print">🖨 ${lang() ? 'طباعة التقرير (A4)' : 'Print report (A4)'}</button>
        <button class="btn btn-ghost" id="rep-excel">${t('exportExcel')}</button>
      </div>
      <div id="print-root"></div>`;

    let current = 'warehouse';
    let lastModel = null; // { headers, rows, totals, title, subtitle, openingClosing, summary, cards }
    /* بيانات الرولات والبكر للتقرير المخصص — تُحمّل مسبقًا */
    let rollsData = [], reelsData = [];
    Promise.all([global.DB.getAll('rolls'), global.DB.getAll('reels')]).then(([rr, ee]) => {
      rollsData = rr; reelsData = ee;
      if (current === 'rolls') build();
    }).catch(() => {});


    /* ---------- filters per report ---------- */
    function buildFilters() {
      const families = App.productFamilies();
      const seen = new Map();
      for (const r of App.state.transactions) {
        const raw = String(r.customer || '').trim();
        if (!raw) continue;
        const key = App.canonicalCustomer(raw);
        if (key && key !== 'الإنتاج' && !seen.has(key)) seen.set(key, key);
      }
      const customers = [...seen.keys()].sort((a, b) => a.localeCompare(b, 'ar'));
      const needs = {
        warehouse: ['from', 'to', 'product', 'gsm', 'size'],
        balance: ['product', 'gsm', 'size'],
        rolls: ['from', 'to', 'product', 'gsm', 'rollstatus'],
        additions: ['from', 'to', 'product', 'gsm', 'size', 'customer'],
        withdrawals: ['from', 'to', 'product', 'gsm', 'size', 'customer'],
        issuedocs: ['from', 'to', 'cls'],
        product: ['from', 'to', 'productCombo'],
        customer: ['from', 'to', 'customer'],
        period: ['from', 'to', 'product', 'gsm', 'size', 'customer', 'type'],
      }[current];
      const F = host.querySelector('#rep-filters');
      F.innerHTML = '';
      const add = (html) => F.appendChild(el(html));
      /* اختيار التقرير: قائمة منسدلة واحدة بدل كروت التقارير */
      add(`<label class="fl fl-report"><span>${lang() ? 'التقرير' : 'Report'}</span><select id="rf-report">${
        REPORTS.map((r) => `<option value="${r.id}"${r.id === current ? ' selected' : ''}>${esc(lang() ? r.name : r.en)}</option>`).join('')
      }</select></label>`);
      F.querySelector('#rf-report').addEventListener('change', (e) => {
        current = e.target.value;
        buildFilters();
        build();
      });
      if (needs.includes('from')) add(`<label class="fl"><span>${t('from')}</span><input type="date" id="rf-from"></label>`);
      if (needs.includes('to')) add(`<label class="fl"><span>${t('to')}</span><input type="date" id="rf-to"></label>`);
      if (needs.includes('asof')) add(`<label class="fl"><span>${lang() ? 'حتى تاريخ (الرصيد حتى هذا اليوم)' : 'As of date'}</span><input type="date" id="rf-to"></label>`);
      // تقرير المخزن يعرض الأرصدة الموجبة فقط.
      if (needs.includes('product') || needs.includes('productCombo'))
        add(`<label class="fl"><span>${t('quality')}</span><select id="rf-product"><option value="">${lang() ? '— اختر الصنف —' : '— select —'}</option>${families.map((p) => `<option>${esc(p)}</option>`).join('')}</select></label>`);
      if (needs.includes('productCombo')) {
        add(`<label class="fl"><span>${t('gsm')}</span><select id="rf-pgsm"><option value="">—</option></select></label>`);
        add(`<label class="fl"><span>${t('size')}</span><select id="rf-psize"><option value="">—</option></select></label>`);
        F.querySelector('#rf-product').addEventListener('change', () => {
          const fam = F.querySelector('#rf-product').value;
          const combos = App.state.products.filter((p) => familyOf(p.quality) === fam);
          F.querySelector('#rf-pgsm').innerHTML = `<option value="">—</option>` + [...new Set(combos.map((c) => String(c.gsm)))].sort((a, b) => Number(a) - Number(b)).map((g) => `<option>${esc(g)}</option>`).join('');
          F.querySelector('#rf-psize').innerHTML = `<option value="">—</option>`;
        });
        F.querySelector('#rf-pgsm').addEventListener('change', () => {
          const fam = F.querySelector('#rf-product').value;
          const g2 = F.querySelector('#rf-pgsm').value;
          const combos = App.state.products.filter((p) => familyOf(p.quality) === fam && String(p.gsm) === g2);
          F.querySelector('#rf-psize').innerHTML = `<option value="">—</option>` + [...new Set(combos.map((c) => String(c.size)))].sort((a, b) => Number(a) - Number(b)).map((s) => `<option>${esc(s)}</option>`).join('');
        });
      }
      if (needs.includes('gsm') && !needs.includes('productCombo')) {
        const gsms = [...new Set(App.state.products.map((p) => String(p.gsm)))].sort((a, b) => Number(a) - Number(b));
        add(`<label class="fl"><span>${t('gsm')}</span><select id="rf-gsm"><option value="">${t('all')}</option>${gsms.map((g) => `<option>${esc(g)}</option>`).join('')}</select></label>`);
      }
      if (needs.includes('size') && !needs.includes('productCombo')) {
        const sizes = [...new Set(App.state.products.map((p) => String(p.size)))].sort((a, b) => Number(a) - Number(b));
        add(`<label class="fl"><span>${t('size')}</span><select id="rf-size"><option value="">${t('all')}</option>${sizes.map((s) => `<option>${esc(s)}</option>`).join('')}</select></label>`);
      }
      if (needs.includes('customer'))
        add(`<label class="fl"><span>${t('customer')}</span><select id="rf-customer"><option value="">${lang() ? '— اختر العميل —' : '— select —'}</option>${customers.map((c) => `<option>${esc(c)}</option>`).join('')}</select></label>`);
      if (needs.includes('type'))
        add(`<label class="fl"><span>${t('type')}</span><select id="rf-type"><option value="">${t('all')}</option><option value="add">${t('add')}</option><option value="out">${t('out')}</option></select></label>`);
      if (needs.includes('rollstatus'))
        add(`<label class="fl"><span>${lang() ? 'حالة البكرة' : 'Reel status'}</span><select id="rf-rollst"><option value="">${t('all')}</option><option value="available">متاحة</option><option value="dispatched">مصروفة</option><option value="undefined">غير محددة (مستوردة)</option></select></label>`);
      if (needs.includes('cls'))
        add(`<label class="fl"><span>${t('classification')}</span><select id="rf-cls"><option value="">${t('all')}</option><option value="ض">${t('tax')}</option><option value="غ">${t('nontax')}</option></select></label>`);
      const btnWrap = el(`<div class="fl fl-btn"><button class="btn btn-primary" id="rf-run">${lang() ? 'عرض التقرير' : 'Generate'}</button></div>`);
      F.appendChild(btnWrap);
      btnWrap.querySelector('#rf-run').addEventListener('click', build);
      F.querySelectorAll('input, select').forEach((i) => { if (i.id !== 'rf-report') i.addEventListener('change', build); });
    }

    const val = (id) => { const n = host.querySelector('#' + id); return n ? n.value : ''; };

    /* ---------- build report model ---------- */
    function build() {
      const wf = App.state.settings.weightFactor;
      const from = val('rf-from'), to = val('rf-to');
      const product = val('rf-product');
      const gsm = val('rf-gsm') || val('rf-pgsm') || '';
      const size = val('rf-size') || val('rf-psize') || '';
      const customer = val('rf-customer');
      const type = val('rf-type');

      const filterCombo = (r) => (!product || familyOf(r.quality) === product)
        && (!gsm || String(r.gsm) === gsm) && (!size || String(r.size) === size);
      const filterCustomer = (r) => !customer || App.canonicalCustomer(r.customer) === customer;
      const filterPeriod = (r) => (!from || r.date >= from) && (!to || r.date <= to);

      let model = null;
      const rep = REPORTS.find((r) => r.id === current);
      const title = lang() ? rep.name : rep.en;

      /* hierarchy comparator: family → GSM → roll weight → size */
      const familyOrder = App.productFamilies();
      const byHierarchy = (a, b) => {
        const ia = familyOrder.indexOf(a.family), ib = familyOrder.indexOf(b.family);
        const oa = ia < 0 ? familyOrder.length : ia, ob = ib < 0 ? familyOrder.length : ib;
        return oa - ob || a.family.localeCompare(b.family, 'ar') || Number(a.gsm) - Number(b.gsm) ||
          (a.weight == null ? -1 : b.weight == null ? 1 : a.weight - b.weight) || Number(a.size) - Number(b.size);
      };

      if (current === 'warehouse') {
        /* مطابق لشيت «الرصيد»: تجميع حسب الصنف + GSM + المقاس فقط،
           دون فصل المقاس الواحد حسب أوزان البكر التاريخية. */
        const scopeTx = to ? App.state.transactions.filter((r) => String(r.date || '') <= to)
          : App.state.transactions;
        const balanceMap = global.CALC.computeBalances(scopeTx);
        const familyOrder2 = App.productFamilies();
        const rows = [...balanceMap.values()].map((b) => ({
          quality: b.quality, family: familyOf(b.quality), gsm: b.gsm,
          size: b.size, net: b.net,
          estWeight: global.CALC.productWeight(b.size, b.net, wf),
        })).filter((r) => r.net > 0).filter(filterCombo).sort((a, b) => {
          const ia = familyOrder2.indexOf(a.family), ib = familyOrder2.indexOf(b.family);
          const oa = ia < 0 ? familyOrder2.length : ia, ob = ib < 0 ? familyOrder2.length : ib;
          return oa - ob || a.family.localeCompare(b.family, 'ar') ||
            Number(a.gsm) - Number(b.gsm) || Number(a.size) - Number(b.size);
        });
        const availNet = global.CALC.round6(rows.reduce((sum, r) => sum + r.net, 0));
        const availWeight = global.CALC.round6(rows.reduce((sum, r) => sum + r.estWeight, 0));
        /* حركة الفترة (من/إلى): رصيد أول الفترة + الإضافات − الصرف = رصيد آخر الفترة.
           الحساب على نفس مفاتيح صفوف الجدول حتى تتطابق الأرقام بالظبط. */
        const keyOf = (q, g, z) => String(q) + '|' + String(g) + '|' + String(z);
        const openMap = new Map();
        const periodMap = new Map();
        for (const tx of App.state.transactions) {
          const d = String(tx.date || '');
          const kk = keyOf(tx.quality, tx.gsm, tx.size);
          const aq = Number(tx.addQty) || 0;
          const oq = Number(tx.outQty) || 0;
          if (from && d < from) { openMap.set(kk, (openMap.get(kk) || 0) + aq - oq); continue; }
          if (to && d > to) continue;
          const p = periodMap.get(kk) || { add: 0, out: 0 };
          p.add += aq; p.out += oq; periodMap.set(kk, p);
        }
        let openingNet = 0, periodAdd = 0, periodOut = 0;
        for (const r of rows) {
          const kk = keyOf(r.quality, r.gsm, r.size);
          openingNet += openMap.get(kk) || 0;
          const p = periodMap.get(kk);
          if (p) { periodAdd += p.add; periodOut += p.out; }
        }
        openingNet = global.CALC.round6(openingNet);
        periodAdd = global.CALC.round6(periodAdd);
        periodOut = global.CALC.round6(periodOut);
        const I = global.UI.ICON;
        model = {
          title,
          subtitle: [fmtSubtitle(), (from || to)
            ? (lang() ? 'الفترة: ' : 'Period: ') + (from ? fmtDate(from) : '—') + '  —  ' + (to ? fmtDate(to) : '—')
              + (lang() ? '   |   الرصيد آخر الفترة' : '   |   Closing balance')
            : (lang() ? 'الرصيد الحالي من جميع الحركات الأصلية' : 'Current balance from all original transactions')],
          openingClosing: (from || to) ? [
            `${lang() ? 'رصيد أول الفترة' : 'Opening balance'}: ${fmtNum(openingNet)}`,
            `${lang() ? 'إضافات الفترة' : 'Additions in period'}: ${fmtNum(periodAdd)}`,
            `${lang() ? 'صرف الفترة' : 'Withdrawals in period'}: ${fmtNum(periodOut)}`,
            `${lang() ? 'رصيد آخر الفترة' : 'Closing balance'}: ${fmtNum(availNet)}`,
          ] : undefined,
          cards: [
            { icon: I.balance, num: fmtNum(availNet), label: lang() ? 'إجمالي البكر الموجودة بالمخزن' : 'Bales in stock', accent: 'green' },
            { icon: I.products, num: fmtNum(availWeight, 2), label: lang() ? 'إجمالي الوزن التقريبي (كجم)' : 'Estimated total weight (kg)', accent: 'teal' },
            { icon: I.countAdd, num: fmtNum(rows.length), label: lang() ? 'عدد المقاسات الموجودة' : 'Sizes in stock', accent: 'teal' },
          ],
          summary: [
            (lang() ? 'إجمالي البكر الموجودة بالمخزن: ' : 'Total bales in stock: ') + fmtNum(availNet),
            (lang() ? 'إجمالي الوزن التقريبي (كجم): ' : 'Estimated total weight (kg): ') + fmtNum(availWeight, 2),
            (lang() ? 'عدد المقاسات الموجودة: ' : 'Sizes in stock: ') + fmtNum(rows.length),
          ],
          headers: [t('quality'), t('gsm'), t('size'),
            lang() ? 'رصيد المخزن (بكر)' : 'Warehouse balance (bales)',
            lang() ? 'الوزن التقريبي (كجم)' : 'Estimated weight (kg)'],
          rows: rows.map((r, index) => [
            index === 0 || rows[index - 1].family !== r.family ? r.family : '',
            fmtNum(r.gsm), fmtNum(r.size), fmtNum(r.net), fmtNum(r.estWeight, 3),
          ]),
          totalsRow: [lang() ? 'الإجمالي' : 'Total',
            fmtNum(rows.length) + (lang() ? ' مقاس' : ' sizes'), '',
            fmtNum(availNet), fmtNum(availWeight, 3)],
        };      } else if (current === 'balance') {
        /* full hierarchy: Product → GSM → Roll Weight → Size */
        let rows = [...App.state.balancesW.values()].map((b) => ({
          quality: b.quality, family: familyOf(b.quality), gsm: b.gsm,
          weight: b.weight, size: b.size, net: b.net,
          weightLabel: b.weight == null ? '—' : fmtNum(b.weight),
          estWeight: global.CALC.productWeight(b.size, b.net, wf),
        })).filter(filterCombo).filter((r) => r.net !== 0);
        const familyOrder3 = App.productFamilies();
        rows.sort((a, b) => {
          const ia = familyOrder3.indexOf(a.family), ib = familyOrder3.indexOf(b.family);
          const oa = ia < 0 ? familyOrder3.length : ia, ob = ib < 0 ? familyOrder3.length : ib;
          return oa - ob || a.family.localeCompare(b.family, 'ar') || Number(a.gsm) - Number(b.gsm) ||
            (a.weight == null ? -1 : b.weight == null ? 1 : a.weight - b.weight) || Number(a.size) - Number(b.size);
        });
        const totals = {
          net: global.CALC.round6(rows.reduce((s, r) => s + r.net, 0)),
          weight: global.CALC.round6(rows.reduce((s, r) => s + r.estWeight, 0)),
        };
        model = {
          title,
          subtitle: [fmtSubtitle()],
          headers: [t('quality'), t('gsm'), t('rollWeight'), t('size'), t('balance'), lang() ? 'الوزن التقديري' : 'Est. weight' + ' (' + t('kg') + ')'],
          // Show each main product name once per consecutive group; list only its variants below it.
          rows: rows.map((r, index) => [
            index === 0 || rows[index - 1].family !== r.family ? r.family : '',
            fmtNum(r.gsm), r.weightLabel, fmtNum(r.size), fmtNum(r.net), fmtNum(r.estWeight, 3),
          ]),
          totalsRow: [lang() ? 'الإجمالي' : 'Total', `${fmtNum(rows.length)} ${lang() ? 'صنف' : 'items'}`, '', '', fmtNum(totals.net), fmtNum(totals.weight, 3)],
          summary: [
            `${lang() ? 'عدد الأصناف' : 'Items'}: ${fmtNum(rows.length)}`,
            `${lang() ? 'أصناف برصيد سالب' : 'Negative-balance items'}: ${fmtNum(rows.filter((r) => r.net < 0).length)}`,
          ],
        };
      } else if (current === 'rolls') {
        /* تقرير الرولات والبكر: كل رول مع بكره وحالاتها — بحث وتصفية وطباعة وتصدير */
        const fam = product, gsmF = gsm, stF = val('rf-rollst');
        const reelsByRoll = new Map();
        for (const r of reelsData) {
          if (!reelsByRoll.has(r.rollNo)) reelsByRoll.set(r.rollNo, []);
          reelsByRoll.get(r.rollNo).push(r);
        }
        let rollList = rollsData.slice().filter((r) => {
          const d = String(r.date || '');
          return (!from || d >= from) && (!to || d <= to);
        }).sort((a, b) => b.rollNo - a.rollNo);
        if (fam) {
          rollList = rollList.filter((r) => {
            const rs = reelsByRoll.get(r.rollNo) || [];
            return rs.some((x) => familyOf(x.quality) === fam);
          });
        }
        if (gsmF) {
          rollList = rollList.filter((r) => String(r.gram) === gsmF
            || (reelsByRoll.get(r.rollNo) || []).some((x) => String(x.gram) === gsmF));
        }
        const rows = [];
        let totReels = 0, totWeight = 0;
        const MAX_PRINT_ROWS = 800; /* الطباعة تعرض أول 800 بكرة — الكل في الإجماليات والتصدير */
        for (const roll of rollList) {
          const rs = (reelsByRoll.get(roll.rollNo) || []).slice().sort((a, b) => a.reelNo - b.reelNo);
          const filtered = stF ? rs.filter((x) => x.status === stF) : rs;
          if (stF && !filtered.length) continue;
          totReels += filtered.length;
          totWeight += filtered.reduce((s, x) => s + (Number(x.weight) || 0), 0);
          if (rows.length >= MAX_PRINT_ROWS) continue;
          filtered.forEach((x, i) => {
            if (rows.length >= MAX_PRINT_ROWS) return;
            rows.push([
              i === 0 ? fmtNum(roll.rollNo) : '',
              i === 0 ? fmtDate(roll.date) : '',
              i === 0 ? (roll.gram == null ? '—' : fmtNum(roll.gram)) : '',
              fmtNum(x.reelNo), fmtNum(x.size == null ? '—' : x.size),
              x.weight == null ? '—' : fmtNum(x.weight, 3),
              x.gram == null ? '—' : fmtNum(x.gram),
              x.quality || '—',
              global.TX.REEL_STATUS[x.status] || x.status,
            ]);
          });
        }
        model = {
          title,
          subtitle: [fmtSubtitle(), (from || to)
            ? (lang() ? 'الفترة: ' : 'Period: ') + (from ? fmtDate(from) : '—') + '  —  ' + (to ? fmtDate(to) : '—')
            : (lang() ? 'كل الرولات' : 'All rolls')],
          summary: [
            `${lang() ? 'عدد البكر' : 'Rolls'}: ${fmtNum(rollList.length)}`,
            `${lang() ? 'عدد البكر' : 'Reels'}: ${fmtNum(totReels)}`,
            `${lang() ? 'إجمالي الوزن (كجم)' : 'Total weight (kg)'}: ${fmtNum(global.CALC.round6(totWeight), 3)}`,
            ...(rows.length >= MAX_PRINT_ROWS ? [`${lang() ? 'يُعرض أول' : 'showing first'} ${fmtNum(MAX_PRINT_ROWS)} ${lang() ? 'بكرة من الإجمالي — استخدم الفلاتر للتنقيح والتصدير للقائمة الكاملة' : 'reels — use filters and Excel export for the full list'}`] : []),
          ],
          headers: [lang() ? 'رقم الرول' : 'Roll', t('date'), t('gsm'),
            lang() ? 'رقم البكرة' : 'Reel', t('size'), lang() ? 'الوزن (كجم)' : 'Weight (kg)',
            t('gsm'), t('quality'), lang() ? 'الحالة' : 'Status'],
          rows,
          totalsRow: [lang() ? 'الإجمالي' : 'Total', `${fmtNum(rollList.length)} ${lang() ? 'رول' : 'rolls'}`, '',
            `${fmtNum(totReels)} ${lang() ? 'بكرة' : 'reels'}`, '', '', '', '', fmtNum(global.CALC.round6(totWeight), 3)],
        };
      } else if (current === 'issuedocs') {
        /* تقرير الأذون من المصدر الموحد: أذون التطبيق (معتمدة + مسودات) + المستوردة */
        const cls = val('rf-cls');
        const statusF = '';
        let docs = App.collectVouchers(App.state.transactions, App.state.permits).filter((d) =>
          (!from || d.date >= from) && (!to || d.date <= to) && (!cls || d.cls === cls));
        docs.sort((a, b) => {
          const ta = `${a.date}|${a.minId || 0}`, tb = `${b.date}|${b.minId || 0}`;
          return ta < tb ? 1 : ta > tb ? -1 : 0;
        });
        /* كل إذن في مجموعة سطور: سطر لكل (جرام + مقاس) بعدد رولاته ووزنه هو،
           ووزن الإذن الكامل يُكتب على أول سطر منه فقط. لا سطر يُكرَّر ولا وزن
           يُعدّ مرتين: وزن السطر مجموع أوزان بكراته، ووزن الإذن مجموع سطوره. */
        const rows = [];
        for (const d of docs) {
          const st = d.kind === 'permit'
            ? (d.status === 'draft' ? (lang() ? 'مسودة' : 'draft') : (lang() ? 'معتمد' : 'approved'))
            : (lang() ? 'مستورد' : 'imported');
          const lines = (d.lines || []).filter((l) => (Number(l.qty) || 0) > 0);
          const w = d.totalWeightKg;
          const wTotal = w != null ? fmtNum(w, 3) : (lang() ? 'تقديري' : 'est.');
          let first = true;
          for (const l of lines) {
            rows.push([
              d.permitNo || '—',
              fmtDate(d.date),
              d.customer || '',
              (d.cls && global.TX.CLS_LABEL[d.cls]) || '—',
              st,
              fmtNum(l.gsm),
              fmtNum(l.size),
              fmtNum(l.qty),
              l.weightKg != null ? fmtNum(l.weightKg, 3) : (lang() ? 'تقديري' : 'est.'),
              first ? wTotal : '',
            ]);
            first = false;
          }
          if (!lines.length) {
            rows.push([d.permitNo || '—', fmtDate(d.date), d.customer || '', (d.cls && global.TX.CLS_LABEL[d.cls]) || '—', st, '—', '—', '—', '—', wTotal]);
          }
        }
        const totalRolls = docs.reduce((s, d) => s + d.totalRolls, 0);
        const totalW = docs.reduce((s, d) => s + (d.totalWeightKg || 0), 0);
        const nTax = docs.filter((d) => d.cls === 'ض').length;
        const nNon = docs.filter((d) => d.cls === 'غ').length;
        /* ما لا تصنيف له لا يُخفى: كان السطر يقول ٦٠٧ أذون ثم ٦٥ + ٦٥ فقط */
        const nNone = docs.length - nTax - nNon;
        model = {
          title,
          subtitle: [fmtSubtitle(), `${t('from')}: ${from ? fmtDate(from) : '—'}   ${t('to')}: ${to ? fmtDate(to) : '—'}`],
          summary: [
            `${lang() ? 'عدد الأذون' : 'Permits'}: ${fmtNum(docs.length)} (${lang() ? 'ضريبي' : 'tax'}: ${fmtNum(nTax)} — ${lang() ? 'غير ضريبي' : 'non-tax'}: ${fmtNum(nNon)}${nNone > 0 ? ` — ${lang() ? 'بدون تصنيف' : 'unclassified'}: ${fmtNum(nNone)}` : ''})`,
            `${t('totalRolls')}: ${fmtNum(totalRolls)}`,
            `${t('voucherWeight')} (${t('kg')}): ${fmtNum(global.CALC.round6(totalW), 3)}`,
          ],
          headers: [t('docNo'), t('date'), t('customer'), t('classification'),
            lang() ? 'الحالة' : 'Status', t('gsm'), t('size'), lang() ? 'عدد البكر' : 'Rolls',
            lang() ? 'وزن السطر (كجم)' : 'Line weight (kg)', lang() ? 'وزن الإذن (كجم)' : 'Voucher weight (kg)'],
          rows,
          totalsRow: [lang() ? 'الإجمالي' : 'Total', `${fmtNum(docs.length)} ${lang() ? 'إذن' : 'permits'}`, '', '', '', '', '', fmtNum(totalRolls), '', fmtNum(global.CALC.round6(totalW), 3)],
        };
      } else if (current === 'additions' || current === 'withdrawals') {
        const isAdd = current === 'additions';
        let rows = App.state.transactions.filter((r) => (isAdd ? (Number(r.addQty) || 0) > 0 : (Number(r.outQty) || 0) > 0))
          .filter(filterCombo).filter(filterPeriod).filter(filterCustomer);
        rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.id || 0) - (b.id || 0)));
        const qtySum = global.CALC.round6(rows.reduce((s, r) => s + (isAdd ? (Number(r.addQty) || 0) : (Number(r.outQty) || 0)), 0));
        const wSum = global.CALC.round6(rows.reduce((s, r) => s + (Number(r.weight) || 0), 0));
        model = {
          title,
          subtitle: [fmtSubtitle(), `${t('from')}: ${from ? fmtDate(from) : '—'}   ${t('to')}: ${to ? fmtDate(to) : '—'}`],
          headers: [t('date'), t('permit'), t('quality'), t('gsm'), t('size'), t('customer'), isAdd ? t('addQty') : t('outQty'), `${t('weight')} (${t('kg')})`],
          rows: rows.map((r) => [fmtDate(r.date), r.permitNo || '', familyOf(r.quality), fmtNum(r.gsm), fmtNum(r.size), App.canonicalCustomer(r.customer) || '',
            fmtNum(isAdd ? r.addQty : r.outQty), r.weight != null ? fmtNum(r.weight, 3) : '']),
          totalsRow: [lang() ? 'الإجمالي' : 'Total', `${fmtNum(rows.length)} ${lang() ? 'حركة' : 'rows'}`, '', '', '', '', fmtNum(qtySum), fmtNum(wSum, 3)],
        };
      } else if (current === 'product') {
        const q = val('rf-product'), g = val('rf-pgsm'), s = val('rf-psize');
        if (!q || g === '' || s === '') {
          toast(lang() ? 'اختر الصنف والجرام والمقاس أولًا' : 'Select product, GSM and size first', 'warn');
          host.querySelector('#print-root').innerHTML = '';
          lastModel = null;
          return;
        }
        const comboTx = App.state.transactions
          .filter((r) => global.CALC.sameCombo(r, q, Number(g), Number(s)))
          .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.id || 0) - (b.id || 0)));
        /* opening = net of rows before the period start; when the period
           starts at the beginning (no from-date) the opening is 0 */
        const opening = from
          ? global.CALC.openingBalance(App.state.transactions, q, Number(g), Number(s), from)
          : 0;
        let run = opening;
        const rows = [];
        for (const r of comboTx) {
          if (!filterPeriod(r)) continue;
          run += (Number(r.addQty) || 0) - (Number(r.outQty) || 0);
          rows.push([fmtDate(r.date), App.canonicalCustomer(r.customer) || '', r.permitNo || '', r.addQty ? fmtNum(r.addQty) : '', r.outQty ? fmtNum(r.outQty) : '', fmtNum(global.CALC.round6(run)), r.settlement || '']);
        }
        const inPeriodAdd = comboTx.filter(filterPeriod).reduce((s2, r) => s2 + (Number(r.addQty) || 0), 0);
        const inPeriodOut = comboTx.filter(filterPeriod).reduce((s2, r) => s2 + (Number(r.outQty) || 0), 0);
        model = {
          title,
          subtitle: [
            `${t('quality')}: ${q} — ${t('gsm')}: ${g} — ${t('size')}: ${s}`,
            `${t('from')}: ${from ? fmtDate(from) : '—'}   ${t('to')}: ${to ? fmtDate(to) : '—'}`,
          ],
          openingClosing: [
            `${lang() ? 'الرصيد الافتتاحي' : 'Opening balance'}: ${fmtNum(opening)}`,
            `${lang() ? 'إجمالي الإضافات في الفترة' : 'Additions in period'}: ${fmtNum(global.CALC.round6(inPeriodAdd))}`,
            `${lang() ? 'إجمالي الصرف في الفترة' : 'Withdrawals in period'}: ${fmtNum(global.CALC.round6(inPeriodOut))}`,
            `${lang() ? 'الرصيد الختامي' : 'Closing balance'}: ${fmtNum(global.CALC.round6(run))}`,
          ],
          headers: [t('date'), t('customer'), t('permit'), t('addQty'), t('outQty'), lang() ? 'الرصيد الجاري' : 'Running balance', t('settlement')],
          rows,
          totalsRow: [lang() ? 'الإجمالي' : 'Total', `${fmtNum(rows.length)} ${lang() ? 'حركة' : 'rows'}`, '', fmtNum(global.CALC.round6(inPeriodAdd)), fmtNum(global.CALC.round6(inPeriodOut)), fmtNum(global.CALC.round6(run)), ''],
        };
      } else if (current === 'customer') {
        const c = val('rf-customer');
        if (!c) { toast(lang() ? 'اختر العميل أولًا' : 'Select a customer first', 'warn'); host.querySelector('#print-root').innerHTML = ''; lastModel = null; return; }
        let rows = App.state.transactions.filter(filterCustomer).filter(filterCombo).filter(filterPeriod);
        rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.id || 0) - (b.id || 0)));
        const addSum = global.CALC.round6(rows.reduce((s, r) => s + (Number(r.addQty) || 0), 0));
        const outSum = global.CALC.round6(rows.reduce((s, r) => s + (Number(r.outQty) || 0), 0));
        model = {
          title,
          subtitle: [`${t('customer')}: ${c}`, fmtSubtitle(), `${t('from')}: ${from ? fmtDate(from) : '—'}   ${t('to')}: ${to ? fmtDate(to) : '—'}`],
          headers: [t('date'), t('quality'), t('gsm'), t('size'), t('permit'), t('addQty'), t('outQty'), t('settlement')],
          rows: rows.map((r) => [fmtDate(r.date), familyOf(r.quality), fmtNum(r.gsm), fmtNum(r.size), r.permitNo || '', r.addQty ? fmtNum(r.addQty) : '', r.outQty ? fmtNum(r.outQty) : '', r.settlement || '']),
          totalsRow: [lang() ? 'الإجمالي' : 'Total', `${fmtNum(rows.length)} ${lang() ? 'حركة' : 'rows'}`, '', '', '', fmtNum(addSum), fmtNum(outSum), ''],
          summary: [
            `${t('totalAdd')}: ${fmtNum(addSum)}`,
            `${t('totalOut')}: ${fmtNum(outSum)}`,
            `${lang() ? 'الصافي للعميل' : 'Net for customer'}: ${fmtNum(global.CALC.round6(addSum - outSum))}`,
          ],
        };
      } else if (current === 'period') {
        let rows = App.state.transactions.filter(filterPeriod).filter(filterCombo).filter(filterCustomer);
        if (type) rows = rows.filter((r) => (type === 'add' ? (Number(r.addQty) || 0) > 0 : (Number(r.outQty) || 0) > 0));
        rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.id || 0) - (b.id || 0)));
        const addSum = global.CALC.round6(rows.reduce((s, r) => s + (Number(r.addQty) || 0), 0));
        const outSum = global.CALC.round6(rows.reduce((s, r) => s + (Number(r.outQty) || 0), 0));
        model = {
          title,
          subtitle: [fmtSubtitle(), `${t('from')}: ${from ? fmtDate(from) : '—'}   ${t('to')}: ${to ? fmtDate(to) : '—'}`],
          summary: [
            `${t('countAdd')}: ${fmtNum(rows.filter((r) => (Number(r.addQty) || 0) > 0).length)} — ${t('totalAdd')}: ${fmtNum(addSum)}`,
            `${t('countOut')}: ${fmtNum(rows.filter((r) => (Number(r.outQty) || 0) > 0).length)} — ${t('totalOut')}: ${fmtNum(outSum)}`,
            `${lang() ? 'صافي الحركة خلال الفترة' : 'Net movement in period'}: ${fmtNum(global.CALC.round6(addSum - outSum))}`,
          ],
          headers: [t('date'), t('type'), t('quality'), t('gsm'), t('size'), t('customer'), t('permit'), t('addQty'), t('outQty'), t('settlement')],
          rows: rows.map((r) => [fmtDate(r.date), (Number(r.addQty) || 0) > 0 ? t('add') : t('out'), familyOf(r.quality), fmtNum(r.gsm), fmtNum(r.size), App.canonicalCustomer(r.customer) || '', r.permitNo || '', r.addQty ? fmtNum(r.addQty) : '', r.outQty ? fmtNum(r.outQty) : '', r.settlement || '']),
          totalsRow: [lang() ? 'الإجمالي' : 'Total', `${fmtNum(rows.length)} ${lang() ? 'حركة' : 'rows'}`, '', '', '', '', '', fmtNum(addSum), fmtNum(outSum), ''],
        };
      }

      // Hide zero values consistently in every report view and Excel export.
      // Keep text labels and non-zero values; blank only cells that are numeric zero.
      const isZeroDisplay = (value) => {
        if (typeof value === 'number') return Number.isFinite(value) && value === 0;
        if (typeof value !== 'string') return false;
        const normalized = value.trim().replace(/,/g, '');
        return normalized !== '' && /^[-+]?0+(?:\.0+)?$/.test(normalized);
      };
      const hideZeroCells = (row) => Array.isArray(row)
        ? row.map((cell) => (isZeroDisplay(cell) ? '' : cell))
        : row;
      const summaryHasNonZero = (line) => {
        const numbers = String(line).match(/[-+]?\d[\d,]*(?:\.\d+)?/g) || [];
        return numbers.length === 0 || numbers.some((part) => Number(part.replace(/,/g, '')) !== 0);
      };
      if (model && !model.keepZeros) {
        model.rows = (model.rows || []).map(hideZeroCells);
        if (model.totalsRow) model.totalsRow = hideZeroCells(model.totalsRow);
        if (Array.isArray(model.summary)) model.summary = model.summary.filter(summaryHasNonZero);
        if (Array.isArray(model.openingClosing)) model.openingClosing = model.openingClosing.filter(summaryHasNonZero);
      }
      lastModel = model;
      if (model) renderPreview(model);
      renderCards(model);
    }

    /* screen-only summary cards (التقرير): never printed — the printed page
       carries the same numbers inside its summary band */
    function renderCards(model) {
      const cardsHost = host.querySelector('#rep-cards');
      if (!cardsHost) return;
      if (model && Array.isArray(model.cards) && model.cards.length) {
        cardsHost.innerHTML = model.cards.map((c) => `<div class="stat-card accent-${c.accent}">
          <div class="stat-icon">${c.icon}</div>
          <div class="stat-num">${esc(c.num)}</div>
          <div class="stat-label">${esc(c.label)}</div>
        </div>`).join('');
      } else cardsHost.innerHTML = '';
    }

    function fmtSubtitle() {
      const cn = App.companyName();
      return `${lang() ? 'تاريخ التقرير' : 'Generated'}: ${fmtDate(global.UI.todayISO())}${cn ? ' — ' + cn : ''}`;
    }

    /* ---------- A4 pagination & preview ---------- */
    function renderPreview(model) {
      const root = host.querySelector('#print-root');
      if (!root) return;
      root.innerHTML = '';
      paginate(model).forEach((p) => root.appendChild(p));
    }

    function paginate(model) {
      return App.paginateReport(model);
    }

    /* buildPage + pagination moved to module scope (App.paginateReport) so
       the v9 procurement reports reuse the exact same A4 engine */
    /* print & export */
    host.querySelector('#rep-print').addEventListener('click', () => {
      if (!lastModel) build();
      if (!lastModel) return;
      window.print();
    });
    host.querySelector('#rep-excel').addEventListener('click', () => {
      if (!lastModel) build();
      if (!lastModel) return;
      global.EXCEL.exportReportAOA(
        lastModel.title,
        lastModel.headers,
        lastModel.rows,
        lastModel.totalsRow,
        lastModel.title.replace(/\s+/g, '_'),
      );
      toast(lang() ? 'تم تنزيل التقرير بصيغة إكسل' : 'report exported', 'ok');
    });

    buildFilters();
    build();
  }

  /* ---------------- module-level A4 pagination engine ----------------
     Shared by the built-in reports and the v9 procurement reports
     (App.paginateReport). Measures a sample of rows in a hidden probe page,
     chunks rows to real page capacity, and stamps page numbers + summary on
     the first page + totals & signatures on the last page only. */
  function buildReportPage(meta, rows, pageNo, total) {
    return el(`<div class="print-page">
      <div class="rp-head">
        <div class="rp-co">${esc(meta.company)}</div>
        <div class="rp-title">${esc(meta.title)}</div>
        <div class="rp-sub">${meta.subtitle.map((s) => `<div>${esc(s)}</div>`).join('')}</div>
        ${meta.openingClosing ? `<div class="rp-ob">${meta.openingClosing.map((s) => `<span>${esc(s)}</span>`).join(' — ')}</div>` : ''}
        ${meta.summary && pageNo === 1 ? `<div class="rp-ob">${meta.summary.map((s) => `<span>${esc(s)}</span>`).join(' — ')}</div>` : ''}
        <div class="rp-meta"><span>${lang() ? 'صفحة' : 'Page'} ${pageNo} / ${total}</span><span>${lang() ? 'تاريخ الطباعة' : 'Printed'}: ${fmtDate(global.UI.todayISO())}</span></div>
      </div>
      <div class="rp-content">
        <table class="rp-table">
          <thead><tr>${meta.headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
          <tbody>${rows.length ? rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')
            : `<tr><td colspan="${meta.headers.length}" class="empty">${lang() ? 'لا توجد بيانات' : 'No data'}</td></tr>`}</tbody>
          ${meta.totalsRow && pageNo === total ? `<tfoot><tr>${meta.totalsRow.map((c) => `<td>${esc(c)}</td>`).join('')}</tr></tfoot>` : ''}
        </table>
      </div>
      ${pageNo === total ? `<div class="rp-foot">
        <div class="sig-row">
          <div class="sig"><span>${lang() ? 'أمين المخزن' : 'Storekeeper'}</span><i></i></div>
          <div class="sig"><span>${lang() ? 'المحاسب' : 'Accountant'}</span><i></i></div>
          <div class="sig"><span>${lang() ? 'مدير المخزن' : 'Warehouse manager'}</span><i></i></div>
        </div>
      </div>` : ''}
      <div class="rp-page-footer"><span class="rp-footer-rights">${esc(App.copyrightLine())}</span><span class="rp-footer-developer">Developed by: Amir Anwar Mohamed</span></div>
    </div>`);
  }
  App.paginateReport = function (model) {
    const meta = {
      title: model.title,
      company: model.company || App.companyName(),
      subtitle: model.subtitle || [],
      summary: model.summary || null,
      openingClosing: model.openingClosing || null,
      headers: model.headers,
      totalsRow: model.totalsRow || null,
    };
    /* القياس على نوع الصفحة نفسه: صفحة عادية (بلا إجماليات ولا توقيعات)
       وصفحة أخيرة (بالإجماليات والتوقيعات)، لأن الأخيرة تتسع لصفوف أقل.
       نضيف صفوفاً حتى يفيض المحتوى فعلاً، فلا نعتمد على تقدير بمتوسط
       ارتفاع الصف. */
    const total = (model.rows || []).length;
    const sample = (model.rows || []).slice(0, 50);
    const measure = (pageNo, pageTotal) => {
      const probe = buildReportPage(meta, sample, pageNo, pageTotal);
      probe.classList.add('probe');
      probe.style.cssText = 'position:fixed; visibility:hidden; left:-9999px; top:0;';
      document.body.appendChild(probe);
      /* القياس بقيم الطباعة لا بقيم الشاشة: القاعدة المطبوعة تُضيّق الحشو
         وتصغّر الخط، فنطبق نفس القيم على نسخة القياس. */
      probe.querySelectorAll('.rp-table th, .rp-table td').forEach((cell) => {
        cell.style.padding = '5px 8px';
        cell.style.lineHeight = '1.35';
        cell.style.fontSize = '11.5px';
      });
      const contentEl = probe.querySelector('.rp-content');
      const tbodyEl = probe.querySelector('tbody');
      const firstRow = tbodyEl.querySelector('tr');
      const rowHTML = firstRow
        ? firstRow.outerHTML
        : `<tr>${meta.headers.map(() => '<td>&nbsp;</td>').join('')}</tr>`;
      tbodyEl.innerHTML = '';
      let fit = 0;
      for (let i = 1; i <= 120; i += 1) {
        tbodyEl.insertAdjacentHTML('beforeend', rowHTML);
        if (contentEl.scrollHeight > contentEl.clientHeight + 1) break;
        fit = i;
      }
      probe.remove();
      return Math.max(5, fit);
    };
    const capRegular = measure(1, 2);
    const capLast = measure(2, 2);
    const chunks = [];
    if (total === 0) {
      chunks.push([]);
    } else {
      let rest = total;
      let taken = 0;
      while (rest > 0) {
        const room = rest <= capLast ? capLast : capRegular;
        const take = Math.min(room, rest);
        if (take <= 0) break;
        chunks.push(model.rows.slice(taken, taken + take));
        taken += take;
        rest -= take;
      }
      /* آخر صفحة تحمل الإجماليات والتوقيعات، وسعتها أقل: نُخرج الفائض
         إلى صفحة أخيرة قصيرة بدل قسمة الصفحة نصفين. */
      if (chunks.length && chunks[chunks.length - 1].length > capLast) {
        const tail = chunks.pop();
        chunks.push(tail.slice(0, capLast), tail.slice(capLast));
      }
    }
    return chunks.map((rowsChunk, i) => {
      const page = buildReportPage(meta, rowsChunk, i + 1, chunks.length);
      if (model.orientation === 'landscape') page.classList.add('is-landscape');
      return page;
    });
  };

  global.App.registerView('reports', renderReports);
})(window);
