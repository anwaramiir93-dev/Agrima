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
    { key: 'reservations', ar: 'حجوزات البكر اليومية', en: 'Daily reel reservations' },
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
