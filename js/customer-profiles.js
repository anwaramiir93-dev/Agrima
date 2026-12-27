/* =========================================================================
   customer-profiles.js — ملفات متابعة العملاء داخل AMIRIX
   Read-only aggregation over existing customers, reservations and vouchers.
   No financial fields, duplicate records, or changes to stock calculations.
   ========================================================================= */
(function (global) {
  'use strict';
  const App = global.App;
  const UI = global.UI;
  const { el, esc, fmtNum, fmtDate, toast, confirmDialog, openModal, closeModal, t } = UI;
  const PROFILE_KEY = 'amirix_customer_profile_selected';
  const ar = () => UI.getLang() === 'ar';
  let customerAliases = new Map();
  const customerKey = (name) => {
    const key = App.canonicalCustomer(String(name || '').trim());
    return customerAliases.get(key) || key;
  };
  const indexCustomerAliases = (records) => {
    customerAliases = new Map();
    (records || []).forEach((c) => {
      const canonical = App.canonicalCustomer(String(c.name || '').trim());
      if (!canonical) return;
      customerAliases.set(canonical, canonical);
      (Array.isArray(c.aliases) ? c.aliases : []).forEach((alias) => {
        const old = App.canonicalCustomer(String(alias || '').trim());
        if (old) customerAliases.set(old, canonical);
      });
    });
  };
  const isRealCustomer = (name) => !!name && name !== 'الإنتاج' && name !== 'رصيد اول المدة';
  const readSelected = () => {
    try { return global.localStorage.getItem(PROFILE_KEY) || ''; } catch (e) { return ''; }
  };
  const saveSelected = (name) => {
    try { global.localStorage.setItem(PROFILE_KEY, name); } catch (e) {}
  };
  const reservationData = () => App.getCustomerReservationData
    ? App.getCustomerReservationData()
    : { reservations: [], transfers: [] };
  const vouchers = () => App.collectVouchers
    ? App.collectVouchers(App.state.transactions || [], App.state.permits || [])
    : [];

  function activityFor(name, data, docs) {
    const key = customerKey(name);
    const reservations = data.reservations.filter((r) => customerKey(r.customer) === key);
    const transfers = data.transfers.filter((x) =>
      customerKey(x.fromCustomer) === key || customerKey(x.toCustomer) === key);
    const customerDocs = docs.filter((d) => customerKey(d.customer) === key);
    const issued = customerDocs.filter((d) => d.status === 'approved');
    const reservedQty = reservations.reduce((sum, r) =>
      sum + (r.items || []).reduce((n, it) => n + Math.max(0, (Number(it.required) || 0) - (Number(it.cancelled) || 0)), 0), 0);
    const issuedQty = issued.reduce((sum, d) => sum + (Number(d.totalRolls) || 0), 0);
    return {
      reservations, transfers, docs: customerDocs, issued,
      reservedQty, issuedQty,
      incomingQty: transfers.filter((x) => x.status === 'active' && customerKey(x.toCustomer) === key)
        .reduce((sum, x) => sum + (Number(x.qty) || 0), 0),
    };
  }

  function renderCustomers(host) {
    const data = reservationData();
    const docs = vouchers();
    const names = new Set();
    (App.state.transactions || []).forEach((r) => {
      if ((Number(r.outQty) || 0) > 0 && isRealCustomer(customerKey(r.customer))) names.add(customerKey(r.customer));
    });
    data.reservations.forEach((r) => { if (isRealCustomer(customerKey(r.customer))) names.add(customerKey(r.customer)); });
    data.transfers.forEach((x) => {
      if (isRealCustomer(customerKey(x.toCustomer))) names.add(customerKey(x.toCustomer));
      if (isRealCustomer(customerKey(x.fromCustomer))) names.add(customerKey(x.fromCustomer));
    });
    docs.forEach((d) => { if (isRealCustomer(customerKey(d.customer))) names.add(customerKey(d.customer)); });

    global.DB.getAll('customers').then((saved) => {
      indexCustomerAliases(saved);
      saved.forEach((c) => { if (isRealCustomer(customerKey(c.name))) names.add(customerKey(c.name)); });
      const normalizedNames = new Set([...names].map(customerKey));
      const records = [...normalizedNames].sort((a, b) => a.localeCompare(b, 'ar')).map((name) => {
        const rec = saved.find((c) => customerKey(c.name) === name) || null;
        return Object.assign({ name, rec }, activityFor(name, data, docs));
      });

      host.innerHTML =
        '<div class="page-head"><h2>' + (ar() ? 'العملاء' : 'Customers') + '</h2>' +
          '<div class="head-actions"><button class="btn btn-primary" id="cu-add">+ ' + (ar() ? 'عميل جديد' : 'New customer') + '</button></div></div>' +
        '<div class="card filters"><input type="search" id="cu-search" placeholder="' + (ar() ? 'بحث باسم العميل…' : 'Search customer…') + '"></div>' +
        '<div class="card table-wrap"><table class="data-table"><thead><tr>' +
          '<th>' + (ar() ? 'اسم العميل' : 'Customer') + '</th>' +
          '<th class="num">' + (ar() ? 'الحجوزات' : 'Reservations') + '</th>' +
          '<th class="num">' + (ar() ? 'أذون الصرف' : 'Issue documents') + '</th>' +
          '<th class="num">' + (ar() ? 'البكر المصروفة' : 'Issued bales') + '</th>' +
          '<th>' + (ar() ? 'الملف' : 'Profile') + '</th><th class="actions-cell">' + t('actions') + '</th>' +
        '</tr></thead><tbody id="cu-rows"></tbody></table></div>' +
        '<p class="muted small" style="margin:8px 2px">' +
          (ar() ? 'بيانات المتابعة تُجمع تلقائيًا من الحجوزات وأذون الصرف الحالية، دون إنشاء سجلات مكررة.' :
            'Activity is collected from existing reservations and issue documents; no duplicate records are created.') +
        '</p>';

      function editCustomer(id) {
        global.DB.getAll('customers').then((all) => {
          const cur = id == null ? null : all.find((c) => Number(c.id) === Number(id));
          const node = el('<div>' +
            '<label class="field"><span>' + (ar() ? 'اسم العميل' : 'Customer name') + ' *</span><input id="c-name" type="text" value="' + esc(cur ? cur.name : '') + '"></label>' +
            '<label class="field"><span>' + t('notes') + '</span><input id="c-notes" type="text" value="' + esc(cur ? (cur.notes || '') : '') + '"></label>' +
            '<div class="form-error" id="c-err"></div><div class="confirm-actions">' +
            '<button class="btn btn-primary" id="c-save">' + t('save') + '</button>' +
            '<button class="btn btn-ghost" id="c-cancel">' + t('cancel') + '</button></div></div>');
          openModal(node, { title: cur ? (ar() ? 'تعديل بيانات العميل' : 'Edit customer') : (ar() ? 'عميل جديد' : 'New customer') });
          node.querySelector('#c-cancel').addEventListener('click', closeModal);
          node.querySelector('#c-save').addEventListener('click', async () => {
          if (!global.PERM.requireWrite()) return;
            const name = node.querySelector('#c-name').value.trim();
            const notes = node.querySelector('#c-notes').value.trim();
            const err = node.querySelector('#c-err');
            if (!name) { err.textContent = ar() ? 'اسم العميل مطلوب' : 'Customer name is required'; return; }
            const duplicate = all.find((c) => customerKey(c.name) === customerKey(name) && (!cur || c.id !== cur.id));
            if (duplicate) { err.textContent = ar() ? 'العميل موجود بالفعل' : 'Customer already exists'; return; }
            if (cur) await global.DB.put('customers', Object.assign({}, cur, { name, notes, aliases: [...new Set([...(cur.aliases || []), ...(cur.name !== name ? [cur.name] : [])])], updatedAt: new Date().toISOString() }));
            else await global.DB.add('customers', { name, notes, source: 'manual', createdAt: new Date().toISOString() });
            closeModal();
            toast(ar() ? 'تم حفظ بيانات العميل' : 'Customer saved', 'ok');
            renderCustomers(host);
          });
        });
      }

      function draw() {
        const q = host.querySelector('#cu-search').value.trim().toLocaleLowerCase();
        const list = records.filter((r) => !q || r.name.toLocaleLowerCase().includes(q));
        host.querySelector('#cu-rows').innerHTML = list.length ? list.map((r) =>
          '<tr><td data-label="' + (ar() ? 'العميل' : 'Customer') + '"><strong>' + esc(r.name) + '</strong></td>' +
          '<td class="num">' + fmtNum(r.reservations.length) + '</td>' +
          '<td class="num">' + fmtNum(r.docs.length) + '</td>' +
          '<td class="num">' + fmtNum(r.issuedQty) + '</td>' +
          '<td><button class="btn btn-primary btn-sm" data-open="' + esc(r.name) + '">' + (ar() ? 'فتح ملف العميل' : 'Open profile') + '</button></td>' +
          '<td class="actions-cell">' +
            (r.rec ? '<button class="icon-btn" data-edit="' + esc(r.rec.id) + '" title="' + t('edit') + '">✎</button>' +
              '<button class="icon-btn danger" data-del="' + esc(r.rec.id) + '" title="' + t('del') + '">🗑</button>' : '—') +
          '</td></tr>').join('') :
          '<tr><td colspan="6" class="empty">' + (ar() ? 'لا يوجد عملاء مطابقون' : 'No matching customers') + '</td></tr>';

        host.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => {
          saveSelected(b.dataset.open);
          App.navigate('customer-profile');
        }));
        host.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => editCustomer(Number(b.dataset.edit))));
        host.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
          const rec = all.find((c) => Number(c.id) === Number(b.dataset.del));
          if (!rec) return;
          const a = activityFor(rec.name, data, docs);
          if (a.reservations.length || a.transfers.length || a.docs.length ||
              (App.state.transactions || []).some((x) => customerKey(x.customer) === customerKey(rec.name) && (Number(x.outQty) || 0) > 0)) {
            toast(ar() ? 'لا يمكن حذف عميل له حجوزات أو أذون صرف أو حركات محفوظة' : 'Customer has linked activity and cannot be deleted', 'err');
            return;
          }
          const ok = await confirmDialog({ title: ar() ? 'حذف عميل' : 'Delete customer',
            message: (ar() ? 'حذف بيانات العميل ' : 'Delete customer ') + rec.name + '؟', danger: true });
          if (!ok) return;
          await global.DB.del('customers', rec.id);
          toast(ar() ? 'تم حذف العميل' : 'Customer deleted', 'ok');
          renderCustomers(host);
        }));
      }
      host.querySelector('#cu-add').addEventListener('click', () => editCustomer(null));
      host.querySelector('#cu-search').addEventListener('input', draw);
      draw();
    }).catch((e) => {
      host.innerHTML = '<div class="card"><div class="form-error">' + esc(String(e.message || e)) + '</div></div>';
    });
  }

  function renderCustomerProfile(host) {
    const name = readSelected();
    if (!name) {
      host.innerHTML = '<div class="card"><p>' + (ar() ? 'اختر عميلًا من قائمة العملاء أولًا.' : 'Choose a customer from the customer list.') + '</p><button class="btn btn-primary" id="cp-back">' + (ar() ? 'العودة للعملاء' : 'Back to customers') + '</button></div>';
      host.querySelector('#cp-back').addEventListener('click', () => App.navigate('customers'));
      return;
    }
    const data = reservationData();
    const docs = vouchers();
    global.DB.getAll('customers').then((saved) => {
      indexCustomerAliases(saved);
      const rec = saved.find((c) => customerKey(c.name) === customerKey(name) || (c.aliases || []).some((x) => customerKey(x) === customerKey(name))) || null;
      const a = activityFor(name, data, docs);
      const reservationRows = [];
      a.reservations.forEach((r) => (r.items || []).forEach((it) => reservationRows.push({
        date: r.date, seq: r.seq, quality: App.productFamily(it.quality), gsm: it.gsm, size: it.size,
        required: it.required, transferred: it.transferred, cancelled: it.cancelled, remaining: it.remaining,
        status: r.cancelled ? 'cancelled' : r.status, notes: r.notes || '',
      })));
      const transferRows = a.transfers.slice().sort((x, y) => String(y.date || '').localeCompare(String(x.date || '')));
      const docsRows = a.docs.slice().sort((x, y) => String(y.date || '').localeCompare(String(x.date || '')));
      const from = (date) => !host.querySelector('#cp-from')?.value || date >= host.querySelector('#cp-from').value;
      const to = (date) => !host.querySelector('#cp-to')?.value || date <= host.querySelector('#cp-to').value;

      host.innerHTML =
        '<div class="page-head"><div><div class="muted small">' + (ar() ? 'ملف متابعة العميل' : 'Customer activity profile') + '</div><h2>' + esc(name) + '</h2></div>' +
        '<div class="head-actions"><button class="btn btn-ghost" id="cp-back">← ' + (ar() ? 'كل العملاء' : 'All customers') + '</button>' +
        '<button class="btn btn-ghost" id="cp-export">تصدير Excel</button><button class="btn btn-primary" id="cp-print">طباعة كشف المتابعة</button></div></div>' +
        '<section class="card cp-info"><div class="cp-info-main"><span class="muted small">ملف العميل</span><strong class="cp-customer-name">' + esc(name) + '</strong><span class="muted small">' + esc(rec && rec.notes ? rec.notes : 'لا توجد ملاحظات') + '</span></div>' +
          '<button class="btn btn-primary btn-sm" id="cp-edit">' + (ar() ? 'تعديل بيانات العميل' : 'Edit customer') + '</button></section>' +
        '<section class="card cp-contact-card"><div class="card-head-row"><h3>بيانات التواصل</h3><button class="btn btn-ghost btn-sm" id="cp-edit-contact">تعديل البيانات</button></div><div class="cp-contact-grid" id="cp-contact-grid"></div></section>' +
        '<section class="cp-analytics" id="cp-analytics">' +
          '<div class="cp-analytics-head"><div><h3>مؤشرات الأداء وتحليل التحميلات</h3><p class="muted small">التحميل الفعلي من أذون الصرف المعتمدة فقط — دون احتساب الحجوزات</p></div>' +
          '<label class="field"><span>شهر المتابعة</span><input type="month" id="cp-analytics-month"></label></div>' +
          '<div class="cp-summary" id="cp-analytics-stats"></div>' +
          '<div class="cp-progress-wrap"><div class="cp-progress-label"><strong>تحقيق المستهدف</strong><strong id="cp-achievement">0%</strong></div><div class="cp-progress-track"><span id="cp-achievement-bar"></span></div><div class="cp-progress-caption" id="cp-achievement-caption"></div></div>' +
          '<div class="cp-chart-card"><div class="cp-chart-title"><div><h4>تحليل التحميلات الشهرية</h4><p class="muted small">مقارنة المستهدف بالتحميل الفعلي — طن</p></div><div class="cp-chart-legend"><span><i class="target"></i>المستهدف</span><span><i class="actual"></i>التحميل الفعلي</span></div></div><div class="cp-chart-canvas"><canvas id="cp-monthly-chart" aria-label="رسم مقارنة المستهدف والتحميل الفعلي شهريًا"></canvas></div></div>' +
          '<div class="cp-top-items"><div class="card-head-row"><div><h4>الأكثر شراءً من البكر</h4><p class="muted small">ترتيب حسب عدد البكر المصروفة خلال السنة المحددة</p></div></div><div id="cp-top-items-table"></div></div>' +
        '</section>' +
        '<section class="card cp-needs-card" id="cp-needs-section"><div class="card-head-row"><div><h3>احتياجات العميل من البكر</h3><p class="muted small">حدد لكل شهر الصنف والجرام والمقاس وعدد البكر المطلوب، وتابع ما تم صرفه</p></div><button class="btn btn-primary btn-sm" id="cp-need-add">+ إضافة احتياج</button></div>' +
        '<div class="cp-needs-toolbar"><label class="field"><span>شهر الخطة</span><input type="month" id="cp-needs-month"></label><button class="btn btn-ghost btn-sm" id="cp-needs-copy">نسخ احتياجات الشهر السابق</button></div>' +
        '<div class="cp-needs-stats" id="cp-needs-stats"></div><div class="table-wrap" id="cp-needs-table"></div></section>' +
        '<div class="card filters cp-filters"><strong>' + (ar() ? 'سجل حركة العميل' : 'Customer activity') + '</strong><label class="field"><span>' + t('from') + '</span><input type="date" id="cp-from"></label>' +
          '<label class="field"><span>' + t('to') + '</span><input type="date" id="cp-to"></label>' +
          '<button class="btn btn-ghost" id="cp-clear">' + t('reset') + '</button></div>' +
        '<div class="card"><div class="card-head-row"><h3>' + (ar() ? 'الحجوزات' : 'Reservations') + '</h3></div><div class="table-wrap" id="cp-reservations"></div></div>' +
        '<div class="card"><div class="card-head-row"><h3>' + (ar() ? 'أذون الصرف' : 'Issue documents') + '</h3></div><div class="table-wrap" id="cp-documents"></div></div>' +
        '<div class="card"><div class="card-head-row"><h3>' + (ar() ? 'تحويلات الحجوزات' : 'Reservation transfers') + '</h3></div><div class="table-wrap" id="cp-transfers"></div></div>';

      const statusText = (s) => s === 'cancelled' ? (ar() ? 'ملغى' : 'Cancelled') :
        s === 'transferred' ? (ar() ? 'محوّل بالكامل' : 'Fully transferred') :
        s === 'draft' ? (ar() ? 'مسودة' : 'Draft') :
        s === 'approved' ? (ar() ? 'معتمد' : 'Approved') : (ar() ? 'مفتوح' : 'Open');
      function drawTables() {
        const rr = reservationRows.filter((x) => from(x.date || '') && to(x.date || ''));
        host.querySelector('#cp-reservations').innerHTML = rr.length ?
          '<table class="data-table"><thead><tr><th>' + t('date') + '</th><th>' + (ar() ? 'رقم الحجز' : 'Reservation') + '</th><th>' + t('quality') + '</th><th>' + t('gsm') + '</th><th>' + t('size') + '</th><th class="num">' + (ar() ? 'المطلوب' : 'Required') + '</th><th class="num">' + (ar() ? 'المحوّل' : 'Transferred') + '</th><th class="num">' + (ar() ? 'الملغى' : 'Cancelled') + '</th><th class="num">' + (ar() ? 'المتبقي' : 'Remaining') + '</th><th>' + (ar() ? 'الحالة' : 'Status') + '</th></tr></thead><tbody>' +
          rr.map((x) => '<tr><td>' + fmtDate(x.date) + '</td><td>#' + fmtNum(x.seq) + '</td><td>' + esc(x.quality) + '</td><td>' + fmtNum(x.gsm) + '</td><td>' + fmtNum(x.size) + '</td><td class="num">' + fmtNum(x.required) + '</td><td class="num">' + fmtNum(x.transferred) + '</td><td class="num">' + fmtNum(x.cancelled) + '</td><td class="num"><strong>' + fmtNum(x.remaining) + '</strong></td><td>' + statusText(x.status) + '</td></tr>').join('') +
          '</tbody></table>' : '<div class="empty">' + (ar() ? 'لا توجد حجوزات خلال الفترة المحددة' : 'No reservations in this period') + '</div>';

        const dd = docsRows.filter((x) => from(x.date || '') && to(x.date || ''));
        host.querySelector('#cp-documents').innerHTML = dd.length ?
          '<table class="data-table"><thead><tr><th>' + t('date') + '</th><th>' + t('docNo') + '</th><th>' + t('classification') + '</th><th>' + (ar() ? 'الحالة' : 'Status') + '</th><th class="num">' + (ar() ? 'عدد البكر' : 'Bales') + '</th><th>' + (ar() ? 'تفاصيل الأصناف' : 'Items') + '</th></tr></thead><tbody>' +
          dd.map((d) => '<tr><td>' + fmtDate(d.date) + '</td><td><strong>' + esc(d.permitNo || '—') + '</strong></td><td>' + esc(d.cls || '—') + '</td><td>' + statusText(d.status) + '</td><td class="num">' + fmtNum(d.totalRolls) + '</td><td>' + esc((d.lines || []).map((l) => App.productFamily(l.quality) + ' / ' + l.gsm + 'g / ' + l.size + ' (' + l.qty + ')').join('، ') || '—') + '</td></tr>').join('') +
          '</tbody></table>' : '<div class="empty">' + (ar() ? 'لا توجد أذون صرف خلال الفترة المحددة' : 'No issue documents in this period') + '</div>';

        const tt = transferRows.filter((x) => from(x.date || '') && to(x.date || ''));
        host.querySelector('#cp-transfers').innerHTML = tt.length ?
          '<table class="data-table"><thead><tr><th>' + t('date') + '</th><th>' + (ar() ? 'الاتجاه' : 'Direction') + '</th><th>' + (ar() ? 'من عميل' : 'From') + '</th><th>' + (ar() ? 'إلى عميل' : 'To') + '</th><th>' + t('quality') + '</th><th>' + t('gsm') + '</th><th>' + t('size') + '</th><th class="num">' + (ar() ? 'عدد البكر' : 'Bales') + '</th><th>' + (ar() ? 'الحالة' : 'Status') + '</th></tr></thead><tbody>' +
          tt.map((x) => '<tr><td>' + fmtDate(x.date) + '</td><td>' + (customerKey(x.fromCustomer) === customerKey(name) ? (ar() ? 'تحويل صادر' : 'Sent') : (ar() ? 'تحويل وارد' : 'Received')) + '</td><td>' + esc(x.fromCustomer || '—') + '</td><td>' + esc(x.toCustomer || '—') + '</td><td>' + esc(App.productFamily(x.quality)) + '</td><td>' + fmtNum(x.gsm) + '</td><td>' + fmtNum(x.size) + '</td><td class="num">' + fmtNum(x.qty) + '</td><td>' + (x.status === 'active' ? (ar() ? 'ساري' : 'Active') : (ar() ? 'ملغى' : 'Cancelled')) + '</td></tr>').join('') +
          '</tbody></table>' : '<div class="empty">' + (ar() ? 'لا توجد تحويلات' : 'No transfers') + '</div>';
      }
      host.querySelector('#cp-back').addEventListener('click', () => App.navigate('customers'));
      host.querySelector('#cp-edit').addEventListener('click', () => {
      if (!global.PERM.requireWrite()) return;
        const node = el('<div><label class="field"><span>' + (ar() ? 'اسم العميل' : 'Customer name') + '</span><input id="cp-name" value="' + esc(rec ? rec.name : name) + '"></label>' +
          '<label class="field"><span>' + t('notes') + '</span><input id="cp-notes" value="' + esc(rec ? rec.notes || '' : '') + '"></label>' +
          '<div class="cp-edit-grid"><label class="field"><span>مسؤول التواصل</span><input id="cp-contact" value="' + esc(rec ? rec.contactPerson || '' : '') + '"></label>' +
          '<label class="field"><span>رقم الهاتف</span><input id="cp-phone" inputmode="tel" value="' + esc(rec ? rec.phone || '' : '') + '"></label>' +
          '<label class="field"><span>البريد الإلكتروني</span><input id="cp-email" type="email" value="' + esc(rec ? rec.email || '' : '') + '"></label>' +
          '<label class="field"><span>العنوان</span><input id="cp-address" value="' + esc(rec ? rec.address || '' : '') + '"></label></div>' +
          '<div class="form-error" id="cp-error"></div><div class="confirm-actions"><button class="btn btn-primary" id="cp-save">' + t('save') + '</button><button class="btn btn-ghost" id="cp-cancel">' + t('cancel') + '</button></div></div>');
        openModal(node, { title: ar() ? 'تعديل بيانات العميل' : 'Edit customer' });
        node.querySelector('#cp-cancel').addEventListener('click', closeModal);
        node.querySelector('#cp-save').addEventListener('click', async () => {
        if (!global.PERM.requireWrite()) return;
          const newName = node.querySelector('#cp-name').value.trim();
          const notes = node.querySelector('#cp-notes').value.trim();
          if (!newName) { node.querySelector('#cp-error').textContent = ar() ? 'الاسم مطلوب' : 'Name required'; return; }
          const all = await global.DB.getAll('customers');
          const duplicate = all.find((x) => customerKey(x.name) === customerKey(newName) && (!rec || x.id !== rec.id));
          if (duplicate) { node.querySelector('#cp-error').textContent = ar() ? 'الاسم موجود بالفعل' : 'Name already exists'; return; }
          const contactPerson = node.querySelector('#cp-contact').value.trim();
          const phone = node.querySelector('#cp-phone').value.trim();
          const email = node.querySelector('#cp-email').value.trim();
          const address = node.querySelector('#cp-address').value.trim();
          if (rec) await global.DB.put('customers', Object.assign({}, rec, { name: newName, notes, contactPerson, phone, email, address, aliases: [...new Set([...(rec.aliases || []), ...(rec.name !== newName ? [rec.name] : [])])], updatedAt: new Date().toISOString() }));
          else await global.DB.add('customers', { name: newName, notes, contactPerson, phone, email, address, aliases: newName !== name ? [name] : [], source: 'manual', createdAt: new Date().toISOString() });
          saveSelected(newName);
          closeModal();
          App.navigate('customer-profile');
        });
      });
      const refresh = () => drawTables();
      ['#cp-from', '#cp-to'].forEach((s) => host.querySelector(s).addEventListener('change', refresh));

      // بيانات التواصل محفوظة في سجل العميل نفسه، دون تغيير مخطط قاعدة البيانات.
      const contactGrid = host.querySelector('#cp-contact-grid');
      const contactFields = [
        ['مسؤول التواصل', rec && rec.contactPerson], ['الهاتف', rec && rec.phone],
        ['البريد الإلكتروني', rec && rec.email], ['العنوان', rec && rec.address],
        ['ملاحظات', rec && rec.notes],
      ];
      contactGrid.innerHTML = contactFields.map(([label, value]) =>
        '<div><span class="muted small">' + label + '</span><strong>' + esc(value || '—') + '</strong></div>').join('');
      host.querySelector('#cp-edit-contact').addEventListener('click', () => host.querySelector('#cp-edit').click());

      const NEEDS_KEY = 'amirix_customer_monthly_needs_v1';
      const analyticsMonth = host.querySelector('#cp-analytics-month');
      analyticsMonth.value = new Date().toISOString().slice(0, 7);
      let customerMonthlyChart = null;
      const monthLabels = Array.from({ length: 12 }, (_, i) =>
        new Intl.DateTimeFormat(ar() ? 'ar-EG' : 'en', { month: 'short' }).format(new Date(2026, i, 1)));
      const numberText = (value) => fmtNum(Math.round((Number(value) || 0) * 100) / 100);
      function drawCustomerAnalytics(allNeeds) {
        const selected = analyticsMonth.value || new Date().toISOString().slice(0, 7);
        const [selectedYear] = selected.split('-');
        const annualDocs = docsRows.filter((d) => d.status === 'approved' && String(d.date || '').startsWith(selectedYear + '-'));
        const monthlyTargets = Array.from({ length: 12 }, (_, i) => {
          const key = selectedYear + '-' + String(i + 1).padStart(2, '0');
          const rows = Array.isArray(allNeeds[customerKey(name) + '|' + key]) ? allNeeds[customerKey(name) + '|' + key] : [];
          return rows.reduce((sum, row) => sum + (Number(row.targetTons) || 0), 0);
        });
        const monthlyActual = Array.from({ length: 12 }, (_, i) => {
          const prefix = selectedYear + '-' + String(i + 1).padStart(2, '0');
          return annualDocs.filter((d) => String(d.date || '').startsWith(prefix))
            .reduce((sum, d) => sum + (Number(d.totalWeightKg) || 0), 0) / 1000;
        });
        const monthIndex = Math.max(0, Math.min(11, Number(selected.slice(5, 7)) - 1));
        const target = monthlyTargets[monthIndex] || 0;
        const actualDocs = annualDocs.filter((d) => String(d.date || '').startsWith(selected));
        const actual = monthlyActual[monthIndex] || 0;
        const bales = actualDocs.reduce((sum, d) => sum + (Number(d.totalRolls) || 0), 0);
        const remaining = target - actual;
        const achievement = target > 0 ? actual / target * 100 : 0;
        host.querySelector('#cp-analytics-stats').innerHTML =
          '<div class="card cp-stat"><span>المستهدف الشهري</span><strong>' + numberText(target) + '</strong><small>طن</small></div>' +
          '<div class="card cp-stat"><span>المصروف المعتمد</span><strong>' + numberText(actual) + '</strong><small>طن</small></div>' +
          '<div class="card cp-stat"><span>المتبقي من المستهدف</span><strong>' + numberText(remaining) + '</strong><small>طن</small></div>' +
          '<div class="card cp-stat"><span>البكر المحملة</span><strong>' + fmtNum(bales) + '</strong><small>بكرة</small></div>';
        host.querySelector('#cp-achievement').textContent = numberText(achievement) + '%';
        host.querySelector('#cp-achievement-bar').style.width = Math.max(0, Math.min(100, achievement)) + '%';
        host.querySelector('#cp-achievement-caption').textContent = numberText(actual) + ' طن محمل من ' + numberText(target) + ' طن مستهدف';
        const itemMap = new Map();
        annualDocs.forEach((doc) => (doc.lines || []).forEach((line) => {
          const quality = App.productFamily(line.quality);
          const key = [quality, Number(line.gsm) || 0, Number(line.size) || 0].join('|');
          const item = itemMap.get(key) || { quality, gsm: Number(line.gsm) || 0, size: Number(line.size) || 0, qty: 0, weightKg: 0 };
          item.qty += Number(line.qty) || 0;
          item.weightKg += Number(line.weightKg) || 0;
          itemMap.set(key, item);
        }));
        const topItems = [...itemMap.values()].sort((x, y) => y.qty - x.qty).slice(0, 5);
        host.querySelector('#cp-top-items-table').innerHTML = topItems.length
          ? '<div class="table-wrap"><table class="data-table"><thead><tr><th>الترتيب</th><th>الصنف</th><th>الجرام</th><th>المقاس</th><th class="num">عدد البكر</th><th class="num">الوزن (طن)</th></tr></thead><tbody>' +
            topItems.map((item, i) => '<tr><td>' + (i + 1) + '</td><td><strong>' + esc(item.quality) + '</strong></td><td>' + fmtNum(item.gsm) + '</td><td>' + fmtNum(item.size) + '</td><td class="num"><strong>' + fmtNum(item.qty) + '</strong></td><td class="num">' + numberText(item.weightKg / 1000) + '</td></tr>').join('') +
            '</tbody></table></div>'
          : '<div class="empty">لا توجد أذون صرف معتمدة لهذا العميل خلال السنة المحددة.</div>';
        const canvas = host.querySelector('#cp-monthly-chart');
        if (customerMonthlyChart) { customerMonthlyChart.destroy(); customerMonthlyChart = null; }
        if (canvas && global.Chart) {
          customerMonthlyChart = new global.Chart(canvas.getContext('2d'), {
            type: 'bar',
            data: { labels: monthLabels, datasets: [
              { label: 'المستهدف', data: monthlyTargets, backgroundColor: '#245B83', borderRadius: 5, maxBarThickness: 34 },
              { label: 'التحميل الفعلي', data: monthlyActual, backgroundColor: '#E07836', borderRadius: 5, maxBarThickness: 34 },
            ] },
            options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
              plugins: { legend: { display: false }, tooltip: { callbacks: { label: (ctx) => ctx.dataset.label + ': ' + numberText(ctx.parsed.y) + ' طن' } } },
              scales: { y: { beginAtZero: true, title: { display: true, text: 'طن' }, grid: { color: 'rgba(120,130,140,.14)' } }, x: { grid: { display: false } } } },
          });
        }
      }
      analyticsMonth.addEventListener('change', async () => drawCustomerAnalytics(await readNeeds()));
      const needsMonth = host.querySelector('#cp-needs-month');
      needsMonth.value = new Date().toISOString().slice(0, 7);
      const monthKey = () => customerKey(name) + '|' + needsMonth.value;
      async function readNeeds() {
        const allNeeds = await global.DB.getSetting(NEEDS_KEY, {});
        return allNeeds && typeof allNeeds === 'object' ? allNeeds : {};
      }
      const sameNeed = (line, item) =>
        App.productFamily(line.quality) === App.productFamily(item.quality) &&
        Number(line.gsm) === Number(item.gsm) && Number(line.size) === Number(item.size);
      async function drawNeeds() {
        const allNeeds = await readNeeds();
        const rows = Array.isArray(allNeeds[monthKey()]) ? allNeeds[monthKey()] : [];
        const month = needsMonth.value;
        const monthDocs = docsRows.filter((d) => d.status === 'approved' && String(d.date || '').startsWith(month));
        const monthReservations = reservationRows.filter((r) => String(r.date || '').startsWith(month));
        const targetTons = rows.reduce((s, x) => s + (Number(x.targetTons) || 0), 0);
        const targetBales = rows.reduce((s, x) => s + (Number(x.targetBales) || 0), 0);
        const issuedTons = monthDocs.reduce((s, d) => s + (Number(d.totalWeightKg) || 0), 0) / 1000;
        const issuedBales = monthDocs.reduce((s, d) => s + (Number(d.totalRolls) || 0), 0);
        const reservedBales = monthReservations.reduce((s, x) => s + Math.max(0, Number(x.required) || 0), 0);
        const unknownWeight = monthDocs.filter((d) => d.totalWeightKg == null && Number(d.totalRolls) > 0).length;
        host.querySelector('#cp-needs-stats').innerHTML =
          '<div class="cp-need-stat"><span>المستهدف الشهري</span><strong>' + fmtNum(targetTons) + ' طن</strong></div>' +
          '<div class="cp-need-stat"><span>المصروف المعتمد بالوزن المسجل</span><strong>' + fmtNum(issuedTons) + ' طن</strong></div>' +
          '<div class="cp-need-stat"><span>عدد البكر المطلوب</span><strong>' + fmtNum(targetBales) + ' بكرة</strong></div>' +
          '<div class="cp-need-stat"><span>المتبقي من المستهدف</span><strong>' + fmtNum(targetTons - issuedTons) + ' طن</strong></div>' +
          '<div class="cp-need-stat"><span>البكر المحجوزة / المصروفة</span><strong>' + fmtNum(reservedBales) + ' / ' + fmtNum(issuedBales) + '</strong></div>' +
          (unknownWeight ? '<div class="cp-need-warning">يوجد ' + fmtNum(unknownWeight) + ' إذن/أذون بوزن غير مسجل؛ لم يتم تقدير وزنها.</div>' : '');
        host.querySelector('#cp-needs-table').innerHTML = rows.length ?
          '<table class="data-table"><thead><tr><th>الصنف</th><th>الجرام</th><th>المقاس</th><th class="num">العدد المطلوب (بكرة)</th><th class="num">المطلوب (طن)</th><th class="num">المصروف (بكرة)</th><th class="num">المتبقي (طن)</th><th>ملاحظات</th><th>إجراءات</th></tr></thead><tbody>' +
          rows.map((row, idx) => {
            const issuedForLine = monthDocs.reduce((sum, d) => sum + (d.lines || []).filter((line) => sameNeed(line, row)).reduce((n, line) => n + (Number(line.qty) || 0), 0), 0);
            const issuedKgForLine = monthDocs.reduce((sum, d) => sum + (d.lines || []).filter((line) => sameNeed(line, row)).reduce((n, line) => n + (Number(line.weightKg) || 0), 0), 0);
            return '<tr><td>' + esc(App.productFamily(row.quality)) + '</td><td>' + fmtNum(row.gsm) + '</td><td>' + fmtNum(row.size) + '</td>' +
              '<td class="num"><strong>' + fmtNum(row.targetBales) + '</strong></td><td class="num">' + fmtNum(row.targetTons) + '</td><td class="num">' + fmtNum(issuedForLine) + '</td>' +
              '<td class="num"><strong>' + fmtNum(Number(row.targetTons || 0) - issuedKgForLine / 1000) + '</strong></td><td>' + esc(row.notes || '—') + '</td>' +
              '<td class="actions-cell"><button class="btn btn-ghost btn-sm" data-need-edit="' + idx + '">تعديل</button> <button class="btn btn-ghost btn-sm" data-need-del="' + idx + '">حذف</button></td></tr>';
          }).join('') + '</tbody></table>' : '<div class="empty">لم تُسجل احتياجات لهذا الشهر بعد. أضف الصنف والجرام والمقاس والكمية المطلوبة.</div>';
        host.querySelectorAll('[data-need-edit]').forEach((button) => button.addEventListener('click', () => openNeedForm(rows, Number(button.dataset.needEdit))));
        host.querySelectorAll('[data-need-del]').forEach((button) => button.addEventListener('click', async () => {
          const ok = await confirmDialog({ title: 'حذف الاحتياج', message: 'حذف بند الاحتياج من خطة هذا الشهر؟', danger: true });
          if (!ok) return;
          const latest = await readNeeds(); const list = Array.isArray(latest[monthKey()]) ? latest[monthKey()] : [];
          list.splice(Number(button.dataset.needDel), 1); latest[monthKey()] = list;
          await global.DB.setSetting(NEEDS_KEY, latest); drawNeeds();
        }));
        drawCustomerAnalytics(allNeeds);
      }
      function openNeedForm(rows, editIndex) {
        const current = editIndex == null ? {} : (rows[editIndex] || {});
        const node = el('<div class="cp-need-form">' +
          '<label class="field"><span>الصنف</span><input id="cp-need-quality" list="cp-quality-options" value="' + esc(current.quality || '') + '" placeholder="اكتب الصنف أو اختره" required></label>' +
          '<datalist id="cp-quality-options">' + [...new Set((App.state.products || []).map((p) => App.productFamily(p.quality)).filter(Boolean))].map((v) => '<option value="' + esc(v) + '"></option>').join('') + '</datalist>' +
          '<label class="field"><span>الجرام</span><input id="cp-need-gsm" type="number" min="1" step="any" value="' + esc(current.gsm || '') + '" required></label>' +
          '<label class="field"><span>المقاس</span><input id="cp-need-size" type="number" min="1" step="any" value="' + esc(current.size || '') + '" required></label>' +
          '<label class="field"><span>الكمية بالطن (اختياري)</span><input id="cp-need-tons" type="number" min="0" step="0.001" value="' + esc(current.targetTons == null ? '' : current.targetTons) + '"></label>' +
          '<label class="field"><span>العدد المطلوب من البكر</span><input id="cp-need-bales" type="number" min="0" step="1" value="' + esc(current.targetBales == null ? '' : current.targetBales) + '"></label>' +
          '<label class="field"><span>ملاحظات</span><input id="cp-need-notes" value="' + esc(current.notes || '') + '"></label>' +
          '<div class="form-error" id="cp-need-error"></div><div class="confirm-actions"><button class="btn btn-primary" id="cp-need-save">حفظ</button><button class="btn btn-ghost" id="cp-need-cancel">إلغاء</button></div></div>');
        openModal(node, { title: editIndex == null ? 'إضافة احتياج شهري' : 'تعديل الاحتياج الشهري' });
        node.querySelector('#cp-need-cancel').addEventListener('click', closeModal);
        node.querySelector('#cp-need-save').addEventListener('click', async () => {
        if (!global.PERM.requireWrite()) return;
          const quality = node.querySelector('#cp-need-quality').value.trim();
          const gsm = Number(node.querySelector('#cp-need-gsm').value);
          const size = Number(node.querySelector('#cp-need-size').value);
          const targetTons = Number(node.querySelector('#cp-need-tons').value) || 0;
          const targetBales = Number(node.querySelector('#cp-need-bales').value) || 0;
          if (!quality || !(gsm > 0) || !(size > 0) || targetTons < 0 || targetBales < 0) {
            node.querySelector('#cp-need-error').textContent = 'أكمل الصنف والجرام والمقاس وأدخل كميات صحيحة.';
            return;
          }
          const latest = await readNeeds(); const list = Array.isArray(latest[monthKey()]) ? latest[monthKey()] : [];
          const item = { id: current.id || ('need-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)), quality, gsm, size, targetTons, targetBales, notes: node.querySelector('#cp-need-notes').value.trim(), updatedAt: new Date().toISOString() };
          if (editIndex == null) list.push(item); else list[editIndex] = item;
          latest[monthKey()] = list;
          await global.DB.setSetting(NEEDS_KEY, latest);
          closeModal(); drawNeeds();
        });
      }
      host.querySelector('#cp-need-add').addEventListener('click', async () => {
        const allNeeds = await readNeeds(); openNeedForm(allNeeds[monthKey()] || [], null);
      });
      needsMonth.addEventListener('change', drawNeeds);
      host.querySelector('#cp-needs-copy').addEventListener('click', async () => {
        const [year, month] = needsMonth.value.split('-').map(Number);
        const previous = new Date(year, month - 2, 1);
        const previousKey = previous.getFullYear() + '-' + String(previous.getMonth() + 1).padStart(2, '0');
        const latest = await readNeeds();
        if ((latest[monthKey()] || []).length) {
          toast('الشهر الحالي يحتوي على احتياجات بالفعل؛ احذفها أو عدّلها يدويًا قبل النسخ.', 'info'); return;
        }
        latest[monthKey()] = (latest[customerKey(name) + '|' + previousKey] || []).map((x) => Object.assign({}, x, { id: 'need-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7) }));
        await global.DB.setSetting(NEEDS_KEY, latest); drawNeeds();
      });
      drawNeeds();
      host.querySelector('#cp-clear').addEventListener('click', () => {
        host.querySelector('#cp-from').value = '';
        host.querySelector('#cp-to').value = '';
        drawTables();
      });
      host.querySelector('#cp-export').addEventListener('click', async () => {
        if (!global.EXCEL || typeof global.EXCEL.exportReportAOA !== 'function') {
          toast('تعذر تحميل أداة تصدير Excel.', 'err'); return;
        }
        const selectedYear = (analyticsMonth.value || new Date().toISOString().slice(0, 7)).slice(0, 4);
        const allNeeds = await readNeeds();
        const rows = Array.from({ length: 12 }, (_, i) => {
          const month = selectedYear + '-' + String(i + 1).padStart(2, '0');
          const targetRows = Array.isArray(allNeeds[customerKey(name) + '|' + month]) ? allNeeds[customerKey(name) + '|' + month] : [];
          const target = targetRows.reduce((sum, row) => sum + (Number(row.targetTons) || 0), 0);
          const monthDocs = docsRows.filter((d) => d.status === 'approved' && String(d.date || '').startsWith(month));
          const actual = monthDocs.reduce((sum, d) => sum + (Number(d.totalWeightKg) || 0), 0) / 1000;
          const bales = monthDocs.reduce((sum, d) => sum + (Number(d.totalRolls) || 0), 0);
          return [month, target, actual, target - actual, bales];
        });
        const totals = rows.reduce((sum, row) => sum.map((v, i) => v + (Number(row[i + 1]) || 0)), [0, 0, 0, 0]);
        global.EXCEL.exportReportAOA('تحليل تحميلات العميل — ' + name + ' — ' + selectedYear,
          ['الشهر', 'المستهدف (طن)', 'التحميل الفعلي (طن)', 'المتبقي (طن)', 'عدد البكر'],
          rows, ['الإجمالي', totals[0], totals[1], totals[2], totals[3]],
          'تحليل_تحميلات_' + selectedYear);
        toast('تم تجهيز تقرير Excel للعميل.', 'ok');
      });
      host.querySelector('#cp-print').addEventListener('click', () => {
        const f = host.querySelector('#cp-from').value;
        const t0 = host.querySelector('#cp-to').value;
        const events = [];
        reservationRows.filter((x) => from(x.date || '') && to(x.date || '')).forEach((x) => {
          events.push([fmtDate(x.date), 'حجز #' + x.seq, x.quality + ' — ' + x.gsm + ' جرام — ' + x.size, fmtNum(x.required), statusText(x.status)]);
        });
        docsRows.filter((x) => from(x.date || '') && to(x.date || '')).forEach((d) => {
          events.push([fmtDate(d.date), 'إذن ' + (d.permitNo || '—'), (d.lines || []).map((l) => App.productFamily(l.quality) + ' — ' + l.gsm + ' جرام — ' + l.size).join('، '), fmtNum(d.totalRolls), statusText(d.status)]);
        });
        transferRows.filter((x) => from(x.date || '') && to(x.date || '')).forEach((x) => {
          events.push([fmtDate(x.date), 'تحويل حجز', (x.fromCustomer || '') + ' ← ' + (x.toCustomer || '') + ' — ' + App.productFamily(x.quality) + ' — ' + x.gsm + ' جرام — ' + x.size, fmtNum(x.qty), x.status === 'active' ? 'ساري' : 'ملغى']);
        });
        events.sort((x, y) => String(x[0]).localeCompare(String(y[0])));
        const totalIssued = docsRows.filter((d) => d.status === 'approved' && from(d.date || '') && to(d.date || ''))
          .reduce((sum, d) => sum + (Number(d.totalRolls) || 0), 0);
        App.printModel({
          title: 'كشف متابعة العميل — ' + name,
          subtitle: [(f || t0) ? ('الفترة: ' + (f ? fmtDate(f) : 'البداية') + ' — ' + (t0 ? fmtDate(t0) : 'حتى اليوم')) : 'كل الفترات'],
          headers: ['التاريخ', 'نوع الحركة / الرقم', 'التفاصيل', 'عدد البكر', 'الحالة'],
          rows: events,
          totalsRow: ['إجمالي المتابعة', '', '', fmtNum(totalIssued) + ' مصروفة', ''],
          summary: ['عدد الحجوزات: ' + fmtNum(reservationRows.filter((x) => from(x.date || '') && to(x.date || '')).length),
            'عدد أذون الصرف: ' + fmtNum(docsRows.filter((x) => from(x.date || '') && to(x.date || '')).length),
            'إجمالي البكر المصروفة المعتمدة: ' + fmtNum(totalIssued)],
        });
      });
      drawTables();
    }).catch((e) => {
      host.innerHTML = '<div class="card"><div class="form-error">' + esc(String(e.message || e)) + '</div></div>';
    });
  }

  App.registerView('customers', renderCustomers);
  App.registerView('customer-profile', renderCustomerProfile);
  global.addEventListener('amirix:customer-activity-updated', () => {
    const route = App.currentRoute();
    if (route === 'customers' || route === 'customer-profile') App.rerender();
  });
  UI.EventBus.on('data', () => {
    const route = App.currentRoute();
    if (route === 'customers' || route === 'customer-profile') App.rerender();
  });
  UI.EventBus.on('lang', () => {
    const route = App.currentRoute();
    if (route === 'customers' || route === 'customer-profile') App.rerender();
  });
})(window);
