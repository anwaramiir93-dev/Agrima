/* =========================================================================
   monthly-loading.js — خطة تحميل الشهر
   إدخال يدوي للأهداف + قراءة المنفذ من أذون الصرف المعتمدة فقط.
   تحفظ الخطط داخل settings في IndexedDB؛ لا تكتب إلى المخزون أو الإنتاج.
   ========================================================================= */
(function (global) {
  'use strict';

  const App = global.App;
  const DB = global.DB;
  const UI = global.UI;
  const { el, esc, fmtNum, toast, confirmDialog, openModal, closeModal } = UI;
  const SETTING_KEY = 'monthlyLoadingPlans';

  const todayMonth = () => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  };
  const makeId = () => global.crypto && global.crypto.randomUUID
    ? global.crypto.randomUUID()
    : 'ml-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9);
  const clean = (v) => String(v == null ? '' : v).trim().replace(/[\s\u0640]+/g, ' ').toLowerCase();
  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  const tons = (kg) => num(kg) / 1000;

  function productOptions() {
    const options = App.productFamilies ? App.productFamilies() : [];
    const current = currentPlan && currentPlan();
    if (current && current.product && !options.some((x) => clean(x) === clean(current.product))) options.push(current.product);
    return options;
  }

  function companyOptions() {
    const values = new Map();
    const add = (name) => {
      const value = App.canonicalCustomer ? App.canonicalCustomer(name) : String(name || '').trim();
      if (!value || clean(value) === clean('الإنتاج')) return;
      if (!values.has(clean(value))) values.set(clean(value), value);
    };
    (App.state.transactions || []).forEach((row) => add(row.customer));
    (App.state.permits || []).forEach((permit) => add(permit.customer));
    return [...values.values()].sort((a, b) => a.localeCompare(b, 'ar'));
  }

  let plans = [];
  let selectedMonth = todayMonth();
  let activePlanId = null;

  function blankPlan(month) {
    return {
      id: makeId(),
      month,
      product: '',
      companies: [],
      gsms: [],
      targets: {},
      fullRollProductionTons: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }

  async function loadPlans() {
    const saved = await DB.getSetting(SETTING_KEY, []);
    plans = Array.isArray(saved) ? saved : [];
    let plan = plans.find((p) => p.month === selectedMonth);
    if (!plan) {
      plan = blankPlan(selectedMonth);
      plans.push(plan);
      await persist(false);
    }
    activePlanId = plan.id;
    return plan;
  }

  function currentPlan() {
    return plans.find((p) => p.id === activePlanId) || plans.find((p) => p.month === selectedMonth);
  }

  async function persist(audit = true) {
    const plan = currentPlan();
    if (plan) plan.updatedAt = new Date().toISOString();
    await DB.setSetting(SETTING_KEY, plans);
    if (audit && plan) {
      await DB.logAudit({
        entity: 'monthly_loading_plan',
        action: 'update',
        entityId: plan.id,
        before: null,
        after: { month: plan.month, product: plan.product },
        details: 'حفظ خطة التحميل الشهرية اليدوية',
      });
    }
  }

  function permitExecution(plan, permits) {
    const result = {};
    const unknown = {};
    const productKey = clean(plan.product);
    for (const company of plan.companies) {
      for (const gsm of plan.gsms) {
        result[company.id + '|' + gsm.id] = 0;
        unknown[company.id + '|' + gsm.id] = 0;
      }
    }
    (permits || []).forEach((permit) => {
      if (!permit || permit.status !== 'approved' || !String(permit.date || '').startsWith(plan.month)) return;
      const companyName = clean(permit.customer);
      const company = plan.companies.find((c) => clean(c.name) === companyName);
      if (!company) return;
      (permit.lines || []).forEach((line) => {
        const gsm = plan.gsms.find((g) => Number(g.value) === Number(line.gsm));
        if (!gsm) return;
        if (productKey && clean(App.productFamily(line.quality)) !== clean(App.productFamily(plan.product))) return;
        const key = company.id + '|' + gsm.id;
        if (line.weightKg != null && Number.isFinite(Number(line.weightKg))) {
          result[key] += tons(line.weightKg);
        } else {
          /* لا نخمن الوزن؛ نُظهر عدد البنود التي لا تحمل وزنًا فعليًا. */
          unknown[key] += Number(line.qty) || 0;
        }
      });
    });
    return { result, unknown };
  }

  function totalsFor(plan, executed) {
    let target = 0, actual = 0;
    plan.companies.forEach((c) => plan.gsms.forEach((g) => {
      target += num(plan.targets[c.id + '|' + g.id]);
      actual += num(executed.result[c.id + '|' + g.id]);
    }));
    return { target, actual, remaining: target - actual };
  }

  function render(host) {
    host.innerHTML = '<div class="ml-loading"><div class="page-head"><div><h2>خطة تحميل الشهر</h2><p class="muted small">تخطيط يدوي لمستهدفات الشركات ومتابعة التنفيذ من أذون الصرف المعتمدة</p></div><div class="head-actions"><button class="btn btn-ghost" id="ml-print">طباعة الخطة</button></div></div>' +
      '<div class="card ml-toolbar"><label class="field"><span>الشهر</span><input type="month" id="ml-month" value="' + esc(selectedMonth) + '"></label>' +
      '<label class="field ml-product"><span>الصنف / نوع الورق</span><select id="ml-product"><option value="">اختر الصنف</option>' + productOptions().map((name) => '<option value="' + esc(name) + '">' + esc(name) + '</option>').join('') + '</select></label>' +
      '<label class="field"><span>إجمالي إنتاج الرول الكامل (طن)</span><input id="ml-full-production" type="number" min="0" step="0.001" /></label>' +
      '<div class="ml-toolbar-actions"><button class="btn btn-primary" id="ml-add-company">+ إضافة شركة</button><button class="btn btn-outline" id="ml-add-gsm">+ إضافة جرام</button></div></div>' +
      '<div class="ml-stats" id="ml-stats"></div>' +
      '<div class="card ml-table-card"><div class="card-header"><h3>مستهدفات الشركات حسب الجرام</h3><span class="muted small">الشركات رأسيًا · الجرامات أفقيًا · الكميات بالطن</span></div>' +
      '<div class="table-wrap ml-table-wrap"><table class="data-table ml-table" id="ml-table"></table></div></div>' +
      '<p class="muted small ml-note">الخطة مستقلة عن المخزون وسجل الإنتاج. لا يتم احتساب المسودات أو الأذون الملغاة. الأوزان غير المسجلة في الإذن لا تُقدّر تلقائيًا حتى لا تظهر أرقام غير دقيقة.</p>' +
      '<div class="card ml-help"><strong>طريقة الاستخدام</strong><p>أضف الشركات والجرامات يدويًا، ثم اكتب المستهدف بالطن في تقاطع الشركة مع الجرام. إجمالي المستهدف والمنفذ والمتبقي ونسبة التنفيذ تُحسب تلقائيًا.</p></div></div>';

    const $ = (s) => host.querySelector(s);
    const monthInput = $('#ml-month');
    monthInput.addEventListener('change', async () => {
      if (!/^\d{4}-\d{2}$/.test(monthInput.value)) return;
      selectedMonth = monthInput.value;
      await loadPlans();
      draw();
    });

    $('#ml-product').value = currentPlan().product || '';
    $('#ml-full-production').value = num(currentPlan().fullRollProductionTons);
    $('#ml-product').addEventListener('change', async () => {
      currentPlan().product = $('#ml-product').value.trim();
      await persist();
      draw();
    });
    $('#ml-full-production').addEventListener('change', async () => {
      currentPlan().fullRollProductionTons = num($('#ml-full-production').value);
      await persist();
      draw();
    });

    $('#ml-add-company').addEventListener('click', () => openNameForm('company'));
    $('#ml-add-gsm').addEventListener('click', () => openNameForm('gsm'));
    $('#ml-print').addEventListener('click', () => printPlan());

    function openNameForm(kind) {
      const isCompany = kind === 'company';
      const companyList = isCompany ? '<datalist id="ml-company-options">' + companyOptions().map((name) => '<option value="' + esc(name) + '"></option>').join('') + '</datalist>' : '';
      const node = el('<form class="ml-form"><label class="field"><span>' + (isCompany ? 'اسم الشركة' : 'قيمة الجرام') + '</span><input id="ml-new-value" ' + (isCompany ? 'type="text" list="ml-company-options" placeholder="اختر شركة أو اكتب اسمًا جديدًا"' : 'type="number" min="1" step="any"') + ' required /></label>' + companyList + '<div class="form-error" id="ml-form-error"></div><div class="confirm-actions"><button type="button" class="btn btn-primary" id="ml-save-new">إضافة</button><button type="button" class="btn btn-ghost" id="ml-cancel-new">إلغاء</button></div></form>');
      openModal(node, { title: isCompany ? 'إضافة شركة للخطة' : 'إضافة جرام للخطة' });
      node.querySelector('#ml-cancel-new').addEventListener('click', closeModal);
      node.querySelector('#ml-save-new').addEventListener('click', async () => {
        const value = node.querySelector('#ml-new-value').value.trim();
        if (!value || (isCompany && currentPlan().companies.some((c) => clean(c.name) === clean(value))) ||
            (!isCompany && (!Number.isFinite(Number(value)) || Number(value) <= 0 || currentPlan().gsms.some((g) => Number(g.value) === Number(value))))) {
          node.querySelector('#ml-form-error').textContent = isCompany ? 'اكتب اسم شركة صحيحًا وغير مكرر.' : 'اكتب جرامًا صحيحًا وغير مكرر.';
          return;
        }
        const plan = currentPlan();
        if (isCompany) plan.companies.push({ id: makeId(), name: value });
        else plan.gsms.push({ id: makeId(), value: Number(value) });
        await persist();
        closeModal();
        draw();
      });
    }

    function draw() {
      const plan = currentPlan();
      const permits = App.state.permits || [];
      const execution = permitExecution(plan, permits);
      const totals = totalsFor(plan, execution);
      const production = num(plan.fullRollProductionTons);
      const difference = production - totals.target;
      const percent = totals.target > 0 ? (totals.actual / totals.target) * 100 : 0;

      $('#ml-product').value = plan.product || '';
      $('#ml-full-production').value = production;
      $('#ml-stats').innerHTML =
        '<div class="card ml-stat"><span>إجمالي مستهدف الشركات</span><strong>' + fmtNum(totals.target) + ' طن</strong></div>' +
        '<div class="card ml-stat"><span>إجمالي المنفذ من الأذون</span><strong>' + fmtNum(totals.actual) + ' طن</strong></div>' +
        '<div class="card ml-stat"><span>المتبقي من المستهدف</span><strong>' + fmtNum(totals.remaining) + ' طن</strong></div>' +
        '<div class="card ml-stat"><span>إنتاج الرول الكامل (يدوي)</span><strong>' + fmtNum(production) + ' طن</strong></div>' +
        '<div class="card ml-stat"><span>الفرق بين إنتاج الرول والمستهدف</span><strong>' + fmtNum(difference) + ' طن</strong></div>' +
        '<div class="card ml-stat"><span>نسبة التنفيذ</span><strong>' + fmtNum(percent) + '%</strong></div>';

      const table = $('#ml-table');
      const header = '<thead><tr><th>الشركة</th>' + plan.gsms.map((g) => '<th><span class="ml-gsm-head">' + fmtNum(g.value) + ' جرام</span><button class="ml-remove" data-remove-gsm="' + esc(g.id) + '" title="حذف الجرام" aria-label="حذف الجرام">×</button></th>').join('') + '<th>إجمالي المستهدف</th><th>إجمالي المنفذ</th><th>المتبقي</th><th>التنفيذ</th><th>إجراءات</th></tr></thead>';
      const body = plan.companies.length
        ? plan.companies.map((company) => {
          let companyTarget = 0, companyActual = 0, cells = '';
          plan.gsms.forEach((gsm) => {
            const key = company.id + '|' + gsm.id;
            const target = num(plan.targets[key]);
            const actual = num(execution.result[key]);
            companyTarget += target;
            companyActual += actual;
            const pendingUnknown = execution.unknown[key] || 0;
            cells += '<td class="ml-target-cell"><input type="number" min="0" step="0.001" inputmode="decimal" data-target="' + esc(key) + '" value="' + (plan.targets[key] == null ? '' : esc(plan.targets[key])) + '" placeholder="0.000" /><small>منفذ: ' + fmtNum(actual) + ' طن</small><small>متبقي: ' + fmtNum(target - actual) + ' طن</small>' + (pendingUnknown ? '<small class="ml-unknown">أوزان غير مسجلة: ' + fmtNum(pendingUnknown) + '</small>' : '') + '</td>';
          });
          const left = companyTarget - companyActual;
          return '<tr><th class="ml-company">' + esc(company.name) + '</th>' + cells +
            '<td>' + fmtNum(companyTarget) + ' طن</td><td>' + fmtNum(companyActual) + ' طن</td><td>' + fmtNum(left) + ' طن</td><td>' + (companyTarget ? fmtNum(companyActual / companyTarget * 100) + '%' : '—') + '</td>' +
            '<td class="ml-row-actions"><button class="btn btn-ghost btn-sm" data-rename-company="' + esc(company.id) + '">تعديل</button><button class="btn btn-ghost btn-sm" data-remove-company="' + esc(company.id) + '">حذف</button></td></tr>';
        }).join('')
        : '<tr><td colspan="' + (plan.gsms.length + 6) + '" class="empty">أضف الشركات والجرامات يدويًا لبدء الخطة.</td></tr>';
      const footer = '<tfoot><tr><th>إجمالي الجرام</th>' + plan.gsms.map((g) => {
        const target = plan.companies.reduce((s, c) => s + num(plan.targets[c.id + '|' + g.id]), 0);
        const actual = plan.companies.reduce((s, c) => s + num(execution.result[c.id + '|' + g.id]), 0);
        return '<th>' + fmtNum(target) + ' طن<br><small>منفذ: ' + fmtNum(actual) + ' طن</small><br><small>متبقي: ' + fmtNum(target - actual) + ' طن</small></th>';
      }).join('') + '<th>' + fmtNum(totals.target) + ' طن</th><th>' + fmtNum(totals.actual) + ' طن</th><th>' + fmtNum(totals.remaining) + ' طن</th><th>' + fmtNum(percent) + '%</th><th>—</th></tr></tfoot>';
      table.innerHTML = header + '<tbody>' + body + '</tbody>' + footer;

      table.querySelectorAll('[data-target]').forEach((input) => {
        input.addEventListener('input', () => {
          const val = input.value;
          plan.targets[input.dataset.target] = val === '' ? 0 : num(val);
          const cell = input.closest('td');
          const key = input.dataset.target;
          const actual = num(execution.result[key]);
          const target = num(val);
          cell.querySelectorAll('small:not(.ml-unknown)').forEach((s, i) => {
            s.textContent = (i === 0 ? 'منفذ: ' + fmtNum(actual) + ' طن' : 'متبقي: ' + fmtNum(target - actual) + ' طن');
          });
          updateLiveTotals();
        });
        input.addEventListener('change', async () => {
          await persist();
          draw();
        });
      });
      table.querySelectorAll('[data-remove-gsm]').forEach((button) => button.addEventListener('click', async () => {
        const ok = await confirmDialog({ title: 'حذف الجرام', message: 'سيتم حذف عمود الجرام ومستهدفاته من هذه الخطة فقط. متابعة؟', danger: true });
        if (!ok) return;
        const id = button.dataset.removeGsm;
        plan.gsms = plan.gsms.filter((g) => g.id !== id);
        Object.keys(plan.targets).forEach((k) => { if (k.endsWith('|' + id)) delete plan.targets[k]; });
        await persist(); draw();
      }));
      table.querySelectorAll('[data-remove-company]').forEach((button) => button.addEventListener('click', async () => {
        const ok = await confirmDialog({ title: 'حذف الشركة', message: 'سيتم حذف الشركة ومستهدفاتها من هذه الخطة فقط. متابعة؟', danger: true });
        if (!ok) return;
        const id = button.dataset.removeCompany;
        plan.companies = plan.companies.filter((c) => c.id !== id);
        Object.keys(plan.targets).forEach((k) => { if (k.startsWith(id + '|')) delete plan.targets[k]; });
        await persist(); draw();
      }));
      table.querySelectorAll('[data-rename-company]').forEach((button) => button.addEventListener('click', () => {
        const company = plan.companies.find((c) => c.id === button.dataset.renameCompany);
        if (!company) return;
        const node = el('<form class="ml-form"><label class="field"><span>اسم الشركة</span><input id="ml-rename" value="' + esc(company.name) + '" required /></label><div class="confirm-actions"><button type="button" class="btn btn-primary" id="ml-rename-save">حفظ</button><button type="button" class="btn btn-ghost" id="ml-rename-cancel">إلغاء</button></div></form>');
        openModal(node, { title: 'تعديل اسم الشركة' });
        node.querySelector('#ml-rename-cancel').addEventListener('click', closeModal);
        node.querySelector('#ml-rename-save').addEventListener('click', async () => {
          const name = node.querySelector('#ml-rename').value.trim();
          if (!name || plan.companies.some((c) => c.id !== company.id && clean(c.name) === clean(name))) return;
          company.name = name;
          await persist(); closeModal(); draw();
        });
      }));
    }

    function updateLiveTotals() {
      const plan = currentPlan();
      const execution = permitExecution(plan, App.state.permits || []);
      const totals = totalsFor(plan, execution);
      const production = num(plan.fullRollProductionTons);
      const difference = production - totals.target;
      const stats = $('#ml-stats');
      if (!stats) return;
      const values = stats.querySelectorAll('.ml-stat strong');
      const percent = totals.target > 0 ? totals.actual / totals.target * 100 : 0;
      const data = [totals.target, totals.actual, totals.remaining, production, difference, percent];
      values.forEach((node, i) => { node.textContent = fmtNum(data[i]) + (i === 5 ? '%' : ' طن'); });
    }

    function printPlan() {
      const plan = currentPlan();
      const execution = permitExecution(plan, App.state.permits || []);
      const totals = totalsFor(plan, execution);
      const winTitle = 'خطة تحميل الشهر ' + plan.month;
      const rows = plan.companies.map((c) => {
        const cells = plan.gsms.map((g) => {
          const key = c.id + '|' + g.id;
          return '<td>' + fmtNum(plan.targets[key]) + ' / ' + fmtNum(execution.result[key]) + '</td>';
        }).join('');
        return '<tr><th>' + esc(c.name) + '</th>' + cells + '<td>' + fmtNum(plan.gsms.reduce((s, g) => s + num(plan.targets[c.id + '|' + g.id]), 0)) + '</td></tr>';
      }).join('');
      const css = [
        '@page{size:A4 landscape;margin:10mm 10mm 16mm;@bottom-center{content:"' + App.copyrightLine() + '\\A Developed by: Amir Anwar Mohamed";white-space:pre;font:400 6.5pt/1.25 Arial,sans-serif;color:#000;text-align:center}}',
        'body{font-family:Arial,sans-serif;color:#111;margin:0}',
        'h2{text-align:center;margin:0 0 5mm;font-size:15pt}',
        'h3{text-align:center;margin:0 0 4mm;font-size:10pt;font-weight:400}',
        '.meta{margin:0 0 5mm;display:flex;gap:10px;justify-content:space-between;font-size:9pt;border:1px solid #777;padding:3mm;flex-wrap:wrap}',
        'table{width:100%;border-collapse:collapse;font-size:9pt;table-layout:fixed}',
        'thead{display:table-header-group}',
        'tr{break-inside:avoid;page-break-inside:avoid}',
        'th,td{border:1px solid #555;padding:2.4mm 1.4mm;text-align:center;overflow-wrap:anywhere;vertical-align:middle}',
        'thead th{background:#e9e9e9;font-weight:800}',
        'tbody th{background:#f7f7f7;text-align:right;font-weight:600}',
      ].join('');
      const html = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>' + esc(winTitle) + '</title><style>' + css + '</style></head><body>'
        + '<h2>خطة تحميل الشهر — ' + esc(plan.month) + '</h2>'
        + '<h3>' + esc(App.companyName()) + '</h3>'
        + '<div class="meta"><span>الصنف: ' + esc(plan.product || '—') + '</span><span>إجمالي المستهدف: ' + fmtNum(totals.target) + ' طن</span><span>المنفذ: ' + fmtNum(totals.actual) + ' طن</span><span>المتبقي: ' + fmtNum(totals.remaining) + ' طن</span><span>إنتاج الرول الكامل: ' + fmtNum(plan.fullRollProductionTons) + ' طن</span></div>'
        + '<table><thead><tr><th>الشركة</th>' + plan.gsms.map((g) => '<th>' + fmtNum(g.value) + ' جرام<br>المستهدف / المنفذ</th>').join('') + '<th>إجمالي المستهدف</th></tr></thead><tbody>' + rows + '</tbody></table>'
        + '<script>window.onload=()=>window.print()<\/script></body></html>';
      const popup = global.open('', '_blank');
      if (!popup) { toast('اسمح بفتح نافذة الطباعة من المتصفح.', 'info'); return; }
      popup.document.open(); popup.document.write(html); popup.document.close();
    }

    draw();
  }

  async function view(host) {
    selectedMonth = selectedMonth || todayMonth();
    await loadPlans();
    render(host);
  }

  App.registerView('monthly-loading', view);
})(window);
