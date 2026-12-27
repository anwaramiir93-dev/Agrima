/* agrima-cloud.js — accounts, login gate, admin user management and cloud
   sync for Agrima, in one file. */
window.AGRIMA_CLOUD = { url: 'https://olkdexoeldqcjmonptgi.supabase.co', key: 'sb_publishable_sYsthlmDw_qm8ZGn0hd9uw_iTvrW3rC', pollMs: 45000 };

/* =========================================================================
   cloud.js — Agrima accounts and cloud layer v1
   -------------------------------------------------------------------------
   Two jobs, one file, because they are the same session:

   1. ACCOUNTS. The app opens on a login page and nothing behind it renders
      until someone signs in. Sign-in is a username and a password; the
      database stores accounts made by the admin, never a public sign-up.
      The admin manages accounts from the app (see user-management.js).

   2. SYNC. Once signed in, the local IndexedDB database (the one every
      screen already reads and writes) is kept in step with the shared
      Postgres database:
        - the local database stays the source of truth for the UI, so the app
          keeps working with no internet;
        - every local write drops a row into an "outbox" store in the same
          IndexedDB transaction (that part lives in database.js);
        - push() drains the outbox to Supabase;
        - pull() asks Supabase for rows changed since the last cursor and
          applies them locally, skipping records with a pending local change;
        - the loop runs on a timer, on reconnect, on tab focus, and shortly
          after a local write.
      What each account may pull and push comes from the database
      (agrima_my_access), so the sync loop obeys the same permissions as RLS.

   Supabase Auth wants an email address. Each account gets one built from its
   username (<username>@agrima.local); it is never shown, never mailed, and
   the person only ever types a username and a password.
   ========================================================================= */
