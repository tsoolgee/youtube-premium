// גרסת התוסף: הקוד רץ בעולם של הדף (MAIN) ומדבר עם bridge.js דרך אירועים.
// ההגדרות נשמרות גם ב-localStorage כדי שיהיו זמינות מיד בטעינת הדף.
const Platform = {
  kind: 'extension',
  load() {
    try { return JSON.parse(localStorage.getItem('ytu-settings')) || {}; } catch { return {}; }
  },
  save(s) {
    try { localStorage.setItem('ytu-settings', JSON.stringify(s)); } catch {}
    window.dispatchEvent(new CustomEvent('ytu:save', { detail: JSON.stringify(s) }));
  },
  onChange(cb) {
    window.addEventListener('ytu:settings', e => {
      try { cb(JSON.parse(e.detail)); } catch {}
    });
  },
  // תשובת /player כמשתמש המחובר (background.js). אין כזה בטמפרמונקי
  accountPlayer(query, signal) {
    return new Promise((resolve, reject) => {
      const n = Math.random().toString(36).slice(2);
      const done = (fn, v) => {
        clearTimeout(timer);
        window.removeEventListener('ytu:account-result', onResult);
        signal?.removeEventListener('abort', onAbort);
        fn(v);
      };
      const onResult = e => {
        let r;
        try { r = JSON.parse(e.detail); } catch { return; }
        if (r.n === n) done(resolve, r);
      };
      const onAbort = () => done(reject, new DOMException('Aborted', 'AbortError'));
      const timer = setTimeout(() => done(resolve, { error: 'timeout' }), 25000);
      window.addEventListener('ytu:account-result', onResult);
      signal?.addEventListener('abort', onAbort);
      window.dispatchEvent(new CustomEvent('ytu:account', { detail: JSON.stringify({ ...query, n }) }));
    });
  },
  onCommand(cb) {
    window.addEventListener('ytu:command', e => cb(String(e.detail)));
  },
};
