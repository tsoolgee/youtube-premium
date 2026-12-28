// ---------- פותר ה-JS של יוטיוב (yt-dlp/ejs) ----------
// חלק מהלקוחות של יוטיוב מחזירים קישורים עם חתימה (s) ופרמטר n שצריך לפענח עם הקוד של הנגן עצמו.
// הפענוח נעשה ב-ejs, הפותר הרשמי של yt-dlp. הקבצים יושבים ב-solver/ שבריפו, ו-workflow יומי
// (update-solver.yml) מביא לשם כל גרסה חדשה ש-yt-dlp עבר אליה. מכאן התוסף מושך אותם לבד, כך שגם
// כשיוטיוב משנה את הנגן לא צריך להתקין גרסה חדשה של התוסף.
// SOLVER_BUILTIN (build.py) הוא העותק שבחבילה: גיבוי כשאין רשת או כשהעדכון לא תקין.

const SOLVER_BASE = 'https://raw.githubusercontent.com/tsoolgee/youtube-premium/main/solver/';
const SOLVER_CACHE = 'ytu-solver';
const SOLVER_CACHE_KEY = '/ytu-solver.json';
const SOLVER_AT_KEY = 'ytu-solver-at';
const SOLVER_EVERY = 6 * 60 * 60 * 1000;
const SOLVER_FORCED = 5 * 60 * 1000; // גם אחרי כישלון לא בודקים יותר מפעם בחמש דקות

let solverPack = SOLVER_BUILTIN;   // { manifest, lib, core }
let solverLoaded = null;           // Promise: העותק השמור נקרא
let solverRun = null;              // הפותר אחרי הידור, של solverPack
const solverPlayers = new Map();   // כתובת הנגן → { sts, code, prepared }

const solverValid = m => !!m && m.format === 1 && typeof m.version === 'string' && typeof m.updated === 'string'
  && Array.isArray(m.clients) && !!m.players && ['lib', 'core'].every(k => m.files && m.files[k]
    && /^[\w.-]+\.js$/.test(m.files[k].name) && /^[0-9a-f]{64}$/.test(m.files[k].sha256));

function solverUse(pack) {
  solverPack = pack;
  solverRun = null;
  for (const p of solverPlayers.values()) p.prepared = null;
}

// ---------- הרצה ----------

// יוטיוב אוכף Trusted Types וחוסם Worker מ-blob (ה-CSP שלו), לכן מהדרים בדף עצמו דרך policy.
let solverPolicy = null;
function solverEval(code) {
  const tt = window.trustedTypes;
  if (tt && !solverPolicy) solverPolicy = tt.createPolicy('ytu-solver', { createScript: s => s });
  return (0, eval)(tt ? solverPolicy.createScript(code) : code); // eval עקיף: scope גלובלי, בלי strict
}

const SOLVER_INTRINSICS = ['Object', 'Array', 'String', 'Number', 'Boolean', 'Symbol', 'BigInt', 'Math', 'Date', 'JSON', 'RegExp',
  'Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'EvalError', 'URIError', 'AggregateError',
  'Map', 'Set', 'WeakMap', 'WeakSet', 'WeakRef', 'FinalizationRegistry', 'Promise', 'Proxy', 'Reflect', 'Intl', 'ArrayBuffer', 'DataView',
  'Uint8Array', 'Int8Array', 'Uint8ClampedArray', 'Uint16Array', 'Int16Array', 'Uint32Array', 'Int32Array',
  'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array', 'parseInt', 'parseFloat', 'isNaN', 'isFinite',
  'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI', 'escape', 'unescape',
  'NaN', 'Infinity', 'URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder', 'atob', 'btoa'];

// "גלובלי" מדומה לקוד הנגן. חובה: ejs כותב ל-globalThis.location, ובדף אמיתי זה מנווט ממנו החוצה.
// הקוד גם לא רואה את document, fetch והעוגיות של הדף (הגנה מטעויות, לא גבול אבטחה מוחלט).
function solverGlobal() {
  const g = Object.create(null);
  for (const k of SOLVER_INTRINSICS) if (typeof window[k] !== 'undefined') g[k] = window[k];
  g.globalThis = g.window = g.self = g;
  g.console = { log() {}, warn() {}, error() {}, info() {}, debug() {} };
  // הנגן בודק רק את Function.prototype; להדר קוד נוסף הוא לא אמור
  g.Function = function () { throw new Error('solver: Function is not available'); };
  g.Function.prototype = Function.prototype;
  g.setTimeout = g.setInterval = () => 0;
  g.clearTimeout = g.clearInterval = () => {};
  // כל שם חופשי בקוד נפתר כאן, ולא בחלון האמיתי
  const scope = new Proxy(g, { has: (t, k) => k !== '_result' && k !== '_g', get: (t, k) => (k === Symbol.unscopables ? undefined : t[k]) });
  return { g, scope };
}

