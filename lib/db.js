// IndexedDB: resume/cover-letter files and the application history.
// Used from the service worker and the options page (extension origin).
(function () {
  const JA = (self.JA = self.JA || {});
  let dbp;

  const open = () =>
    dbp ||
    (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('jobapply', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('files', { keyPath: 'id' });
        const h = d.createObjectStore('history', { keyPath: 'id', autoIncrement: true });
        h.createIndex('key', 'key');
        h.createIndex('date', 'date');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));

  const p = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const store = async (name, mode) => (await open()).transaction(name, mode).objectStore(name);

  JA.db = {
    // files: { id, label, kind: 'resume'|'cover', keywords, name, type, size, blob }
    putFile: async (f) => p((await store('files', 'readwrite')).put(f)),
    getFile: async (id) => p((await store('files', 'readonly')).get(id)),
    listFiles: async () => {
      const all = await p((await store('files', 'readonly')).getAll());
      return all.map(({ blob, ...meta }) => meta);
    },
    deleteFile: async (id) => p((await store('files', 'readwrite')).delete(id)),

    addHistory: async (rec) => p((await store('history', 'readwrite')).add(rec)),
    listHistory: async () => p((await store('history', 'readonly')).getAll()),
    // "seen" = a real attempt happened. 'filtered' (rejected by your filters) and 'dryrun' rows are only
    // informational, so they never block a later real application (e.g. after you loosen a filter).
    seen: async (key) => {
      const rows = await p((await store('history', 'readonly')).index('key').getAll(key));
      return rows.some((r) => r.status !== 'filtered' && r.status !== 'dryrun');
    },
    has: async (key) => (await p((await store('history', 'readonly')).index('key').count(key))) > 0,
    countApplied: async (date) => {
      const rows = await p((await store('history', 'readonly')).index('date').getAll(date));
      return rows.filter((r) => r.status === 'applied').length;
    },
    deleteHistory: async (id) => p((await store('history', 'readwrite')).delete(id)),
    // merge fields into one history record (e.g. { manualApplied: true })
    updateHistory: async (id, patch) => {
      const st = await store('history', 'readwrite');
      const cur = await p(st.get(id));
      if (!cur) return null;
      return p(st.put({ ...cur, ...patch }));
    },
    clearHistory: async () => p((await store('history', 'readwrite')).clear()),
    clearFiles: async () => p((await store('files', 'readwrite')).clear())
  };
})();
