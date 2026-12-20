/* =========================================================================
   agrima-ui.js — the app's look, in one place
   -------------------------------------------------------------------------
   Adds the shared stylesheet, the inline SVG icon family (no font, no CDN, so
   it works offline), the labelled sync chip and the sign-out control, and
   keeps them applied as the app re-renders.
   ========================================================================= */
(function (global) {
  'use strict';
  var ICONS = {"dashboard": "<rect x=\"3\" y=\"3\" width=\"7\" height=\"9\" rx=\"1.5\"/><rect x=\"14\" y=\"3\" width=\"7\" height=\"5\" rx=\"1.5\"/><rect x=\"14\" y=\"12\" width=\"7\" height=\"9\" rx=\"1.5\"/><rect x=\"3\" y=\"16\" width=\"7\" height=\"5\" rx=\"1.5\"/>", "inventory": "<path d=\"M21 8l-9-5-9 5 9 5 9-5z\"/><path d=\"M3 8v8l9 5 9-5V8\"/><path d=\"M12 13v8\"/>", "issuedocs": "<path d=\"M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z\"/><path d=\"M14 2v6h6\"/><path d=\"M8 13h8M8 17h5\"/>", "reservations": "<rect x=\"3\" y=\"4\" width=\"18\" height=\"17\" rx=\"2\"/><path d=\"M8 2v4M16 2v4M3 10h18\"/><path d=\"M9 15l2 2 4-4\"/>", "outlog": "<path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"/><path d=\"M7 10l5 5 5-5\"/><path d=\"M12 15V3\"/>", "production": "<path d=\"M2 20h20\"/><path d=\"M4 20V9l6 4V9l6 4V6h4v14\"/>", "daily-production": "<rect x=\"4\" y=\"3\" width=\"16\" height=\"18\" rx=\"2\"/><path d=\"M8 8h8M8 12h8M8 16h5\"/>", "daily-production-comparison": "<rect x=\"3\" y=\"4\" width=\"7\" height=\"16\" rx=\"1.5\"/><rect x=\"14\" y=\"4\" width=\"7\" height=\"16\" rx=\"1.5\"/>", "monthly-production": "<path d=\"M4 20V10M10 20V4M16 20v-7M22 20H2\"/>", "monthly-loading": "<rect x=\"3\" y=\"4\" width=\"18\" height=\"17\" rx=\"2\"/><path d=\"M8 2v4M16 2v4M3 10h18\"/><path d=\"M7 14h4M7 17h8\"/>", "reels-add": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/><path d=\"M12 3v4M12 17v4M3 12h4M17 12h4\"/>", "rolls": "<path d=\"M4 7h16M4 12h16M4 17h16\"/><circle cx=\"8\" cy=\"7\" r=\"1.6\"/><circle cx=\"14\" cy=\"12\" r=\"1.6\"/><circle cx=\"9\" cy=\"17\" r=\"1.6\"/>", "quality-issues": "<path d=\"M12 3l9 16H3z\"/><path d=\"M12 9v5\"/><circle cx=\"12\" cy=\"17\" r=\".6\"/>", "customers": "<circle cx=\"9\" cy=\"8\" r=\"3.5\"/><path d=\"M2.5 20a6.5 6.5 0 0 1 13 0\"/><path d=\"M16.5 5.5a3 3 0 0 1 0 5.5\"/><path d=\"M19 13.6a6 6 0 0 1 2.5 4.9\"/>", "products": "<path d=\"M20.6 13.4L12 22l-8.6-8.6a2 2 0 0 1 0-2.8L10 4h7v7l3.6 3.6a2 2 0 0 1 0 2.8z\"/><circle cx=\"15\" cy=\"9\" r=\"1.2\"/>", "reports": "<path d=\"M6 9V3h12v6\"/><rect x=\"3\" y=\"9\" width=\"18\" height=\"8\" rx=\"2\"/><path d=\"M6 14h12v7H6z\"/>", "import": "<path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"/><path d=\"M7 9l5-5 5 5\"/><path d=\"M12 4v10\"/>", "backup": "<ellipse cx=\"12\" cy=\"5\" rx=\"8\" ry=\"2.6\"/><path d=\"M4 5v6c0 1.4 3.6 2.6 8 2.6s8-1.2 8-2.6V5\"/><path d=\"M4 11v6c0 1.4 3.6 2.6 8 2.6s8-1.2 8-2.6v-6\"/>", "audit": "<path d=\"M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z\"/><path d=\"M9 12l2 2 4-4\"/>", "settings": "<circle cx=\"12\" cy=\"12\" r=\"3.2\"/><path d=\"M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h0a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55h0a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v0a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1z\"/>", "users": "<circle cx=\"9\" cy=\"8\" r=\"3.5\"/><path d=\"M2.5 20a6.5 6.5 0 0 1 13 0\"/><path d=\"M17 5v6M14 8h6\"/>"};
  var ICON_CSS = "/* ===== Agrima UI system v2 \u2014 one component language, same identity ===== */\n:root{\n  --ui-r:12px; --ui-r-sm:9px; --ui-r-xs:7px;\n  --ui-h:40px; --ui-h-sm:32px;\n  --ui-gap:12px; --ui-pad:16px;\n  --ui-line:#E1E8E6; --ui-line-2:#D2DCDA;\n  --ui-shadow:0 1px 2px rgba(16,42,40,.05),0 8px 24px rgba(16,42,40,.05);\n  --ui-shadow-sm:0 1px 2px rgba(16,42,40,.06);\n  --ui-focus:0 0 0 3px rgba(8,126,121,.18);\n}\nbody{ -webkit-font-smoothing:antialiased; }\n\n/* ---------- buttons ---------- */\n.btn{\n  min-height:var(--ui-h); padding:0 16px; border-radius:var(--ui-r-sm);\n  border:1px solid transparent; font:inherit; font-size:.875rem; font-weight:700;\n  line-height:1; display:inline-flex; align-items:center; justify-content:center; gap:.45rem;\n  cursor:pointer; transition:background .15s,border-color .15s,box-shadow .15s,transform .06s;\n  white-space:nowrap;\n}\n.btn:focus-visible{ outline:none; box-shadow:var(--ui-focus); }\n.btn:active{ transform:translateY(1px); }\n.btn:disabled,.btn[disabled]{ opacity:.55; cursor:not-allowed; transform:none; }\n.btn-primary{ background:var(--primary); color:#fff; border-color:var(--primary); }\n.btn-primary:hover:not(:disabled){ background:var(--primary-dark); border-color:var(--primary-dark); }\n.btn-ghost{ background:var(--card); color:var(--primary-dark); border-color:var(--ui-line-2); }\n.btn-ghost:hover:not(:disabled){ background:var(--brand-soft); border-color:var(--brand-line); }\n.btn-warn{ background:var(--warning); color:#fff; border-color:var(--warning); }\n.btn-warn:hover:not(:disabled){ filter:brightness(.95); }\n.btn-outline{ background:transparent; color:var(--primary); border-color:var(--primary); }\n.btn-outline:hover:not(:disabled){ background:var(--brand-soft); }\n.btn-xs{ min-height:var(--ui-h-sm); padding:0 10px; font-size:.78rem; border-radius:var(--ui-r-xs); }\n.icon-btn{\n  width:var(--ui-h); height:var(--ui-h); min-height:var(--ui-h); padding:0;\n  border-radius:var(--ui-r-sm); border:1px solid var(--ui-line-2); background:var(--card);\n  color:var(--text-2); display:inline-flex; align-items:center; justify-content:center; cursor:pointer;\n}\n.icon-btn:hover{ background:var(--brand-soft); color:var(--primary-dark); border-color:var(--brand-line); }\n\n/* ---------- cards ---------- */\n.card{\n  background:var(--card); border:1px solid var(--ui-line); border-radius:var(--ui-r);\n  box-shadow:var(--ui-shadow-sm); padding:var(--ui-pad); margin-bottom:var(--ui-gap);\n}\n.card-header{ padding:0 0 10px; margin:0 0 12px; border-bottom:1px solid var(--ui-line); }\n.card-header h3{ font-size:.95rem; font-weight:800; margin:0; }\n.card-body{ padding:0; }\n\n/* ---------- inputs ---------- */\ninput[type=text],input[type=number],input[type=date],input[type=email],\ninput[type=password],input[type=search],select,textarea{\n  min-height:var(--ui-h); padding:0 12px; border:1px solid var(--ui-line-2);\n  border-radius:var(--ui-r-sm); background:var(--card); color:var(--text);\n  font:inherit; font-size:.875rem; transition:border-color .15s,box-shadow .15s;\n}\ntextarea{ padding:10px 12px; min-height:88px; }\ninput:focus,select:focus,textarea:focus{ outline:none; border-color:var(--primary); box-shadow:var(--ui-focus); }\ninput:disabled,select:disabled{ background:var(--bg); color:var(--text-3); }\nlabel{ font-size:.8rem; font-weight:700; color:var(--text-2); }\n\n/* ---------- filters row ---------- */\n.filters{ display:flex; flex-wrap:wrap; gap:10px; align-items:center; }\n.filters > *{ min-height:var(--ui-h); }\n\n/* ---------- tables ---------- */\n.data-table{ width:100%; border-collapse:separate; border-spacing:0; font-size:.85rem; }\n.data-table thead th{\n  background:var(--thead-bg); color:var(--thead-text); font-size:.76rem; font-weight:800;\n  text-align:start; padding:10px 12px; border-bottom:1px solid var(--ui-line); white-space:nowrap;\n}\n.data-table tbody td{ padding:10px 12px; border-bottom:1px solid var(--ui-line); vertical-align:middle; }\n.data-table tbody tr:hover{ background:var(--hover-bg); }\n.data-table tbody tr:last-child td{ border-bottom:0; }\n.table-wrap{ border:1px solid var(--ui-line); border-radius:var(--ui-r); overflow:auto; }\n.empty{ text-align:center; color:var(--text-3); padding:28px 12px; font-size:.86rem; }\n\n/* ---------- dialogs + toasts ---------- */\n.modal{ border-radius:var(--ui-r); box-shadow:var(--ui-shadow); border:1px solid var(--ui-line); }\n.modal-head{ border-bottom:1px solid var(--ui-line); padding-bottom:10px; margin-bottom:12px; }\n.toast{ border-radius:var(--ui-r-sm); box-shadow:var(--ui-shadow); font-size:.85rem; font-weight:700; padding:10px 14px; }\n\n/* ---------- sidebar ---------- */\n.side-nav{ padding:8px 10px; }\n.nav-group-title{\n  font-size:.68rem; font-weight:800; letter-spacing:.3px; color:rgba(255,255,255,.55);\n  margin:14px 6px 6px; text-transform:none;\n}\n.nav-item{\n  min-height:var(--ui-h); border-radius:var(--ui-r-sm); padding:0 10px; gap:10px;\n  color:rgba(255,255,255,.82); font-size:.86rem; font-weight:600;\n}\n.nav-item:hover{ background:rgba(255,255,255,.08); color:#fff; }\n.nav-item.active{ background:rgba(255,255,255,.16); color:#fff; font-weight:800; }\n.nav-ic{ width:22px; height:22px; display:inline-flex; align-items:center; justify-content:center; }\n.nav-ic svg{ width:19px; height:19px; stroke-width:1.8; }\n\n/* ---------- top bar ---------- */\n.topbar{ gap:8px; min-height:56px; padding:8px 12px; }\n.topbar .icon-btn,.topbar .sync-chip,.topbar .topbar-logout{ height:36px; min-height:36px; }\n.topbar-date{\n  font-size:.78rem; font-weight:700; color:var(--text-2); background:var(--bg);\n  border:1px solid var(--ui-line); border-radius:999px; padding:6px 12px;\n}\n\n/* sync chip: one width, one state language */\n.sync-chip{\n  width:auto; min-width:76px; padding:0 10px; gap:6px; border-radius:var(--ui-r-sm);\n  font-size:.76rem; font-weight:800; display:inline-flex; align-items:center; justify-content:center;\n}\n.sync-chip.is-off{ color:var(--text-3); border-color:var(--ui-line); background:var(--bg); }\n.sync-chip.is-syncing{ color:var(--primary); border-color:var(--brand-line); background:var(--brand-soft); }\n.sync-chip.is-ok{ color:var(--success); border-color:var(--success-line); background:var(--success-soft); }\n.sync-chip.is-err{ color:#B3261E; border-color:#F3C9C5; background:#FFF1F0; }\n\n/* sign out: deliberate, labelled, same height as the rest */\n.topbar-logout{\n  height:36px; min-height:36px; padding:0 12px; gap:6px; border-radius:var(--ui-r-sm);\n  border:1px solid var(--ui-line-2); background:var(--card); color:var(--text-2);\n  font:inherit; font-size:.78rem; font-weight:700; display:inline-flex; align-items:center; cursor:pointer;\n}\n.topbar-logout:hover{ color:#B3261E; border-color:#F3C9C5; background:#FFF6F5; }\n.topbar-logout svg{ width:16px; height:16px; stroke-width:1.8; }\n\n/* ---------- phone ---------- */\n@media (max-width:640px){\n  .btn{ min-height:38px; padding:0 13px; font-size:.83rem; }\n  .card{ padding:12px; border-radius:var(--ui-r-sm); }\n  .filters{ gap:8px; }\n  .filters > *{ flex:1 1 46%; }\n  .topbar{ min-height:52px; }\n  .sync-chip{ min-width:36px; padding:0 8px; }\n  .sync-chip .lbl{ display:none; }\n  .topbar-logout .lbl{ display:none; }\n}\n\n/* ===== fixed order everywhere ===== */\n/* top bar, RTL: menu \u00b7 title \u00b7 theme \u00b7 date \u00b7 sync \u00b7 sign-out (leftmost) */\n.topbar{ display:flex; align-items:center; }\n.topbar .nav-burger{ order:0; }\n.topbar .topbar-title{ order:1; flex:1 1 auto; min-width:0; }\n.topbar .theme-toggle{ order:2; }\n.topbar .topbar-date{ order:3; }\n.topbar .sync-chip{ order:4; }\n.topbar .topbar-logout{ order:9; }\n.topbar .topbar-space{ display:none; }\n.topbar .net-chip{ order:3; }\n\n/* page action row: primary first, then secondary, then export/ghost */\n.page-head{ display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; }\n.page-head .head-actions{ display:flex; align-items:center; gap:8px; flex-wrap:wrap; }\n.page-head .head-actions .btn-primary{ order:1; }\n.page-head .head-actions .btn-warn{ order:2; }\n.page-head .head-actions .btn{ order:3; }\n.page-head .head-actions .btn-ghost{ order:4; }\n\n/* filters: search, then selects, then the reset button last */\n.filters{ display:flex; flex-wrap:wrap; gap:10px; align-items:center; }\n.filters input[type=text],.filters input[type=search]{ order:1; }\n.filters select{ order:2; }\n.filters input[type=date]{ order:3; }\n.filters .btn,.filters .btn-ghost{ order:9; }\n\n/* dialogs: confirm on the leading side, cancel on the trailing side, always */\n.modal .head-actions,.modal .modal-actions{ display:flex; align-items:center; gap:8px; justify-content:flex-start; flex-wrap:wrap; }\n.modal .btn-primary,.modal .btn-warn{ order:1; }\n.modal .btn-ghost,.modal .btn-outline{ order:2; }\n\n@media (max-width:640px){\n  .topbar .topbar-date{ display:none; }\n  .page-head .head-actions{ width:100%; }\n}\n\n/* ===== three zones in the bar, one spacing step between content zones ===== */\n:root{ --ui-zone:20px; }\n.topbar{ padding:8px 16px; column-gap:8px; }\n.topbar .topbar-title{ margin-inline-end:var(--ui-zone); }\n.topbar .topbar-logout{\n  margin-inline-start:auto;\n  padding-inline-start:14px;\n  border-inline-start:1px solid var(--ui-line);\n  border-radius:0 var(--ui-r-sm) var(--ui-r-sm) 0;\n  border-top:0; border-bottom:0; border-inline-end:0;\n  background:transparent;\n}\n.topbar .topbar-logout:hover{ background:#FFF6F5; }\n.topbar .sync-chip{ margin-inline-end:4px; }\n\n/* content zones: actions \u2192 filters \u2192 table, one step apart */\n.view > .page-head{ margin-bottom:var(--ui-zone); }\n.view > .filters,.view .card.filters{ margin-bottom:var(--ui-zone); }\n.view > .card{ margin-bottom:var(--ui-zone); }\n.view .card + .card{ margin-top:0; }\n.view .page-head + .card{ margin-top:0; }\n.table-wrap + .card{ margin-top:var(--ui-zone); }\n\n@media (max-width:640px){\n  :root{ --ui-zone:14px; }\n  .topbar{ padding:6px 10px; column-gap:6px; }\n  .topbar .topbar-title{ margin-inline-end:8px; }\n  .topbar .topbar-logout{ padding-inline-start:10px; }\n}\n\n/* ===== login page, aligned with the component language ===== */\n.agrima-login{ background:radial-gradient(circle at 12% 10%,rgba(8,126,121,.30),transparent 42%),linear-gradient(155deg,#073C45 0%,#07545A 55%,#087E79 100%); }\n.agrima-login-card{ border-radius:var(--ui-r); box-shadow:0 24px 60px rgba(3,26,28,.35); padding:28px 26px; gap:10px; }\n.agrima-login-brand{ font-size:1.05rem; letter-spacing:.5px; margin-bottom:2px; }\n.agrima-login-mark{ width:30px; height:30px; }\n.agrima-login-card h1{ font-size:1.2rem; margin:6px 0 0; }\n.agrima-login-sub{ font-size:.83rem; line-height:1.75; color:var(--text-2); margin:0 0 6px; }\n.agrima-login-card label{ font-size:.78rem; font-weight:750; color:var(--text-2); margin-top:4px; }\n.agrima-login-card input{ min-height:46px; border-radius:var(--ui-r-sm); font-size:.9rem; }\n.agrima-login-card input:focus{ box-shadow:var(--ui-focus); }\n.agrima-login-submit{ min-height:46px; border-radius:var(--ui-r-sm); font-size:.92rem; font-weight:800; }\n.agrima-login-error:not(:empty){ border-radius:var(--ui-r-sm); }\n.agrima-login-note{ font-size:.7rem; }\n@media (max-width:480px){\n  .agrima-login-card{ padding:22px 20px; border-radius:var(--ui-r-sm); }\n  .agrima-login-card h1{ font-size:1.1rem; }\n}\n\n/* ===== emoji inside screen strings, drawn by the same family ===== */\n.ui-glyph{\n  display:inline-flex; align-items:center; justify-content:center;\n  width:1em; height:1em; flex:none; vertical-align:-.125em;\n}\n.ui-glyph svg{ width:100%; height:100%; stroke-width:1.8; }\n.btn .ui-glyph,.nav-item .ui-glyph{ width:1.05em; height:1.05em; }\n";

  function injectCSS() {
    if (document.getElementById('agrima-ui-style')) return;
    var st = document.createElement('style');
    st.id = 'agrima-ui-style';
    st.textContent = ICON_CSS;
    document.head.appendChild(st);
  }

  function svg(path) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + path + '</svg>';
  }

  function applyIcons() {
    document.querySelectorAll('.nav-item').forEach(function (n) {
      var r = n.getAttribute('data-route');
      var ic = n.querySelector('.nav-ic');
      if (!ic || !ICONS[r]) return;
      if (ic.getAttribute('data-icon') === r) return;
      ic.innerHTML = svg(ICONS[r]);
      ic.setAttribute('data-icon', r);
    });
  }

  function applyTopbar() {
    var chip = document.getElementById('topbar-sync');
    if (chip && !chip.querySelector('.lbl')) {
      chip.innerHTML = svg('<path d="M18 18H7a4 4 0 0 1 0-8 6 6 0 0 1 11.5 2A3.5 3.5 0 0 1 18 18z"/>') +
        '<span class="lbl">مزامنة</span>';
      if (!chip.classList.contains('is-syncing') && !chip.classList.contains('is-err')) {
        chip.classList.remove('is-off');
        chip.classList.add('is-ok');
      }
    }
    var out = document.getElementById('topbar-logout');
    if (out && !out.querySelector('.lbl')) {
      out.innerHTML = svg('<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M10 17l5-5-5-5"/><path d="M15 12H3"/>') +
        '<span class="lbl">خروج</span>';
    }
  }


  /* ---------- one icon family for the emoji the screens carry ---------- */
  var GLYPH = {
    '\u{1F4E5}': '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 9l5-5 5 5"/><path d="M12 4v10"/>',
    '\u{1F4E4}': '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/>',
    '\u267B': '<path d="M4 12a8 8 0 0 1 13.6-5.7L20 8"/><path d="M20 4v4h-4"/><path d="M20 12a8 8 0 0 1-13.6 5.7L4 16"/><path d="M4 20v-4h4"/>',
    '\u{1F4BE}': '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v6h7V3"/><path d="M8 14h8v7H8z"/>',
    '\u{1F4CA}': '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    '\u{1F9FE}': '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
    '\u26A0': '<path d="M12 3l9 16H3z"/><path d="M12 9v5"/><circle cx="12" cy="17" r=".6"/>',
    '\u{1F5A8}': '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/>',
    '\u{1F5D1}': '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 14h10l1-14"/><path d="M10 11v6M14 11v6"/>',
    '\u270E': '<path d="M4 20h4L20 8l-4-4L4 16z"/><path d="M14 6l4 4"/>',
    '\u{1F441}': '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
    '\u{1F4CB}': '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M9 10h6M9 14h6"/>',
    '\u2696': '<path d="M12 3v18"/><path d="M6 7h12"/><path d="M6 7l-3 6h6z"/><path d="M18 7l-3 6h6z"/>',
    '\u2795': '<path d="M12 5v14M5 12h14"/>',
    '\u25A4': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 10v10"/>',
    '\u25A6': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 10v10M15 10v10"/>',
    '\u2715': '<path d="M6 6l12 12M18 6L6 18"/>',
    '\u2713': '<path d="M20 6L9 17l-5-5"/>',
    '\u{1F69A}': '<path d="M3 16V6h11v10"/><path d="M14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="1.8"/><circle cx="17" cy="18" r="1.8"/>',
    '\u2697': '<path d="M9 3h6"/><path d="M10 3v5l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3"/>',
    '\u2702': '<circle cx="6" cy="6" r="2.2"/><circle cx="6" cy="18" r="2.2"/><path d="M8 7.5L20 18M8 16.5L20 6"/>',
    '\u25A3': '<rect x="3" y="3" width="18" height="18" rx="2"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
    '\u23F3': '<path d="M7 3h10M7 21h10"/><path d="M7 3v3l5 5 5-5V3"/><path d="M7 21v-3l5-5 5 5v3"/>',
    '\u{1F4B0}': '<path d="M9 8h6l3 9a3 3 0 0 1-2.8 4H8.8A3 3 0 0 1 6 17z"/><path d="M10 8V6a2 2 0 0 1 4 0v2"/>',
    '\u2601': '<path d="M18 18H7a4 4 0 0 1 0-8 6 6 0 0 1 11.5 2A3.5 3.5 0 0 1 18 18z"/>',
    '\u25CC': '<circle cx="12" cy="12" r="8" stroke-dasharray="3 3"/>',
    '\u2714': '<path d="M20 6L9 17l-5-5"/>',
    '\u2716': '<path d="M6 6l12 12M18 6L6 18"/>',
    '\u{1F6AB}': '<circle cx="12" cy="12" r="8"/><path d="M6.5 17.5l11-11"/>',
    '\u26D4': '<circle cx="12" cy="12" r="8"/><path d="M5 12h14"/>',
    '\u{1F4C4}': '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path d="M9 12h6M9 16h6"/>',
    '\u{1F5C2}': '<path d="M3 7h6l2 2h10v10H3z"/>',
    '\u{1F504}': '<path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v4h-4"/>',
    '\u{1F6D2}': '<circle cx="9" cy="19" r="1.6"/><circle cx="18" cy="19" r="1.6"/><path d="M3 4h2l2.5 10h11L21 7H6"/>',
    '\u{1F4C5}': '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 11h18"/>',
    '\u{1F4C1}': '<path d="M3 6h6l2 2h10v11H3z"/>',
    '\u{1F50E}': '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
    '\u{1F517}': '<path d="M10 14a4 4 0 0 0 5.7 0l2.6-2.6a4 4 0 0 0-5.7-5.7L11 7.3"/><path d="M14 10a4 4 0 0 0-5.7 0l-2.6 2.6a4 4 0 0 0 5.7 5.7L13 16.7"/>',
    '\u{1F4E6}': '<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>',
    '\u{1F464}': '<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
    '\u{1F3E2}': '<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M9 8h2M13 8h2M9 12h2M13 12h2M10 21v-4h4v4"/>',
    '\u{1F310}': '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z"/>',
    '\u{1F522}': '<path d="M8 4v16M16 4v16M4 9h16M4 15h16"/>',
    '\u{1F4D1}': '<path d="M8 3h8l4 4v14H8z"/><path d="M16 3v4h4"/><path d="M4 7v14h10"/>',
    '\u23F8': '<path d="M9 5v14M15 5v14"/>',
    '\u25B6': '<path d="M7 4l12 8-12 8z"/>',
    '\u2605': '<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9z"/>',
    '\u25C9': '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
    '\u23F1': '<circle cx="12" cy="13" r="7"/><path d="M12 13V9M10 3h4"/>',
    '\u{1F333}': '<path d="M12 21v-5"/><path d="M12 16a5 5 0 0 1-5-5 4 4 0 0 1 1.2-2.8A4 4 0 0 1 12 4a4 4 0 0 1 3.8 4.2A4 4 0 0 1 17 11a5 5 0 0 1-5 5z"/>',
    '\u{1F4D3}': '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 3v18"/><path d="M12 8h4M12 12h4"/>',
    '\u{1F4DA}': '<path d="M4 5h4v15H4z"/><path d="M8 5h4v15H8z"/><path d="M12 6l4-1 3 14-4 1z"/>',
    '\u{1F4C8}': '<path d="M3 17l6-6 4 4 7-7"/><path d="M14 8h6v6"/>',
    '\u{1F3E6}': '<path d="M3 10l9-6 9 6"/><path d="M5 10v8M9 10v8M15 10v8M19 10v8"/><path d="M3 21h18"/>',
    '\u{1F4C2}': '<path d="M3 8h6l2 2h6v2"/><path d="M3 8v11h15l3-9H8"/>',
    '\u2796': '<path d="M5 12h14"/>',
    '\u{1F5D3}': '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 11h18"/><path d="M8 15h3"/>',
    '\u2630': '<path d="M4 7h16M4 12h16M4 17h16"/>',
    '\u2699': '<circle cx="12" cy="12" r="3.2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>'
  };
  /* alternation with the u flag: a surrogate pair in a character class splits into two
     halves and matches a lone surrogate, which is how a glyph turned into the word undefined */
  var GLYPH_RE = new RegExp('(' + Object.keys(GLYPH).join('|') + ')\uFE0F?', 'gu');

  function swapGlyphs(root) {
    if (!root) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var nodes = [], n;
    var SKIP = {OPTION:1,SELECT:1,TEXTAREA:1,SCRIPT:1,STYLE:1,INPUT:1};
    while ((n = walker.nextNode())) {
      var pn = n.parentNode && n.parentNode.nodeName;
      if (SKIP[pn]) continue;
      if (n.parentNode && n.parentNode.classList && n.parentNode.classList.contains('no-glyph')) continue;
      if (n.nodeValue && GLYPH_RE.test(n.nodeValue)) nodes.push(n);
      GLYPH_RE.lastIndex = 0;
    }
    nodes.forEach(function (node) {
      var txt = node.nodeValue;
      var frag = document.createDocumentFragment();
      var last = 0, m;
      GLYPH_RE.lastIndex = 0;
      while ((m = GLYPH_RE.exec(txt))) {
        var ch = m[0].replace('\uFE0F', '');
        if (txt.slice(last, m.index)) frag.appendChild(document.createTextNode(txt.slice(last, m.index)));
        last = m.index + m[0].length;
        if (!GLYPH[ch]) { continue; }
        var span = document.createElement('span');
        span.className = 'ui-glyph';
        span.innerHTML = svg(GLYPH[ch]);
        frag.appendChild(span);
      }
      if (last < txt.length) frag.appendChild(document.createTextNode(txt.slice(last)));
      if (node.parentNode) node.parentNode.replaceChild(frag, node);
    });
  }

  function watchScreens() {
    var view = document.getElementById('view');
    if (!view || view.getAttribute('data-ui-watch') === '1') return;
    view.setAttribute('data-ui-watch', '1');
    var obs = new MutationObserver(function () { swapGlyphs(view); });
    obs.observe(view, { childList: true, subtree: true });
    swapGlyphs(view);
  }

  function apply() { injectCSS(); applyIcons(); applyTopbar(); swapGlyphs(document.body); watchScreens(); }

  document.addEventListener('DOMContentLoaded', apply);
  global.addEventListener('load', apply);
  global.addEventListener('hashchange', function () { setTimeout(apply, 60); });
  global.addEventListener('agrima-perm-change', function () { setTimeout(apply, 60); });
  global.addEventListener('agrima-cloud-status', function (e) {
    var chip = document.getElementById('topbar-sync');
    if (!chip) return;
    var s = e.detail || {};
    chip.classList.toggle('is-syncing', !!s.syncing);
    chip.classList.toggle('is-ok', !s.syncing && !s.error && s.signedIn !== false);
    chip.classList.toggle('is-err', !s.syncing && !!s.error && s.error !== 'offline');
    chip.classList.toggle('is-off', s.signedIn === false);
  });

  global.AGRIMA_UI = { apply: apply, ICONS: ICONS };
})(window);