(function (global) {
  'use strict';

  const CFG = (global.AGRIMA_CLOUD && global.AGRIMA_CLOUD.url && global.AGRIMA_CLOUD.key)
    ? global.AGRIMA_CLOUD : null;

  const LS_SESSION = 'agrima.cloud.session';
  const LS_PROFILE = 'agrima.cloud.profile';
  const CURSOR_KEY = (store) => 'syncCursor:' + store;
  const EMAIL_DOMAIN = '@agrima.local';

  const POLL_MS = (CFG && Number(CFG.pollMs)) || 45000;
  const PUSH_BATCH = 120;
  const PULL_LIMIT = 1000;
  const PAGER_VERSION = '2';
  const WRITE_DEBOUNCE_MS = 4000;

  const STORES = [
    'products', 'transactions', 'rolls', 'reels', 'permits', 'customers',
    'suppliers', 'purchases', 'receives', 'supreturns', 'qualityissues',
    'audit', 'settings'
  ];

  const LOCAL_SETTING_KEYS = new Set(['session', 'cloudConfig', 'lastImport', 'syncErrorLog']);
  const isLocalSetting = (key) => LOCAL_SETTING_KEYS.has(key) || String(key).indexOf('syncCursor:') === 0;

  const state = {
    configured: !!CFG,
    signedIn: false,
    username: null,
    fullName: null,
    role: null,
    syncing: false,
    mismatch: null,
    lastCountCheck: 0,
    lastSync: null,
    pending: 0,
    error: null,
    read: [],
    write: []
  };

  let session = null;
  let timer = null;
  let writeTimer = null;
  let syncInFlight = null;
  const ERROR_LOG_MAX = 30;
  let errorLog = [];
  function pushError(message) {
    if (!message || message === 'offline') return;
    errorLog.unshift({ at: new Date().toISOString(), message: String(message).slice(0, 300) });
    if (errorLog.length > ERROR_LOG_MAX) errorLog.length = ERROR_LOG_MAX;
    try { global.DB.setSetting('syncErrorLog', errorLog); } catch (e) { /* sync must not stop for a log write */ }
  }

  /* ---------------------------------------------------------------- state */
  function emit() {
    try {
      global.dispatchEvent(new CustomEvent('agrima-cloud-status', { detail: status() }));
    } catch (e) { /* older browsers: ignore */ }
  }
  function status() {
    return Object.assign({}, state, { pending: state.pending });
  }

  function saveSession(next) {
    session = next;
    try {
      if (next) global.localStorage.setItem(LS_SESSION, JSON.stringify(next));
      else global.localStorage.removeItem(LS_SESSION);
    } catch (e) { /* private mode: session lives for this tab only */ }
  }
  function saveProfile(profile) {
    try {
      if (profile) global.localStorage.setItem(LS_PROFILE, JSON.stringify(profile));
      else global.localStorage.removeItem(LS_PROFILE);
    } catch (e) { /* ignore */ }
  }
  function cachedProfile() {
    try { return JSON.parse(global.localStorage.getItem(LS_PROFILE) || 'null'); } catch (e) { return null; }
  }

  function applyProfile(profile) {
    state.signedIn = !!profile;
    state.username = profile ? profile.username : null;
    state.fullName = profile ? (profile.fullName || profile.full_name || profile.username) : null;
    state.role = profile ? profile.role : null;
    state.read = profile && Array.isArray(profile.read) ? profile.read.slice() : [];
    state.write = profile && Array.isArray(profile.write) ? profile.write.slice() : [];
    if (global.PERM && global.PERM.setProfile) global.PERM.setProfile(profile);
    emit();
  }

  function loadStored() {
    try { session = JSON.parse(global.localStorage.getItem(LS_SESSION) || 'null'); } catch (e) { session = null; }
    const profile = cachedProfile();
    if (session && profile && profile.active !== false) applyProfile(profile);
    else if (session || profile) { saveSession(null); saveProfile(null); }
  }

  /* ----------------------------------------------------------------- http */
  async function authCall(path, body) {
    const res = await fetch(CFG.url + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: CFG.key },
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data.error_description || data.msg || data.message || data.error || ('HTTP ' + res.status);
      const err = new Error(msg);
      err.status = res.status;
      err.code = data.code || data.error_code;
      throw err;
    }
    return data;
  }

  async function rest(path, opts, anon) {
    opts = opts || {};
    /* مهلة صريحة: طلب معلّق لا يُعتبر نجاحًا أبدًا */
    const run = (t) => {
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => ctl.abort(), 25000) : null;
      const pr = fetch(CFG.url + '/rest/v1/' + path, {
        method: opts.method || 'GET',
        headers: Object.assign({
          apikey: CFG.key,
          'Content-Type': 'application/json'
        }, t ? { Authorization: 'Bearer ' + t } : {}, opts.headers || {}),
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: ctl ? ctl.signal : undefined
      });
      return timer ? pr.finally(() => clearTimeout(timer)) : pr;
    };
    let token = anon ? null : await accessToken();
    let res = await run(token);
    if (!anon && res.status === 401) {           /* token expired mid-flight */
      await refreshSession();
      token = await accessToken();
      res = await run(token);
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (!res.ok) {
      const err = new Error((data && (data.message || data.hint || data.details)) || ('HTTP ' + res.status));
      err.status = res.status;
      err.code = data && data.code;
      throw err;
    }
    return data;
  }

  const rpc = (fn, args, anon) => rest('rpc/' + fn, { method: 'POST', body: args || {} }, anon);

  /* ----------------------------------------------------------------- auth */
  async function accessToken() {
    if (!session || !session.access_token) throw new Error('not signed in');
    if (!session.expires_at || session.expires_at - 60000 < Date.now()) await refreshSession();
    return session.access_token;
  }

  async function refreshSession() {
    if (!session || !session.refresh_token) throw new Error('no refresh token');
    const d = await authCall('/auth/v1/token?grant_type=refresh_token', { refresh_token: session.refresh_token });
    saveSession({
      access_token: d.access_token,
      refresh_token: d.refresh_token || session.refresh_token,
      expires_at: Date.now() + (Number(d.expires_in) || 3600) * 1000,
      user_id: (d.user && d.user.id) || session.user_id,
      email: (d.user && d.user.email) || session.email
    });
    return session;
  }

  function usernameToEmail(username) {
    return String(username || '').trim().toLowerCase().replace(/\s+/g, '') + EMAIL_DOMAIN;
  }

  /* the account row + the tables it may read and write */
  async function loadProfile() {
    if (!session || !session.user_id) throw new Error('no user');
    const rows = await rest('agrima_profiles?select=username,full_name,role,active,permissions&user_id=eq.' + encodeURIComponent(session.user_id));
    const row = rows && rows[0];
    if (!row) { const e = new Error('no profile for this login'); e.code = 'NO_PROFILE'; throw e; }
    if (row.active === false) { const e = new Error('account is not active'); e.code = 'NOT_ACTIVE'; throw e; }
    let access = { read: [], write: [] };
    try { access = (await rpc('agrima_my_access')) || access; } catch (e) { /* keep empty: sync stays off */ }
    const profile = {
      username: row.username || String(session.email || '').replace(EMAIL_DOMAIN, ''),
      fullName: row.full_name || '',
      role: row.role || 'user',
      active: true,
      permissions: Array.isArray(row.permissions) ? row.permissions : [],
      read: access.read || [],
      write: access.write || [],
      userId: session.user_id
    };
    saveProfile(profile);
    applyProfile(profile);
    return profile;
  }

  async function signIn(username, password) {
    const email = usernameToEmail(username);
    const d = await authCall('/auth/v1/token?grant_type=password', { email: email, password: password });
    saveSession({
      access_token: d.access_token,
      refresh_token: d.refresh_token,
      expires_at: Date.now() + (Number(d.expires_in) || 3600) * 1000,
      user_id: d.user && d.user.id,
      email: (d.user && d.user.email) || email
    });
    await loadProfile();
    await ensureAccountStore();
    return true;
  }

  function signOut() {
    saveSession(null);
    saveProfile(null);
    applyProfile(null);
    if (timer) { clearInterval(timer); timer = null; }
  }

  /* re-check with the database that this session is still wanted */
  async function validateSession() {
    if (!session) return false;
    try {
      await loadProfile();
      return true;
    } catch (err) {
      if (err && (err.code === 'NOT_ACTIVE' || err.code === 'NO_PROFILE' || err.status === 401)) {
        signOut();
        return false;
      }
      return true;   /* offline: keep working on the cached session */
    }
  }

  /* ------------------------------------------------------------- accounts */
  async function adminExists() {
    if (!CFG) return true;
    try { return !!(await rpc('agrima_admin_exists', {}, true)); } catch (e) { return true; }
  }

  /* the one-time creation of the very first account; the database refuses a
     second one no matter who calls it */
  async function bootstrapAdmin(username, password, fullName) {
    await rpc('agrima_bootstrap_admin', {
      p_username: username, p_password: password, p_full_name: fullName || ''
    }, true);
    return true;
  }

  const admin = {
    list: () => rpc('agrima_admin_list_users'),
    create: (username, password, fullName, permissions) => rpc('agrima_admin_create_user', {
      p_username: username, p_password: password, p_full_name: fullName || '',
      p_permissions: permissions || []
    }),
    update: (userId, opts) => {
      const o = opts || {};
      return rpc('agrima_admin_update_user', {
        p_user_id: userId,
        p_password: o.password === undefined ? null : o.password,
        p_full_name: o.fullName === undefined ? null : o.fullName,
        p_active: o.active === undefined ? null : o.active,
        p_permissions: o.permissions === undefined ? null : o.permissions
      });
    },
    remove: (userId) => rpc('agrima_admin_delete_user', { p_user_id: userId }),
    setPassword: (userId, password) => rpc('agrima_admin_set_password', { p_user_id: userId, p_password: password })
  };

  /* ------------------------------------------------------------- mapping */
  const int = (v) => {
    const n = parseInt(String(v == null ? '' : v).trim(), 10);
    return Number.isFinite(n) ? n : null;
  };
  const dateOnly = (v) => {
    const s = String(v == null ? '' : v).trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
  };
  const norm = (v) => String(v == null ? '' : v).trim().toLowerCase() || null;

  const TYPED = {
    products: (r) => ({ combo: r.combo || null }),
    transactions: (r) => ({ doc_date: dateOnly(r.date), permit_no: int(r.permitNo), fingerprint: r.fingerprint || null }),
    rolls: (r) => ({ roll_no: int(r.rollNo) }),
    reels: (r) => ({ roll_no: int(r.rollNo), reel_no: int(r.reelNo) }),
    permits: (r) => ({ permit_no: int(r.permitNo), cls: r.cls || null, status: r.status || null, doc_date: dateOnly(r.date) }),
    customers: (r) => ({ name_key: norm(r.name) }),
    suppliers: (r) => ({ code: r.code || null, name_key: norm(r.nameKey || r.name) }),
    purchases: (r) => ({ seq: int(r.seq) }),
    supreturns: (r) => ({ seq: int(r.seq) }),
    settings: (r) => ({})
  };

  const tableFor = (store) => 'agrima_' + store;

  /* مطابقة العدد لكل جدول: الجهاز يقول الحقيقة لو نسخته ناقصة.
     تُشغَّل عند استقرار المزامنة فقط، ومرة كل خمس دقائق كحد أقصى. */
  const COUNT_CHECK_MS = 5 * 60 * 1000;
  async function checkCounts() {
    const bad = {};
    for (const store of STORES) {
      if (!canRead(store)) continue;
      if (store === 'settings') continue;
      try {
        const res = await fetch(CFG.url + '/rest/v1/' + tableFor(store) + '?select=sid&deleted=is.false&limit=1', {
          headers: {
            apikey: CFG.key,
            Authorization: 'Bearer ' + (await accessToken()),
            Prefer: 'count=exact',
            Range: '0-0'
          }
        });
        const range = res.headers.get('content-range') || '';
        const server = Number(String(range).split('/')[1]);
        if (!Number.isFinite(server)) continue;
        const local = await global.DB.count(store);
        if (local !== server) bad[store] = { local: local, server: server };
      } catch (e) { /* a failed count is not a mismatch */ }
    }
    return bad;
  }

  async function remapOut(store, record) {
    const out = Object.assign({}, record);
    if ((store === 'purchases' || store === 'supreturns') && record.supplierId != null) {
      try {
        const sup = await global.DB.get('suppliers', record.supplierId);
        if (sup && sup.sid) out.__supplier_sid = sup.sid;
      } catch (e) { /* keep going without the reference */ }
    }
    return out;
  }

  async function remapIn(store, row) {
    const rec = Object.assign({}, row.payload || {});
    rec.sid = row.sid;
    rec.updatedAt = row.updated_at;
    if ((store === 'purchases' || store === 'supreturns') && row.supplier_sid) {
      try {
        const local = await global.DB.getBySid('suppliers', row.supplier_sid);
        if (local) rec.supplierId = local.id;
      } catch (e) { /* leave whatever came in the payload */ }
    }
    return rec;
  }

  function buildRow(store, record, entry) {
    const typed = (TYPED[store] || (() => ({})))(record || {});
    if (store === 'audit') {
      return { sid: entry.sid, payload: record || {}, at: entry.at || (record && record.at) || new Date().toISOString() };
    }
    if (store === 'settings') {
      return {
        key: record && record.key != null ? String(record.key) : entry.sid,
        value: record ? record.value : null,
        updated_at: entry.at || new Date().toISOString()
      };
    }
    const row = Object.assign({
      sid: entry.sid,
      payload: record || {},
      updated_at: entry.at || new Date().toISOString(),
      deleted: false
    }, typed);
    if (store === 'purchases' || store === 'supreturns') {
      row.supplier_sid = (record && record.__supplier_sid) || null;
    }
    return row;
  }

  /* ------------------------------------------------------------- pushing */
  const canWrite = (store) => state.write.indexOf(store) !== -1;

  /* Rows per request. One request per row was the old behaviour and it made a
     200-row import take minutes; a thousand rows would have taken hours. */
  const PUSH_CHUNK = 100;

  async function push() {
    if (!global.DB || !global.DB.outboxList) return 0;
    const entries = ((await global.DB.outboxList(1000)) || []).slice(0, 1000);
    if (!entries.length) return 0;

    const done = [];
    let sent = 0;
    const upserts = new Map();   /* table -> { store, rows: [{ id, row }] } */
    const deletes = new Map();   /* store -> [{ id, sid }] */
    const localDeletes = [];     /* settings deletes, one key at a time */

    for (const entry of entries) {
      if (entry.store === 'settings') {
        const settingKey = (entry.payload && entry.payload.key != null) ? String(entry.payload.key) : String(entry.sid);
        if (isLocalSetting(settingKey)) { done.push(entry.id); continue; }
      }
      if (!canWrite(entry.store)) { done.push(entry.id); continue; }

      if (entry.op === 'delete') {
        if (entry.store === 'settings') { localDeletes.push(entry); continue; }
        const list = deletes.get(entry.store) || [];
        list.push({ id: entry.id, sid: entry.sid, at: entry.at });
        deletes.set(entry.store, list);
        continue;
      }

      let record = entry.payload || null;
      if (!record && global.DB.getBySid) record = await global.DB.getBySid(entry.store, entry.sid);
      if (!record) { done.push(entry.id); continue; }
      record = await remapOut(entry.store, record);
      const table = tableFor(entry.store);
      const bucket = upserts.get(table) || { store: entry.store, rows: [] };
      bucket.rows.push({ id: entry.id, row: buildRow(entry.store, record, entry) });
      upserts.set(table, bucket);
    }

    /* upserts: one request per 100 rows, per table */
    for (const [table, bucket] of upserts) {
      const conflict = bucket.store === 'settings' ? 'key' : 'sid';
      for (let i = 0; i < bucket.rows.length; i += PUSH_CHUNK) {
        const chunk = bucket.rows.slice(i, i + PUSH_CHUNK);
        try {
          const sel = bucket.store === 'settings' ? 'key' : 'sid';
          const written = await rest(table + '?on_conflict=' + conflict + '&select=' + sel, {
            method: 'POST',
            body: chunk.map((c) => c.row),
            headers: { Prefer: 'resolution=merge-duplicates,return=representation' }
          });
          const landed = Array.isArray(written) ? written.length : 0;
          if (landed < chunk.length) {
            /* الخادم لم يؤكد كل الصفوف: تبقى في الانتظار ولا تُمسح */
            state.error = 'SHORT_WRITE ' + landed + '/' + chunk.length + ' ' + table;
            break;
          }
          chunk.forEach((c) => done.push(c.id));
          sent += chunk.length;
        } catch (err) {
          state.error = err.message || String(err);
          if (err.code === '23505') state.error = 'DUPLICATE_NUMBER';
          break;                       /* keep the rest queued for the next pass */
        }
      }
    }

    /* deletes: one request per 100 rows */
    for (const [store, list] of deletes) {
      const table = tableFor(store);
      for (let i = 0; i < list.length; i += PUSH_CHUNK) {
        const chunk = list.slice(i, i + PUSH_CHUNK);
        const ids = chunk.map((c) => '"' + String(c.sid) + '"').join(',');
        try {
          if (store === 'audit') {
            await rest(table + '?sid=in.(' + ids + ')', { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
          } else {
            await rest(table + '?sid=in.(' + ids + ')', {
              method: 'PATCH',
              body: { deleted: true, updated_at: new Date().toISOString() },
              headers: { Prefer: 'return=minimal' }
            });
          }
          chunk.forEach((c) => done.push(c.id));
          sent += chunk.length;
        } catch (err) {
          state.error = err.message || String(err);
          break;
        }
      }
    }

    /* settings deletes stay one key at a time: keys are arbitrary text */
    for (const entry of localDeletes) {
      try {
        await rest(tableFor('settings') + '?key=eq.' + encodeURIComponent(entry.sid), { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
        done.push(entry.id);
        sent++;
      } catch (err) {
        state.error = err.message || String(err);
        break;
      }
    }

    if (done.length) await global.DB.outboxRemove(done);
    return sent;
  }

  /* ------------------------------------------------------------- pulling */
  const canRead = (store) => state.read.indexOf(store) !== -1;

  /* مؤشر السحب: (updated_at, sid) معًا. الخادم يختم updated_at بنفس القيمة
     لكل دفعة، فمؤشر على الوقت وحده كان يتخطى صفوفًا عند حدود الصفحة. */
  const EPOCH = '1970-01-01T00:00:00.000Z';
  function parseCursor(raw) {
    const s = String(raw == null ? '' : raw);
    const i = s.indexOf('|');
    if (i < 0) return { ts: s || EPOCH, sid: '' };
    return { ts: s.slice(0, i) || EPOCH, sid: s.slice(i + 1) };
  }
  function cursorFilter(ts, sid, col, orderCol) {
    const T = encodeURIComponent(ts);
    const S = encodeURIComponent(sid);
    if (!sid) return orderCol + '=gt.' + T;
    return 'or=(' + orderCol + '.gt.' + T + ',and(' + orderCol + '.eq.' + T + ',' + col + '.gt.' + S + '))';
  }

  /* عدّ صفوف جدول على الخادم بلا سحب صفوف: HEAD + count=exact + Range 0-0.
     الجدول الذي يفشل أو يتجاوز عشرين ثانية يُسجَّل ويُستثنى من السؤال دقيقة. */
  /* عدّ سريع ودقيق عبر دالة الخادم agrima_counts (sql/05_counts.sql).
     الدالة SECURITY DEFINER تتجاوز RLS للعدّ فقط، فترجع الأعداد الأربعة في نداء
     واحد بدل أربع عمليات عدّ تمرّ على السياسة لكل صف. إن لم تكن الدالة منصّبة
     بعد يرجع 404، فنعود إلى العدّ المباشر أدناه. */
  const rpcCounts = { ok: null, at: 0, vals: null };
  async function countViaRpc() {
    if (rpcCounts.ok === false) return null;
    if (rpcCounts.ok === true && Date.now() - rpcCounts.at < 30000 && rpcCounts.vals) return rpcCounts.vals;
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 12000) : null;
    try {
      const res = await fetch(CFG.url + '/rest/v1/rpc/agrima_counts', {
        method: 'POST',
        headers: {
          apikey: CFG.key,
          Authorization: 'Bearer ' + (await accessToken()),
          'Content-Type': 'application/json'
        },
        body: '{}',
        signal: ctl ? ctl.signal : undefined
      });
      if (!res.ok) { rpcCounts.ok = false; return null; }
      const j = await res.json();
      if (!j || typeof j !== 'object') { rpcCounts.ok = false; return null; }
      /* الدالة ترجع null للجدول الذي لا يملك الحساب حقّ قراءته (لا ينطبق)،
         ورقمًا للجدول المسموح. لا نحوّل null إلى صفر: الصفر رقم كاذب. */
      const num = (v) => (v === null || v === undefined ? null : (Number.isFinite(Number(v)) ? Number(v) : null));
      const vals = {
        transactions: num(j.transactions),
        products: num(j.products),
        rolls: num(j.rolls),
        reels: num(j.reels)
      };
      if (!Object.keys(vals).some((k) => vals[k] !== null)) { rpcCounts.ok = false; return null; }
      rpcCounts.ok = true; rpcCounts.at = Date.now(); rpcCounts.vals = vals;
      return vals;
    } catch (e) {
      rpcCounts.ok = false;
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const countRetryAt = {};
  async function countServerRows(store) {
    if (Date.now() < (countRetryAt[store] || 0)) return null;
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 20000) : null;
    try {
      const res = await fetch(CFG.url + '/rest/v1/' + tableFor(store) + '?select=sid&deleted=is.false&limit=1', {
        headers: { apikey: CFG.key, Authorization: 'Bearer ' + (await accessToken()), Prefer: 'count=exact', Range: '0-0' },
        signal: ctl ? ctl.signal : undefined
      });
      const v = Number(String(res.headers.get('content-range') || '').split('/')[1]);
      if (!Number.isFinite(v)) { countRetryAt[store] = Date.now() + 60000; return null; }
      delete countRetryAt[store];
      return v;
    } catch (e) {
      countRetryAt[store] = Date.now() + 60000;
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /* هل نسخة هذا الجدول على الجهاز أقصر من الخادم؟
     المؤشر قد يتقدّم على صفوف لم تُخزَّن (تبديل حساب، انقطاع، قفلة تخزين)،
     فلا يُسحب ما تحته مرة أخرى أبدًا. نسأل الخادم عن العدد الحقيقي ونقارن.
     null تعني «لا أعرف» — وعندها لا نلمس شيئًا. */
  async function storeShortfall(store) {
    try {
      if (store === 'settings' || store === 'audit') return 0;
      const server = await countServerRows(store);
      if (server == null) return 0;
      const device = await global.DB.count(store);
      const gap = Number(server) - Number(device);
      return gap > 0 ? gap : 0;
    } catch (e) {
      return 0;
    }
  }

  /* تقدّم المزامنة الحقيقي: كم صفًّا وصل الخادم فعلًا، وكم ما زال في الانتظار.
     يُستخدم في شريط التقدم داخل قسم البيانات. */
  async function syncProgress() {
    /* الشريط يعني: نسبة ما أستطيع حسابه من الصفوف وقد وصل الخادم.
       لا يُحتسب جدول تعذّر عدّه، ويُذكر باسمه بدل أن يُخفى. */
    const stores = ['transactions', 'products', 'rolls', 'reels'];
    let server = 0, device = 0;
    const counted = [], excluded = [], na = [];
    /* العدّ عبر HEAD مع count=exact لا يسحب صفوفًا، ويُسأل كل جدول على حدة،
       والجدول الذي يفشل لا يُسأل مرة أخرى قبل دقيقة. */
    const viaRpc = await countViaRpc();
    const results = [];
    if (viaRpc) {
      for (const s of stores) results.push(canRead(s) ? viaRpc[s] : null);
    } else {
      /* العدّ واحدًا بعد الآخر: أربعة عدّ متوازية على نفس الجداول تتقاسم مهلة
         البيان فتسقط كلها. المتتالي ينجح للجداول التي تُعدّ داخل المهلة. */
      for (const s of stores) results.push(canRead(s) ? await countServerRows(s) : null);
    }
    for (let i = 0; i < stores.length; i++) {
      const store = stores[i], n = results[i];
      /* جدول لا يملك هذا الحساب حقّ قراءته: لا ينطبق، وليس عجزًا في العدّ. */
      if (!canRead(store)) { na.push(store); continue; }
      if (n == null) {
        /* الخادم نفسه قال إنّ هذا الجدول غير مسموح لهذا الحساب. */
        if (viaRpc) { na.push(store); continue; }
        excluded.push(store); continue;
      }
      counted.push(store);
      server += n;
      try { device += await global.DB.count(store); } catch (e) { /* ignore */ }
    }
    let queued = 0;
    try { queued = await global.DB.outboxCount(); } catch (e) { queued = 0; }
    return { device, server, queued, counted, excluded, na, syncing: !!state.syncing, lastSync: state.lastSync, error: state.error };
  }

  /* The device store belongs to one account. When a different account signs in
     on this device, the previous account's rows are emptied out (no tombstones,
     no queued deletes — nothing of theirs is ever pushed under the new
     session), the pull cursors are reset, and the next sync pulls this
     account's own rows from the server. Settings stay: they are the device's
     own defaults (language, weight factor, document sequences).
     The very first account on a device adopts whatever is already there. */
  const ACCOUNT_STORES = STORES.filter((s) => s !== 'settings')
    .concat(['tombstones', 'stockview', 'importlog']);

  async function ensureAccountStore() {
    const uid = (session && session.user_id) || '';
    if (!uid || !global.DB || !global.DB.owner) return false;
    const owner = global.DB.owner();
    if (!owner) {
      /* A store with no owner came from before this rule. It is never handed to
         whoever happens to sign in first: if it holds nothing unsynced it is a
         cache, so it is emptied and rebuilt from the server for this account;
         if it holds unsynced writes it belongs to somebody else and nothing is
         touched until that account signs in and drains it. */
      let waiting = 0;
      try { waiting = await global.DB.outboxCount(); } catch (e) { waiting = 0; }
      if (waiting > 0) {
        const err = new Error(T('الجهاز ده فيه بيانات لم تُرفع بعد من حساب تاني. الدخول مش هيمسحها: ادخل بالحساب ده الأول وسيب المزامنة تخلص، وبعدين بدّل.', 'This device holds unsynced data belonging to another account. Signing in here will not touch it: sign in as that account first, let it sync, then switch.'));
        err.code = 'ACCOUNT_SWITCH_BLOCKED';
        throw err;
      }
      await global.DB.hardClearStores(ACCOUNT_STORES);
      for (const st of STORES) { try { await global.DB.setSetting(CURSOR_KEY(st), ''); } catch (e) { /* keep going */ } }
      global.DB.setOwner(uid);
      return true;
    }
    if (owner === uid) return false;
    /* a pending local write from the other account must not be thrown away */
    let waiting = 0;
    try { waiting = await global.DB.outboxCount(); } catch (e) { waiting = 0; }
    if (waiting > 0) {
      const err = new Error(T('على الجهاز ده تغييرات من حساب تاني لم تُرفع بعد. ادخل بالحساب ده الأول وسيب المزامنة تخلص، وبعدين بدّل.', 'This device holds unsynced changes from another account. Sign in as that account and let it finish syncing before switching.'));
      err.code = 'ACCOUNT_SWITCH_BLOCKED';
      throw err;
    }
    await global.DB.hardClearStores(ACCOUNT_STORES);
    for (const st of STORES) { try { await global.DB.setSetting(CURSOR_KEY(st), ''); } catch (e) { /* keep going */ } }
    try { await global.DB.setSetting('syncPagerVersion', PAGER_VERSION); } catch (e) { /* keep going */ }
    global.DB.setOwner(uid);
    return true;
  }

  /* Repaint the open screen after a sync brought new rows. Skipped while the
     person is typing or a dialog is open, so nothing they are filling in is
     thrown away. */
  function repaintOpenScreen() {
    try {
      const a = document.activeElement;
      if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
      if (document.querySelector('.modal, .import-dialog, [role="dialog"], dialog[open]')) return;
      if (global.App && typeof global.App.refresh === 'function') {
        Promise.resolve(global.App.refresh()).catch(() => { /* keep the screen as it is */ });
      }
    } catch (e) { /* never let a repaint break the sync */ }
  }

  async function pullStore(store) {
    const cur = parseCursor(await global.DB.getSetting(CURSOR_KEY(store), EPOCH));
    const cursor = cur.ts;
    const select = store === 'settings'
      ? 'select=key,value,updated_at'
      : store === 'audit'
        ? 'select=sid,payload,at'
        : (store === 'purchases' || store === 'supreturns')
          ? 'select=sid,payload,updated_at,deleted,supplier_sid'
          : 'select=sid,payload,updated_at,deleted';
    const orderCol = store === 'audit' ? 'at' : 'updated_at';
    const keyCol = store === 'settings' ? 'key' : 'sid';
    const rows = await rest(tableFor(store) + '?' + select + '&' + cursorFilter(cursor, cur.sid, keyCol, orderCol) +
      '&order=' + orderCol + '.asc,' + keyCol + '.asc&limit=' + PULL_LIMIT);
    if (!rows || !rows.length) return 0;

    let last = cursor;
    let lastSid = cur.sid;
    const pending = new Set(((await global.DB.outboxList(2000)) || []).map((e) => e.id));
    const incoming = [];
    for (const row of rows) {
      const rowSid = store === 'settings' ? String(row.key) : String(row.sid || '');
      if (row[orderCol]) { last = row[orderCol]; lastSid = rowSid; }
      const sid = rowSid;
      if (store === 'settings' && isLocalSetting(sid)) continue;
      if (pending.has(store + '|' + sid)) continue;
      incoming.push(row);
    }
    if (incoming.length) {
      const items = [];
      for (const row of incoming) {
        if (store === 'settings') {
          items.push({ key: String(row.key), record: { key: String(row.key), value: row.value }, updated_at: row.updated_at });
        } else if (row.deleted) {
          items.push({ sid: row.sid, deleted: true });
        } else {
          items.push({ sid: row.sid, record: await remapIn(store, row) });
        }
      }
      await global.DB.applyRemote(store, items);
    }
    await global.DB.setSetting(CURSOR_KEY(store), last + '|' + lastSid);
    return rows.length;
  }

  /* ---------------------------------------------------------------- sync */
  async function runSync() {
    if (!CFG || !state.signedIn || state.syncing) return state;
    try { await ensureAccountStore(); } catch (e) {
      if (e && e.code === 'ACCOUNT_SWITCH_BLOCKED') { state.error = e.message; emit(); return state; }
    }
    if (!navigator.onLine) { state.error = 'offline'; emit(); return state; }
    state.syncing = true;
    state.error = null;
    emit();
    try {
      /* جهاز سحب بمؤشر قديم قد يكون فقد صفوفًا عند حدود الصفحة:
         نعيد المؤشرات مرة واحدة ليعيد سحب كل شيء بالمؤشر الجديد. */
      try {
        const pv = await global.DB.getSetting('syncPagerVersion', '');
        if (String(pv) !== PAGER_VERSION) {
          for (const s of STORES) await global.DB.setSetting(CURSOR_KEY(s), '');
          await global.DB.setSetting('syncPagerVersion', PAGER_VERSION);
        }
      } catch (e) { /* لا يوقف المزامنة */ }
      let pushed = 0;
      do { pushed = await push(); } while (pushed >= PUSH_BATCH);
      let pulled = 0;
      for (const store of STORES) {
        if (!canRead(store)) continue;
        try {
          /* Drain: keep pulling this table until the cursor stops moving, so a
             fresh device or a newly signed-in account fills in minutes instead
             of one page per cycle. Capped so a stuck cursor cannot spin. */
          for (let page = 0; page < 500; page++) {
            const got = await pullStore(store);
            if (got) pulled += got;
            if (!got || got < PULL_LIMIT) break;
            await new Promise((r) => setTimeout(r, 0));
          }
          /* بعد السحب: إن بقي الجهاز أقصر من الخادم فالمؤشر تقدّم على صفوف
             لم تصل. نُعيد مؤشر هذا الجدول وحده إلى البداية ونسحب من جديد. */
          const gap = await storeShortfall(store);
          if (gap > 0) {
            await global.DB.setSetting(CURSOR_KEY(store), '');
            for (let page = 0; page < 500; page++) {
              const got2 = await pullStore(store);
              if (got2) pulled += got2;
              if (!got2 || got2 < PULL_LIMIT) break;
              await new Promise((r) => setTimeout(r, 0));
            }
          }
        } catch (e) {
          state.error = (store + ': ' + (e.message || e));
          pushError(state.error);
          break;
        }
      }
      /* New rows arrived: repaint the screen he is on so the numbers are never
         stale. Never while he is typing or a dialog is open, or the repaint
         would wipe what he is in the middle of. */
      if (pulled > 0 && !state.error) repaintOpenScreen();
      let stillWaiting = 0;
      try {
        const waiting = (await global.DB.outboxList(1000)) || [];
        stillWaiting = waiting.filter((e) => !(e.store === 'settings' && isLocalSetting(e.payload && e.payload.key != null ? e.payload.key : e.sid))).length;
      } catch (e) { stillWaiting = 0; }
      if (stillWaiting > 0 && !state.error) {
        state.error = 'STUCK ' + stillWaiting + ' rows waiting — ' + T('لم تُرفع بعد', 'not uploaded yet');
      }
      if (!state.error) state.lastSync = new Date().toISOString();
      if (!state.error) {
        const nowMs = Date.now();
        if (!state.lastCountCheck || nowMs - state.lastCountCheck > COUNT_CHECK_MS) {
          state.lastCountCheck = nowMs;
          try { state.mismatch = await checkCounts(); } catch (e) { state.mismatch = null; }
        }
      } else {
        state.mismatch = null;
      }
    } catch (err) {
      state.error = err.message || String(err);
      pushError(state.error);
    } finally {
      state.syncing = false;
      try { state.pending = await global.DB.outboxCount(); } catch (e) { /* ignore */ }
      emit();
    }
    return state;
  }

  function syncNow() {
    if (!syncInFlight) syncInFlight = runSync().finally(() => { syncInFlight = null; });
    return syncInFlight;
  }

  function scheduleAfterWrite() {
    if (!CFG || !state.signedIn) return;
    if (writeTimer) clearTimeout(writeTimer);
    writeTimer = setTimeout(() => { writeTimer = null; syncNow(); }, WRITE_DEBOUNCE_MS);
  }

  function start() {
    if (!CFG || !state.signedIn) return;
    if (!timer) timer = setInterval(syncNow, POLL_MS);
    global.addEventListener('online', syncNow);
    global.addEventListener('focus', syncNow);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
    global.addEventListener('agrima-db-write', scheduleAfterWrite);
    syncNow();
  }

  /* ----------------------------------------------------------- login page */
  const ar = () => !global.UI || !global.UI.getLang || global.UI.getLang() === 'ar';
  const T = (a, e) => (ar() ? a : e);

  function lockApp(on) {
    try {
      if (on) document.documentElement.setAttribute('data-locked', '1');
      else document.documentElement.removeAttribute('data-locked');
    } catch (e) { /* ignore */ }
  }

  function loginPage(opts) {
    const mode = (opts && opts.mode) || 'login';     /* 'login' | 'bootstrap' */
    const isBoot = mode === 'bootstrap';
    const stale = document.getElementById('agrima-login');
    if (stale) stale.remove();
    return new Promise((resolve) => {
      const cached = cachedProfile();
      const wrap = document.createElement('div');
      wrap.id = 'agrima-login';
      wrap.className = 'agrima-login';
      wrap.setAttribute('dir', ar() ? 'rtl' : 'ltr');
      wrap.innerHTML =
        '<form class="agrima-login-card" id="ag-login-form" novalidate>' +
          '<div class="agrima-login-brand"><img src="assets/icons/amirix-mark.svg" alt="" class="agrima-login-mark"><span>AMIRIX</span></div>' +
          '<h1>' + (isBoot ? T('إنشاء حساب المدير', 'Create the admin account') : T('تسجيل الدخول', 'Sign in')) + '</h1>' +
          '<p class="agrima-login-sub">' + (isBoot
            ? T('أول حساب في النظام بيكون مدير النظام، وهو اللي بيضيف باقي المستخدمين وصلاحياتهم.', 'The first account is the system admin; the admin adds every other user and their permissions.')
            : T('ادخل باسم المستخدم وكلمة المرور اللي عملهم لك المدير.', 'Use the username and password the admin created for you.')) + '</p>' +
          '<label for="ag-user">' + T('اسم المستخدم', 'Username') + '</label>' +
          '<input id="ag-user" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="' + T('مثال: admin', 'e.g. admin') + '" value="' + (isBoot ? 'admin' : (cached && cached.username ? String(cached.username).replace(/"/g, '') : '')) + '" required>' +
          '<label for="ag-pass">' + T('كلمة المرور', 'Password') + '</label>' +
          '<input id="ag-pass" type="password" autocomplete="current-password" placeholder="' + T('كلمة المرور', 'Password') + '" required>' +
          (isBoot ? '<label for="ag-name">' + T('الاسم', 'Full name') + '</label><input id="ag-name" type="text" autocomplete="name" placeholder="' + T('اسم صاحب النظام', 'Owner name') + '">' : '') +
          '<div class="agrima-login-error" id="ag-err" role="alert" aria-live="polite"></div>' +
          '<button class="btn btn-primary agrima-login-submit" id="ag-go" type="submit">' + (isBoot ? T('إنشاء الحساب', 'Create account') : T('دخول', 'Sign in')) + '</button>' +
          '<p class="agrima-login-note">' + T('البيانات المحفوظة على الجهاز ده تخص الحساب اللي نزّلها. لو دخل حساب تاني، بياناته بتنزل من السيرفر لوحده.', 'Data saved on this device belongs to the account that pulled it. Another account gets its own copy from the server.') + '</p>' +
        '</form>';
      document.body.appendChild(wrap);
      lockApp(true);
      const form = wrap.querySelector('#ag-login-form');
      const errBox = wrap.querySelector('#ag-err');
      const btn = wrap.querySelector('#ag-go');
      const userInput = wrap.querySelector('#ag-user');
      const passInput = wrap.querySelector('#ag-pass');
      const nameInput = wrap.querySelector('#ag-name');
      try { (isBoot ? passInput : userInput).focus(); } catch (e) { /* ignore */ }

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const username = userInput.value.trim();
        const password = passInput.value;
        errBox.textContent = '';
        if (!username || !password) { errBox.textContent = T('اكتب اسم المستخدم وكلمة المرور.', 'Enter your username and password.'); return; }
        btn.disabled = true;
        const label = btn.textContent;
        btn.textContent = isBoot ? T('جاري الإنشاء…', 'Creating…') : T('جاري الدخول…', 'Signing in…');
        try {
          if (isBoot) await bootstrapAdmin(username, password, nameInput ? nameInput.value.trim() : '');
          await signIn(username, password);
          wrap.remove();
          lockApp(false);
          start();
          resolve(true);
        } catch (err) {
          let msg = (err && (err.message || String(err))) || T('فشل الدخول', 'Sign-in failed');
          const code = err && err.code;
          if (code === 'NOT_ACTIVE') msg = T('الحساب ده موقوف. كلّم مدير النظام.', 'This account is disabled. Ask the admin.');
          else if (code === 'NO_PROFILE') msg = T('مفيش حساب بالاسم ده.', 'No account with that username.');
          else if (code === 'invalid_credentials' || /invalid login credentials/i.test(msg)) msg = T('اسم المستخدم أو كلمة المرور غلط.', 'Wrong username or password.');
          else if (/already exists/i.test(msg)) msg = T('في مدير موجود بالفعل — سجّل الدخول.', 'An admin already exists — sign in instead.');
          else if (/permission denied|42501/i.test(msg)) msg = T('مش مسموح.', 'Not allowed.');
          errBox.textContent = msg;
          btn.disabled = false;
          btn.textContent = label;
        }
      });
    });
  }

  /* resolves true once someone is signed in; the app renders nothing before */
  async function gate() {
    if (!CFG) { lockApp(false); return true; }
    if (state.signedIn) {
      lockApp(false);
      validateSession().then((ok) => { if (ok) start(); else gate(); });
      return true;
    }
    const hasAdmin = await adminExists();
    return loginPage({ mode: hasAdmin ? 'login' : 'bootstrap' });
  }

  /* ---------------------------------------------------------- topbar bits */
  function installTopbar() {
    const chip = document.getElementById('topbar-sync');
    const logoutBtn = document.getElementById('topbar-logout');
    const bar = document.querySelector('.topbar');
    let avatarBtn = document.getElementById('topbar-avatar');
    let pop = document.getElementById('topbar-pop');
    if (bar && !avatarBtn) {
      avatarBtn = document.createElement('button');
      avatarBtn.id = 'topbar-avatar';
      avatarBtn.type = 'button';
      avatarBtn.className = 'topbar-avatar';
      avatarBtn.hidden = true;
      avatarBtn.setAttribute('aria-haspopup', 'true');
      avatarBtn.setAttribute('aria-expanded', 'false');
      if (logoutBtn && logoutBtn.parentNode) logoutBtn.parentNode.insertBefore(avatarBtn, logoutBtn);
      else bar.appendChild(avatarBtn);
    }
    if (!pop) {
      pop = document.createElement('div');
      pop.id = 'topbar-pop';
      pop.className = 'topbar-pop';
      pop.hidden = true;
      document.body.appendChild(pop);
    }

    /* الحساب بيعرض الاسم الظاهر: أول حرف هو الأيقونة، والاسم هو الترحيب.
       اسم الدخول بديل فقط لو مفيش اسم ظاهر. */
    const who = (s) => String((s && (s.fullName || s.username)) || '').trim();
    const letter = (name) => (Array.from(name)[0] || '؟');
    const isViewer = () => !!(global.PERM && global.PERM.isViewer && global.PERM.isViewer());
    const roleLabel = () => ((global.PERM && global.PERM.roleLabel) ? global.PERM.roleLabel()
      : (state.role === 'admin' ? T('مدير النظام', 'System admin') : T('مستخدم', 'User')));
    const typeLabel = () => (isViewer() ? T('عرض وطباعة فقط', 'View only') : T('تعديل كامل', 'Full edit'));
    /* escaping محلي: الدالة العامة esc معرّفة بعد الشريط العلوي، ومينفعش نعتمد
       على ترتيب التحميل هنا. */
    const escTxt = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const fillPop = (name) => {
      if (!pop) return;
      const av = '<span class="tp-av' + (isViewer() ? ' is-viewer' : '') + '">' + escTxt(letter(name)) + '</span>';
      pop.innerHTML = '<div class="tp-head">' + av
        + '<span class="tp-name">' + escTxt(T('أهلاً ', 'Welcome ') + name) + '</span></div>'
        + '<div class="tp-row"><span class="tp-k">' + escTxt(T('الدور', 'Role')) + '</span><span class="tp-v">' + escTxt(roleLabel()) + '</span></div>'
        + '<div class="tp-row"><span class="tp-k">' + escTxt(T('نوع الحساب', 'Account')) + '</span><span class="tp-v">' + escTxt(typeLabel()) + '</span></div>';
    };
    function closePop() {
      if (!pop || pop.hidden) return;
      pop.hidden = true;
      if (avatarBtn) avatarBtn.setAttribute('aria-expanded', 'false');
    }
    function openPop() {
      if (!pop || !avatarBtn || avatarBtn.hidden) return;
      pop.hidden = false;
      avatarBtn.setAttribute('aria-expanded', 'true');
      const r = avatarBtn.getBoundingClientRect();
      const w = pop.offsetWidth || 214;
      let left = Math.round(r.left);
      if (left + w > global.innerWidth - 8) left = global.innerWidth - 8 - w;
      if (left < 8) left = 8;
      pop.style.left = left + 'px';
      pop.style.top = Math.round(r.bottom + 8) + 'px';
      if (global.MOTION && global.MOTION.pop) global.MOTION.pop(pop);
    }
    const paint = (s) => {
      if (chip) {
        chip.hidden = !s || !s.signedIn;
        if (s && s.signedIn) {
          chip.classList.remove('is-off');
          chip.classList.toggle('is-syncing', !!s.syncing);
          const pend = Number(s.pending) || 0;
          const stuck = !!s.error && s.error !== 'offline';
          const shortTables = s.mismatch ? Object.keys(s.mismatch) : [];
          const short = shortTables.length > 0;
          chip.classList.toggle('is-err', stuck);
          chip.classList.toggle('is-short', !stuck && short);
          chip.classList.toggle('is-ok', !s.syncing && !stuck && !short && !pend);
          chip.textContent = s.syncing ? '◌' : (stuck ? '☁⚠' : (short ? '☁↓' : (pend ? '☁' + pend : '☁✓')));
          const last = s.lastSync ? new Date(s.lastSync).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '—';
          let title = (s.syncing ? T('المزامنة جارية…', 'Sync running…') : (T('آخر مزامنة: ', 'Last sync: ') + last));
          if (pend) title += '\n' + pend + T(' عملية في الانتظار', ' pending');
          if (s.error && s.error !== 'offline') title += '\n⚠ ' + s.error;
          if (shortTables.length) {
            title += '\n' + T('نسخة هذا الجهاز ناقصة:', 'this device is missing rows:');
            shortTables.forEach((k) => { title += '\n' + k + ' ' + s.mismatch[k].local + '/' + s.mismatch[k].server; });
          }
          if (!navigator.onLine) title += '\n' + T('بدون إنترنت', 'offline');
          title += '\n' + (s.username || '');
          chip.title = title;
        }
      }
      if (logoutBtn) {
        logoutBtn.hidden = !(s && s.signedIn);
        logoutBtn.title = s && s.username ? (T('تسجيل الخروج من ', 'Sign out from ') + s.username) : T('تسجيل الخروج', 'Sign out');
      }
      const name = (s && s.signedIn) ? who(s) : '';
      if (avatarBtn) {
        avatarBtn.hidden = !name;
        if (name) {
          avatarBtn.textContent = letter(name);
          avatarBtn.title = T('حسابي', 'My account');
          avatarBtn.setAttribute('aria-label', T('حسابي', 'My account'));
          avatarBtn.classList.toggle('is-viewer', isViewer());
        }
      }
      try { if (!name) closePop(); else fillPop(name); } catch (e) { if (global.console) console.warn('[topbar] popover', e); }
    };
    paint(status());
    global.addEventListener('agrima-cloud-status', (e) => paint(e.detail));
    if (chip) chip.addEventListener('click', () => { if (state.signedIn) syncNow(); });
    if (avatarBtn && !avatarBtn.dataset.bound) {
      avatarBtn.dataset.bound = '1';
      avatarBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (pop && !pop.hidden) closePop(); else openPop();
      });
      document.addEventListener('click', (ev) => {
        if (!pop || pop.hidden) return;
        if (pop.contains(ev.target) || avatarBtn.contains(ev.target)) return;
        closePop();
      });
      document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' || ev.key === 'Esc') closePop(); });
      global.addEventListener('resize', closePop);
      global.addEventListener('scroll', closePop, true);
      global.addEventListener('hashchange', closePop);
    }
    if (logoutBtn) {
      logoutBtn.addEventListener('click', () => {
        if (!global.confirm(T('تسجيل الخروج؟ بيانات هذا الجهاز لا تُحذف.', 'Sign out? Data on this device is not deleted.'))) return;
        signOut();
        location.hash = '';
        location.reload();
      });
    }
  }

  /* --------------------------------------------------------------- public */
  loadStored();
  if (global.DB && global.DB.getSetting) {
    global.DB.getSetting('syncErrorLog', []).then((v) => { if (Array.isArray(v)) errorLog = v; }).catch(() => { /* clean start */ });
  }
  global.CLOUD = {
    configured: !!CFG,
    gate,
    signIn,
    signOut,
    start,
    syncNow,
    status,
    tableFor,
    rest,
    admin,
    adminExists,
    bootstrapAdmin,
    checkCountsNow: checkCounts,
    syncProgress,
    errorLog: () => errorLog.slice()
  };

  global.addEventListener('load', () => {
    installTopbar();
    if (CFG && state.signedIn) start();
  });
})(window);


/* =========================================================================
   user-management.js — إدارة المستخدمين (admin only)
   -------------------------------------------------------------------------
   The admin creates an account from a username and a password, ticks the
   screens that account may open, and can rename, reset the password, disable,
   re-enable or delete it. Every one of those calls goes to a database
   function that checks the admin role inside Postgres; this screen only
   draws the result.
   ========================================================================= */
(function (global) {
  'use strict';
  /* UI and App load after this file in the page, so nothing here may touch
     them at parse time — every use goes through these lookups. */
  const PERM = global.PERM;
  const ui = () => global.UI || {};
  const esc = (v) => (ui().esc ? ui().esc(v) : String(v == null ? '' : v));
  const toast = (m, k) => { if (ui().toast) ui().toast(m, k); };

  const ROUTES = (PERM && PERM.ROUTES) || [];

  function routeLabel(r) {
    return ui().getLang && ui().getLang() === 'en' ? (r.en || r.key) : r.ar;
  }

  function permsGrid(selected) {
    const set = new Set(selected || []);
    return ROUTES.filter((r) => !r.adminOnly).map((r) => `
      <label class="perm-item">
        <input type="checkbox" value="${esc(r.key)}" ${set.has(r.key) || r.key === 'dashboard' ? 'checked' : ''} ${r.key === 'dashboard' ? 'disabled' : ''}>
        <span>${esc(routeLabel(r))}</span>
      </label>`).join('');
  }

  async function render(host) {
    if (!PERM.isAdmin()) {
      host.innerHTML = '<div class="card error-card">هذه الشاشة متاحة لمدير النظام فقط.</div>';
      return;
    }

    let users = [];
    let editing = null;

    host.innerHTML = `
      <div class="page-head">
        <h2>إدارة المستخدمين</h2>
        <div class="head-actions"><button class="btn btn-ghost" id="um-reload">تحديث</button></div>
      </div>
      <p class="muted small">المدير فقط يضيف المستخدمين ويحدد الشاشات المسموحة لكل واحد. كلمات المرور تُحفظ مشفّرة في قاعدة البيانات.</p>

      <div class="card" id="um-form-card">
        <div class="card-header"><h3 id="um-form-title">إضافة مستخدم</h3></div>
        <div class="card-body">
          <div class="form-grid">
            <div>
              <label for="um-username">اسم المستخدم</label>
              <input id="um-username" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="مثال: ahmed">
              <div class="field-hint" id="um-user-hint"></div>
            </div>
            <div>
              <label for="um-fullname">الاسم</label>
              <input id="um-fullname" type="text" placeholder="الاسم الكامل">
            </div>
            <div>
              <label for="um-password" id="um-pass-label">كلمة المرور</label>
              <input id="um-password" type="password" autocomplete="new-password" placeholder="٦ أحرف على الأقل">
              <div class="field-hint" id="um-pass-hint">يكتبها هو بنفسه، ٦ أحرف على الأقل، ولا تُعرض بعد الحفظ.</div>
            </div>
          </div>
          <div id="um-perm-block">
            <h3 style="margin:.9rem 0 .4rem">الصلاحية</h3>
            <div class="perm-switch" id="um-mode">
              <label><input type="radio" name="um-mode" value="edit" checked> <span>تعديل</span></label>
              <label><input type="radio" name="um-mode" value="view"> <span>عرض وطباعة فقط</span></label>
            </div>
            <p class="muted small" id="um-mode-hint" style="margin:.35rem 0 0">يستطيع الإضافة والتعديل والحذف في الشاشات المختارة.</p>
            <h3 style="margin:.9rem 0 .4rem">الشاشات المسموحة</h3>
            <div class="perm-grid" id="um-perms">${permsGrid(['dashboard'])}</div>
          </div>
          <div class="head-actions" style="margin-top:.9rem">
            <button class="btn btn-primary" id="um-save">حفظ</button>
            <button class="btn btn-ghost" id="um-cancel" hidden>إلغاء التعديل</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3>المستخدمون</h3></div>
        <div class="card-body" id="um-list"><div class="spinner"></div></div>
      </div>`;

    const $ = (sel) => host.querySelector(sel);
    const mode = () => (host.querySelector('input[name="um-mode"]:checked') || {}).value || 'edit';
    const selectedPerms = () => {
      /* الشاشات يختارها هو كما هي؛ المفتاح يضيف علامة «عرض فقط» فقط */
      const list = Array.from($('#um-perms').querySelectorAll('input:checked')).map((i) => i.value).filter((v) => v !== 'viewer');
      if (mode() === 'view') list.push('viewer');
      return list;
    };
    const paintModeHint = () => {
      const hint = $('#um-mode-hint');
      if (!hint) return;
      hint.textContent = mode() === 'view'
        ? 'يرى الشاشات المختارة ويطبع منها، ولا يضيف أو يعدّل أو يحذف — والخادم يرفض أي كتابة من هذا الحساب.'
        : 'يستطيع الإضافة والتعديل والحذف في الشاشات المختارة.';
    };
    Array.from(host.querySelectorAll('input[name="um-mode"]')).forEach((r) => {
      r.addEventListener('change', paintModeHint);
    });

    let expandedPerms = new Set();
    function setEditing(user) {
      editing = user || null;
      const adminRow = !!(editing && editing.role === 'admin');
      $('#um-form-title').textContent = editing
        ? (adminRow ? 'تعديل مدير النظام' : 'تعديل: ' + (editing.username || ''))
        : 'إضافة مستخدم';
      const permBlock = $('#um-perm-block');
      if (permBlock) permBlock.hidden = adminRow;
      $('#um-username').value = editing ? (editing.username || '') : '';
      $('#um-username').disabled = !!editing;
      $('#um-fullname').value = editing ? (editing.full_name || '') : '';
      $('#um-password').value = '';
      $('#um-pass-label').textContent = editing ? 'كلمة مرور جديدة (اتركها فاضية لو مش عايز تغيّرها)' : 'كلمة المرور';
      const editPerms = (editing && !adminRow) ? (editing.permissions || []) : [];
      const isViewer = editPerms.indexOf('viewer') !== -1 || (editing && editing.role === 'viewer');
      const modes = host.querySelectorAll('input[name="um-mode"]');
      if (modes.length) modes[isViewer ? 1 : 0].checked = true;
      $('#um-perms').innerHTML = permsGrid(editPerms.filter((x) => x !== 'viewer'));
      paintModeHint();
      $('#um-cancel').hidden = !editing;
      $('#um-save').textContent = editing ? 'حفظ التعديلات' : 'إضافة المستخدم';
      $('#um-fullname').placeholder = adminRow ? 'اسم مدير النظام كما يظهر في الشاشة' : 'الاسم الكامل';
    }

    const screenNames = (perms) => perms
      .filter((k) => k !== 'viewer')
      .map((k) => routeLabel(ROUTES.find((r) => r.key === k) || { key: k, ar: k }))
      .filter(Boolean);
    function screensCell(u, perms) {
      if (!perms.length) return '—';
      const names = screenNames(perms);
      if (!names.length) return '—';
      const open = expandedPerms.has(u.user_id);
      const shown = open ? names : names.slice(0, 2);
      const rest = names.length - shown.length;
      const more = open
        ? `<button class="btn btn-ghost btn-xs um-more" data-act="more" data-id="${esc(u.user_id)}">أقل</button>`
        : (rest > 0 ? `<button class="btn btn-ghost btn-xs um-more" data-act="more" data-id="${esc(u.user_id)}">+${rest} المزيد</button>` : '');
      return `<span class="um-screens">${esc(shown.join(' · '))}</span> ${more}`;
    }

    function draw() {
      const rows = users || [];
      $('#um-list').innerHTML = `
        <table class="data-table sticky-head">
          <thead><tr>
            <th>اسم المستخدم</th><th>الاسم</th><th>الدور</th><th>الحالة</th>
            <th>الشاشات</th><th>إجراءات</th>
          </tr></thead>
          <tbody>${rows.length ? rows.map((u) => {
            const perms = Array.isArray(u.permissions) ? u.permissions : [];
            const isAdmin = u.role === 'admin';
            return `<tr>
              <td dir="ltr"><strong>${esc(u.username || '')}</strong></td>
              <td>${esc(u.full_name || '—')}</td>
              <td>${isAdmin ? 'مدير النظام' : 'مستخدم'}</td>
              <td>${u.active ? '<span class="badge badge-ok">مفعّل</span>' : '<span class="badge badge-off">موقوف</span>'}</td>
              <td class="small">${isAdmin ? 'كل الشاشات' : screensCell(u, perms)}</td>
              <td class="head-actions">
                ${isAdmin ? `<button class="btn btn-ghost btn-xs" data-act="edit" data-id="${esc(u.user_id)}">تعديل الاسم</button>` : `
                  <button class="btn btn-ghost btn-xs" data-act="edit" data-id="${esc(u.user_id)}">تعديل</button>
                  <button class="btn btn-ghost btn-xs" data-act="toggle" data-id="${esc(u.user_id)}" data-active="${u.active ? '1' : '0'}">${u.active ? 'إيقاف' : 'تفعيل'}</button>
                  <button class="btn btn-warn btn-xs" data-act="del" data-id="${esc(u.user_id)}" data-name="${esc(u.username || '')}">حذف</button>`}
              </td>
            </tr>`;
          }).join('') : '<tr><td colspan="6" class="empty">لا يوجد مستخدمون بعد</td></tr>'}</tbody>
        </table>`;
    }

    async function load() {
      try {
        users = await global.CLOUD.admin.list();
        draw();
      } catch (err) {
        $('#um-list').innerHTML = `<div class="card error-card">تعذر تحميل المستخدمين: ${esc(err.message || String(err))}</div>`;
      }
    }

    const usernameTaken = (name) => {
      const n = String(name || '').trim().toLowerCase();
      if (!n) return false;
      return (users || []).some((u) => String(u.username || '').toLowerCase() === n && (!editing || u.user_id !== editing.user_id));
    };
    const checkUsername = () => {
      const hint = $('#um-user-hint');
      if (!hint) return true;
      const v = $('#um-username').value.trim();
      if (!v) { hint.textContent = ''; hint.className = 'field-hint'; return false; }
      if (usernameTaken(v)) { hint.textContent = 'هذا الاسم مستخدم بالفعل — اختر غيره.'; hint.className = 'field-hint is-bad'; return false; }
      hint.textContent = 'الاسم متاح.'; hint.className = 'field-hint is-good';
      return true;
    };
    const checkPassword = () => {
      const hint = $('#um-pass-hint');
      if (!hint) return true;
      const v = $('#um-password').value;
      if (!v) {
        hint.textContent = editing ? 'اتركها فاضية لتبقى كلمة المرور كما هي.' : 'يكتبها هو بنفسه، ٦ أحرف على الأقل، ولا تُعرض بعد الحفظ.';
        hint.className = 'field-hint';
        return !!editing;
      }
      if (v.length < 6) { hint.textContent = 'أقل من ٦ أحرف — أضف ' + (6 - v.length) + '.'; hint.className = 'field-hint is-bad'; return false; }
      hint.textContent = 'كلمة المرور مقبولة.'; hint.className = 'field-hint is-good';
      return true;
    };
    const userEl = $('#um-username');
    if (userEl) { userEl.addEventListener('input', checkUsername); userEl.addEventListener('blur', checkUsername); }
    const passEl = $('#um-password');
    if (passEl) passEl.addEventListener('input', checkPassword);

    $('#um-save').addEventListener('click', async () => {
      const username = $('#um-username').value.trim().toLowerCase();
      const fullName = $('#um-fullname').value.trim();
      const password = $('#um-password').value;
      const perms = selectedPerms();
      const btn = $('#um-save');
      btn.disabled = true;
      try {
        if (editing) {
          const adminRow = editing.role === 'admin';
          if (adminRow && !fullName) throw new Error('اكتب الاسم');
          await global.CLOUD.admin.update(editing.user_id, adminRow
            ? { fullName: fullName, password: password ? password : undefined }
            : { fullName: fullName, permissions: perms, password: password ? password : undefined });
          toast(adminRow ? 'تم حفظ اسم مدير النظام' : 'تم حفظ التعديلات', 'ok');
        } else {
          if (!username) throw new Error('اكتب اسم المستخدم');
          if (usernameTaken(username)) throw new Error('هذا الاسم مستخدم بالفعل');
          if (!password || password.length < 6) throw new Error('كلمة المرور ٦ أحرف على الأقل');
          await global.CLOUD.admin.create(username, password, fullName, perms);
          toast('تمت إضافة المستخدم', 'ok');
        }
        setEditing(null);
        await load();
      } catch (err) {
        toast((err && err.message) || 'تعذر الحفظ', 'err');
      } finally {
        btn.disabled = false;
      }
    });

    $('#um-cancel').addEventListener('click', () => setEditing(null));
    $('#um-reload').addEventListener('click', () => { load(); toast('تم التحديث', 'ok'); });

    $('#um-list').addEventListener('click', async (ev) => {
      const b = ev.target.closest('button[data-act]');
      if (!b) return;
      const id = b.getAttribute('data-id');
      const act = b.getAttribute('data-act');
      const user = (users || []).find((u) => u.user_id === id);
      if (!user) return;
      try {
        if (act === 'edit') { setEditing(user); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
        if (act === 'more') {
          if (expandedPerms.has(id)) expandedPerms.delete(id); else expandedPerms.add(id);
          draw();
          return;
        }
        if (act === 'toggle') {
          await global.CLOUD.admin.update(id, { active: !user.active });
          toast(user.active ? 'تم إيقاف الحساب' : 'تم تفعيل الحساب', 'ok');
          await load();
          return;
        }
        if (act === 'del') {
          if (!global.confirm('حذف المستخدم «' + (user.username || '') + '»؟ لا يمكن الرجوع.')) return;
          await global.CLOUD.admin.remove(id);
          toast('تم حذف المستخدم', 'ok');
          await load();
        }
      } catch (err) {
        toast((err && err.message) || 'تعذر تنفيذ العملية', 'err');
      }
    });

    setEditing(null);
    await load();
  }

  if (global.App && global.App.registerView) global.App.registerView('users', render);
  else document.addEventListener('DOMContentLoaded', () => {
    if (global.App && global.App.registerView) global.App.registerView('users', render);
  });
})(window);



(function (global) {
  'use strict';
  var CSS = "/* =========================================================================\n   cloud.css \u2014 the login page, the sync chip and the admin screens.\n   Additive only: no existing screen is restyled.\n   ========================================================================= */\n\n/* nothing behind the login page is visible or reachable */\nhtml[data-locked] body > #app { display: none !important; }\n\n/* ---------- topbar: sync chip + sign-out ---------- */\n.sync-chip {\n  font-size: .82rem;\n  font-weight: 700;\n  color: var(--primary-dark);\n  min-width: 38px;\n  letter-spacing: .3px;\n}\n.sync-chip.is-off { color: var(--text-3); }\n.sync-chip.is-short { color: #B0772A; border-color: #F0DFC0; background: #FDF7EC; }\n.sync-chip.is-syncing { color: var(--primary); animation: agrima-pulse 1.1s ease-in-out infinite; }\n@keyframes agrima-pulse { 0%,100% { opacity: 1; } 50% { opacity: .45; } }\n\n.topbar-logout {\n  display: inline-flex;\n  align-items: center;\n  gap: 5px;\n  min-height: 34px;\n  padding: 0 11px;\n  border: 1px solid var(--line-strong);\n  border-radius: var(--radius-xs, 8px);\n  background: var(--card);\n  color: var(--text-2);\n  font: inherit;\n  font-size: .78rem;\n  font-weight: 700;\n  cursor: pointer;\n}\n.topbar-logout:hover { border-color: var(--brand-line); background: var(--brand-soft); color: var(--primary-dark); }\n\n/* ---------- login page ---------- */\n.agrima-login {\n  position: fixed;\n  inset: 0;\n  z-index: 99999;\n  display: grid;\n  place-items: center;\n  padding: clamp(12px, 3vw, 24px);\n  overflow-y: auto;\n  background:\n    radial-gradient(circle at 15% 12%, rgba(8, 126, 121, .26), transparent 40%),\n    linear-gradient(150deg, #073C45 0%, #07545A 52%, #087E79 100%);\n}\n.agrima-login-card {\n  width: min(100%, 396px);\n  margin: auto;\n  padding: clamp(20px, 4vw, 30px);\n  display: flex;\n  flex-direction: column;\n  gap: 9px;\n  background: var(--card);\n  color: var(--text);\n  border-radius: 18px;\n  box-shadow: 0 18px 48px rgba(0, 0, 0, .28);\n}\n.agrima-login-brand {\n  display: flex;\n  align-items: center;\n  gap: 9px;\n  color: var(--primary);\n  font-size: 20px;\n  font-weight: 850;\n  letter-spacing: .4px;\n}\n.agrima-login-mark { width: 34px; height: 34px; object-fit: contain; }\n.agrima-login-card h1 { font-size: 1.24rem; line-height: 1.4; margin: 8px 0 0; }\n.agrima-login-sub { font-size: .83rem; line-height: 1.7; color: var(--text-2); margin: 0 0 6px; }\n.agrima-login-card label { font-size: .78rem; font-weight: 750; color: var(--text-2); margin-top: 3px; }\n.agrima-login-card input {\n  width: 100%;\n  min-height: 46px;\n  padding: 10px 12px;\n  border: 1px solid var(--line-strong);\n  border-radius: 9px;\n  background: #FBFDFC;\n  color: var(--text);\n  font: inherit;\n  font-size: .92rem;\n  outline: none;\n}\n.agrima-login-card input:focus { border-color: var(--primary); box-shadow: 0 0 0 3px rgba(8, 126, 121, .14); }\n.agrima-login-submit { width: 100%; min-height: 46px; margin-top: 6px; }\n.agrima-login-submit:disabled { opacity: .65; cursor: wait; }\n.agrima-login-error { min-height: 0; color: #B3261E; font-size: .8rem; line-height: 1.55; }\n.agrima-login-error:not(:empty) { padding: 8px 10px; border-radius: 8px; background: #FFF1F0; }\n.agrima-login-note { margin: 3px 0 0; text-align: center; color: var(--text-3); font-size: .7rem; line-height: 1.6; }\n\n@media (max-width: 480px) {\n  .agrima-login-card { padding: 20px; border-radius: 15px; gap: 8px; }\n  .agrima-login-card h1 { font-size: 1.12rem; }\n  .topbar-logout span:not([aria-hidden]) { display: none; }\n}\n\n/* ---------- admin: users screen ---------- */\n.perm-grid {\n  display: grid;\n  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));\n  gap: .35rem .8rem;\n  padding: .6rem .7rem;\n  border: 1px solid var(--line);\n  border-radius: var(--radius-sm, 10px);\n  background: var(--bg);\n  max-height: 320px;\n  overflow-y: auto;\n}\n.perm-item {\n  display: flex;\n  align-items: center;\n  gap: .45rem;\n  font-size: .84rem;\n  color: var(--text);\n  cursor: pointer;\n  padding: .18rem 0;\n}\n.perm-item input { width: 16px; height: 16px; accent-color: var(--primary); }\n.perm-item input:disabled + span { color: var(--text-2); }\n.btn-xs { padding: .2rem .5rem; font-size: .74rem; min-height: 28px; }\n.badge {\n  display: inline-block;\n  padding: .1rem .45rem;\n  border-radius: 6px;\n  font-size: .72rem;\n  font-weight: 700;\n}\n.badge-ok { background: var(--success-soft, #EAF4EF); color: var(--success, #2F7D57); }\n.badge-off { background: var(--warning-soft, #F8F1E3); color: var(--warning, #B0772A); }\n";
  function injectCSS() {
    if (document.getElementById('agrima-cloud-style')) return;
    var st = document.createElement('style');
    st.id = 'agrima-cloud-style';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  function injectTopbar() {
    var bar = document.querySelector('.topbar');
    if (!bar) return;
    if (!document.getElementById('topbar-sync')) {
      var chip = document.createElement('button');
      chip.className = 'icon-btn sync-chip';
      chip.id = 'topbar-sync';
      chip.type = 'button';
      chip.hidden = true;
      chip.textContent = '☁✕';
      var anchor = bar.querySelector('.topbar-date');
      bar.insertBefore(chip, anchor || null);
    }
    if (!document.getElementById('topbar-logout')) {
      var out = document.createElement('button');
      out.className = 'topbar-logout';
      out.id = 'topbar-logout';
      out.type = 'button';
      out.hidden = true;
      out.innerHTML = '<span aria-hidden="true">↪</span><span>خروج</span>';
      var anchor2 = bar.querySelector('.topbar-date');
      bar.insertBefore(out, anchor2 || null);
    }
  }
  function injectNavItem() {
    var nav = document.querySelector('.side-nav');
    if (!nav || nav.querySelector('[data-route="users"]')) return;
    var settings = nav.querySelector('[data-route="settings"]');
    var a = document.createElement('a');
    a.className = 'nav-item';
    a.setAttribute('data-route', 'users');
    a.href = '#users';
    a.innerHTML = '<span class="nav-ic">👤</span><span class="nav-txt">إدارة المستخدمين</span>';
    a.style.display = 'none';
    if (settings && settings.parentNode) settings.parentNode.insertBefore(a, settings);
    else nav.appendChild(a);
  }
  function filterNav() {
    if (!global.PERM || !global.PERM.state.signedIn) return;
    document.querySelectorAll('.nav-item').forEach(function (n) {
      var route = n.getAttribute('data-route');
      if (!route) return;
      var ok = global.PERM.navVisible(route);
      n.style.display = ok ? '' : 'none';
    });
    document.querySelectorAll('.nav-group-title').forEach(function (ttl) {
      var sib = ttl.nextElementSibling, any = false;
      while (sib && !sib.classList.contains('nav-group-title')) {
        if (sib.classList.contains('nav-item') && sib.style.display !== 'none') { any = true; break; }
        sib = sib.nextElementSibling;
      }
      ttl.style.display = any ? '' : 'none';
    });
  }
  document.addEventListener('DOMContentLoaded', function () {
    injectCSS();
    injectTopbar();
    injectNavItem();
    document.querySelectorAll('.nav-item').forEach(function (n) {
      if (n.getAttribute('data-route') === 'users') {
        n.addEventListener('click', function (e) { e.preventDefault(); if (global.App && App.navigate) App.navigate('users'); });
      }
    });
    if (!global.CLOUD) return;
    global.CLOUD.gate().then(function () {
      filterNav();
      if (global.App && App.refresh) { try { App.refresh(); } catch (e) {} }
    }).catch(function () {});
  });
  global.addEventListener('agrima-perm-change', filterNav);
})(window);
