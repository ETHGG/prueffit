// Building blocks shared by the lab views (since 2.24): SVG elements, number fields, choices, redraw.

import { h, isTapBlocked } from '../dom.js';
import { parseNumberInput } from '../../grading.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Like h(), for SVG elements: s('rect', { x: 0, class: 'node' }, …). `onClick` etc. become listeners. */
export function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'text') el.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

/** Makes an SVG group work like a button: focusable, Enter/Space, label. */
export function svgButton(attrs, onPress, ...children) {
  return s('g', {
    role: 'button', tabindex: 0, ...attrs,
    onClick: onPress,
    onKeydown: (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      onPress(e);
    },
  }, ...children);
}

/**
 * Replaces the children of `el` and keeps the focus (element found by id or data-key) and the
 * horizontal scroll position of every element with data-scroll.
 */
export function redraw(el, ...children) {
  const active = el.contains(document.activeElement) ? document.activeElement : null;
  const find = active?.id ? `#${CSS.escape(active.id)}` : active?.dataset?.key ? `[data-key="${CSS.escape(active.dataset.key)}"]` : null;
  const scroll = new Map([...el.querySelectorAll('[data-scroll]')].map((x) => [x.dataset.scroll, x.scrollLeft]));
  el.replaceChildren(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  for (const x of el.querySelectorAll('[data-scroll]')) x.scrollLeft = scroll.get(x.dataset.scroll) ?? 0;
  if (find) el.querySelector(find)?.focus({ preventScroll: true });
}

/**
 * Tells whether a finger, mouse button or key is down anywhere on the page. What changes by itself (clock, animation)
 * waits for that: a button that moves or is drawn anew while it is being pressed loses the click.
 */
export function watchPress(el) {
  const page = el.ownerDocument.defaultView;
  const watching = new page.AbortController(); // the one of this page: the unit tests run in jsdom
  let held = false;
  let freeAt = 0; // the click may follow a moment after the finger is lifted
  const letGo = () => { held = false; freeAt = performance.now() + 50; };
  const { signal } = watching;
  // Caps Lock may tell of its release only when it is switched off again. An open context menu keeps the release for itself: opening it counts as letting go.
  for (const type of ['pointerdown', 'keydown']) page.addEventListener(type, (e) => { held ||= !e.button && e.key !== 'CapsLock'; }, { capture: true, signal });
  for (const type of ['pointerup', 'pointercancel', 'keyup', 'contextmenu']) page.addEventListener(type, letGo, { capture: true, signal });
  page.addEventListener('blur', letGo, { signal }); // without `capture`: only the window itself, not every field
  return { get down() { return held || performance.now() < freeAt; }, stop: () => watching.abort() };
}

/**
 * Scrolls the page just far enough that `node` is clear of header and tab bar. At once: Safari stops smooth scrolling
 * halfway if a field got the focus just before. It also ignores the bars for `block: 'nearest'`.
 */
export function intoSight(node) {
  if (!node) return;
  const px = (el, key) => parseFloat(getComputedStyle(el)[key]) || 0;
  const { top, bottom } = node.getBoundingClientRect();
  const above = top - px(node, 'scrollMarginTop') - px(document.documentElement, 'scrollPaddingTop');
  const below = bottom + px(node, 'scrollMarginBottom') - window.innerHeight + px(document.documentElement, 'scrollPaddingBottom');
  if ((above < 0) === (below > 0)) return; // in sight, or larger than the free space
  window.scrollBy({ top: above < 0 ? Math.max(above, below) : Math.min(above, below) });
}

/** A form that was just opened, and above all its beginning: it may be taller than the screen, or something above it closed. */
export function openedIntoSight(node) {
  intoSight(node);
  intoSight(node?.firstElementChild);
}

/** Runs `step` so that the pressed button (`find()`, it may be drawn anew) stays under the finger: the next tap hits nothing else. */
export function inPlace(find, step) {
  const before = find().getBoundingClientRect().top;
  const page = find().closest('.lab-work');
  page.style.minHeight = '';
  const done = step();
  const off = () => (find()?.getBoundingClientRect().top ?? before) - before;
  window.scrollBy({ top: off() });
  // At the end of the page there may be nothing left to scroll: the page stays as tall as it was until the next such step.
  const rest = Math.ceil(off());
  if (rest > 0) {
    page.style.minHeight = `${page.offsetHeight + rest}px`;
    window.scrollBy({ top: off() });
  }
  return done;
}

const show = (v) => (v + 0).toLocaleString('de-DE', { maximumFractionDigits: 2, useGrouping: false });

/**
 * Number field with − and + (and a slider with `slider: true`). `onChange(value)` is called with a valid
 * number inside [min, max]; other input changes nothing and is explained below the field. Returns { el, set(value) }.
 */
export function numberField({ id, label, value, unit = '', min = 0, max = 1e9, step = 1, slider = false, whole = false, onChange }) {
  let current = value;
  const clamp = (v) => Math.min(max, Math.max(min, Math.round(v * 100) / 100));
  const note = h('p', { class: 'small lab-field-note', id: `${id}-note`, 'aria-live': 'polite' });
  const input = h('input', {
    id, type: 'text', inputmode: min < 0 ? 'text' : 'decimal', autocomplete: 'off', class: 'lab-number', 'aria-describedby': `${unit ? `${id}-unit ` : ''}${id}-note`,
    onInput: () => {
      const v = parseNumberInput(input.value);
      const ok = v !== null && v >= min && v <= max && !(whole && !Number.isInteger(v));
      input.setAttribute('aria-invalid', ok ? 'false' : 'true');
      note.textContent = ok ? '' : `Erlaubt: ${whole ? 'ganze ' : ''}Zahlen von ${show(min)} bis ${show(max)}. Es gilt weiter ${show(current)}.`;
      if (ok) emit(v, input);
    },
    onBlur: () => { input.value = show(current); input.setAttribute('aria-invalid', 'false'); },
  });
  // A finger that only scrolls the page starts on the slider, too: a touch counts once it moves sideways or ends there.
  let touch = null; // first finger on the slider: { id, x, start: value before, at: position before, held }
  // Only a slider that moved counts: its grid cannot show every value that can be typed.
  const release = () => { if (range.value !== touch.at) emit(Number(range.value), range); };
  const range = slider ? h('input', {
    type: 'range', id: `${id}-range`, min, max, step, 'aria-label': `${label} (Schieberegler)`, class: 'lab-range',
    onInput: () => { if (!touch?.held) emit(Number(range.value), range); },
    onTouchstart: (e) => { if (isTapBlocked()) e.preventDefault(); },
    onPointerdown: (e) => {
      if (e.pointerType === 'mouse') { if (touch?.held) release(); touch = null; } // a pen scrolls like a finger
      else if (!touch || e.isPrimary) touch = { id: e.pointerId, x: e.clientX, start: current, at: range.value, held: true };
    },
    onPointermove: (e) => {
      if (!touch?.held || e.pointerId !== touch.id || Math.abs(e.clientX - touch.x) < 8) return;
      touch.held = false;
      release();
    },
    onPointerup: (e) => {
      if (touch && e.pointerId !== touch.id) return;
      if (touch?.held) release();
      touch = null;
    },
    onPointercancel: () => {
      if (!touch) return;
      const { start } = touch;
      touch = null;
      emit(start, range);
      range.value = String(current);
    },
  }) : null;
  const draw = (source) => {
    if (input !== source && (input !== document.activeElement || source)) input.value = show(current);
    if (range && range !== source) range.value = String(current);
  };
  const emit = (v, source) => {
    const same = v === current;
    current = v;
    draw(source);
    if (source !== input) { // the refused text is gone, and the reason with it
      note.textContent = '';
      input.setAttribute('aria-invalid', 'false');
    }
    if (!same) onChange(v);
  };
  const button = (sign, text) => h('button', {
    type: 'button', class: 'lab-step', 'aria-label': `${label} ${text}`,
    onClick: (e) => { emit(clamp(current + sign * step), e.currentTarget); },
  }, sign < 0 ? '−' : '+');
  draw(null);
  return {
    el: h('div', { class: 'lab-field' },
      h('label', { for: id }, label),
      h('div', { class: 'lab-field-row' }, button(-1, 'verringern'), input, unit ? h('span', { class: 'lab-unit', id: `${id}-unit`, text: unit }) : null, button(1, 'erhöhen')),
      note, range),
    /** Shows a value that changed elsewhere (undo, restart); the field being typed in is left alone if equal. */
    set(v) {
      if (v === current) return;
      current = v;
      input.value = show(v);
      note.textContent = '';
      input.setAttribute('aria-invalid', 'false');
      if (range) range.value = String(v);
    },
  };
}

/** Labelled <select>; options: [{ value, label }]. */
export function selectField({ id, label, value, options, onChange }) {
  return h('div', { class: 'lab-field' },
    h('label', { for: id }, label),
    h('select', { id, onChange: (e) => onChange(e.target.value) },
      options.map((o) => h('option', { value: o.value, selected: String(o.value) === String(value) }, o.label))));
}

/** Row of radio buttons in the look of the app (.segmented). */
export function choiceField({ name, label, value, options, onChange }) {
  return h('fieldset', { class: 'lab-choice' },
    h('legend', { text: label }),
    h('div', { class: 'segmented' }, options.map((o) => h('label', {},
      h('input', { type: 'radio', name, id: `${name}-${o.value}`, value: o.value, checked: String(o.value) === String(value), onChange: () => onChange(o.value) }),
      h('span', { text: o.label })))));
}
