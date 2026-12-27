/* =========================================================================
   database.js — IndexedDB storage layer
   Agrima — نظام إدارة المخزون والرولات والبكر والإنتاج وأذون الصرف
   -------------------------------------------------------------------------
   Stores (v1 — kept untouched, existing user data stays valid):
     products     { id, quality, gsm, size, source, createdAt }  (id auto)
     transactions { id, date, quality, gsm, size, customer, permitNo,
                    addQty, outQty, weight, settlement, notes,
                    source, excelRow, fingerprint, createdAt, updatedAt }
     audit        { id, entity, action, entityId, before, after, at, details }
     settings     { key, value }

   Stores added in v2 (upgrade only CREATES new stores — never touches
   existing records, so old data survives unchanged):
     rolls        { id, rollNo (unique), gram, date, notes, source,
                    createdAt, updatedAt }                (id auto)
     reels        { id (uuid), rollNo, reelNo, size, weight, gram, quality,
                    status: 'available'|'dispatched'|'returned'|'undefined',
                    permitRef, source, rollReel (unique "rollNo|reelNo"),
                    createdAt, updatedAt }
     permits      { id (uuid), permitNo, cls 'ض'|'غ', customer, date, notes,
                    status: 'draft'|'approved', lines[], groupId,
                    createdAt, approvedAt, source }
     customers    { id, name (unique), notes, source, createdAt }
     importlog    { key (file fingerprint), fileName, kind, at, summary }

   Stores added in v3 (procurement — strictly additive as well; the v2→v3
   upgrade only CREATES the four stores below and never reads, rewrites or
   deletes any existing record or store):
     suppliers    { id (auto), code 'SUP-####' (unique), nameKey (unique
                    normalized name), name, phone, address, contact, notes,
                    archived, createdAt, updatedAt }
     purchases    { id (uuid), seq (numeric, display P-####), supplierId,
                    supplierName, supplierInvoiceNo, invoiceDate, lines[],
                    subtotal, extraCosts, discount, finalTotal, paid, notes,
                    status: 'draft'|'partial'|'received'|'cancelled',
                    createdAt, updatedAt }
     receives     { id (uuid), purchaseId, purchaseSeq, lineId, reelId,
                    rollNo, reelNo, quality, gsm, size, qty, weight,
                    weightSource 'actual'|'none', date, notes, createdAt }
                  — reelId is UNIQUE: one reel can be received/linked for
                    exactly one purchase invoice, ever.
     supreturns   { id (uuid), seq (numeric, display RT-####), supplierId,
                    supplierName, purchaseId, purchaseSeq, date, reason,
                    notes, lines[{lineId, quality, gsm, size, qty, reelIds,
                    weight}], status 'active'|'cancelled', cancelledAt,
                    cancelReason, createdAt, updatedAt }
   Procurement changes are audited in the existing \`audit\` store with
   entity 'supplier' | 'purchase' | 'receive' | 'return'.
   Stores added in v4 (cloud sync — strictly additive; the v3→v4 upgrade
     only CREATES the two stores below and never reads, rewrites or deletes
     any existing record):
     tombstones  { id "store|sid", store, sid, at } — deleted-record markers
                   so a deleted record never returns from the cloud.
     stockview   { key "quality|gsm|size", quality, gsm, size, add, out,
                   net, updatedAt } — aggregated keeper balances delivered
                   by the app_stock_balances RPC (RLS-safe) for the
                   warehouse role whose device holds no raw transactions.
   ========================================================================= */
