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
