// Small DOM helpers shared by all views. Text is always set via textContent (no innerHTML),
// so content from JSON files can never inject markup.

import { displayPercent } from '../stats.js';

/**
 * Creates an element.
 * @param {string} tag
 * @param {object} [attrs] attributes; `class`, `text`, `on<Event>` handlers, boolean attributes
 * @param {...(Node|string|null|false)} children
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'text') el.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

const percentFormat = new Intl.NumberFormat('de-DE', { style: 'percent', maximumFractionDigits: 0 });
const numberFormat = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });

/** Like parent.append(), but skips null/undefined/false (native append would print "null"). */
export function append(parent, ...children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    parent.append(child);
  }
}

/** 0.756 -> "76 %"; null -> "–" */
export function formatPercent(rate) {
  return rate === null || rate === undefined ? '–' : percentFormat.format(displayPercent(rate) / 100);
}

/** 1428 -> "1.428"; 7.3 -> "7,3" */
export function formatNumber(value) {
  return numberFormat.format(value);
}

/** plural(1, 'Karte', 'Karten') -> "1 Karte"; plural(1200, …) -> "1.200 Karten" */
export function plural(n, one, many) {
  return `${formatNumber(n)} ${n === 1 ? one : many}`;
}

/** Moves the focus to the view's heading after its content was replaced (it would fall back to <body>). */
export function focusHeading(root) {
  const h1 = root.querySelector('h1');
  h1?.setAttribute('tabindex', '-1');
  h1?.focus({ preventScroll: true });
}

/** Runs `redraw` and puts the focus back on the same control (found by id, or the checked radio by name). */
export function keepFocus(root, redraw) {
  const el = document.activeElement;
  const selector = el?.id ? `#${CSS.escape(el.id)}` : el?.name ? `[name="${CSS.escape(el.name)}"]:checked` : null;
  redraw();
  // Focusing a new <select> could open its picker again on touch devices.
  if (!selector || (el.tagName === 'SELECT' && !window.matchMedia('(pointer: fine)').matches)) return;
  root.querySelector(selector)?.focus({ preventScroll: true });
}

/** Cancels an open confirm dialog when what it asks about is gone (view left, time is up). */
export function cancelDialog() {
  const dialog = document.getElementById('confirm-dialog');
  if (dialog?.open) dialog.close();
}

/**
 * '2026-11-19' -> 'am 19.11.2026' ('heute'/'morgen' relative to `today`).
 * Pure string arithmetic on YYYY-MM-DD, no time zone involved.
 */
export function formatDay(day, today) {
  if (day === today) return 'heute';
  const [y, m, d] = day.split('-');
  const t = new Date(Date.UTC(...today.split('-').map((v, i) => Number(v) - (i === 1 ? 1 : 0))));
  t.setUTCDate(t.getUTCDate() + 1);
  if (t.toISOString().slice(0, 10) === day) return 'morgen';
  return `am ${d}.${m}.${y}`;
}

export const LIGHT_LABELS = {
  green: 'sicher (ab 80 %)',
  yellow: 'teilweise (50–79 %)',
  red: 'üben (unter 50 %)',
  grey: 'zu wenig Daten (unter 5 Versuche)',
};

export const DIFFICULTY_LABELS = { 1: 'leicht', 2: 'mittel', 3: 'schwer' };

/** Colored dot with an accessible text label. */
export function trafficDot(light) {
  return h('span', { class: `light light-${light}`, role: 'img', 'aria-label': `Ampel: ${LIGHT_LABELS[light]}` });
}

/**
 * The first tap swaps the content; the second tap of a double tap must not trigger what only now
 * appears under the finger: a link that leaves the quiz, "Nächste Frage" or "Gewusst". Buttons are
 * only blocked for taps, so quick mouse and keyboard users (detail 0) are not slowed down.
 */
export function ignoreSecondTap(e) {
  let touched = false; // WebKit reports the click of a tap as "mouse", only its pointerdown says "touch"
  const down = (next) => { touched = next.pointerType === 'touch'; };
  const off = () => {
    document.removeEventListener('pointerdown', down, true);
    document.removeEventListener('click', stop, true);
  };
  const stop = (next) => {
    off();
    const tap = touched || (next.detail > 0 && next.pointerType !== 'mouse');
    if (!next.target.closest?.(tap ? 'a, button' : 'a') || Math.hypot(next.clientX - e.clientX, next.clientY - e.clientY) > 25) return;
    next.preventDefault();
    next.stopPropagation();
  };
  document.addEventListener('pointerdown', down, true);
  document.addEventListener('click', stop, true);
  setTimeout(off, 400);
}

/** What a tap presses: the key of the control, or null beside all controls. */
function controlAt(target) {
  const el = target?.closest?.('button, a, input, select, textarea, label, summary, [role="button"], [data-key]');
  return el ? el.id || el.dataset.key || el.getAttribute('aria-label') || el.textContent : null;
}

let blocked = false;
/** For what follows the touch itself and not the click (slider): is this the second tap that must not count? */
export const isTapBlocked = () => blocked;

/**
 * For views that are drawn anew after almost every tap (Werkstatt): the second tap of a double tap presses nothing if
 * the page has moved something else under the finger. On the same control it counts, so „+“ can be tapped quickly.
 * A deliberate second tap comes later but hits the same spot: exactly there it is held back a little longer.
 * Started once for the whole app; `applies()` tells whether such a view is open. It also counts on the way in and out.
 */
export function guardSecondTap(applies) {
  let last = null; // the last tap: { key, x, y, here, time }
  let tap = null;
  const near = (e) => last && (last.here || applies()) && Math.hypot(e.clientX - last.x, e.clientY - last.y) <= (e.timeStamp - last.time < 400 ? 25 : e.timeStamp - last.time < 1200 ? 8 : -1);
  const watch = (e) => {
    if (e.type === 'keydown' || (e.type === 'pointerdown' && e.pointerType === 'mouse')) { last = null; blocked = false; return; } // something else in between
    if (e.type === 'pointerdown' && e.isPrimary) {
      const key = controlAt(e.target);
      // Also beside all controls (null): Safari turns a tap close to a button into a click on it.
      blocked = Boolean(near(e)) && key !== last.key && controlAt(document.elementFromPoint(last.x, last.y)) !== last.key;
      tap = blocked ? null : { key, x: e.clientX, y: e.clientY, here: applies() };
    }
    if (e.type === 'pointerup' && tap) { last = { ...tap, time: e.timeStamp }; tap = null; }
    if (e.type === 'pointercancel') { last = null; blocked = false; tap = null; } // the page is scrolled by hand instead, no click follows
    if (!blocked) return;
    if (e.type === 'pointerup') {
      if (e.timeStamp - last.time < 400) last.time = e.timeStamp; // a third tap is no better
      setTimeout(() => { blocked = false; }, 50); // after the click that may follow
    }
    e.stopImmediatePropagation();
    if (e.cancelable) e.preventDefault();
  };
  for (const type of ['keydown', 'pointerdown', 'touchend', 'mousedown', 'mouseup', 'pointerup', 'pointercancel', 'click']) window.addEventListener(type, watch, { capture: true, passive: false });
}
