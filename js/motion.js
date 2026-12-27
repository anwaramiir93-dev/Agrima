/* =========================================================================
   motion.js — الحركة الهادئة في الواجهة.
   المكتبتان محليتان في vendor/ (بدون CDN): anime.js 3.2.2 للحركة،
   ola 1.2.2 لتوليد الأرقام بين قيمتين. كل حاجة هنا اختيارية: لو أي مكتبة
   مش موجودة أو المستخدم طالب تقليل الحركة، الأرقام والعناصر تظهر زي ما هي.
   ========================================================================= */
(function (global) {
  'use strict';

  const reduced = () => {
    try { return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches); }
    catch (e) { return false; }
  };
   motion.js — الحركة الهادئة في الواجهة.
   المكتبتان محليتان في vendor/ (بدون CDN): anime.js 3.2.2 للحركة،
   ola 1.2.2 لتوليد الأرقام بين قيمتين. كل حاجة هنا اختيارية: لو أي مكتبة
   مش موجودة أو المستخدم طالب تقليل الحركة، الأرقام والعناصر تظهر زي ما هي.
   ========================================================================= */
(function (global) {
  'use strict';

  const reduced = () => {
    try { return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches); }
    catch (e) { return false; }
  };
  const animeFn = () => (typeof global.anime === 'function' ? global.anime : null);
  const olaFn = () => (typeof global.Ola === 'function' ? global.Ola : null);
  const fmt = (v, d) => (global.UI && global.UI.fmtNum ? global.UI.fmtNum(v, d) : String(v));

  /* عدّاد: الرقم بيطلع من صفر (أو من قيمته الحالية) للقيمة النهائية.
     نفس دالة التنسيق المستخدمة في الشاشة، فالنتيجة النهائية مطابقة بالحرف. */
  function count(el, to, opts) {
    if (!el) return;
    const o = opts || {};
    const decimals = Number(o.decimals) || 0;
    const target = Number(to);
    if (!isFinite(target)) return;
    const dur = Number(o.duration) || 620;
    const O = olaFn();
    if (!O || reduced() || dur <= 0) { el.textContent = fmt(target, decimals); return; }
    const from = o.from == null ? 0 : Number(o.from);
    if (!isFinite(from) || from === target) { el.textContent = fmt(target, decimals); return; }
    const state = O(from, dur);
    state.value = target;
    const t0 = (global.performance && performance.now) ? performance.now() : Date.now();
    const now = () => ((global.performance && performance.now) ? performance.now() : Date.now());
    const step = () => {
      if (now() - t0 >= dur) { el.textContent = fmt(target, decimals); return; }
      el.textContent = fmt(state.value, decimals);
      global.requestAnimationFrame(step);
    };
    el.textContent = fmt(from, decimals);
    global.requestAnimationFrame(step);
  }

  /* أي عنصر عليه data-count="1234" بيتعدّ لـ1234.
     data-decimals للكسور، وdata-count-done بيمنع إعادة العدّ لنفس القيمة. */
  function countAll(scope) {
    const root = scope || document;
    const nodes = root.querySelectorAll ? root.querySelectorAll('[data-count]') : [];
    Array.prototype.forEach.call(nodes, (el) => {
      const to = el.getAttribute('data-count');
      if (to == null || to === '') return;
      if (el.getAttribute('data-count-done') === to) return;
      el.setAttribute('data-count-done', to);
      count(el, Number(to), { decimals: Number(el.getAttribute('data-decimals') || 0) });
    });
  }

  /* ظهور هادئ لعناصر الشاشة: شفافية + إزاحة ١٠px لتحت، بتتابع قصير.
     transform/opacity فقط، ومحدود بأول ١٢ عنصر حتى تفضل خفيفة على الموبايل. */
  function reveal(scope) {
    const A = animeFn();
    if (!A || reduced()) return;
    const root = scope || document;
    const sel = '.view > .page-head, .view > .dash-hero, .view > .card, '
      + '.view > .stats-grid > .stat-card, .view > .grid-2, .view > .dash-grid';
    const targets = Array.prototype.slice.call(root.querySelectorAll(sel)).slice(0, 12);
    if (!targets.length) return;
    A.remove(targets);
    A({
      targets: targets,
      opacity: [0, 1],
      translateY: [8, 0],
      duration: 220,
      delay: A.stagger(40),
      easing: 'cubicBezier(0.23, 1, 0.32, 1)',
      complete: () => { targets.forEach((el) => { el.style.opacity = ''; el.style.transform = ''; }); }
    });
  }

  /* كارت الحساب في الشريط العلوي */
  function pop(el) {
    const A = animeFn();
    if (!el || !A || reduced()) return;
    A.remove(el);
    A({
      targets: el,
      opacity: [0, 1],
      scale: [0.96, 1],
      translateY: [-4, 0],
      duration: 160,
      easing: 'cubicBezier(0.23, 1, 0.32, 1)',
      complete: () => { el.style.opacity = ''; el.style.transform = ''; }
    });
  }

  global.MOTION = {
    count: count,
    countAll: countAll,
    reveal: reveal,
    pop: pop,
    reduced: reduced,
    libs: () => ({ anime: !!animeFn(), ola: !!olaFn() })
  };
})(window);