function solverCompile(pack) {
  const make = solverEval('(function (Function, globalThis, window, self, document, location, fetch, XMLHttpRequest) {\n' + pack.lib
    + '\nfunction require(name) { const r = (lib.lib || lib)[name]; if (!r) throw new Error("Missing library: " + name); return r; }\n'
    + pack.core + '\nreturn typeof jsc === "function" ? jsc : jsc.default;\n})');
  // ejs מריץ את הנגן עם Function("_result", code) – כאן זה עובר לגלובלי המדומה
  const sandboxed = (param, code) => {
    if (param !== '_result') throw new Error('solver: unexpected Function call');
    const { g, scope } = solverGlobal();
    const fn = solverEval('(function (_scope, _g, _result) { with (_scope) { (function () {\n' + code + '\n}).call(_g); } })');
    return result => fn(scope, g, result);
  };
  const run = make(sandboxed, {});
  if (typeof run !== 'function') throw new Error('solver: bad core');
  return run;
}

// ---------- הנגן ----------

// הכתובת של הנגן שהדף עצמו משתמש בו, בגרסה ("variant") שהפותר תומך בה
// forceSuffix: לקוח שיוטיוב מצפה ממנו לנגן מסוים (FORCE_STS_SUFFIX של yt-dlp), ולא לזה של הדף
async function solverPlayer(signal, forceSuffix) {
  await solverReady();
  let url = '', sts = 0;
  try {
    url = window.ytcfg.get('PLAYER_JS_URL')
      || Object.values(window.ytcfg.get('WEB_PLAYER_CONTEXT_CONFIGS') || {}).map(c => c && c.jsUrl).find(Boolean) || '';
    sts = +window.ytcfg.get('STS') || 0;
  } catch {}
  let id = (url.match(/\/s\/player\/([0-9a-f]{8,})\//i) || [])[1];
  if (!id) {
    const r = await fetch(ytOrigin() + '/iframe_api', { signal, credentials: 'omit' });
    id = ((await r.text()).match(/player\\?\/([0-9a-f]{8,})/i) || [])[1];
    if (!id) throw new Error('solver: no player id');
  }
  const { players } = solverPack.manifest;
  const suffix = forceSuffix || String(sts).slice(5);
  const path = (players.overrides || {})[id + '.' + suffix] || players.paths[suffix] || players.paths[''];
  const full = ytOrigin() + '/s/player/' + id + '/' + path;
  let p = solverPlayers.get(full);
  if (!p) {
    const r = await fetch(full, { signal, credentials: 'omit' });
    if (!r.ok) throw new Error('solver: player ' + r.status);
    const code = await r.text();
    // חותמת הזמן חייבת להיות של אותו קובץ נגן שבו מפענחים
    const found = +(code.match(/(?:signatureTimestamp|sts)\s*:\s*(\d{5,8})/) || [])[1];
    if (!found) throw new Error('solver: no signature timestamp');
    p = { sts: found, code, prepared: null };
    solverPlayers.clear(); // הקוד שוקל כמה מגה – שומרים רק אחד
    solverPlayers.set(full, p);
  }
  return p;
}

// challenges: { n: [...], sig: [...] } → { n: Map, sig: Map }
function solverSolve(p, challenges) {
  if (!solverRun) solverRun = solverCompile(solverPack);
  const requests = ['n', 'sig'].filter(t => challenges[t].length).map(type => ({ type, challenges: challenges[type] }));
  const out = solverRun(p.prepared
    ? { type: 'preprocessed', preprocessed_player: p.prepared, requests }
    : { type: 'player', player: p.code, output_preprocessed: true, requests });
  const res = { n: new Map(), sig: new Map() };
  requests.forEach((q, i) => {
    const a = out.responses[i];
    if (a.type !== 'result') throw new Error('solver: ' + String(a.error).slice(0, 200));
    for (const c of q.challenges) {
      const v = a.data[c];
      // פותר שלא התאים לנגן מחזיר לפעמים את הקלט כמו שהוא – זה כישלון, לא פתרון
      if (typeof v !== 'string' || !v || (q.type === 'n' && (v === c || v.endsWith(c)))) throw new Error('solver: bad ' + q.type);
      res[q.type].set(c, v);
    }
  });
  if (out.preprocessed_player) p.prepared = out.preprocessed_player;
  return res;
}

// ממלא url מוכן בכל פורמט שהגיע עם signatureCipher או עם n
async function solverFormats(formats, p) {
  const jobs = [];
  for (const f of formats) {
    const q = f.url ? null : new URLSearchParams(f.signatureCipher || f.cipher || '');
    const raw = f.url || q.get('url');
    if (!raw) continue;
    const u = new URL(raw);
    jobs.push({ f, u, n: u.searchParams.get('n'), s: q && q.get('s'), sp: (q && q.get('sp')) || 'signature' });
  }
  if (!jobs.length) return;
  const uniq = k => [...new Set(jobs.map(j => j[k]).filter(Boolean))];
  await nextTask(); // הפענוח תופס את הדף לרגע – נותנים להודעת "מתכוננים" להופיע לפניו
  const challenges = { n: uniq('n'), sig: uniq('s') };
  let res;
  try { res = solverSolve(p, challenges); } catch (e) {
    // עדכון שלא עובד: חוזרים לעותק שבחבילה
    if (solverPack === SOLVER_BUILTIN) throw e;
    solverUse(SOLVER_BUILTIN);
    res = solverSolve(p, challenges);
  }
  for (const { f, u, n, s, sp } of jobs) {
    if (n) u.searchParams.set('n', res.n.get(n));
    if (s) u.searchParams.set(sp, res.sig.get(s));
    f.url = u.toString();
  }
}

// ---------- עדכון עצמי ----------

function solverReady() {
  return solverLoaded || (solverLoaded = (async () => {
    try {
      const hit = await (await caches.open(SOLVER_CACHE)).match(SOLVER_CACHE_KEY);
      const pack = hit && await hit.json();
      // תוסף שהתעדכן עשוי להביא עותק חדש יותר מזה ששמור
      if (pack && solverValid(pack.manifest) && pack.manifest.updated > solverPack.manifest.updated) solverUse(pack);
    } catch {}
  })());
}

async function solverFile(file) {
  const r = await fetch(SOLVER_BASE + file.name + '?v=' + file.sha256.slice(0, 12), { credentials: 'omit' });
  if (!r.ok) throw new Error('solver: ' + r.status);
  const buf = await r.arrayBuffer();
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join('');
  if (hash !== file.sha256) throw new Error('solver: hash mismatch');
  return new TextDecoder().decode(buf);
}

// מחזיר true רק אם הותקן משהו חדש. force: אחרי כישלון הורדה
let solverBusy = null;
function solverRefresh(force) {
  return solverBusy || (solverBusy = (async () => {
    await solverReady();
    let at = 0;
    try { at = +localStorage.getItem(SOLVER_AT_KEY) || 0; } catch {}
    const age = Date.now() - at;
    if (age >= 0 && age < (force ? SOLVER_FORCED : SOLVER_EVERY)) return false;
    const r = await fetch(SOLVER_BASE + 'manifest.json', { cache: 'no-store', credentials: 'omit' });
    if (!r.ok) return false;
    const manifest = await r.json();
    if (!solverValid(manifest)) return false;
    const cur = solverPack;
    if (manifest.updated > cur.manifest.updated) {
      const get = k => (manifest.files[k].sha256 === cur.manifest.files[k].sha256 ? cur[k] : solverFile(manifest.files[k]));
      const [lib, core] = await Promise.all([get('lib'), get('core')]);
      const pack = { manifest, lib, core };
      if (lib !== cur.lib || core !== cur.core) solverCompile(pack); // לא מחליפים לעותק שלא עולה
      await (await caches.open(SOLVER_CACHE)).put(SOLVER_CACHE_KEY, new Response(JSON.stringify(pack), { headers: { 'content-type': 'application/json' } }));
      solverUse(pack);
    }
    try { localStorage.setItem(SOLVER_AT_KEY, String(Date.now())); } catch {}
    return manifest.updated > cur.manifest.updated;
  })().catch(() => false).finally(() => { solverBusy = null; }));
}

// הלקוחות ש-yt-dlp משתמש בהם היום, מתוך המניפסט המתעדכן
const solverClients = () => solverPack.manifest.clients.map(c => ({ ...c.client, headerId: String(c.headerId), needsJs: !!c.js }));
// הלקוחות שלו למשתמש מחובר – רק לתוסף המלא (dlAccountPlayer)
const solverAccountClients = () => (Array.isArray(solverPack.manifest.accountClients) ? solverPack.manifest.accountClients : []);
