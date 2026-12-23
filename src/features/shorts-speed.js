// ---------- מהירויות בשורטס ----------
// באתר של יוטיוב אין בשורטס שום בקרת מהירות (נבדק 23/12/2026, www ו-m), לכן אין מה להרחיב:
// כפתור "1x" בסרגל הפעולות (שכפול של כפתור יוטיוב, אותו עיצוב) פותח חלונית עם סליידר עד 4 וצ'יפים.
// המהירות שנבחרה נשמרת לשורט הבא, ונשכחת בריענון – כמו בסרטון רגיל.

const SS_ATTR = 'data-ytu-shorts-speed';
const SS_CHIPS = [0.5, 1, 1.25, 1.5, 2, 2.5, 3, 4];
const SS_ICON = 'M10 8v8l6-4-6-4Zm2-6a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16Z';
const ssLabel = r => +r.toFixed(2) + 'x';
let ssRate = null;    // מה שהמשתמש בחר בשורטס, או null
let ssPanel = null;   // { el, sync }
let ssOpener = null;

function ssSet(rate) {
  setRate(rate);
  const v = mainVideo() || video();
  if (v) ssRate = v.playbackRate;
  ssSync();
}

// שורט חדש: הנגן מתחיל ב-1 – מחזירים את הבחירה
function ssApply(e) {
  const v = e.target;
  if (!S.speed || ssRate == null || !onShorts() || !(v instanceof HTMLVideoElement) || v !== mainVideo()) return;
  if (document.querySelector('.html5-video-player.ad-showing') || v.playbackRate === ssRate) return;
  setRate(ssRate);
}
document.addEventListener('loadeddata', ssApply, true);
document.addEventListener('playing', ssApply, true);
document.addEventListener('ratechange', () => { if (onShorts()) ssSync(); }, true);

function ssIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [k, v] of [['viewBox', '0 0 24 24'], ['width', '24'], ['height', '24'], ['fill', 'currentColor'], ['aria-hidden', 'true']]) svg.setAttribute(k, v);
  svg.style.cssText = 'display:block;pointer-events:none';
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', SS_ICON);
  svg.append(path);
  return svg;
}

function ssSync() {
  const rate = currentRate();
  for (const b of document.querySelectorAll(`[${SS_ATTR}]`)) {
    const host = b.closest('button-view-model');
    setText(host && host.querySelector('.ytSpecButtonShapeWithLabelLabel span'), ssLabel(rate));
  }
  if (ssPanel) ssPanel.sync(rate);
}

// כהה תמיד, כמו התפריטים שמעל הסרטון
const SS_CSS = `
.ytu-ss { position: fixed; z-index: 2300; box-sizing: border-box; width: 264px; padding: 14px 16px 16px; border-radius: 12px;
  background: #282828; color: #f1f1f1;
  box-shadow: 0 4px 32px rgba(0,0,0,.25); font: 400 14px Roboto, Arial, sans-serif; }
.ytu-ss-now { text-align: center; font-size: 18px; font-weight: 500; margin-bottom: 8px; direction: ltr; }
.ytu-ss-row { display: flex; align-items: center; gap: 8px; direction: ltr; }
.ytu-ss-row input { flex: 1; min-width: 0; accent-color: currentColor; cursor: pointer; }
.ytu-ss button { border: 0; cursor: pointer; color: inherit; font: 500 14px Roboto, Arial, sans-serif;
  background: rgba(128,128,128,.25); }
.ytu-ss-row button { width: 32px; height: 32px; border-radius: 50%; font-size: 18px; line-height: 1; }
.ytu-ss-chips { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 12px; direction: ltr; }
.ytu-ss-chips button { height: 32px; border-radius: 8px; padding: 0; }
.ytu-ss-chips button[aria-pressed=true] { background: #f1f1f1; color: #0f0f0f; }
`;

function ssClose() {
  if (!ssPanel) return;
  ssPanel.el.remove();
  ssPanel = null;
  if (ssOpener) ssOpener.setAttribute('aria-expanded', 'false');
}