(function (global) {
  'use strict';

  const DB_NAME = 'inventory_pwa_db';
  /* v2: rolls / reels / permits / customers / importlog.
     v3: suppliers / purchases / receives / supreturns (procurement).
     v4: tombstones / stockview (cloud sync support for offline-first).
     The upgrade handler below ONLY creates object stores & indexes —
     existing stores, keys and records are never read, rewritten or deleted,
     so upgrading a live user database is purely additive (safe migration). */
  const DB_VERSION = 8;

  let _db = null;
  let _openPromise = null;

  /* Typed error so the boot screen can tell the user exactly what to do. */
  function dbError(kind, message, cause) {
    const e = new Error(message);
    e.name = 'DBError';
    e.kind = kind; /* 'blocked' | 'timeout' | 'unavailable' | 'io' */
    e.cause = cause;
    return e;
  }

  function open() {
    /* one shared open attempt: concurrent callers wait on the same promise */
    if (_db) return Promise.resolve(_db);
    if (_openPromise) return _openPromise;
    _openPromise = new Promise((resolve, reject) => {
      let req;
      try {
        if (typeof indexedDB === 'undefined') {
          throw dbError('unavailable', 'IndexedDB غير متاح في هذا المتصفح / IndexedDB is not available here');
        }
        req = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (err) {
        _openPromise = null;
        reject(dbError('unavailable', 'IndexedDB غير متاح / IndexedDB is not available', err));
        return;
      }
      /* If another tab holds an older connection, the open request would
         hang forever without onblocked — one of the real causes of the
         endless "جاري التحميل" state. */
      req.onblocked = () => {
        console.warn('[db] open blocked — another tab holds the database');
      };
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('products')) {
          const s = db.createObjectStore('products', { keyPath: 'id', autoIncrement: true });
          s.createIndex('quality', 'quality', { unique: false });
          s.createIndex('combo', 'combo', { unique: true });
        }
        if (!db.objectStoreNames.contains('transactions')) {
          const s = db.createObjectStore('transactions', { keyPath: 'id', autoIncrement: true });
          s.createIndex('date', 'date', { unique: false });
          s.createIndex('quality', 'quality', { unique: false });
          s.createIndex('combo', 'combo', { unique: false });
          s.createIndex('customer', 'customer', { unique: false });
          s.createIndex('fingerprint', 'fingerprint', { unique: false });
          s.createIndex('groupId', 'groupId', { unique: false });
          s.createIndex('reelId', 'reelId', { unique: false });
        }
        if (!db.objectStoreNames.contains('audit')) {
          const s = db.createObjectStore('audit', { keyPath: 'id', autoIncrement: true });
          s.createIndex('at', 'at', { unique: false });
          s.createIndex('entity', 'entity', { unique: false });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
        /* ---- v2 stores (rolls & bales & permits & customers) ---- */
        if (!db.objectStoreNames.contains('rolls')) {
          const s = db.createObjectStore('rolls', { keyPath: 'id', autoIncrement: true });
          s.createIndex('rollNo', 'rollNo', { unique: true });
          s.createIndex('date', 'date', { unique: false });
        }
        if (!db.objectStoreNames.contains('reels')) {
          const s = db.createObjectStore('reels', { keyPath: 'id' });
          s.createIndex('rollNo', 'rollNo', { unique: false });
          s.createIndex('status', 'status', { unique: false });
          s.createIndex('rollReel', 'rollReel', { unique: true });
          s.createIndex('quality', 'quality', { unique: false });
        }
        if (!db.objectStoreNames.contains('permits')) {
          const s = db.createObjectStore('permits', { keyPath: 'id' });
          s.createIndex('status', 'status', { unique: false });
          s.createIndex('cls', 'cls', { unique: false });
          s.createIndex('date', 'date', { unique: false });
          s.createIndex('permitKey', 'permitKey', { unique: true });
        }
        if (!db.objectStoreNames.contains('customers')) {
          const s = db.createObjectStore('customers', { keyPath: 'id', autoIncrement: true });
          s.createIndex('name', 'name', { unique: true });
        }
        if (!db.objectStoreNames.contains('importlog')) {
          db.createObjectStore('importlog', { keyPath: 'key' });
        }
        /* ---- v3 stores (procurement: suppliers & purchases) ---- */
        if (!db.objectStoreNames.contains('suppliers')) {
          const s = db.createObjectStore('suppliers', { keyPath: 'id', autoIncrement: true });
          s.createIndex('code', 'code', { unique: true });
          s.createIndex('nameKey', 'nameKey', { unique: true });
          s.createIndex('archived', 'archived', { unique: false });
        }
        if (!db.objectStoreNames.contains('purchases')) {
          const s = db.createObjectStore('purchases', { keyPath: 'id' });
          s.createIndex('seq', 'seq', { unique: true });
          s.createIndex('supplierId', 'supplierId', { unique: false });
          s.createIndex('status', 'status', { unique: false });
          s.createIndex('invoiceDate', 'invoiceDate', { unique: false });
        }
        if (!db.objectStoreNames.contains('receives')) {
          const s = db.createObjectStore('receives', { keyPath: 'id' });
          s.createIndex('purchaseId', 'purchaseId', { unique: false });
          s.createIndex('reelId', 'reelId', { unique: true }); /* one reel ↔ one purchase, ever */
          s.createIndex('lineId', 'lineId', { unique: false });
        }
        if (!db.objectStoreNames.contains('supreturns')) {
          const s = db.createObjectStore('supreturns', { keyPath: 'id' });
          s.createIndex('seq', 'seq', { unique: true });
          s.createIndex('supplierId', 'supplierId', { unique: false });
          s.createIndex('purchaseId', 'purchaseId', { unique: false });
          s.createIndex('status', 'status', { unique: false });
          s.createIndex('date', 'date', { unique: false });
        }
        /* ---- v4 stores (cloud sync: tombstones + keeper stock view) ---- */
        if (!db.objectStoreNames.contains('tombstones')) {
          db.createObjectStore('tombstones', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('stockview')) {
          db.createObjectStore('stockview', { keyPath: 'key' });
        }
        /* ---- v8 store (sync outbox): one row per pending local change ---- */
        if (!db.objectStoreNames.contains('outbox')) {
          const ob = db.createObjectStore('outbox', { keyPath: 'id' });
          ob.createIndex('at', 'at', { unique: false });
          ob.createIndex('store', 'store', { unique: false });
        }
        /* v7: repair guard — ensure the quality store exists even if a prior v6 upgrade was partial. */
        /* v6: independent quality issue register; does not modify stock data. */
        if (!db.objectStoreNames.contains('qualityissues')) {
          const q = db.createObjectStore('qualityissues', { keyPath: 'id' });
          q.createIndex('reelId', 'reelId', { unique: false });
          q.createIndex('status', 'status', { unique: false });
          q.createIndex('createdAt', 'createdAt', { unique: false });
        }
        /* v5 sync indexes: additive only. Existing rows and object stores remain untouched. */
        ['products', 'transactions', 'rolls', 'reels', 'permits', 'customers', 'audit',
         'suppliers', 'purchases', 'receives', 'supreturns', 'qualityissues', 'importlog', 'settings'].forEach((name) => {
          if (!db.objectStoreNames.contains(name)) return;
          const s = e.target.transaction.objectStore(name);
          if (!s.indexNames.contains('sid')) s.createIndex('sid', 'sid', { unique: false });
          if (!s.indexNames.contains('updatedAt')) s.createIndex('updatedAt', 'updatedAt', { unique: false });
          if (!s.indexNames.contains('createdAt')) s.createIndex('createdAt', 'createdAt', { unique: false });
        });
        if (db.objectStoreNames.contains('tombstones')) {
          const ts = e.target.transaction.objectStore('tombstones');
          if (!ts.indexNames.contains('store')) ts.createIndex('store', 'store', { unique: false });
        }
      };
      req.onsuccess = () => {
        _db = req.result;
        _db.onversionchange = () => { /* another tab upgraded: release ours */
          try { _db.close(); } catch (e2) { /* ignore */ }
          _db = null; _openPromise = null;
        };
        resolve(_db);
      };
      req.onerror = () => {
        _openPromise = null;
        reject(dbError('io', 'فشل فتح قاعدة البيانات المحلية / Failed to open the local database', req.error));
      };
      /* hard timeout: never leave the app on the loading screen forever */
      setTimeout(() => {
        if (_db) return;
        try { req.cancel && req.cancel(); } catch (e3) { /* no-op */ }
        _openPromise = null;
        reject(dbError('timeout',
          'استغرق فتح قاعدة البيانات أكثر من 10 ثوانٍ. أغلق أي تبويبات أخرى للتطبيق ثم أعد المحاولة / Database open timed out — close other app tabs and retry'));
      }, 10000);
    });
    return _openPromise;
  }

  function tx(store, mode, fn) {
    return open().then((db) => new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const st = t.objectStore(store);
      let out;
      try { out = fn(st); } catch (err) { reject(err); return; }
      const reqs = Array.isArray(out) ? out : [out];
      let done = 0;
      const results = [];
      let settled = false;
      const finish = (fn2) => { if (!settled) { settled = true; fn2(); } };
      if (reqs.length === 0) { finish(() => resolve([])); return; }
      reqs.forEach((r, i) => {
        if (!r) { done++; results[i] = undefined; return; }
        r.onsuccess = () => { results[i] = r.result; done++; if (done >= reqs.length) finish(() => resolve(Array.isArray(out) ? results : results[0])); };
        r.onerror = () => finish(() => reject(r.error));
      });
      t.onabort = () => finish(() => reject(t.error));
    }));
  }

  /* ---------- generic helpers ---------- */
  const SYNCABLE_STORES = new Set([
    'products', 'transactions', 'rolls', 'reels', 'permits', 'customers',
    'suppliers', 'purchases', 'receives', 'supreturns', 'qualityissues',
    'audit', 'settings', 'importlog'
  ]);
  function stampSyncRecord(store, value, preserveSynced) {
    if (!SYNCABLE_STORES.has(store) || !value || typeof value !== 'object') return value;
    const row = Object.assign({}, value);
    const now = new Date().toISOString();
    if (!row.sid) row.sid = newSid();
    if (!row.createdAt && !row.at) row.createdAt = now;
    if (!preserveSynced) row.updatedAt = now;
    else if (!row.updatedAt) row.updatedAt = row.createdAt || row.at || now;
    return row;
  }
  function newSid() {
    try { return crypto.randomUUID(); }
    catch (e) { return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
  }

  function notifyWrite() {
    try { global.dispatchEvent(new CustomEvent('agrima-db-write')); } catch (e) { /* no window (tests) */ }
  }

  /* ---------- read-only accounts (the "viewer" marker) ----------
     A viewer reads every screen its permissions allow and writes nothing.
     The rule lives in permissions.js (PERM.isViewer) and mirrors
     sql/04_write_guard.sql, which is not installed on the live project yet.
     This is the backstop for every write path — add, edit, delete, import,
     restore, reset — including any screen handler that forgets to ask.
     Settings keys that are device bookkeeping (sync cursors, caches, the
     language) are not business data and stay writable, or a viewer's app
     could not sync or keep its own preferences. */
  const SYSTEM_SETTING_PREFIX = 'syncCursor:';
  const SYSTEM_SETTING_KEYS = new Set([
    'syncPagerVersion', 'syncErrorLog', 'productFamilies', 'productAliases',
    'weightUnitMigrated', 'customersSeeded', 'lang', 'locale', 'theme',
    'inv_sidebar_collapsed', 'amirix_customer_monthly_needs_v1'
  ]);
  let systemWrites = 0;
  function readOnlyBlocked() {
    if (systemWrites > 0) return false;
    try { return !!(global.PERM && typeof global.PERM.isViewer === 'function' && global.PERM.isViewer()); }
    catch (e) { return false; }
  }
  /* null = the write may go ahead; an Error = refuse it */
  function denyWrite(store, value) {
    if (!readOnlyBlocked()) return null;
    if (store === 'settings' && value && typeof value === 'object') {
      const k = String(value.key == null ? '' : value.key);
      if (k.indexOf(SYSTEM_SETTING_PREFIX) === 0 || SYSTEM_SETTING_KEYS.has(k)) return null;
    }
    let msg = 'حسابك للعرض فقط — ماعندكش صلاحية تسجيل أو تعديل أو حذف أو استيراد أو استعادة.';
    try {
      if (global.PERM && typeof global.PERM.readOnlyText === 'function') msg = global.PERM.readOnlyText();
      if (global.PERM && typeof global.PERM.notifyReadOnly === 'function') global.PERM.notifyReadOnly();
    } catch (e) { /* keep the default message */ }
    const err = new Error(msg);
    err.code = 'READ_ONLY';
    return err;
  }

  /* queue one outbox row inside an ALREADY OPEN transaction that includes
     the 'outbox' store, so the change and its queue entry land together. */
  function queueOutbox(t, store, op, sid, payload) {
    if (!sid) return;
    try {
      t.objectStore('outbox').put({
        id: store + '|' + sid, store: store, sid: sid, op: op,
        at: new Date().toISOString(),
        payload: op === 'delete' ? null : payload
      });
    } catch (e) { /* outbox missing: sync off, the app keeps working */ }
  }

  /* single-record write that also queues the change for the cloud */
  function writeOne(store, value, method) {
    const denied = denyWrite(store, value);
    if (denied) return Promise.reject(denied);
    if (!SYNCABLE_STORES.has(store) || !value || typeof value !== 'object') {
      return tx(store, 'readwrite', (st) => st[method](value));
    }
    return open().then((db) => new Promise((resolve, reject) => {
      let t;
      try { t = db.transaction([store, 'outbox'], 'readwrite'); }
      catch (e) { return tx(store, 'readwrite', (st) => st[method](value)).then(resolve, reject); }
      const st = t.objectStore(store);
      const req = st[method](value);
      let key;
      req.onsuccess = () => {
        key = req.result;
        /* مؤشرات السحب خاصة بالجهاز: لا تدخل قائمة الرفع أبدًا */
        const deviceOnly = store === 'settings' && String(value.key || '').indexOf('syncCursor:') === 0;
        if (!deviceOnly) queueOutbox(t, store, 'upsert', value.sid, value);
      };
      t.oncomplete = () => { notifyWrite(); resolve(key); };
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('write aborted'));
    }));
  }

  const DB = {
    open,
    getAll: (store) => tx(store, 'readonly', (st) => st.getAll()),
    getAllByIndexRange(store, indexName, range) {
      return tx(store, 'readonly', (st) => st.index(indexName).getAll(range));
    },
    getManyByIndex(store, indexName, keys) {
      if (!keys || !keys.length) return Promise.resolve([]);
      return open().then((db) => new Promise((resolve, reject) => {
        const t = db.transaction(store, 'readonly');
        const idx = t.objectStore(store).index(indexName);
        const out = new Array(keys.length);
        let left = keys.length;
        keys.forEach((key, i) => {
          const req = idx.get(key);
          req.onsuccess = () => { out[i] = req.result || null; if (--left === 0) resolve(out); };
          req.onerror = () => reject(req.error || t.error);
        });
        t.onabort = () => reject(t.error || new Error('IndexedDB read aborted'));
      }));
    },
    get: (store, key) => tx(store, 'readonly', (st) => st.get(key)),
    count: (store) => tx(store, 'readonly', (st) => st.count()),
    put: (store, val) => writeOne(store, stampSyncRecord(store, val, false), 'put'),
    add: (store, val) => writeOne(store, stampSyncRecord(store, val, false), 'add'),
    del(store, key) {
      const denied = denyWrite(store, null);
      if (denied) return Promise.reject(denied);
      if (SYNCABLE_STORES.has(store)) {
        return DB.atomic([store], (t) => { t.objectStore(store).delete(key); return true; });
      }
      return tx(store, 'readwrite', (st) => st.delete(key));
    },
    bulkDel(store, keys) {
      const denied = denyWrite(store, null);
      if (denied) return Promise.reject(denied);
      if (!keys || !keys.length) return Promise.resolve(0);
      return open().then((db) => new Promise((resolve, reject) => {
        const t = db.transaction(store, 'readwrite');
        const st = t.objectStore(store);
        keys.forEach((key) => st.delete(key));
        t.oncomplete = () => resolve(keys.length);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error || new Error('IndexedDB delete aborted'));
      }));
    },
    clear(store) {
      const denied = denyWrite(store, null);
      if (denied) return Promise.reject(denied);
      if (SYNCABLE_STORES.has(store)) {
        return DB.atomic([store], (t) => {
          const st = t.objectStore(store);
          const req = st.getAll();
          req.onsuccess = () => {
            const tomb = t.objectStore('tombstones');
            (req.result || []).forEach((row) => {
              if (row.sid) {
                tomb.put({ id: store + '|' + row.sid, store, sid: row.sid, at: new Date().toISOString() });
                queueOutbox(t, store, 'delete', row.sid, null);
              }
            });
            st.clear();
          };
          return true;
        });
      }
      return tx(store, 'readwrite', (st) => st.clear());
    },

    /* Atomic bulk import: runs inside ONE IndexedDB transaction so a failure
       rolls everything back (no partial imports). */
    bulkPut(store, items) {
      const denied = denyWrite(store, null);
      if (denied) return Promise.reject(denied);
      const syncable = SYNCABLE_STORES.has(store);
      const scope = syncable ? [store, 'outbox'] : store;
      return open().then((db) => new Promise((resolve, reject) => {
        const t = db.transaction(scope, 'readwrite');
        const st = t.objectStore(store);
        items.forEach((it) => {
          const row = stampSyncRecord(store, it, !!(it && it.syncedAt));
          st.put(row);
          if (syncable) queueOutbox(t, store, 'upsert', row && row.sid, row);
        });
        t.oncomplete = () => { notifyWrite(); resolve(items.length); };
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }));
    },

    /* Atomic cross-store work unit: \`workFn\` runs inside ONE readwrite
       transaction over several stores and queues its own requests (add/put/
       getAll...). Resolves with workFn's return value on complete; any
       abort/error rejects with the queued failure, so document saving +
       numbering counters can never be half-applied. */
    atomic(storeNames, workFn) {
      const denied = denyWrite(Array.isArray(storeNames) ? storeNames[0] : storeNames, null);
      if (denied) return Promise.reject(denied);
      return open().then((db) => new Promise((resolve, reject) => {
        let t;
        const requested = Array.isArray(storeNames) ? storeNames.slice() : [storeNames];
        const syncable = SYNCABLE_STORES;
        const trackDeletes = requested.some((name) => syncable.has(name));
        let scope = trackDeletes && requested.indexOf('tombstones') < 0
          ? requested.concat('tombstones') : requested.slice();
        if (trackDeletes && scope.indexOf('outbox') < 0) scope = scope.concat('outbox');
        try {
          t = db.transaction(scope, 'readwrite');
        } catch (err) { reject(err); return; }
        let result = null, fail = null;
        /* Wrap only objectStore.delete calls made inside atomic workflows.
           The original row and its tombstone are written in the SAME IDB
           transaction, so an interrupted delete cannot resurrect remotely. */
        const facade = new Proxy(t, {
          get(target, prop) {
            if (prop === 'objectStore') return (name) => {
              const store = target.objectStore(name);
              if (!syncable.has(name)) return store;
              return new Proxy(store, {
                get(st, method) {
                  if (method === 'add' || method === 'put') return (value, ...args) => {
                    const prepared = stampSyncRecord(name, value, false);
                    queueOutbox(t, name, 'upsert', prepared && prepared.sid, prepared);
                    return st[method](prepared, ...args);
                  };
                  if (method === 'delete') return (key) => {
                    const getReq = st.get(key);
                    getReq.onsuccess = () => {
                      const row = getReq.result;
                      if (row && row.sid) {
                        target.objectStore('tombstones').put({
                          id: name + '|' + row.sid, store: name, sid: row.sid,
                          at: new Date().toISOString(),
                        });
                        queueOutbox(t, name, 'delete', row.sid, null);
                      }
                    };
                    return st.delete(key);
                  };
                  const value = Reflect.get(st, method, st);
                  return typeof value === 'function' ? value.bind(st) : value;
                },
              });
            };
            const value = Reflect.get(target, prop, target);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
        try {
          result = workFn(facade, (e) => { fail = e || fail; });
        } catch (err) {
          fail = err;
          try { t.abort(); } catch (e2) { /* already aborted */ }
        }
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(fail || t.error);
        t.onabort = () => reject(fail || t.error || new Error('transaction aborted'));
      }));
    },

    /* ---------- cloud sync plumbing (used by cloud.js) ---------- */
    /* internal system writes (repairs/migrations) that must run even for a
       read-only account: wrapped work bypasses the viewer guard */
    systemWrite(fn) {
      systemWrites++;
      try { return Promise.resolve(fn()); } finally { systemWrites--; }
    },
    outboxList(limit) {
      return open().then((db) => new Promise((resolve, reject) => {
        const t = db.transaction('outbox', 'readonly');
        const req = t.objectStore('outbox').index('at').getAll(null, limit || 100);
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      }));
    },
    outboxCount() {
      return open().then((db) => new Promise((resolve, reject) => {
        const t = db.transaction('outbox', 'readonly');
        const req = t.objectStore('outbox').count();
        req.onsuccess = () => resolve(req.result || 0);
        req.onerror = () => reject(req.error);
      }));
    },
    outboxRemove(ids) {
      if (!ids || !ids.length) return Promise.resolve(0);
      return open().then((db) => new Promise((resolve, reject) => {
        const t = db.transaction('outbox', 'readwrite');
        const st = t.objectStore('outbox');
        ids.forEach((id) => st.delete(id));
        t.oncomplete = () => resolve(ids.length);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }));
    },
    getBySid(store, sid) {
      return open().then((db) => new Promise((resolve, reject) => {
        const t = db.transaction(store, 'readonly');
        let req;
        try { req = t.objectStore(store).index('sid').get(sid); }
        catch (e) { resolve(null); return; }
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      }));
    },
    /* silent write of rows that came from the cloud: no outbox entry, no
       re-stamped updatedAt, no tombstone.

       Two things matter for correctness here:
       1. identity is the record's sid, not its local key. A row that already
          exists locally under the same sid is updated IN PLACE, keeping the
          local key, so references on this device keep pointing at it.
       2. local keys of auto-increment stores (products, transactions,
          customers, rolls, audit, qualityissues) are per-device numbers. When
          an incoming record's number is already taken here by a different
          record, the number is dropped and the store assigns a fresh one, so
          a remote record can never overwrite an unrelated local one.
       3. one rejected record (for example a unique index on this device)
          must not throw away the rest of the batch. */
    applyRemote(store, items) {
      if (!items || !items.length) return Promise.resolve(0);
      if (store === 'settings') {
        return open().then((db) => new Promise((resolve, reject) => {
          const t = db.transaction('settings', 'readwrite');
          const st = t.objectStore('settings');
          let applied = 0;
          items.forEach((item) => {
            if (item.key == null) return;
            if (item.deleted) { st.delete(String(item.key)); applied++; return; }
            const rec = item.record || {};
            st.put({ key: String(item.key), value: rec.value, updatedAt: item.updated_at || rec.updatedAt });
            applied++;
          });
          t.oncomplete = () => resolve(applied);
          t.onerror = () => reject(t.error);
          t.onabort = () => reject(t.error || new Error('applyRemote aborted'));
        }));
      }
      return open().then((db) => new Promise((resolve, reject) => {
        /* phase 1: read what this device already holds, outside any write tx */
        const readTx = db.transaction(store, 'readonly');
        const readReq = readTx.objectStore(store).getAll();
        readReq.onerror = () => reject(readReq.error);
        readReq.onsuccess = () => {
          const keyPath = readTx.objectStore(store).keyPath;
          const existing = readReq.result || [];
          const bySid = new Map();
          const idsInUse = new Map();
          existing.forEach((row) => {
            if (row && row.sid) bySid.set(row.sid, row);
            if (row && row[keyPath] !== undefined) idsInUse.set(row[keyPath], row.sid || null);
          });

          /* phase 2: decide the writes in plain JS */
          const writes = [];
          items.forEach((item) => {
            if (item.deleted) {
              const row = item.sid ? bySid.get(item.sid) : null;
              if (row) writes.push({ del: row[keyPath] });
              return;
            }
            if (!item.record) return;
            const rec = Object.assign({}, item.record);
            const already = item.sid ? bySid.get(item.sid) : null;
            if (already) {
              rec[keyPath] = already[keyPath];          /* update in place */
            } else if (rec[keyPath] !== undefined && idsInUse.has(rec[keyPath])) {
              delete rec[keyPath];                      /* that number is taken: assign a fresh one */
            }
            writes.push({ rec: rec, sid: item.sid });
            if (rec[keyPath] !== undefined) idsInUse.set(rec[keyPath], item.sid || null);
          });
          if (!writes.length) { resolve(0); return; }

          /* phase 3: apply them in one transaction */
          const t = db.transaction(store, 'readwrite');
          const st = t.objectStore(store);
          let applied = 0;
          writes.forEach((w) => {
            let req;
            if (w.del !== undefined) req = st.delete(w.del);
            else req = st.put(w.rec);
            req.onsuccess = () => { applied++; };
            req.onerror = (e) => {
              /* keep the transaction alive: skip this record, keep the batch */
              try { e.preventDefault(); e.stopPropagation(); } catch (e2) { /* ignore */ }
            };
          });
          t.oncomplete = () => resolve(applied);
          t.onerror = () => reject(t.error);
          t.onabort = () => reject(t.error || new Error('applyRemote aborted'));
        };
      }));
    },
    deleteLocalBySid(store, sid) {
      return open().then((db) => new Promise((resolve, reject) => {
        const t = db.transaction(store, 'readwrite');
        const st = t.objectStore(store);
        const req = st.index('sid').get(sid);
        req.onsuccess = () => {
          if (req.result) st.delete(req.result[st.keyPath]);
        };
        t.oncomplete = () => resolve(true);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error || new Error('deleteLocalBySid aborted'));
      }));
    },

    /* ---------- settings ---------- */
    getSetting(key, fallback) {
      return DB.get('settings', key).then((v) => (v === undefined ? fallback : v.value));
    },
    setSetting(key, value) {
      return DB.put('settings', { key, value });
    },

    /* ---------- audit ---------- */
    logAudit(entry) {
      return DB.add('audit', Object.assign({ at: new Date().toISOString() }, entry));
    },
    getAudit(limit) {
      return DB.getAll('audit').then((rows) => {
        rows.sort((a, b) => (a.at < b.at ? 1 : -1));
        return limit ? rows.slice(0, limit) : rows;
      });
    },

    /* wipe everything (used only from explicit "reset" in settings and from
       restore, requires typed confirmation in the UI). Clears every store —
       including the v3 procurement stores — and resets all sequences. */
    /* Which account this device's store belongs to. Kept in localStorage so
       it is readable before the first open. */
    owner() { try { return global.localStorage.getItem('agrima.db.owner') || ''; } catch (e) { return ''; } },
    setOwner(id) { try { global.localStorage.setItem('agrima.db.owner', id || ''); } catch (e) { /* ignore */ } },

    /* Empty the given stores for an account switch. No tombstones and no
       outbox entries: nothing here may ever be pushed to the server as a
       deletion, because these rows belong to the account that just left. */
    hardClearStores(names) {
      const list = (names || []).filter(Boolean);
      if (!list.length) return Promise.resolve(0);
      return open().then((db) => new Promise((resolve, reject) => {
        const usable = list.filter((n) => db.objectStoreNames.contains(n));
        if (!usable.length) { resolve(0); return; }
        const t = db.transaction(usable, 'readwrite');
        usable.forEach((n) => t.objectStore(n).clear());
        t.oncomplete = () => resolve(usable.length);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error || new Error('clear aborted'));
      }));
    },

    wipeAll() {
      return Promise.all([
        DB.clear('products'), DB.clear('transactions'), DB.clear('audit'),
        DB.clear('rolls'), DB.clear('reels'), DB.clear('permits'),
        DB.clear('customers'), DB.clear('importlog'),
        DB.clear('suppliers'), DB.clear('purchases'),
        DB.clear('receives'), DB.clear('supreturns'),
        DB.clear('tombstones'), DB.clear('stockview'), DB.clear('qualityissues'),
        DB.clear('outbox'),
      ]).then(() => Promise.all([
        DB.setSetting('lastImport', null),
        DB.setSetting('docSeqTax', null),
        DB.setSetting('docSeqNontax', null),
        DB.setSetting('rollSeq', null),
        DB.setSetting('supplierSeq', null),
        DB.setSetting('purchaseSeq', null),
        DB.setSetting('returnSeq', null),
      ]));
    },

    /* Replace ONLY the balance-file scope (products + transactions). Used by
       the Excel "import & replace" flow: roll/reel details, permits,
       customers and all procurement stores survive — the dialog announces
       exactly this scope. Sequences self-heal from the new rows. */
    wipeBalanceScope() {
      return Promise.all([
        DB.clear('products'), DB.clear('transactions'),
      ]);
    },
  };

  global.DB = DB;

  /* Node export for automated tests */
  if (typeof module !== 'undefined' && module.exports) module.exports = DB;
})(typeof window !== 'undefined' ? window : globalThis);
