// בדיקות לפותר ה-JS (src/features/solver.js) בלי דפדפן: node test/solver.test.js [--live]
// --live: גם על הנגן הנוכחי של יוטיוב – הפתרון בארגז החול חייב להיות זהה להרצה הישירה של ejs.
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(root + '/solver/manifest.json', 'utf8'));
const file = f => fs.readFileSync(root + '/solver/' + f.name);
const builtin = { manifest, lib: file(manifest.files.lib).toString(), core: file(manifest.files.core).toString() };

function context(over = {}) {
  const store = {}, cache = {};
  const ctx = {
    SOLVER_BUILTIN: builtin, console, setTimeout, Response, crypto: crypto.webcrypto, structuredClone, TextDecoder, TextEncoder, URL, URLSearchParams, atob, btoa,
    nextTask: () => Promise.resolve(), ytOrigin: () => 'https://www.youtube.com',
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    caches: { open: async () => ({ match: async k => cache[k], put: async (k, r) => { cache[k] = r; } }) },
    ...over,
  };
  ctx.window = ctx;
  ctx.location = { href: 'https://www.youtube.com/watch?v=x' };
  vm.createContext(ctx);
  // ב-vm הגלובלים של השפה לא מופיעים על האובייקט עצמו כמו ב-window
  vm.runInContext('for (const k of Object.getOwnPropertyNames(globalThis)) if (!Object.prototype.hasOwnProperty.call(window, k)) window[k] = globalThis[k];', ctx);
  vm.runInContext("(() => { 'use strict';" + fs.readFileSync(root + '/src/features/solver.js', 'utf8')
    + ';Object.assign(window, { solverValid, solverCompile, solverSolve, solverFormats, solverRefresh, solverEval, solverPlayer, currentPack: () => solverPack }); })()', ctx);
  return ctx;
}
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const plain = x => JSON.parse(JSON.stringify(x));

async function offline() {
  for (const f of Object.values(manifest.files)) assert.strictEqual(sha(file(f)), f.sha256, f.name);
  const ctx = context();
  assert(ctx.solverValid(manifest));
  assert(!ctx.solverValid({ ...manifest, files: { lib: { name: '../x.js', sha256: 'a' }, core: manifest.files.core } }));
  assert(manifest.clients.some(c => c.js), 'יש לקוח שמשתמש בפותר');
  assert.strictEqual(typeof ctx.solverCompile(builtin), 'function');
  assert.strictEqual(ctx.location.href, 'https://www.youtube.com/watch?v=x', 'הדף לא ניווט');

  // עדכון: מותקן רק כשהוא חדש יותר, הגיבוב תואם והוא עולה
  const serve = (m, body) => async url => {
    const text = url.includes('manifest.json') ? JSON.stringify(m) : body;
    return new Response(text);
  };
  const core2 = builtin.core + '\n// v2';
  const next = (body, updated) => ({ ...manifest, version: '9.9.9', updated, files: { lib: manifest.files.lib, core: { name: 'c.js', sha256: sha(body) } } });
  let c = context({ fetch: serve(next(core2, '2999-01-01T00:00:00Z'), core2) });
  assert.strictEqual(await c.solverRefresh(), true);
  assert.strictEqual(c.currentPack().manifest.version, '9.9.9');
  assert.strictEqual(await c.solverRefresh(), false, 'לא בודקים שוב מיד');
  c = context({ fetch: serve(next(core2, '2000-01-01T00:00:00Z'), core2) });
  assert.strictEqual(await c.solverRefresh(), false, 'ישן יותר');
  c = context({ fetch: serve(next(core2, '2999-01-01T00:00:00Z'), core2 + 'x') });
  assert.strictEqual(await c.solverRefresh(), false, 'גיבוב שגוי');
  c = context({ fetch: serve(next('syntax error(', '2999-01-01T00:00:00Z'), 'syntax error(') });
  assert.strictEqual(await c.solverRefresh(), false, 'קוד שבור');
  assert.strictEqual(c.currentPack().manifest.version, manifest.version);
  c = context({ fetch: async () => { throw new Error('offline'); } });
  assert.strictEqual(await c.solverRefresh(true), false);
}

async function live() {
  const curl = url => execFileSync('curl', ['-sfL', '-m', '40', '--retry', '2', url], { maxBuffer: 1e8 }).toString();
  const id = curl('https://www.youtube.com/iframe_api').match(/player\\?\/([0-9a-f]{8,})/)[1];
  const direct = (0, eval)(`(() => { ${builtin.lib}\nfunction require(n) { return (lib.lib || lib)[n]; }\n${builtin.core}\nreturn typeof jsc === 'function' ? jsc : jsc.default; })()`);
  const sig = 'AJfQdSswRQIhAKq7Zb0m3nT5xYcW9uVd2LrEoPi8sHgF1jXkM6vCwNaBAiB4tRzQeUyO7lDpGhKfS0xJmV3nWc5bTqLrYi2oEuPa8g=='.replace(/=/g, '%3D');
  const challenges = { n: ['ZdZIqFPQK-Ty8wId', '4GMrWHyKI5cEvhDO'], sig: [decodeURIComponent(sig)] };
  for (const [suffix, file] of Object.entries(manifest.players.paths)) {
    const code = curl(`https://www.youtube.com/s/player/${id}/${file}`);
    const ctx = context({ ytcfg: { get: k => ({ PLAYER_JS_URL: `/s/player/${id}/x/base.js`, STS: '20000' + suffix })[k] }, fetch: async () => new Response(code) });
    const p = await ctx.solverPlayer();
    assert.strictEqual(String(p.sts).slice(5), suffix, 'STS מתאים לגרסת הנגן');
    const t = Date.now();
    const ours = ctx.solverSolve(p, challenges);
    const first = Date.now() - t;
    const again = ctx.solverSolve(p, challenges); // מהעותק המוכן
    assert.strictEqual(ctx.location.href, 'https://www.youtube.com/watch?v=x', 'הדף לא ניווט');
    const loc = globalThis.location;
    const raw = plain(direct({ type: 'player', player: code, requests: [{ type: 'n', challenges: challenges.n }, { type: 'sig', challenges: challenges.sig }] })).responses;
    globalThis.location = loc;
    for (const r of [ours, again]) {
      for (const n of challenges.n) assert.strictEqual(r.n.get(n), raw[0].data[n]);
      for (const s of challenges.sig) { assert.strictEqual(r.sig.get(s), raw[1].data[s]); assert.notStrictEqual(r.sig.get(s), s); }
    }
    // פורמט שלם: כתובת מוכנה עם n וחתימה מפוענחים
    const f = { signatureCipher: new URLSearchParams({ s: challenges.sig[0], sp: 'sig', url: 'https://r1.googlevideo.com/videoplayback?itag=18&n=' + challenges.n[0] }).toString() };
    await ctx.solverFormats([f], p);
    const u = new URL(f.url);
    assert.strictEqual(u.searchParams.get('n'), raw[0].data[challenges.n[0]]);
    assert.strictEqual(u.searchParams.get('sig'), raw[1].data[challenges.sig[0]]);
    console.log(`player ${id} "${suffix}" sts ${p.sts}: ${first}ms, n -> ${u.searchParams.get('n')}`);
  }
}

(async () => {
  await offline();
  if (process.argv.includes('--live')) await live();
  console.log('solver.test.js: ok (ejs ' + manifest.version + ')');
})().catch(e => { console.error(e); process.exit(1); });
