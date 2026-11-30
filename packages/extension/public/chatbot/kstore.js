// Moonly Stream · Chat IA: espacio propio de datos y mensajes, separado de los de Moonly Stream.
(() => {
  const P = 'kac.';
  const wrap = (area) => ({
    async get(k) {
      if (k == null) {
        const o = await area.get(null);
        return Object.fromEntries(Object.entries(o).filter(([x]) => x.startsWith(P)).map(([x, v]) => [x.slice(P.length), v]));
      }
      const ks = typeof k === 'string' ? [k] : Array.isArray(k) ? k : Object.keys(k);
      const o = await area.get(ks.map((x) => P + x));
      return Object.fromEntries(ks.filter((x) => (P + x) in o).map((x) => [x, o[P + x]]));
    },
    set: (o) => area.set(Object.fromEntries(Object.entries(o).map(([x, v]) => [P + x, v]))),
    remove: (k) => area.remove((Array.isArray(k) ? k : [k]).map((x) => P + x)),
    onChanged: {
      addListener(fn) {
        area.onChanged.addListener((ch) => {
          const m = {};
          for (const [x, v] of Object.entries(ch)) if (x.startsWith(P)) m[x.slice(P.length)] = v;
          if (Object.keys(m).length) fn(m);
        });
      }
    }
  });
  if (chrome.storage) { self.kstore = wrap(chrome.storage.local); self.ksession = wrap(chrome.storage.session); }
  self.kmsg = (m) => chrome.runtime.sendMessage({ ...m, ns: 'kac' });
})();
