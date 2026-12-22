/* =========================================================================
   daily-production.js — Daily production reports
   Independent report storage; reservation data is read-only.
   ========================================================================= */
(function(global){
  'use strict';
  const App=global.App, UI=global.UI;
  const REPORTS_KEY='agrima_daily_production_reports';
  const SETTINGS_KEY='agrima_daily_production_settings';
  const esc=UI.esc, fmt=UI.fmtNum;
  const today=()=>new Date().toISOString().slice(0,10);
  const read=(key,fallback)=>{try{const v=JSON.parse(localStorage.getItem(key)||'null');return v==null?fallback:v;}catch(e){return fallback;}};
  const write=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value));return true;}catch(e){UI.toast('تعذر الحفظ في مساحة التخزين المحلية','err');return false;}};
  const uid=()=>((global.crypto&&crypto.randomUUID)?crypto.randomUUID():'dp'+Date.now()+Math.random().toString(16).slice(2));
  const asList=v=>Array.isArray(v)?v:[];
  const settings=()=>asList(read(SETTINGS_KEY,[]));
  const reports=()=>{const v=read(REPORTS_KEY,[]);if(Array.isArray(v))return v;if(v&&typeof v==='object')return Object.keys(v).map(k=>{const r=v[k];return (r&&typeof r==='object'&&(r.id||r.rows||r.totalBales))?Object.assign({date:k},r,{id:r.id||k}):null;}).filter(Boolean);return [];};
  const norm=s=>String(s||'').trim().replace(/\s+/g,' ');
  const key=(q,g,s,c)=>[norm(q).toLowerCase(),Number(g),Number(s),norm(c).toLowerCase()].join('|');
  const reservationRows=(from='',to='')=>{
    const rows=typeof App.getDailyProductionReservationRows==='function'?App.getDailyProductionReservationRows():[];
    return rows.filter(r=>{const d=String(r.reservationDate||'');return (!from||d>=from)&&(!to||d<=to);});
  };
  function getConfiguredRows(quality,gsm,from='',to=''){
    const config=settings().filter(x=>x.enabled!==false);
    const periodRows=reservationRows(from,to);
    // Real reservations in the selected date range are authoritative. Settings
    // may add ordering/configuration, but must never hide a booked combination.
    const source=[...periodRows.map(r=>({quality:r.quality,gsm:r.gsm,size:r.size,customer:r.customer})),
      ...config.filter(x=>periodRows.some(r=>key(r.quality,r.gsm,r.size,r.customer)===key(x.quality,x.gsm,x.size,x.customer)))];
    const unique=new Map();
    source.filter(x=>norm(x.quality)===norm(quality)&&Number(x.gsm)===Number(gsm)).forEach(x=>unique.set(key(x.quality,x.gsm,x.size,x.customer),x));
    return [...unique.values()].sort((a,b)=>Number(a.size)-Number(b.size)||norm(a.customer).localeCompare(norm(b.customer),'ar'));
  }
  function countFor(row,from='',to=''){
    return reservationRows(from,to).filter(r=>key(r.quality,r.gsm,r.size,r.customer)===key(row.quality,row.gsm,row.size,row.customer))
      .reduce((s,r)=>s+Math.max(0,Number(r.qty)||0),0);
  }
  function matchingReservationRows(quality,gsm,from='',to=''){
    const grouped=new Map();
    reservationRows(from,to).filter(r=>norm(App.productFamily(r.quality||''))===norm(quality)&&Number(r.gsm)===Number(gsm)).forEach(r=>{
      const customer=norm(r.customer), size=Number(r.size)||0, k=[customer.toLowerCase(),size].join('|');
      if(!grouped.has(k))grouped.set(k,{customer,size,gsm:Number(gsm),quality,qty:0});
      grouped.get(k).qty+=Math.max(0,Number(r.qty)||0);
    });
    return [...grouped.values()].sort((a,b)=>a.size-b.size||a.customer.localeCompare(b.customer,'ar'));
  }
  function render(host){
    let editId=null, mode='list';
    const draw=()=>{
      const all=reports().sort((a,b)=>String(b.date).localeCompare(String(a.date)));
      const totalBales=all.reduce((s,r)=>s+(Number(r.totalBales)||0),0);
      host.innerHTML=`
        <div class="page-head"><h2>تقارير الإنتاج اليومية</h2><div class="head-actions">
          <button class="btn btn-ghost" id="dp-compare" type="button">مقارنة الإنتاج والصرف</button>
          <button class="btn btn-ghost" id="dp-settings" type="button">إعداد المقاسات والعملاء</button>
          <button class="btn btn-primary" id="dp-new">+ إنشاء تقرير جديد</button>
          </div></div>
        <div class="dp-summary-grid">
          <div class="dp-summary-card"><span class="muted small">عدد التقارير المحفوظة</span><strong>${fmt(all.length)}</strong></div>
          <div class="dp-summary-card"><span class="muted small">إجمالي عدد البكر بالتقارير</span><strong>${fmt(totalBales)}</strong></div>
        </div>
        <div class="card"><div class="card-head-row"><strong>التقارير السابقة</strong>
          <input id="dp-search" type="search" placeholder="بحث بالتاريخ أو الصنف أو الجرام"></div>
          <div id="dp-list"></div></div>`;
      const list=host.querySelector('#dp-list');
      const paint=()=>{
        const q=norm(host.querySelector('#dp-search').value).toLowerCase();
        const rows=all.filter(r=>!q||[r.date,r.fromDate,r.toDate,r.quality,r.gsm].join(' ').toLowerCase().includes(q));
        list.innerHTML=rows.length?rows.map(r=>`<div class="list-row">
          <div><strong>${esc((r.fromDate||r.date)===(r.toDate||r.date)?UI.fmtDate(r.date):UI.fmtDate(r.fromDate)+' — '+UI.fmtDate(r.toDate))}</strong><div class="muted small">${r.quality?esc(r.quality)+' — '+esc(r.gsm)+' جرام':'كل الأصناف — كل الجرامات'}</div>
          <div class="small">عدد البكر: <b class="dp-number">${fmt(r.totalBales)}</b> · إجمالي الإنتاج: <b>${fmt(r.totalProduction)}</b> طن</div></div>
          <div class="row gap-sm"><button class="btn btn-ghost btn-sm" data-open="${esc(r.id)}">عرض</button><button class="btn btn-ghost btn-sm" data-edit="${esc(r.id)}">تعديل</button><button class="btn btn-danger btn-sm" data-delete="${esc(r.id)}">حذف</button></div></div>`).join(''):'<p class="muted">لا توجد تقارير محفوظة حتى الآن.</p>';
        list.querySelectorAll('[data-open]').forEach(b=>b.addEventListener('click',()=>showReport(b.dataset.open)));
        list.querySelectorAll('[data-edit]').forEach(b=>b.addEventListener('click',()=>form(b.dataset.edit)));
        list.querySelectorAll('[data-delete]').forEach(b=>b.addEventListener('click',()=>{if(confirm('هل تريد حذف التقرير؟')){write(REPORTS_KEY,reports().filter(x=>x.id!==b.dataset.delete));draw();}}));
      };
      host.querySelector('#dp-search').addEventListener('input',paint);paint();
      host.querySelector('#dp-new').addEventListener('click',()=>form(null));
      host.querySelector('#dp-compare').addEventListener('click',()=>App.navigate('daily-production-comparison'));
      host.querySelector('#dp-settings').addEventListener('click',settingsView);
    };
    async function form(id){
      mode='form';editId=id;
      const old=id?reports().find(x=>x.id===id):null;
      const [allRolls, allReels]=await Promise.all([global.DB.getAll('rolls'),global.DB.getAll('reels')]);
      const rollDates=new Map((allRolls||[]).map(r=>[String(r.rollNo),String(r.date||'')]));
      const products=[...new Set((allReels||[]).filter(r=>rollDates.has(String(r.rollNo))).map(r=>norm(App.productFamily(r.quality||''))).filter(Boolean))];
      const savedProducts=[...new Set([...products,...(old?[old.quality]:[])])];
      host.innerHTML=`<div class="page-head"><h2>${old?'تعديل تقرير الإنتاج':'إنشاء تقرير إنتاج جديد'}</h2><button class="btn btn-ghost" id="dp-back">رجوع</button></div>
      <div class="card form-card"><form id="dp-form">
        <div class="form-grid">
          <label class="field"><span>من تاريخ *</span><input type="date" id="dp-from-date" required value="${esc(old?(old.fromDate||old.date):today())}"></label>
          <label class="field"><span>إلى تاريخ *</span><input type="date" id="dp-to-date" required value="${esc(old?(old.toDate||old.date):today())}"></label>
          <input type="hidden" id="dp-quality" value="">
          <input type="hidden" id="dp-gsm" value="">
          <label class="field"><span>من الكود</span><input id="dp-from" inputmode="numeric" value="${esc(old?old.fromCode:'')}"><small class="muted">يُقترح تلقائيًا من سجل الإنتاج ويمكن تعديله</small></label>
          <label class="field"><span>إلى الكود</span><input id="dp-to" inputmode="numeric" value="${esc(old?old.toCode:'')}"><small class="muted">يُقترح تلقائيًا من سجل الإنتاج ويمكن تعديله</small></label>
        </div>
        <div class="card-head-row"><strong>تفاصيل المقاسات والعملاء</strong><div class="dp-toolbar">
          <label class="dp-sort-control"><span>ترتيب المقاس</span><select id="dp-size-sort" aria-label="ترتيب المقاس"><option value="asc">من الأصغر إلى الأكبر ↑</option><option value="desc">من الأكبر إلى الأصغر ↓</option></select></label>
          <button type="button" class="btn btn-ghost btn-sm" id="dp-refresh">تحديث من الرولات والبكر</button>
          <button type="button" class="btn btn-primary btn-sm" id="dp-day-print">عرض وطباعة</button></div></div>
        <div id="dp-source-summary" class="muted small" style="margin:8px 0">يتم جلب الإنتاج الفعلي من تسجيل الرولات والبكر.</div><div id="dp-lines"></div>
<div class="dp-total-box"><div><span class="muted small">إجمالي عدد البكر (تلقائي)</span><strong id="dp-count">0</strong></div>
          <label class="field"><span>إجمالي الإنتاج بالطن (محسوب من أوزان البكر)</span><input type="number" min="0" step="0.001" id="dp-total" required readonly value="${esc(old?old.totalProduction:'')}"></label></div>
        <div class="form-actions"><button class="btn btn-primary" type="submit">حفظ التقرير</button><button class="btn btn-ghost" type="button" id="dp-cancel">إلغاء</button></div>
      </form></div>`;
      const lines=host.querySelector('#dp-lines');
      // Suggest the first and last production roll numbers for the selected
      // date range. The fields remain editable and saved reports keep their
      // previously stored/manual values until the user changes the dates.
      let codeRangeRequest = 0;
      let productionData=[];
      const loadProductionData = async () => {
        const [rolls, reels] = await Promise.all([global.DB.getAll('rolls'), global.DB.getAll('reels')]);
        const dates = new Map((rolls||[]).map(r=>[String(r.rollNo),String(r.date||'')]));
        return (reels||[]).map(reel=>({...reel, productionDate:dates.get(String(reel.rollNo))||''}))
          .filter(reel=>reel.productionDate && reel.rollNo!=null && String(reel.rollNo).trim()!=='' && Number(reel.size)>0 && Number(reel.gram)>0 && Number(reel.weight)>0 && reel.quality);
      };
      const syncProductionCodeRange = async () => {
        const request = ++codeRangeRequest;
        const fromDate = host.querySelector('#dp-from-date').value;
        const toDate = host.querySelector('#dp-to-date').value;
        if (!fromDate || !toDate || fromDate > toDate || !global.DB || typeof global.DB.getAll !== 'function') return;
        try {
          const productionRolls = await global.DB.getAll('rolls');
          if (request !== codeRangeRequest || !host.querySelector('#dp-from')) return;
          const matches = (productionRolls || []).filter(r => {
            const d = String(r.date || '');
            return d >= fromDate && d <= toDate && r.rollNo != null && String(r.rollNo).trim() !== '';
          }).sort((a,b) => Number(a.rollNo) - Number(b.rollNo));
          const fromInput = host.querySelector('#dp-from');
          const toInput = host.querySelector('#dp-to');
          if (matches.length) {
            fromInput.value = String(matches[0].rollNo);
            toInput.value = String(matches[matches.length - 1].rollNo);
          } else {
            fromInput.value = '';
            toInput.value = '';
          }
        } catch (error) {
          console.warn('تعذر قراءة أكواد سجل الإنتاج لتقرير الإنتاج اليومي', error);
        }
      };
      let fillRequest=0;
      let currentReservationRows=[];
      let lastProdTotals={bales:0,weight:0};
      const fill=async()=>{
        const request=++fillRequest;
        const q=host.querySelector('#dp-quality').value,g=Number(host.querySelector('#dp-gsm').value);
        const from=host.querySelector('#dp-from-date').value,to=host.querySelector('#dp-to-date').value;
        if(!from||!to||from>to){currentReservationRows=[];renderLines([]);return;}
        try{
          productionData=await loadProductionData();
          if(request!==fillRequest||!host.querySelector('#dp-lines'))return;
          const matches=productionData.filter(r=>r.productionDate>=from&&r.productionDate<=to&&(!q||norm(App.productFamily(r.quality||''))===q)&&(!g||Number(r.gram)===g));
          const grouped=new Map();
          matches.forEach(r=>{
            const quality=norm(App.productFamily(r.quality||''));
            const k=quality+'|'+Number(r.gram)+'|'+String(Number(r.size));
            if(!grouped.has(k))grouped.set(k,{quality,gsm:Number(r.gram),size:Number(r.size),customer:'',count:0,manual:false,weightKg:0});
            const row=grouped.get(k);row.count++;row.weightKg+=Number(r.weight)||0;
          });
          const rows=[...grouped.values()];
          const reservations=[];
          const actualWeight=matches.reduce((sum,r)=>sum+(Number(r.weight)||0),0);
          const totalInput=host.querySelector('#dp-total');
          if(totalInput)totalInput.value=(actualWeight/1000).toFixed(3);
          currentReservationRows=reservations.map(x=>({...x}));
          renderLines(rows);
          const hint=host.querySelector('#dp-source-summary');
          if(hint)hint.textContent='كل ما حدث في اليوم: '+fmt(matches.length)+' بكرة إنتاج بوزن '+fmt(actualWeight,2)+' كجم'+(q||g?' — مقيد بالفلتر':' — اليوم كله بدون فلتر')+'.';
          lastProdTotals={bales:matches.length,weight:actualWeight};
          const dispRes=await paintDispensed(q,g,from,to).catch((e)=>{console.warn('dispensed section',e);return null;});
          paintTotals(lastProdTotals,dispRes);
        }catch(error){console.warn('تعذر قراءة الإنتاج المسجل من الرولات والبكر',error);UI.toast('تعذر تحميل بيانات الرولات والبكر','err');}
      };
     
 /* ---- أذون الصرف التي اتصرفت داخل نفس الفترة/الصنف/الجرام (إضافة، لا استبدال) ---- */
 const dispensedRowsFor = async (q, g, from, to) => {
 const all = await global.DB.getAll('transactions');
 return (all || []).filter((r) => (Number(r.outQty) || 0) > 0
 && String(r.date || '') >= from && String(r.date || '') <= to
 && (!g || Number(r.gsm) === Number(g))
 && (!q || norm(App.productFamily(r.quality || '')) === norm(q)));
 };
 const deriveCls = (no, stored) => {
 const s = String(stored == null ? '' : stored).trim();
 if (s === 'ض' || s === 'غ') return s;
 const n = Number(String(no == null ? '' : no).replace(/[^0-9]/g, ''));
 if (Number.isFinite(n) && n > 0) return n <= 50 ? 'غ' : 'ض';
 return s;
 };
 const vouchersOf = (rows, lo, hi) => {
 const map = new Map();
 for (const r of rows) {
 const k = [String(r.permitNo || '').trim(), deriveCls(r.permitNo, r.settlement), norm(r.customer || ''), String(r.date || '')].join('|');
 if (!map.has(k)) map.set(k, { no: String(r.permitNo || '').trim(), cls: deriveCls(r.permitNo, r.settlement), customer: r.customer || '', date: r.date, bales: 0, weight: 0, noW: 0, lines: [] });
 const v = map.get(k);
 const qty = Number(r.outQty) || 0;
 const w = Number(r.weight);
 v.bales += qty;
 if (Number.isFinite(w) && w > 0) v.weight += w; else v.noW += qty;
 v.lines.push({ id: r.id, size: Number(r.size) || 0, gsm: Number(r.gsm) || 0, cls: deriveCls(r.permitNo, r.settlement), qty, weight: Number.isFinite(w) && w > 0 ? w : null });
 }
 let list = [...map.values()];
 if (lo !== null && lo !== undefined && lo !== '' && Number.isFinite(Number(lo))) list = list.filter((v) => (parseInt(v.no, 10) || 0) >= Number(lo));
 if (hi !== null && hi !== undefined && hi !== '' && Number.isFinite(Number(hi))) list = list.filter((v) => (parseInt(v.no, 10) || 0) <= Number(hi));
 list.sort((a, b) => (parseInt(a.no, 10) || 0) - (parseInt(b.no, 10) || 0));
 return list;
 };
 const paintDispensed = async (q, g, from, to) => {
 let box = host.querySelector('#dp-dispensed');
 if (!box) {
 box = document.createElement('div');
 box.id = 'dp-dispensed';
 box.className = 'card';
 const lc = host.querySelector('#dp-lines');
 const anchorEl = lc ? (lc.closest('.card') || lc) : null;
 if (anchorEl && anchorEl.parentNode) anchorEl.parentNode.insertBefore(box, anchorEl.nextSibling); else host.appendChild(box);
 }
 const codeIn = [...host.querySelectorAll('input')].filter((i) => /code/i.test(i.id || ''));
 const lo = codeIn[0] ? codeIn[0].value : '';
 const hi = codeIn[1] ? codeIn[1].value : '';
 const rows = await dispensedRowsFor(q, g, from, to);
 const vs = vouchersOf(rows, lo, hi);
 const bales = vs.reduce((s, v) => s + v.bales, 0);
 const weight = vs.reduce((s, v) => s + v.weight, 0);
 const noW = vs.reduce((s, v) => s + v.noW, 0);
 box.innerHTML = '<div class="card-head" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><strong>أذون صرفت — ' + (q ? esc(q) : 'كل الأصناف') + ' / ' + (g ? fmt(g) + ' جرام' : 'كل الجرامات') + '</strong><span class="muted">' + fmt(vs.length) + ' إذن · ' + fmt(bales) + ' بكرة</span></div>'
 + (vs.length ? '<div class="table-wrap"><table class="data-table disp-detail"><thead><tr><th>رقم الإذن</th><th>العميل / الجهة</th><th>العدد</th><th>المقاس</th><th>الجرام</th><th>النوع</th><th>الوزن (كجم)</th></tr></thead><tbody>'
 + vs.map((v) => v.lines.map((l, li) => {
     const span = v.lines.length;
     const first = li === 0;
     return '<tr data-no="' + esc(String(v.no || '')) + '" class="' + (first ? 'disp-first' : 'disp-more') + '">'
       + (first ? '<td rowspan="' + span + '" data-label="رقم الإذن">' + esc(v.no || '—') + '</td><td rowspan="' + span + '" data-label="العميل / الجهة">' + esc(v.customer || '') + '</td>' : '')
       + '<td class="num" data-label="العدد">' + fmt(l.qty) + '</td>'
       + '<td class="num" data-label="المقاس">' + fmt(l.size) + '</td>'
       + '<td class="num" data-label="الجرام">' + fmt(l.gsm) + '</td>'
       + (first ? '<td rowspan="' + span + '" data-label="النوع">' + (v.cls === 'ض' ? 'ضريبي' : v.cls === 'غ' ? 'غير ضريبي' : '—') + '</td>' : '')
       + (first ? '<td class="num" rowspan="' + span + '" data-label="الوزن (كجم)"><strong>' + (v.weight ? fmt(v.weight, 3) : '—') + '</strong></td>' : '')
       + '</tr>';
   }).join('')).join('')
 + '</tbody><tfoot><tr><th colspan="6">الإجمالي</th><th class="num">' + fmt(weight, 3) + '</th></tr></tfoot></table></div>'
 + (noW ? '<p class="muted">' + fmt(noW) + ' بكرة بلا وزن مسجل — غير محسوبة في الإجمالي.</p>' : '')
 : '<p class="muted">لا توجد أذون صرف لهذا الصنف والجرام داخل الفترة.</p>')
 + '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px"><button type="button" class="btn btn-outline" id="dp-disp-print">طباعة بالتفاصيل</button></div><div id="dp-disp-print-area" class="dp-disp-print" style="display:none"></div>';

 /* v4: تعديل وزن كل سطر داخل الإذن — كتابة واحدة لكل سطر عبر TX.updateTransaction */
 [...box.querySelectorAll('tbody tr')].forEach((tr) => {
 const no = tr.dataset.no;
 if (!no) return;
 tr.style.cursor = 'pointer';
 tr.title = 'اضغط لتعديل أوزان هذا الإذن';
 tr.addEventListener('click', () => {
 const blk = box.querySelector('.disp-edit[data-no="' + no.replace(/"/g, '') + '"]');
 if (blk) blk.style.display = blk.style.display === 'none' ? 'block' : 'none';
 });
 });
 const editors = document.createElement('div');
 editors.innerHTML = vs.map((v) => '<div class="disp-edit" data-no="' + esc(String(v.no || '')) + '" style="display:none;margin:6px 0 10px;border-top:1px dashed var(--line);padding-top:6px"><div class="muted" style="margin-bottom:4px">أوزان الإذن ' + esc(v.no || '—') + ' — ' + esc(v.customer || '') + '</div><table class="data-table"><thead><tr><th>المقاس</th><th>عدد البكر</th><th>الوزن (كجم)</th><th></th></tr></thead><tbody>'
 + v.lines.map((l) => '<tr><td data-label="المقاس">' + fmt(l.size) + '</td><td class="num" data-label="عدد البكر">' + fmt(l.qty) + '</td><td data-label="الوزن (كجم)"><input class="disp-w" data-id="' + esc(String(l.id)) + '" type="number" inputmode="decimal" step="0.001" min="0" value="' + (l.weight == null ? '' : l.weight) + '" style="width:130px;font-size:16px;padding:6px"></td><td><button type="button" class="btn btn-primary disp-save" data-id="' + esc(String(l.id)) + '">حفظ</button> <button type="button" class="btn btn-ghost disp-cancel" data-id="' + esc(String(l.id)) + '" data-orig="' + (l.weight == null ? '' : l.weight) + '">إلغاء</button> <span class="disp-ok" data-id="' + esc(String(l.id)) + '" style="font-size:11px;color:#0a7a55"></span></td></tr>').join('')
 + '</tbody></table></div>').join('');
 const printWrap = box.querySelector('#dp-disp-print');
 if (printWrap && printWrap.parentNode) box.insertBefore(editors, printWrap.parentNode); else box.appendChild(editors);
 editors.querySelectorAll('.disp-cancel').forEach((b) => b.addEventListener('click', () => {
 const inp = editors.querySelector('.disp-w[data-id="' + b.dataset.id + '"]');
 if (inp) inp.value = b.dataset.orig;
 }));
 editors.querySelectorAll('.disp-save').forEach((b) => b.addEventListener('click', async () => {
 const id = b.dataset.id;
 const inp = editors.querySelector('.disp-w[data-id="' + id + '"]');
 if (!inp) return;
 const raw = String(inp.value).trim();
 const val = raw === '' ? null : Number(raw);
 if (val !== null && (!Number.isFinite(val) || val < 0)) { UI.toast('وزن غير صالح', 'err'); return; }
 b.disabled = true;
 try {
 const idNum = Number(id);
 if (!Number.isFinite(idNum)) throw new Error('bad row id');
 await global.TX.updateTransaction(idNum, { weight: val });
 const check = await global.DB.get('transactions', idNum);
 if (!check) throw new Error('row missing');
 if ((check.weight == null ? null : Number(check.weight)) !== val) throw new Error('weight not written');
 const ok = editors.querySelector('.disp-ok[data-id="' + id + '"]');
 if (ok) ok.textContent = 'تم الحفظ';
 b.disabled = false;
 UI.toast('تم حفظ الوزن', 'ok');
 const openNo = String(b.closest('.disp-edit').dataset.no || '');
 const fresh = await paintDispensed(q, g, from, to);
 paintTotals(lastProdTotals, fresh);
 const again = box.querySelector('.disp-edit[data-no="' + openNo + '"]');
 if (again) again.style.display = 'block';
 const ok2 = box.querySelector('.disp-ok[data-id="' + id + '"]');
 if (ok2) ok2.textContent = 'تم الحفظ';
 } catch (e) { b.disabled = false; UI.toast('تعذر حفظ الوزن', 'err'); console.warn('weight save', e); }
 }));

 const pb = box.querySelector('#dp-disp-print');
 if (pb) pb.addEventListener('click', () => {
 const area = box.querySelector('#dp-disp-print-area');
 if (area.parentNode !== document.body) document.body.appendChild(area);
 area.innerHTML = '<h3>أذون صرفت — ' + (q ? esc(q) : 'كل الأصناف') + ' / ' + (g ? fmt(g) + ' جرام' : 'كل الجرامات') + ' — ' + UI.fmtDate(from) + ' إلى ' + UI.fmtDate(to) + '</h3>'
 + vs.map((v) => '<div class="disp-v"><strong>إذن ' + esc(v.no || '—') + '</strong> — ' + esc(v.customer || '') + ' — ' + (v.cls === 'ض' ? 'ضريبي' : v.cls === 'غ' ? 'غير ضريبي' : '—') + ' — ' + UI.fmtDate(v.date)
 + '<table class="data-table"><thead><tr><th>العدد</th><th>المقاس</th><th>الجرام</th><th>النوع</th><th>الوزن (كجم)</th></tr></thead><tbody>'
 + v.lines.map((l, li) => '<tr><td class="num">' + fmt(l.qty) + '</td><td class="num">' + fmt(l.size) + '</td><td class="num">' + fmt(l.gsm) + '</td>' + (li === 0 ? '<td rowspan="' + v.lines.length + '">' + (v.cls === 'ض' ? 'ضريبي' : v.cls === 'غ' ? 'غير ضريبي' : '—') + '</td>' : '') + '<td class="num">' + (li === 0 ? (v.weight == null ? '—' : fmt(v.weight, 3)) : '') + '</td></tr>').join('')
 + '</tbody></table></div>').join('')
 + '<p><strong>الإجمالي: ' + fmt(bales) + ' بكرة — ' + fmt(weight, 3) + ' كجم' + (noW ? ' — ' + fmt(noW) + ' بكرة بلا وزن مسجل' : '') + '</strong></p>';
 area.style.display = 'block';
 document.body.classList.add('dp-disp-printing');
 setTimeout(() => { global.print(); document.body.classList.remove('dp-disp-printing'); area.style.display = 'none'; }, 80);
 });
 return { vouchers: vs.length, bales, weight, noW };
 };

       const renderLines=(rows)=>{
        const direction=host.querySelector('#dp-size-sort')?.value||'asc';
        rows.sort((a,b)=>String(a.quality||'').localeCompare(String(b.quality||''),'ar')||(Number(a.gsm)-Number(b.gsm))||((Number(a.size)-Number(b.size))*(direction==='desc'?-1:1)));
        const actualRows=rows.map(x=>`<tr data-line-type="actual" data-quality="${esc(x.quality||'')}" data-gsm="${Number(x.gsm)||0}">
          <td>${esc(x.quality||'—')}</td>
          <td>${fmt(x.gsm||0)}</td>
          <td data-size="${Number(x.size)||0}"><strong>${fmt(x.size||0)}</strong></td>
          <td><strong data-count="${Number(x.count)||0}">${fmt(x.count||0)}</strong></td>
          <td data-weight="${Number(x.weightKg)||0}">${fmt(x.weightKg||0,2)}</td>
        </tr>`).join('');
        const tb=rows.reduce((s,x)=>s+(Number(x.count)||0),0);
        const tw=rows.reduce((s,x)=>s+(Number(x.weightKg)||0),0);
        lines.innerHTML=`<div class="dp-table-wrap"><table class="dp-table"><thead><tr><th>الصنف</th><th>الجرام</th><th>المقاس</th><th>عدد البكر</th><th>الوزن (كجم)</th></tr></thead><tbody>${actualRows||'<tr><td colspan="5" class="muted">لا يوجد إنتاج مسجل في هذه الفترة.</td></tr>'}</tbody><tfoot><tr><th colspan="3">إجمالي الإنتاج</th><th class="num">${fmt(tb)}</th><th class="num">${fmt(tw,2)}</th></tr></tfoot></table></div>
        <p class="muted small">الإنتاج الفعلي من سجل الرولات والبكر — للقراءة فقط، ومجموعه محسوب من الأوزان المسجلة فقط.</p>`;
        lines.dataset.rows=JSON.stringify(rows);
        updateCount();
      };
      const paintTotals=(prod,disp)=>{
        let bar=host.querySelector('#dp-totals');
        if(!bar){
          bar=document.createElement('div'); bar.id='dp-totals'; bar.className='dp-totals';
          const lc=host.querySelector('#dp-lines');
          if(lc&&lc.parentNode) lc.parentNode.insertBefore(bar,lc); else host.appendChild(bar);
        }
        const pb=Number(prod&&prod.bales)||0, pw=Number(prod&&prod.weight)||0;
        const db=Number(disp&&disp.bales)||0, dw=Number(disp&&disp.weight)||0, dnw=Number(disp&&disp.noW)||0;
        bar.innerHTML='<div class="dp-tot"><span class="muted small">إجمالي الإنتاج</span><strong>'+fmt(pb)+' بكرة</strong><span>'+fmt(pw,2)+' كجم</span></div>'
          +'<div class="dp-tot"><span class="muted small">إجمالي الصرف</span><strong>'+fmt(db)+' بكرة</strong><span>'+fmt(dw,2)+' كجم</span>'+(dnw?'<span class="muted small">'+fmt(dnw)+' بلا وزن مسجل</span>':'')+'</div>';
      };
const readLineInputs=()=>{
        return [...lines.querySelectorAll('tbody tr[data-line-type="actual"]')].map(tr=>({
          quality:tr.dataset.quality||'',
          gsm:Number(tr.dataset.gsm)||0,
          size:Number(tr.querySelector('[data-size]')?.dataset.size)||0,
          customer:'',
          count:Number(tr.querySelector('[data-count]')?.dataset.count)||0,
          weightKg:Number(tr.querySelector('[data-weight]')?.dataset.weight)||0,
          manual:false
        }));
      };
      const readReservationInputs=()=>{
        return [...lines.querySelectorAll('tbody tr[data-line-type="customer"]')].map(tr=>({
          customer:tr.querySelector('.dp-customer-name')?.value.trim()||'',
          size:Number(tr.querySelector('.dp-customer-size')?.value)||0,
          gsm:Number(tr.querySelector('.dp-customer-gsm')?.value)||0,
          qty:Math.max(0,Number(tr.querySelector('.dp-customer-qty')?.value)||0),
          quality:host.querySelector('#dp-quality').value
        })).filter(x=>x.customer&&x.size>0&&x.gsm>0);
      };
      const updateCount=()=>{
        const rows=readLineInputs();
        host.querySelector('#dp-count').textContent=fmt(rows.reduce((s,x)=>s+x.count,0));
        lines.dataset.rows=JSON.stringify(rows);
      };
      lines.addEventListener('input',e=>{if(e.target.matches('.dp-line-size'))updateCount();});
      lines.addEventListener('click',e=>{
        if(e.target.matches('.dp-line-remove')){e.target.closest('tr').remove();updateCount();}
      });
      host.querySelector('#dp-from-date').addEventListener('change',()=>{syncProductionCodeRange();fill();});
      host.querySelector('#dp-to-date').addEventListener('change',()=>{syncProductionCodeRange();fill();});
      host.querySelector('#dp-quality').addEventListener('change',fill);
      host.querySelector('#dp-size-sort').addEventListener('change',()=>renderLines(readLineInputs()));
      host.querySelector('#dp-gsm').addEventListener('input',fill);
      host.querySelector('#dp-refresh').addEventListener('click',()=>{syncProductionCodeRange();fill();});
      const dayPrint=host.querySelector('#dp-day-print');
      if(dayPrint) dayPrint.addEventListener('click',async ()=>{
        const from=host.querySelector('#dp-from-date').value, to=host.querySelector('#dp-to-date').value;
        const q=host.querySelector('#dp-quality').value, g=host.querySelector('#dp-gsm').value;
        const codeIn=[...host.querySelectorAll('input')].filter((i)=>/code/i.test(i.id||''));
        const lo=codeIn[0]?codeIn[0].value:'', hi=codeIn[1]?codeIn[1].value:'';
        const company=App.companyName?App.companyName():'';
        const multi = String(from) !== String(to);
        const allRolls=await global.DB.getAll('rolls');
        const dayRolls=(allRolls||[]).filter((r)=>{const dd=String(r.date||'').slice(0,10);return dd>=from&&dd<=to&&r.rollNo!=null&&String(r.rollNo).trim()!=='';})
          .sort((a,b)=>Number(a.rollNo)-Number(b.rollNo));
        const firstRoll=dayRolls.length?String(dayRolls[0].rollNo):'—';
        const lastRoll=dayRolls.length?String(dayRolls[dayRolls.length-1].rollNo):'—';
        /* 1) تقرير الصرف */
        const drows=await dispensedRowsFor(q,g,from,to);
        const vs=vouchersOf(drows,lo,hi);
        let dRows='', dBales=0, dKg=0, dNoW=0;
        vs.sort((a,b)=>String(a.date||'').localeCompare(String(b.date||''))||((parseInt(a.no,10)||0)-(parseInt(b.no,10)||0)));
        vs.forEach((v)=>{
          const span=v.lines.length;
          dBales+=v.bales; dKg+=v.weight; dNoW+=v.noW;
          v.lines.forEach((l,li)=>{
            dRows+='<tr>'
              +(li===0?'<td rowspan="'+span+'">'+esc(v.no||'—')+'</td>':'')
              +(multi?(li===0?'<td rowspan="'+span+'">'+esc(UI.fmtDate(String(v.date||'').slice(0,10)))+'</td>':''):'')
              +'<td class="num">'+fmt(l.qty)+'</td>'
              +'<td class="num">'+fmt(l.size)+'</td>'
              +'<td class="num">'+fmt(l.gsm)+'</td>'
              +(li===0?'<td class="num" rowspan="'+span+'">'+(v.weight?fmt(v.weight,3):'—')+'</td>':'')
              +(li===0?'<td rowspan="'+span+'">'+esc(v.customer||'')+'</td>':'')
              +(li===0?'<td rowspan="'+span+'">'+(v.cls==='ض'?'ضريبي':v.cls==='غ'?'غير ضريبي':'—')+'</td>':'')
              +'</tr>';
          });
        });
        /* 2) تقرير الإنتاج */
        const matches=(productionData||[]).filter((r)=>r.productionDate>=from&&r.productionDate<=to
          &&(!q||norm(App.productFamily(r.quality||''))===norm(q))&&(!g||Number(r.gram)===Number(g)));
        const pg=new Map();
        matches.forEach((r)=>{
          const quality=norm(App.productFamily(r.quality||''));
          const pdate=String(r.productionDate||'').slice(0,10);
          const k=(multi?pdate+'|':'')+quality+'|'+Number(r.gram)+'|'+String(Number(r.size));
          if(!pg.has(k))pg.set(k,{date:pdate,quality,gsm:Number(r.gram),size:Number(r.size),bales:0,kg:0});
          const row=pg.get(k);row.bales++;row.kg+=Number(r.weight)||0;
        });
        const prod=[...pg.values()].sort((a,b)=>(multi?String(a.date).localeCompare(String(b.date)):0)||String(a.quality).localeCompare(String(b.quality),'ar')||a.gsm-b.gsm||a.size-b.size);
        const pBales=matches.length, pKg=matches.reduce((s,r)=>s+(Number(r.weight)||0),0);
        const head=(title,extra)=>'<div class="dbp-head"><h2>'+esc(company)+'</h2><h3>'+title+'</h3>'
          +'<div class="dbp-meta"><span>التاريخ: <b>'+esc(UI.fmtDate(from))+(from===to?'':' — '+esc(UI.fmtDate(to)))+'</b></span>'
          +'<span>نطاق الرولات: <b>من '+esc(firstRoll)+' إلى '+esc(lastRoll)+'</b></span>'
          +(extra?'<span>'+extra+'</span>':'')+'</div></div>';
        let box=document.querySelector('.doc-both-print');
        if(!box){ box=document.createElement('div'); box.className='doc-both-print'; document.body.appendChild(box); }
        box.innerHTML=head('تقرير الصرف',
            'الأذون: '+fmt(vs.length)+' · البكر: '+fmt(dBales)+' · الوزن المسجل: '+fmt(dKg,3)+' '+'كجم'+(dNoW?' · '+fmt(dNoW)+' بلا وزن مسجل':''))
          +'<table class="dbp-table"><thead><tr><th>رقم الإذن</th>'+(multi?'<th>التاريخ</th>':'')+'<th>العدد</th><th>المقاس</th><th>الجرام</th><th>الوزن</th><th>العميل</th><th>التصنيف</th></tr></thead><tbody>'
          +(dRows||'<tr><td colspan="'+(multi?8:7)+'">لا توجد أذون صرف في هذه الفترة</td></tr>')
          +'</tbody><tfoot><tr><th colspan="'+(multi?2:1)+'">الإجمالي</th><th class="num">'+fmt(dBales)+'</th><th colspan="2"></th><th class="num">'+fmt(dKg,3)+'</th><th colspan="2">'+(dNoW?fmt(dNoW)+' بلا وزن':'')+'</th></tr></tfoot></table>'
          +'<div class="dbp-break"></div>'
          +head('تقرير الإنتاج','البكر: '+fmt(pBales)+' · الوزن: '+fmt(pKg,2)+' '+'كجم')
          +'<table class="dbp-table"><thead><tr>'+(multi?'<th>التاريخ</th>':'')+'<th>الصنف</th><th>الجرام</th><th>المقاس</th><th>عدد البكر</th><th>الوزن (كجم)</th></tr></thead><tbody>'
          +(prod.length?prod.map((x)=>'<tr>'+(multi?'<td>'+esc(UI.fmtDate(x.date))+'</td>':'')+'<td>'+esc(x.quality)+'</td><td class="num">'+fmt(x.gsm)+'</td><td class="num">'+fmt(x.size)+'</td><td class="num">'+fmt(x.bales)+'</td><td class="num">'+fmt(x.kg,2)+'</td></tr>').join(''):'<tr><td colspan="'+(multi?6:5)+'">لا يوجد إنتاج مسجل</td></tr>')
          +'</tbody><tfoot><tr><th colspan="'+(multi?4:3)+'">إجمالي الإنتاج</th><th class="num">'+fmt(pBales)+'</th><th class="num">'+fmt(pKg,2)+'</th></tr></tfoot></table>';
        document.body.classList.add('doc-both-printing');
        setTimeout(()=>{ global.print(); document.body.classList.remove('doc-both-printing'); }, 150);
      });
      host.querySelector('#dp-back').addEventListener('click',draw);
      host.querySelector('#dp-cancel').addEventListener('click',draw);
      host.querySelector('#dp-form').addEventListener('submit',e=>{
        e.preventDefault();const q=host.querySelector('#dp-quality').value,g=Number(host.querySelector('#dp-gsm').value)||0;
        const linesData=readLineInputs().filter(x=>x.size>0);
        if(!linesData.length){UI.toast('أضف مقاسًا واحدًا على الأقل وحدد عدد البكر','err');return;}
        if(linesData.some(x=>!Number.isFinite(x.count)||x.count<0)){UI.toast('راجع أعداد البكر في الجدول','err');return;}
        const fromDate=host.querySelector('#dp-from-date').value,toDate=host.querySelector('#dp-to-date').value;
        if(!fromDate||!toDate||fromDate>toDate){UI.toast('حدد فترة صحيحة: تاريخ البداية يجب ألا يتجاوز تاريخ النهاية','err');return;}
        const rec={id:old?old.id:uid(),date:fromDate,fromDate,toDate,quality:q,gsm:g,fromCode:host.querySelector('#dp-from').value.trim(),toCode:host.querySelector('#dp-to').value.trim(),lines:linesData,reservationLines:readReservationInputs(),totalBales:linesData.reduce((s,x)=>s+Number(x.count||0),0),totalProduction:Number(host.querySelector('#dp-total').value),updatedAt:new Date().toISOString(),createdAt:old?old.createdAt:new Date().toISOString()};
        const all=reports();const i=all.findIndex(x=>x.id===rec.id);if(i>=0)all[i]=rec;else all.push(rec);
        if(write(REPORTS_KEY,all)){UI.toast('تم حفظ تقرير الإنتاج');draw();}
      });
      if(old){host.querySelector('#dp-quality').value=old.quality;host.querySelector('#dp-gsm').value=old.gsm;}
      fill();
      if(!old) syncProductionCodeRange();
    }
    function settingsView(){
      const list=settings();
      host.innerHTML=`<div class="page-head"><h2>إعداد المقاسات والعملاء</h2><button class="btn btn-ghost" id="dp-back">رجوع</button></div>
      <div class="card"><p class="muted small">هذه الإعدادات مستقلة عن المخزون والحجوزات. أضف صفًا لكل مقاس وعميل؛ العدد في التقرير يُقرأ من الحجوزات المطابقة.</p>
      <div id="dp-config">${list.map((x,i)=>settingRow(x,i)).join('')}</div>
      <div class="form-actions"><button class="btn btn-ghost" id="dp-add">+ إضافة مقاس وعميل</button><button class="btn btn-primary" id="dp-save-settings">حفظ الإعدادات</button></div></div>`;
      const container=host.querySelector('#dp-config');
      function bind(){
        container.querySelectorAll('[data-remove]').forEach(b=>b.addEventListener('click',()=>{b.closest('.dp-settings-row').remove();}));
      }
      bind();
      host.querySelector('#dp-add').addEventListener('click',()=>{container.insertAdjacentHTML('beforeend',settingRow({quality:'',gsm:'',size:'',customer:''},container.children.length));bind();});
      host.querySelector('#dp-save-settings').addEventListener('click',()=>{
        const rows=[...container.querySelectorAll('.dp-settings-row')].map(row=>({quality:row.querySelector('[data-q]').value.trim(),gsm:Number(row.querySelector('[data-g]').value),size:Number(row.querySelector('[data-s]').value),customer:row.querySelector('[data-c]').value.trim(),enabled:true}));
        if(rows.some(x=>!x.quality||!x.gsm||!x.size||!x.customer)){UI.toast('أكمل الصنف والجرام والمقاس والعميل لكل سطر','err');return;}
        if(write(SETTINGS_KEY,rows)){UI.toast('تم حفظ إعدادات المقاسات');draw();}
      });
      host.querySelector('#dp-back').addEventListener('click',draw);
    }
    function settingRow(x){
      return `<div class="dp-settings-row"><input data-q placeholder="الصنف" value="${esc(x.quality||'')}"><input data-g type="number" placeholder="الجرام" value="${esc(x.gsm||'')}"><input data-s type="number" placeholder="المقاس" value="${esc(x.size||'')}"><input data-c placeholder="اسم العميل" value="${esc(x.customer||'')}"><button class="btn btn-danger btn-sm" data-remove type="button">حذف</button></div>`;
    }
    function showReport(id){
      const r=reports().find(x=>x.id===id);if(!r)return;
      const manualBales=(r.lines||[]).filter(x=>x.manual).reduce((s,x)=>s+Number(x.count||0),0);
      const company=(global.App&&typeof App.companyName==='function')?App.companyName():'اجريماسترز للاستثمار والتنمية الزراعية';
      host.innerHTML=`<div class="page-head"><h2>معاينة تقرير الإنتاج</h2><div class="head-actions"><button class="btn btn-ghost" id="dp-back">رجوع</button><button class="btn btn-primary" id="dp-print">طباعة A4</button></div></div>
      <div id="dp-print-root" class="dp-report-sheet"><div class="dp-report-title"><h2 class="dp-company-name">${esc(company)}</h2><h3>تقرير الإنتاج</h3><b>${esc((r.fromDate||r.date)===(r.toDate||r.date)?UI.fmtDate(r.date):UI.fmtDate(r.fromDate)+' — '+UI.fmtDate(r.toDate))}</b></div>
      <div class="dp-report-meta"><div>الصنف: <b>${esc(r.quality)}</b></div><div>الجرام: <b>${fmt(r.gsm)}</b></div><div class="dp-code-range" style="grid-column:1/-1">نطاق أكواد الرولات: <b>من كود ${esc(r.fromCode||'—')} إلى كود ${esc(r.toCode||'—')}</b></div></div>
      <div class="dp-table-wrap"><table class="dp-table"><thead><tr><th>المقاس</th><th>الجرام</th><th>عدد البكر</th><th>الوزن (كجم)</th></tr></thead><tbody>${(r.lines||[]).map(x=>`<tr><td>${fmt(x.size)}</td><td>${fmt(x.gsm||r.gsm)}</td><td>${fmt(x.count)}</td><td>${fmt(x.weightKg||0,2)}</td></tr>`).join('')}</tbody><tfoot><tr><td colspan="2">الإجمالي</td><td>${fmt(r.totalBales)}</td><td>${fmt((r.lines||[]).reduce((s,x)=>s+(Number(x.weightKg)||0),0),2)}</td></tr></tfoot></table></div>
      ${(r.reservationLines||[]).length?`<h3 style="margin-top:18px">حجوزات العملاء في الفترة المحددة</h3><div class="dp-table-wrap"><table class="dp-table"><thead><tr><th>اسم العميل</th><th>المقاس</th><th>الجرام</th><th>عدد البكر المحجوزة</th></tr></thead><tbody>${r.reservationLines.map(x=>`<tr><td>${esc(x.customer)}</td><td>${fmt(x.size)}</td><td>${fmt(x.gsm||r.gsm)}</td><td>${fmt(x.qty)}</td></tr>`).join('')}</tbody><tfoot><tr><td colspan="3">إجمالي الحجوزات</td><td>${fmt(r.reservationLines.reduce((s,x)=>s+(Number(x.qty)||0),0))}</td></tr></tfoot></table></div>`:''}
      <div class="dp-total-box"><div>إجمالي الإنتاج بالطن<strong>${fmt(r.totalProduction)}</strong></div><div>عدد البكر<strong>${fmt(r.totalBales)}</strong></div></div>
      ${manualBales?`<p class="muted small" style="margin:.6rem 0 0">يدوي داخل التقرير: ${fmt(manualBales)} بكرة مضافة يدويًا — لأغراض التقرير فقط، لا تدخل سجلات الإنتاج الفعلية ولا أرصدة المخزون.</p>`:''}</div>`;
      host.querySelector('#dp-back').addEventListener('click',draw);
      host.querySelector('#dp-print').addEventListener('click',()=>{document.body.classList.add('dp-printing');global.print();setTimeout(()=>document.body.classList.remove('dp-printing'),800);});
    }
    draw();
  }
  function settingRow(x){return `<div class="dp-settings-row"><input data-q placeholder="الصنف" value="${esc(x.quality||'')}"><input data-g type="number" placeholder="الجرام" value="${esc(x.gsm||'')}"><input data-s type="number" placeholder="المقاس" value="${esc(x.size||'')}"><input data-c placeholder="اسم العميل" value="${esc(x.customer||'')}"><button class="btn btn-danger btn-sm" data-remove type="button">حذف</button></div>`;}
  App.registerView('daily-production',render);
  global.addEventListener('beforeprint',()=>{});
})(window);
