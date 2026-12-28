// ---------- הורדה עם החשבון שמחובר בדפדפן (רק בתוסף המלא) ----------
// הניסיון האחרון, אחרי שכל הדרכים בלי עוגיות נכשלו (download.js). חיבור שיוטיוב מסמן כ"בוט" מקבל קישורים
// רק מלקוח הטלוויזיה, עם העוגיות, כותרת חתומה ו-User-Agent של טלוויזיה – ואת האחרון דף רגיל לא יכול לשנות.
// העוגיות נשלחות ליוטיוב בלבד (כתובת קבועה), ולא עוברות לדף: הוא מקבל רק את התשובה.
const ORIGIN = 'https://www.youtube.com';
const PLAYER = ORIGIN + '/youtubei/v1/player?prettyPrint=false';
const RULE_ID = 1;

const text = (v, max = 200) => (typeof v === 'string' && v.length <= max && /^[\x20-\x7e]*$/.test(v) ? v : '');

async function sha1(s) {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

const cookie = async name => (await chrome.cookies.get({ url: ORIGIN + '/', name }))?.value || '';

// כמו _get_sid_authorization_header של yt-dlp. '' = אין חשבון מחובר
async function authorization(userSession) {
  const [login, sid, p1, p3] = await Promise.all(['LOGIN_INFO', 'SAPISID', '__Secure-1PAPISID', '__Secure-3PAPISID'].map(cookie));
  if (!login) return '';
  const now = Math.floor(Date.now() / 1000);
  const out = [];
  for (const [scheme, value] of [['SAPISIDHASH', sid || p3], ['SAPISID1PHASH', p1], ['SAPISID3PHASH', p3]]) {
    if (!value) continue;
    const hash = await sha1([userSession, now, value, ORIGIN].filter(Boolean).join(' '));
    out.push(`${scheme} ${now}_${hash}${userSession ? '_u' : ''}`);
  }
  return out.join(' ');
}

// רק לבקשות של התוסף עצמו (לא של לשוניות): ה-User-Agent של הלקוח ומקור של יוטיוב
function setHeaders(userAgent) {
  return chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [RULE_ID],
    addRules: [{
      id: RULE_ID,
      condition: { urlFilter: '|' + ORIGIN + '/youtubei/v1/player', tabIds: [-1], initiatorDomains: [chrome.runtime.id], resourceTypes: ['xmlhttprequest'] },
      action: { type: 'modifyHeaders', requestHeaders: [
        { header: 'user-agent', operation: 'set', value: userAgent },
        { header: 'origin', operation: 'set', value: ORIGIN },
      ] },
    }],
  });
}

async function accountPlayer(q) {
  if (!/^[\w-]{11}$/.test(q.videoId || '')) return { error: 'bad id' };
  const auth = await authorization(text(q.userSession));
  if (!auth) return { error: 'signed out' };
  const client = {};
  for (const [k, v] of Object.entries(q.client || {})) if (/^\w{1,30}$/.test(k) && text(v)) client[k] = v;
  const userAgent = text(q.userAgent, 300);
  if (!client.clientName || !client.clientVersion || !userAgent) return { error: 'bad client' };
  await setHeaders(userAgent);
  const headers = {
    'content-type': 'application/json',
    Authorization: auth,
    'X-Origin': ORIGIN,
    'X-Goog-AuthUser': /^\d{1,2}$/.test(q.authUser) ? String(q.authUser) : '0',
    'X-Youtube-Bootstrap-Logged-In': 'true',
    'X-YouTube-Client-Name': String(+q.headerId || 7),
    'X-YouTube-Client-Version': client.clientVersion,
  };
  if (text(q.pageId)) headers['X-Goog-PageId'] = q.pageId;
  if (text(q.visitor, 1000)) headers['X-Goog-Visitor-Id'] = q.visitor;
  const r = await fetch(PLAYER, {
    method: 'POST', credentials: 'include', headers, signal: AbortSignal.timeout(20000),
    body: JSON.stringify({
      context: { client: { ...client, hl: text(q.hl, 10) || 'he' } }, videoId: q.videoId, contentCheckOk: true, racyCheckOk: true,
      playbackContext: { contentPlaybackContext: { html5Preference: 'HTML5_PREF_WANTS', signatureTimestamp: +q.sts || 0 } },
    }),
  });
  if (!r.ok) return { error: 'http', status: r.status };
  return { data: await r.json() };
}

let last = Promise.resolve(); // אחת-אחת: חוק הכותרות משותף
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || msg.ytu !== 'account-player' || sender.id !== chrome.runtime.id) return;
  if (!/^https:\/\/(www|m|music)\.youtube\.com\//.test(sender.url || '')) return;
  // חלון פרטי: העוגיות כאן הן של החלון הרגיל – לא מערבבים חשבונות
  if (sender.tab?.incognito) { reply({ error: 'incognito' }); return; }
  last = last.then(() => accountPlayer(msg.query || {})).catch(e => ({ error: String(e && e.message || e).slice(0, 200) })).then(reply);
  return true;
});
