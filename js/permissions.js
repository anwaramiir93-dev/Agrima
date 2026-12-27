/* =========================================================================
   permissions.js — Agrima access policy (account aware)
   -------------------------------------------------------------------------
   The same API the screens already call (isAdmin, can, routeAllowed,
   navVisible, state). What changes is where the answer comes from: the
   signed-in person's account in the cloud database, which carries the list
   of screens they may open.

   Nobody is signed in until cloud.js says so. Before that, every route is
   refused, so nothing behind the login page can be opened.
   ========================================================================= */
(function (global) {
  'use strict';

  /* every screen in the app, in the order the admin ticks them */
  const ROUTES = [
    { key: 'dashboard', ar: 'لوحة التحكم', en: 'Dashboard' },
    { key: 'inventory', ar: 'الرصيد الحالي', en: 'Current balance' },
    { key: 'issuedocs', ar: 'أذون الصرف', en: 'Issue permits' },
    { key: 'reservations', ar: 'متابعة البكر اليومية', en: 'Daily reel reservations' },
    { key: 'outlog', ar: 'سجل حركات الصرف', en: 'Out log' },
    { key: 'production', ar: 'سجل الإنتاج', en: 'Production log' },
    { key: 'daily-production', ar: 'التقرير اليومي', en: 'Daily report' },
    { key: 'daily-production-comparison', ar: 'مقارنة الإنتاج والصرف', en: 'Production vs issue comparison' },
    { key: 'monthly-production', ar: 'التقرير الشهري', en: 'Monthly report' },
    { key: 'monthly-loading', ar: 'خطة تحميل الشهر', en: 'Monthly loading plan' },
    { key: 'reels-add', ar: 'تسجيل البكر', en: 'Record reels' },
    { key: 'rolls', ar: 'إدارة الرولات والبكر', en: 'Rolls & reels' },
    { key: 'quality-issues', ar: 'مشاكل جودة البكر', en: 'Reel quality issues' },
    { key: 'customers', ar: 'العملاء', en: 'Customers' },
    { key: 'products', ar: 'إدارة الأصناف', en: 'Products' },
    { key: 'reports', ar: 'التقارير', en: 'Reports' },
    { key: 'import', ar: 'الاستيراد والتصدير', en: 'Import & export' },
    { key: 'backup', ar: 'النسخ الاحتياطي', en: 'Backup' },
    { key: 'audit', ar: 'سجل العمليات', en: 'Activity log' },
    { key: 'settings', ar: 'الإعدادات', en: 'Settings' },
    { key: 'users', ar: 'إدارة المستخدمين', en: 'Users', adminOnly: true }
  ];
  const ROUTE_KEYS = ROUTES.map((r) => r.key);

  const state = {
    signedIn: false,
    role: null,          /* 'admin' | 'user' | null */
    username: null,
    fullName: null,
    userId: null,
    permissions: [],     /* screen keys this account may open */
    active: false
  };

  const PERM = {
    state,
    ROUTES,
    ROUTE_KEYS,
    ROLES: { ADMIN: 'admin', USER: 'user', NONE: null },

    isAdmin: () => state.signedIn && state.role === 'admin',
    isWarehouse: () => false,
    isLocal: () => false,
    signedIn: () => state.signedIn,
    role: () => state.role,
    roleLabel: () => (state.role === 'admin' ? 'مدير النظام' : (state.signedIn ? 'مستخدم' : 'غير مسجّل')),

    /* action-level checks: the screens that ask keep working. Screen access
       is what is granted per user; a screen you cannot open is a screen
       whose actions you cannot reach. */
    can: () => !!state.signedIn,

    /* -------------------------------------------------------------------
       READ-ONLY ACCOUNT («viewer»)
       The account's permission list carries the marker "viewer" (the Users
       screen saves it when the account is set to view mode). A viewer may
       open every screen its permissions allow and may not write anything:
       no add, edit, delete, import, restore or reset.

       The same rule exists in the database (sql/04_write_guard.sql). That
       file is NOT installed on the live project yet, so the client is where
       it is enforced today; this mirrors it exactly rather than inventing a
       second rule. An admin is never blocked, so he cannot lock himself out.
       ------------------------------------------------------------------- */
    isViewer: () => !!state.signedIn && state.role !== 'admin'
      && Array.isArray(state.permissions) && state.permissions.indexOf('viewer') !== -1,
    canWrite: () => !!state.signedIn && !PERM.isViewer(),
    readOnlyText: () => ((global.UI && global.UI.getLang && global.UI.getLang() === 'en')
      ? 'This account is view only — it cannot add, edit, delete, import or restore. Ask the system admin to remove view-only from your account if you need to record.'
      : 'حسابك للعرض فقط — ماعندكش صلاحية تسجيل أو تعديل أو حذف أو استيراد أو استعادة. لو محتاج تسجّل، كلّم مدير النظام يشيل «عرض فقط» من حسابك.'),
    /* one message per few seconds: a blocked write can be reported from the
       screen and from the database layer in the same click */
    notifyReadOnly: () => {
      const now = Date.now();
      if (PERM._readOnlyAt && now - PERM._readOnlyAt < 4000) return;
      PERM._readOnlyAt = now;
      const msg = PERM.readOnlyText();
      try {
        if (global.UI && typeof global.UI.toast === 'function') global.UI.toast(msg, 'warn');
        else console.warn('[permissions]', msg);
      } catch (e) { console.warn('[permissions]', msg); }
    },
    /* call at the top of a write handler: true = go ahead */
    requireWrite: () => {
      if (PERM.canWrite()) return true;
      PERM.notifyReadOnly();
      return false;
    },

    routeAllowed: (route) => {
      if (!state.signedIn) return false;
      if (state.role === 'admin') return true;
      if (route === 'users') return false;
      if (route === 'dashboard') return true;
      return state.permissions.indexOf(route) !== -1;
    },

    navVisible: (route) => PERM.routeAllowed(route),

    inKeeperWindow: () => true,

    /* called by cloud.js after sign-in, at boot with a stored session, and
       on sign-out (with null) */
    setProfile: (profile) => {
      if (!profile) {
        state.signedIn = false; state.role = null; state.username = null;
        state.fullName = null; state.userId = null; state.permissions = []; state.active = false;
      } else {
        state.signedIn = true;
        state.role = profile.role || 'user';
        state.username = profile.username || null;
        state.fullName = profile.fullName || profile.full_name || profile.username || '';
        state.userId = profile.userId || null;
        state.permissions = Array.isArray(profile.permissions) ? profile.permissions.slice() : [];
        state.active = profile.active !== false;
      }
      try {
        global.dispatchEvent(new CustomEvent('agrima-perm-change', { detail: { role: state.role } }));
      } catch (e) { /* ignore */ }
    }
  };

  global.PERM = PERM;

  /* Compatibility shim for legacy screens: it never creates a network client.
     The real client lives in cloud.js. */
  global.SB = { client: () => null, humanError: (e) => (e && e.message) || String(e || '') };

  if (typeof module !== 'undefined' && module.exports) module.exports = PERM;
})(typeof window !== 'undefined' ? window : globalThis);