function ssOpen(btn) {
  if (ssPanel) return ssClose();
  if (!document.getElementById('ytu-ss-css')) {
    const css = h('style', { id: 'ytu-ss-css' });
    css.textContent = SS_CSS;
    document.head.append(css);
  }
  const now = h('div', { class: 'ytu-ss-now' });
  const slider = h('input', { type: 'range', min: '0.25', max: String(SPEED_MAX), step: '0.05', 'aria-label': uiText('מהירות הפעלה', 'Playback speed'),
    oninput: () => ssSet(+slider.value) });
  const step = (text, label, d) => h('button', { type: 'button', 'aria-label': label, onclick: () => ssSet(currentRate() + d) }, text);
  const chips = SS_CHIPS.map(r => h('button', { type: 'button', onclick: () => ssSet(r) }, ssLabel(r)));
  const el = h('div', { class: 'ytu-ss', role: 'dialog', 'aria-label': uiText('מהירות הפעלה', 'Playback speed') }, now,
    h('div', { class: 'ytu-ss-row' }, step('−', uiText('האטה', 'Slower'), -0.05), slider, step('+', uiText('האצה', 'Faster'), 0.05)),
    h('div', { class: 'ytu-ss-chips' }, chips));
  // גלילה, החלקה ומקשי חצים בחלונית לא מעבירים לשורט אחר ולא משהים אותו
  for (const t of ['wheel', 'touchstart', 'touchmove', 'touchend', 'pointerdown', 'mousedown', 'click', 'keydown', 'keyup']) {
    el.addEventListener(t, e => { if (e.key !== 'Escape') e.stopPropagation(); });
  }
  ssPanel = { el, sync: rate => {
    setText(now, rate.toFixed(2) + 'x');
    if (+slider.value !== rate) slider.value = String(rate);
    chips.forEach((c, i) => c.setAttribute('aria-pressed', String(Math.abs(SS_CHIPS[i] - rate) < 1e-6)));
  } };
  document.body.append(el);
  ssOpener = btn;
  btn.setAttribute('aria-expanded', 'true');
  ssSync();
  // לצד הכפתור, בצד שבו יש מקום, ותמיד בתוך המסך
  const b = btn.getBoundingClientRect(), p = el.getBoundingClientRect();
  const left = b.left + b.width / 2 > innerWidth / 2 ? b.left - p.width - 12 : b.right + 12;
  el.style.left = Math.max(8, Math.min(innerWidth - p.width - 8, left)) + 'px';
  el.style.top = Math.max(8, Math.min(innerHeight - p.height - 8, b.top + b.height / 2 - p.height / 2)) + 'px';
}

window.addEventListener('pointerdown', e => {
  if (ssPanel && !ssPanel.el.contains(e.target) && !(ssOpener && ssOpener.contains(e.target))) ssClose();
}, true);

window.addEventListener('keydown', e => {
  if (!onShorts() || !S.speed) return;
  if (e.key === 'Escape' && ssPanel) { speedIntercept(e); ssClose(); return; }
  // Shift+> / Shift+< כמו בסרטון רגיל
  if (!e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || isTyping(e)) return;
  const dir = e.key === '>' || e.code === 'Period' ? 1 : e.key === '<' || e.code === 'Comma' ? -1 : 0;
  if (!dir || !mainVideo()) return;
  speedIntercept(e);
  ssSet(currentRate() + dir * 0.25);
}, true);

function handleShortsSpeed() {
  const on = S.speed && onShorts();
  if (!on || (ssOpener && !ssOpener.isConnected)) ssClose();
  for (const bar of document.querySelectorAll('reel-action-bar-view-model')) {
    const mine = bar.querySelector(`[${SS_ATTR}]`);
    if (!on) { if (mine) mine.closest('button-view-model').remove(); continue; }
    if (mine) continue;
    // כפתור רגיל ופעיל (תגובות / שיתוף) – לא לייק, שהוא toggle, ולא רמיקס כשהוא מושבת
    const model = [...bar.children].filter(c => c.tagName === 'BUTTON-VIEW-MODEL' && c.querySelector('button:not([disabled])')).pop();
    if (!model) continue;
    const clone = model.cloneNode(true);
    const btn = clone.querySelector('button');
    const icon = btn.querySelector('.ytSpecButtonShapeNextIcon');
    if (!icon || !clone.querySelector('.ytSpecButtonShapeWithLabelLabel span')) continue;
    btn.setAttribute(SS_ATTR, '');
    btn.setAttribute('aria-label', uiText('מהירות הפעלה', 'Playback speed'));
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.setAttribute('aria-expanded', 'false');
    icon.replaceChildren(ssIcon());
    btn.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); ssOpen(btn); });
    model.after(clone);
  }
  if (on) ssSync();
}
