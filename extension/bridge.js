// רץ בעולם המבודד של התוסף: מעביר הגדרות ופקודות בין chrome.* לבין main.js שבדף.
// settings.js נטען לפניו (manifest), בשביל רשימת המפתחות.
const PAGE_KEYS = typeof SETTINGS !== 'undefined' ? SETTINGS.map(s => s.key) : [];

// רק מפתחות מוכרים (ערכים ישנים שנשארו באחסון מגרסאות קודמות לא עוברים לדף)
const known = settings => Object.fromEntries(Object.entries(settings || {}).filter(([k]) => PAGE_KEYS.includes(k)));

const push = settings => {
  const safe = known(settings);
  try { localStorage.setItem('ytu-settings', JSON.stringify(safe)); } catch {}
  window.dispatchEvent(new CustomEvent('ytu:settings', { detail: JSON.stringify(safe) }));
};

chrome.storage.local.get('settings', r => push(r.settings || {}));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings) push(changes.settings.newValue || {});
});

// הדף שומר רק מפתחות מוכרים של ההגדרות
window.addEventListener('ytu:save', e => {
  let incoming;
  try { incoming = JSON.parse(e.detail); } catch { return; }
  if (!incoming || typeof incoming !== 'object') return;
  try { chrome.storage.local.set({ settings: known(incoming) }); } catch {}
});

// ניסיון הורדה אחרון עם החשבון המחובר: הבקשה יוצאת מ-background.js, והדף מקבל רק את התשובה של יוטיוב
window.addEventListener('ytu:account', e => {
  let q;
  try { q = JSON.parse(e.detail); } catch { return; }
  if (!q || !q.n) return;
  const answer = r => window.dispatchEvent(new CustomEvent('ytu:account-result', { detail: JSON.stringify({ ...r, n: q.n }) }));
  try {
    chrome.runtime.sendMessage({ ytu: 'account-player', query: q }, r => answer(chrome.runtime.lastError || !r ? { error: 'no background' } : r));
  } catch { answer({ error: 'no background' }); } // התוסף רוענן והדף עוד ישן
});

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (!msg) return;
  // הפקודה היחידה מחלון התוסף: פתיחת דיאלוג ההורדה בלשונית
  if (msg.ytu === 'download') window.dispatchEvent(new CustomEvent('ytu:command', { detail: 'download' }));
  reply({ ok: true });
});
