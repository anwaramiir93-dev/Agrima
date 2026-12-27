/* AMIRIX — سجل مشاكل جودة البكر اليدوي متعدد المقاسات والشركات */
(function (global) {
  'use strict';
  const App=global.App, UI=global.UI;
  const {el,esc,fmtNum,toast,openModal,closeModal}=UI;
  const problems=['قطع أو تمزق','اتساخ أو بقع','اختلاف الجرام','اختلاف المقاس','رطوبة','تجعيد أو تلف','مشكلة لف','أخرى'];
  const today=()=>new Date().toISOString().slice(0,10);
  const id=()=>global.crypto&&global.crypto.randomUUID?global.crypto.randomUUID():'qi-'+Date.now()+'-'+Math.random().toString(36).slice(2,8);
  async function render(host){
    const issues=await global.DB.getAll('qualityissues');
    host.innerHTML='<div class="page-head"><div><h2>مشاكل جودة البكر</h2><p class="muted small">إدخال يدوي لعدة مقاسات وشركات في تقرير واحد، دون ارتباط بالمخزون.</p></div><div class="head-actions"><button class="btn btn-primary" id="qi-add">+ تسجيل تقرير جديد</button><button class="btn btn-ghost" id="qi-print">طباعة التقرير A4</button></div></div>'+
      '<div class="stats-grid mb-4" id="qi-stats"></div>'+
      '<div class="card filters" id="qi-filters"><label class="field"><span>من تاريخ</span><input type="date" id="qi-from"></label><label class="field"><span>إلى تاريخ</span><input type="date" id="qi-to"></label><input id="qi-search" type="search" placeholder="بحث بالمقاس أو الصنف أو الشركة أو المشكلة"><button class="btn btn-ghost" id="qi-clear">عرض الكل</button></div>'+
      '<div id="qi-print-head" class="qi-print-head"><h2>سجل مشاكل جودة البكر</h2><p id="qi-print-period"></p></div>'+
      '<div class="card table-wrap" id="qi-company-summary"></div><div class="card table-wrap" id="qi-table"></div><p class="muted small">كل سطر يمثل مقاسًا وشركة متحملة. يمكن تكرار المقاس لتوزيع كميته على أكثر من شركة. هذا السجل لا يخصم أي كمية من المخزون.</p>';
    const $=s=>host.querySelector(s);
    function filtered(){
      const from=$('#qi-from').value,to=$('#qi-to').value,q=$('#qi-search').value.trim().toLowerCase();
      return issues.filter(x=>(!from||x.date>=from)&&(!to||x.date<=to)&&(!q||[x.size,x.gram,x.qty,x.quality,x.problem,x.company,x.notes].some(v=>String(v==null?'':v).toLowerCase().includes(q)))).sort((a,b)=>(b.date||'').localeCompare(a.date||'')||(b.createdAt||'').localeCompare(a.createdAt||''));
    }
    function draw(){
      const list=filtered(), total=list.reduce((s,x)=>s+(Number(x.qty)||0),0);
      const byCompany=new Map();list.forEach(x=>{const k=(x.company||'غير محدد').trim();byCompany.set(k,(byCompany.get(k)||0)+(Number(x.qty)||0));});
      $('#qi-company-summary').innerHTML='<h3>إجمالي البكر حسب الشركة</h3><table class="data-table"><thead><tr><th>الشركة</th><th>إجمالي عدد البكر</th></tr></thead><tbody>'+(byCompany.size?[...byCompany].sort((a,b)=>a[0].localeCompare(b[0],'ar')).map(([name,n])=>'<tr><td>'+esc(name)+'</td><td>'+fmtNum(n)+'</td></tr>').join(''):'<tr><td colspan="2" class="empty">لا توجد بيانات</td></tr>')+'</tbody></table>';
      $('#qi-stats').innerHTML='<div class="stat-card"><div class="stat-label">عدد البنود</div><div class="stat-value">'+fmtNum(list.length)+'</div></div><div class="stat-card"><div class="stat-label">إجمالي عدد البكر</div><div class="stat-value">'+fmtNum(total)+'</div></div><div class="stat-card"><div class="stat-label">عدد الشركات</div><div class="stat-value">'+fmtNum(byCompany.size)+'</div></div>';
      $('#qi-print-period').textContent=($('#qi-from').value||'بداية السجل')+' — '+($('#qi-to').value||'حتى الآن');
      $('#qi-table').innerHTML='<table class="data-table"><thead><tr><th>التاريخ</th><th>المقاس</th><th>الجرام</th><th>العدد</th><th>الصنف</th><th>المشكلة</th><th>الشركة</th><th>ملاحظات</th><th class="qi-actions">الإجراءات</th></tr></thead><tbody>'+
       (list.length?list.map(x=>'<tr><td>'+esc(x.date||'—')+'</td><td>'+fmtNum(x.size)+'</td><td>'+fmtNum(x.gram)+'</td><td>'+fmtNum(x.qty)+'</td><td>'+esc(x.quality||'—')+'</td><td>'+esc(x.problem||'—')+'</td><td>'+esc(x.company||'—')+'</td><td>'+esc(x.notes||'—')+'</td><td class="qi-actions"><button class="btn btn-ghost btn-sm" data-edit="'+esc(x.id)+'">تعديل</button></td></tr>').join(''):'<tr><td colspan="9" class="empty">لا توجد سجلات مطابقة</td></tr>')+'</tbody><tfoot><tr><th colspan="3">الإجمالي</th><th>'+fmtNum(total)+'</th><th colspan="5"></th></tr></tfoot></table>';
      host.querySelectorAll('[data-edit]').forEach(b=>b.addEventListener('click',()=>form(issues.find(x=>x.id===b.dataset.edit))));
    }
    function form(existing){
      const base=existing||{date:today(),problem:'',notes:''};
      const initial=existing?[existing]:[{size:'',gram:'',qty:'',quality:'',company:''}];
      const node=el('<form><div class="form-grid"><label class="field"><span>التاريخ *</span><input id="qf-date" type="date" value="'+esc(base.date||today())+'" required></label><label class="field"><span>نوع المشكلة *</span><select id="qf-problem"><option value="">اختر المشكلة</option>'+problems.map(p=>'<option '+(p===base.problem?'selected':'')+'>'+p+'</option>').join('')+'</select></label><label class="field field-wide"><span>ملاحظات عامة</span><textarea id="qf-notes" rows="2">'+esc(base.notes||'')+'</textarea></label></div><div class="section-head"><h3>المقاسات والشركات</h3><button type="button" class="btn btn-ghost btn-sm" id="qf-add-row">+ إضافة مقاس / شركة</button></div><p class="muted small">أدخل كل مقاس والشركة الخاصة به في سطر مستقل. لو المقاس الواحد موزع على شركتين، كرر المقاس في سطرين واكتب كمية كل شركة.</p><div id="qf-rows"></div><div class="form-error" id="qf-error"></div><div class="confirm-actions"><button type="button" class="btn btn-primary" id="qf-save">حفظ التقرير</button><button type="button" class="btn btn-ghost" id="qf-cancel">إلغاء</button></div></form>');
      openModal(node,{title:existing?'تعديل بند مشكلة جودة':'تسجيل تقرير مشاكل جودة جديد',wide:true});
      const rows=node.querySelector('#qf-rows');
      function addRow(data){
        const wrap=el('<div class="card qi-entry-row"><div class="form-grid"><label class="field"><span>المقاس *</span><input data-k="size" type="number" min="0" step="any" value="'+esc(data.size??'')+'" placeholder="المقاس"></label><label class="field"><span>الجرام *</span><input data-k="gram" type="number" min="0" step="any" value="'+esc(data.gram??'')+'" placeholder="الجرام"></label><label class="field"><span>العدد *</span><input data-k="qty" type="number" min="1" step="1" value="'+esc(data.qty??'')+'" placeholder="عدد البكر"></label><label class="field"><span>الصنف *</span><input data-k="quality" type="text" value="'+esc(data.quality||'')+'" placeholder="الصنف"></label><label class="field field-wide"><span>الشركة *</span><input data-k="company" type="text" value="'+esc(data.company||'')+'" placeholder="اكتب اسم الشركة"></label></div><button type="button" class="btn btn-ghost btn-sm qi-remove">حذف السطر</button></div>');
        wrap.querySelector('.qi-remove').addEventListener('click',()=>{if(rows.children.length>1)wrap.remove();else toast('يجب الاحتفاظ بسطر واحد على الأقل','info');});
        rows.appendChild(wrap);
      }
      initial.forEach(addRow);
      node.querySelector('#qf-add-row').addEventListener('click',()=>addRow({}));
      node.querySelector('#qf-cancel').addEventListener('click',closeModal);
      node.querySelector('#qf-save').addEventListener('click',async()=>{
      if (!global.PERM.requireWrite()) return;
        const val=s=>node.querySelector(s).value.trim();
        const date=val('#qf-date'),problem=val('#qf-problem'),notes=val('#qf-notes');
        const lines=[...rows.children].map(row=>{const v=k=>row.querySelector('[data-k="'+k+'"]').value.trim();return {size:Number(v('size')),gram:Number(v('gram')),qty:Number(v('qty')),quality:v('quality'),company:v('company'),_size:v('size'),_gram:v('gram'),_qty:v('qty')};});
        const invalid=lines.some(x=>!x._size||!x._gram||!Number.isFinite(x.size)||x.size<0||!Number.isFinite(x.gram)||x.gram<0||!Number.isInteger(x.qty)||x.qty<1||!x.quality||!x.company);
        if(!date||!problem||invalid){node.querySelector('#qf-error').textContent='راجع التاريخ ونوع المشكلة وجميع بيانات المقاسات والشركات. كل سطر يحتاج المقاس والجرام والعدد والصنف والشركة.';return;}
        const now=new Date().toISOString(),batchId=existing?.batchId||id();
        if(existing){
          const record={...existing,date,problem,notes,...lines[0],id:existing.id,batchId,createdAt:existing.createdAt||now,updatedAt:now};
          delete record._size;delete record._gram;delete record._qty;
          await global.DB.put('qualityissues',record);Object.assign(existing,record);
          await global.DB.logAudit({entity:'quality_issue',action:'update',entityId:record.id,before:existing,after:record,details:'تعديل بند من تقرير مشاكل جودة'});
        }else{
          for(const line of lines){
            const record={id:id(),batchId,date,problem,notes,size:line.size,gram:line.gram,qty:line.qty,quality:line.quality,company:line.company,createdAt:now,updatedAt:now};
            await global.DB.put('qualityissues',record);issues.push(record);
          }
          await global.DB.logAudit({entity:'quality_issue',action:'create',entityId:batchId,before:null,after:{batchId,date,problem,notes,lines},details:'تسجيل تقرير مشاكل جودة متعدد المقاسات والشركات'});
        }
        closeModal();toast(existing?'تم تعديل البند':'تم حفظ التقرير بكل بنوده','ok');draw();
      });
    }
    $('#qi-add').addEventListener('click',()=>form(null));
    $('#qi-print').addEventListener('click',()=>global.print());
    ['#qi-from','#qi-to','#qi-search'].forEach(s=>$(s).addEventListener(s==='#qi-search'?'input':'change',draw));
    $('#qi-clear').addEventListener('click',()=>{$('#qi-from').value='';$('#qi-to').value='';$('#qi-search').value='';draw();});
    draw();
  }
  App.registerView('quality-issues',render);
})(window);
