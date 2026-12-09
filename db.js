// Tiny IndexedDB helper. All data stays on this device.
const DB = (() => {
  const NAME = 'fittrack';
  const VERSION = 3;
  const LOG_STORES = ['foodLog', 'exercise', 'weight', 'water', 'lifts'];
  // Every store that holds user data (used by backup and restore).
  const DATA_STORES = ['profiles', 'foods', 'workouts', ...LOG_STORES];
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open(NAME, VERSION);
      r.onupgradeneeded = () => {
        const db = r.result;
        const has = n => db.objectStoreNames.contains(n);
        if (!has('kv')) db.createObjectStore('kv');
        if (!has('profiles')) db.createObjectStore('profiles', { keyPath: 'id' });
        if (!has('foods')) db.createObjectStore('foods', { keyPath: 'id' });
        for (const s of LOG_STORES) {
          if (!has(s)) {
            const st = db.createObjectStore(s, { keyPath: 'id' });
            st.createIndex('byDay', ['profileId', 'date']);
            st.createIndex('byProfile', 'profileId');
          }
        }
        if (!has('photos')) db.createObjectStore('photos', { keyPath: 'id' });
        // v3: workout builder. 'workouts' = saved workout plans, 'lifts' (above) = logged workout sessions.
        if (!has('workouts')) db.createObjectStore('workouts', { keyPath: 'id' }).createIndex('byProfile', 'profileId');
      };
      r.onsuccess = () => { const db = r.result; db.onversionchange = () => db.close(); resolve(db); };
      r.onerror = () => reject(r.error);
    });
    return dbp;
  }

  const p = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  async function run(store, mode, fn) {
    const db = await open();
    const tx = db.transaction(store, mode);
    const result = await fn(tx.objectStore(store));
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
    return result;
  }

  return {
    LOG_STORES, DATA_STORES,
    get: (s, k) => run(s, 'readonly', st => p(st.get(k))),
    put: (s, v, k) => run(s, 'readwrite', st => p(k === undefined ? st.put(v) : st.put(v, k))),
    del: (s, k) => run(s, 'readwrite', st => p(st.delete(k))),
    all: s => run(s, 'readonly', st => p(st.getAll())),
    keys: s => run(s, 'readonly', st => p(st.getAllKeys())),
    byDay: (s, pid, date) => run(s, 'readonly', st => p(st.index('byDay').getAll([pid, date]))),
    byRange: (s, pid, from, to) => run(s, 'readonly', st => p(st.index('byDay').getAll(IDBKeyRange.bound([pid, from], [pid, to])))),
    byProfile: (s, pid) => run(s, 'readonly', st => p(st.index('byProfile').getAll(pid))),
  };
})();
