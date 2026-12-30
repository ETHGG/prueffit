// View of the project lab (since 2.24): activity network drawn from top to bottom, Gantt chart as second view,
// and a dock at the bottom of the screen with everything about the selected activity.

import { h, append } from '../dom.js';
import { s, redraw, intoSight, numberField, selectField, choiceField } from './kit.js';
import {
  EVENTS, FIELDS, FIELD_LABELS, MAX_DUR, MAX_LATE, MAX_NAME, MAX_NODES, countEntries, days, diagnose, duration, euro, isCritical, isMilestone, isCriticalEdge, maxCut,
  mark, nodeById, predecessors, reaches, ruleText, schedule, shownRows, successors, totalCost,
} from '../../labs/projekt.js';

const BOX_H = 88;
const GAP_Y = 42;
const PAD = 14;
const GAP_X = 14;
const MAX_BOX = 170;
const SHORT = { ...FIELD_LABELS, gp: 'GP', fp: 'FP' };

/**
 * Positions of the boxes and paths of the arrows. Every activity stands below its predecessors; arrows over
 * several rows run through the gaps between the boxes, arrows that lead back up run along the right edge.
 * `scale`: font size of the page relative to 16 px; `extra`: more height for names with many lines.
 */
export function layout(nodes, edges, width, scale = 1, extra = 0) {
  const boxH = Math.round(BOX_H * scale) + extra;
  const perRow = width >= 340 * scale ? 3 : width >= 160 * scale + 2 * PAD + GAP_X ? 2 : 1;
  const boxW = Math.min(MAX_BOX * scale, Math.floor((width - 2 * PAD - (perRow - 1) * GAP_X) / perRow));
  // Arrows that close a circle do not count for the rows.
  const back = new Set();
  const done = new Set();
  const visit = (id, stack) => {
    for (const next of successors(edges, id)) {
      if (stack.includes(next)) back.add(`${id}-${next}`);
      else if (!done.has(next)) visit(next, [...stack, next]);
    }
    done.add(id);
  };
  for (const n of nodes) if (!done.has(n.id)) visit(n.id, [n.id]);
  const forward = edges.filter(([a, b]) => !back.has(`${a}-${b}`));
  const rank = new Map();
  const rankOf = (id) => {
    if (!rank.has(id)) rank.set(id, Math.max(-1, ...predecessors(forward, id).map(rankOf)) + 1);
    return rank.get(id);
  };
  nodes.forEach((n) => rankOf(n.id));
  // An arrow back to the first row needs room above it.
  const top = edges.some(([a, b]) => back.has(`${a}-${b}`) && rank.get(b) === 0) ? 2 * PAD : PAD;

  const rows = [];
  const pos = {};
  for (let r = 0; r <= Math.max(...rank.values()); r += 1) {
    const mean = (id) => {
      const xs = predecessors(forward, id).map((p) => pos[p].x);
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
    };
    const ids = nodes.map((n) => n.id).filter((id) => rank.get(id) === r);
    if (r) ids.sort((a, b) => mean(a) - mean(b));
    for (let i = 0; i < ids.length; i += perRow) {
      const row = ids.slice(i, i + perRow);
      const y = top + rows.length * (boxH + GAP_Y);
      row.forEach((id, k) => { pos[id] = { x: Math.round(PAD + ((width - 2 * PAD) * (2 * k + 1)) / (2 * row.length) - boxW / 2), y, row: rows.length }; });
      rows.push(row);
    }
  }

  // Ports: several arrows at one box are spread, sorted by where they come from or go to.
  const port = (list, i) => (i - (list.length - 1) / 2) * Math.min(16, (boxW * 0.5) / list.length);
  const byX = (a, b) => pos[a].x - pos[b].x;
  const used = new Map();
  const paths = edges.map(([a, b]) => {
    const outs = successors(edges, a).sort(byX);
    const ins = predecessors(edges, b).sort(byX);
    const x1 = pos[a].x + boxW / 2 + port(outs, outs.indexOf(b));
    const x2 = pos[b].x + boxW / 2 + port(ins, ins.indexOf(a));
    const y1 = pos[a].y + boxH;
    const y2 = pos[b].y - 3;
    if (pos[b].row <= pos[a].row) {
      const side = width - 5;
      return { a, b, d: `M${x1} ${y1}V${y1 + 12}H${side}V${y2 - 18}H${x2}V${y2}` };
    }
    let d = `M${x1} ${y1}`;
    let from = [x1, y1];
    const to = (x, y) => {
      const m = (from[1] + y) / 2;
      d += `C${from[0]} ${m} ${x} ${m} ${x} ${y}`;
      from = [x, y];
    };
    for (let r = pos[a].row + 1; r < pos[b].row; r += 1) {
      const xs = rows[r].map((id) => pos[id].x).sort((p, q) => p - q);
      const lefts = [0, ...xs.map((x) => x + boxW)];
      const rights = [...xs, width];
      const ideal = from[0] + (x2 - from[0]) / (pos[b].row - r + 1);
      // Best place in each gap, then the gap nearest to the straight line.
      const spots = lefts.map((left, i) => ({ i, x: Math.min(rights[i] - 7, Math.max(left + 7, ideal)) }));
      const best = spots.reduce((p, q) => (Math.abs(q.x - ideal) < Math.abs(p.x - ideal) ? q : p));
      const key = `${r}-${best.i}`;
      const n = used.get(key) ?? 0;
      used.set(key, n + 1);
      const shift = [0, 5, -5, 10, -10][n % 5];
      const x = Math.min(width - 3, Math.max(3, best.x + shift));
      to(x, pos[rows[r][0]].y - 4);
      d += `V${pos[rows[r][0]].y + boxH + 4}`;
      from = [x, pos[rows[r][0]].y + boxH + 4];
    }
    to(x2, y2);
    return { a, b, d };
  });
  return { boxW, pos, paths, boxH, height: top + PAD + rows.length * (boxH + GAP_Y) - GAP_Y };
}

const show = (v) => (v === null ? '–' : String(v).replace('-', '−'));

export function mount(el, api) {
  let tool = 'view'; // 'view' | 'link' | 'gantt'
  let selected = null;
  let from = null; // first activity of a new arrow
  let controlsKey = null;
  let dockKey = null;
  let focusFrame = 0;
  let shown = null; // activity in the dock
  let note = null; // { text, state }: message in the dock until the next change
  let syncs = []; // keep the fields of the dock up to date without rebuilding them
  const boxes = new Map();

  const controls = h('div', { class: 'projekt-controls' });
  const svg = s('svg', { class: 'projekt-arrows', 'aria-hidden': 'true' });
  const stage = h('div', { class: 'projekt-stage' }, svg);
  const gantt = h('div', { class: 'projekt-gantt', hidden: true });
  const summary = h('div', { class: 'projekt-summary' });
  const detail = h('div', { class: 'projekt-detail', onScroll: () => cue() });
  const more = h('p', { class: 'projekt-more', 'aria-hidden': 'true', hidden: true }, '▾ Hier geht es weiter: wischen');
  const dock = h('section', { class: 'projekt-dock', 'aria-label': 'Werkzeugleiste' }, summary, detail, more);
  el.classList.add('projekt-bench');
  el.append(controls, h('div', { class: 'projekt-paper' }, stage, gantt), legend(), dock);

  const act = (action) => api.act(action);
  /** While repairing, neither the list nor the calculation may name the circle that has to be found. */
  const mayTell = () => api.mode !== 'reparieren' || api.isDone;
  const self = () => api.state.calc === 'self';
  const tell = (text, changed = true) => {
    note = { text, state: api.state, fresh: true };
    api.say(text, changed);
  };

  // ---- selecting and connecting ----

  function select(id) {
    if (note?.arrow) note = null; // belongs to the activity that was open
    selected = id;
    update();
    cancelAnimationFrame(focusFrame); // its jump would stop the scrolling to the selected activity
    if (id) reveal(nodeOf(id));
  }

  const focusNode = (id) => nodeOf(id)?.focus({ preventScroll: true });

  /** The dock scrolls inside: say so as long as something is hidden below. */
  function cue() {
    more.hidden = detail.scrollHeight - detail.clientHeight - detail.scrollTop < 8;
  }

  const nodeOf = (id) => (tool === 'gantt' ? gantt.querySelector(`[data-key="bar-${id}"]`) : boxes.get(id));

  /** Neither the dock nor the header may cover the activity, nor what the keyboard reaches. At once, see intoSight(). */
  function reveal(target) {
    if (!target) return;
    if (dock.getBoundingClientRect().left >= target.getBoundingClientRect().right) { // landscape: side by side
      intoSight(target);
      return;
    }
    // Where the dock comes to rest: it may still be below its sticky position.
    const rest = window.innerHeight - parseFloat(getComputedStyle(dock).bottom) - dock.offsetHeight;
    const { top, bottom } = target.getBoundingClientRect();
    const over = bottom + 12 - Math.min(rest, dock.getBoundingClientRect().top);
    const under = top - 8 - parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
    if (over > 0 || under < 0) window.scrollBy({ top: over > 0 ? over : under });
  }

  const onFocus = ({ target }) => { // the bench itself only takes the focus of what is gone: the view stays
    if (target === el || dock.contains(target) || !target.matches(':focus-visible')) return;
    focusFrame = requestAnimationFrame(() => { if (target === document.activeElement) reveal(target); }); // after the browser's own scrolling
  };
  el.addEventListener('focusin', onFocus);

  function press(id) {
    if (tool !== 'link') { select(selected === id ? null : id); return; }
    if (from === null) {
      from = id;
      update();
      api.say(`${id} gewählt. Wähle jetzt den Vorgang, der danach kommt.`);
      return;
    }
    const a = from;
    from = null;
    if (a !== id) {
      const known = api.state.edges.some(([x, y]) => x === a && y === id);
      setLink(known ? 'unlink' : 'link', a, id);
    }
    update();
  }

  // ---- drawing ----

  function drawControls() {
    const { state } = api;
    if (tool === 'gantt' && self()) tool = 'view';
    if (tool === 'link' && !state.can.link) tool = 'view';
    const options = [
      { value: 'view', label: state.can.link ? 'Ansehen' : 'Netzplan' },
      state.can.link ? { value: 'link', label: 'Verbinden' } : null,
      self() ? null : { value: 'gantt', label: 'Balkenplan' },
    ].filter(Boolean);
    const key = JSON.stringify([options, tool, state.nodes.length >= MAX_NODES, self()]);
    if (key === controlsKey) return;
    controlsKey = key;
    redraw(controls,
      options.length > 1 ? choiceField({
        name: 'projekt-tool', label: 'Werkzeug', value: tool, options,
        onChange: (v) => { tool = v; from = null; if (v === 'link') selected = null; update(); },
      }) : null,
      state.can.nodes ? h('div', { class: 'button-row projekt-free' },
        h('button', { type: 'button', class: 'button secondary', id: 'projekt-add', disabled: state.nodes.length >= MAX_NODES, onClick: addNode }, '＋ Vorgang'),
        h('button', { type: 'button', class: 'button secondary', id: 'projekt-panne', disabled: self(), onClick: mishap }, '⚠ Panne auslösen'),
        h('button', { type: 'button', class: 'button secondary', id: 'projekt-calc', 'aria-pressed': String(self()), onClick: calcMode }, self() ? 'Automatisch rechnen' : 'Selbst rechnen')) : null);
  }

  /** Whoever wants to enter values has to open an activity next, not to draw an arrow. */
  function calcMode() {
    if (!self()) { tool = 'view'; from = null; }
    act({ type: 'calc', on: !self() });
    update();
  }

  const setLink = (type, a, b) => {
    const ok = act({ type, from: a, to: b });
    if (ok) { tell(`Pfeil ${a} → ${b} ${type === 'link' ? 'gezeichnet' : 'gelöst'}.`); note.arrow = true; update(); } // the note is only drawn now
    return ok;
  };

  function addNode() {
    if (act({ type: 'add' })) { tool = 'view'; select(api.state.nodes.at(-1).id); }
  }

  function mishap() {
    const list = api.state.nodes.filter((n) => duration(n) > 0 && !n.out && n.late < MAX_LATE); // the contractor's time is agreed
    if (!list.length) { api.toast('Es gibt keinen Vorgang, der sich noch verspäten kann.'); return; }
    const n = list[Math.floor(Math.random() * list.length)];
    const event = Math.floor(Math.random() * EVENTS.length);
    const extra = 1 + Math.floor(Math.random() * 4);
    if (act({ type: 'late', id: n.id, value: Math.min(MAX_LATE, n.late + extra), event })) {
      const text = `${EVENTS[event]} ${n.id} dauert ${days(nodeById(api.state, n.id).late)} länger als geplant.`;
      if (schedule(api.state).end === null) tell(text); // with a circle the status only speaks of that
      else note = { text, state: api.state, fresh: true }; // a status message says the same aloud
    }
    update();
  }

  /** In self mode and in a sheet an activity counts as critical when the buffer shown in its box says so. */
  function criticalIn(state, plan) {
    const shown = shownRows(state);
    return (id) => (state.calc === 'auto' ? isCritical(plan, id) : shown[id].gp === 0);
  }

  function drawNet() {
    const { state } = api;
    const width = stage.clientWidth;
    if (!width) return;
    const scale = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    const plan = schedule(state);
    const rows = shownRows(state);
    const critical = criticalIn(state, plan);
    const plain = layout(state.nodes, state.edges, width, scale);

    for (const [id, box] of boxes) if (!nodeById(state, id)) { box.remove(); boxes.delete(id); }
    for (const n of state.nodes) {
      let box = boxes.get(n.id);
      if (!box) {
        box = h('button', { type: 'button', class: 'projekt-box', 'data-key': `box-${n.id}`, onClick: () => press(n.id) });
        boxes.set(n.id, box);
      }
      const row = rows[n.id];
      const crit = critical(n.id);
      box.className = ['projekt-box', crit && 'is-critical', selected === n.id && 'is-selected', from === n.id && 'is-from', isMilestone(n) && 'is-milestone'].filter(Boolean).join(' ');
      box.setAttribute('aria-pressed', String(selected === n.id || from === n.id));
      box.setAttribute('aria-label', boxLabel(state, n, row, crit));
      Object.assign(box.style, { width: `${plain.boxW}px`, height: `${plain.boxH}px` });
      const len = (f) => String(row[f] ?? '').length;
      const tight = len('saz') + len('gp') + len('fp') + len('sez') > 8; // the whole lower line gets smaller
      const cell = (f) => {
        const m = mark(state, n.id, f);
        const empty = self() && row[f] === null;
        const crossed = m === 'wrong' && String(row[f]).length < 2;
        const long = String(row[f] ?? '').length; // a typing error of four digits still fits its box
        return h('span', { class: `projekt-cell${m ? ` is-${m}` : ''}${empty ? ' is-empty' : ''}`, style: tight && long === 3 && !['faz', 'fez'].includes(f) ? 'font-size:.68em' : long > 3 ? `font-size:${(f === 'gp' || f === 'fp' ? 2 : 3) / long}em` : crossed && ['gp', 'fp'].includes(f) ? 'font-size:.85em' : null }, empty ? (state.open.includes(f) ? '?' : '') : `${crossed ? '✗' : ''}${show(row[f])}`);
      };
      const line = FIELDS.some((f) => String(row[f] ?? '').length > 2) ? 'projekt-line is-long' : 'projekt-line';
      const buffers = [cell('gp'), h('span', { class: 'projekt-bar' }, row.gp === null && !state.open.includes('gp') && self() ? '' : '|'), cell('fp')];
      box.replaceChildren(
        h('span', { class: line }, cell('faz'), h('span', { class: 'projekt-cell projekt-dur' }, String(duration(n))), cell('fez')),
        h('span', { class: 'projekt-name' }, h('span', {}, h('b', {}, `${crit ? '⚑ ' : ''}${isMilestone(n) ? '◆ ' : ''}${n.id}`), ` ${n.name}`)),
        h('span', { class: line }, cell('saz'), h('span', { class: 'projekt-buffers' }, buffers), cell('sez')));
      append(box,
        n.late && !n.out ? h('span', { class: 'projekt-pill is-late' }, `⚠ +${n.late}`) : null,
        n.cut ? h('span', { class: 'projekt-pill is-cut' }, `−${n.cut}`) : null,
        n.out ? h('span', { class: 'projekt-pill is-cut' }, 'extern') : null);
    }
    // Same order as the activities, for tab and screen reader. Only what is out of place moves: moving loses the focus.
    let after = null;
    for (const n of [...state.nodes].reverse()) {
      const box = boxes.get(n.id);
      if (!box.isConnected || box.nextElementSibling !== after) stage.insertBefore(box, after);
      after = box;
    }

    // Names that need more lines than the box has room for: all boxes grow.
    const extra = Math.max(0, ...[...stage.querySelectorAll('.projekt-name')].map((x) => x.firstChild.offsetHeight - x.clientHeight));
    const { boxH, pos, paths, height } = extra ? layout(state.nodes, state.edges, width, scale, extra) : plain;
    for (const [id, box] of boxes) Object.assign(box.style, { left: `${pos[id].x}px`, top: `${pos[id].y}px`, height: `${boxH}px` });
    stage.style.height = `${height}px`;
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const arrow = (id, cls) => s('marker', { id, viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 9, markerHeight: 9, markerUnits: 'userSpaceOnUse', orient: 'auto' }, s('path', { d: 'M0 0L10 5L0 10z', class: cls }));
    svg.replaceChildren(s('defs', {}, arrow('projekt-tip', 'projekt-tip'), arrow('projekt-tip-crit', 'projekt-tip-crit'), arrow('projekt-tip-near', 'projekt-tip-near')),
      ...paths.map(({ a, b, d }) => {
        const crit = state.calc === 'auto' && isCriticalEdge(plan, a, b);
        const near = selected === a || selected === b;
        return s('path', { d, 'data-edge': `${a}-${b}`, class: `projekt-arrow${crit ? ' is-critical' : ''}${near ? ' is-near' : ''}`, 'marker-end': `url(#projekt-tip${crit ? '-crit' : near ? '-near' : ''})` });
      }));
  }

  function boxLabel(state, n, row, crit) {
    const prev = predecessors(state.edges, n.id);
    const values = FIELDS.filter((f) => row[f] !== null).map((f) => `${FIELD_LABELS[f]} ${row[f]}`);
    return [`${n.id} ${n.name}`, isMilestone(n) ? 'Meilenstein' : `Dauer ${days(duration(n))}`,
      n.out ? 'an die Fremdfirma vergeben' : null, n.late && !n.out ? `davon ${days(n.late)} Verzögerung` : null, n.cut ? `${days(n.cut)} eingespart` : null, // as the pills
      ...values, crit ? 'kritisch' : null, prev.length ? `wartet auf ${prev.join(' und ')}` : 'ohne Vorgänger'].filter(Boolean).join(', ');
  }

  function drawGantt() {
    const { state } = api;
    const { rows, end } = schedule(state, state.calc === 'sheet' ? state.entries : {});
    const critical = criticalIn(state, { rows, end });
    const last = Math.max(1, state.deadline ?? 0, ...state.nodes.map((n) => Math.max(rows[n.id].faz ?? 0, rows[n.id].fez ?? 0, rows[n.id].sez ?? 0)));
    const step = [1, 10, 100, 1000, 10000].flatMap((x) => [x, 2 * x, 5 * x]).find((x) => last / x <= 8);
    const at = (v) => `${(Math.max(0, v) / last) * 100}%`;
    // Typed values may be negative or the wrong way round: nothing leaves the axis.
    const span = (a, b) => `left:${at(a)};width:${at(Math.max(0, b) - Math.max(0, a))}`;
    const ticks = Array.from({ length: Math.floor(last / step) + 1 }, (_, i) => i * step);
    redraw(gantt,
      h('div', { class: 'projekt-axis', 'aria-hidden': 'true' }, ticks.map((t) => h('span', { style: `left:${at(t)}` }, String(t)))),
      h('div', { class: 'projekt-rows' },
        ticks.map((t) => h('span', { class: 'projekt-tick', style: `left:${at(t)}`, 'aria-hidden': 'true' })),
        state.deadline === null ? null : h('span', { class: 'projekt-deadline', style: `left:${at(state.deadline)}`, 'aria-hidden': 'true' }),
        state.nodes.map((n) => {
          const { faz, fez, sez } = rows[n.id];
          const crit = critical(n.id);
          return h('button', { type: 'button', class: `projekt-row${selected === n.id ? ' is-selected' : ''}`, 'data-key': `bar-${n.id}`, 'aria-pressed': String(selected === n.id), 'aria-label': boxLabel(state, n, rows[n.id], crit), onClick: () => press(n.id) },
            h('span', { class: 'projekt-row-name' }, h('b', {}, `${crit ? '⚑ ' : ''}${n.id}`), ` ${n.name}`, faz === null ? ' (kann nicht beginnen)' : isMilestone(n) ? ` (Tag ${show(faz)})` : duration(n) === 0 ? ' (noch ohne Dauer)' : ` (${show(faz)} bis ${show(fez)})`),
            h('span', { class: 'projekt-track' },
              faz === null ? null : [
                sez > fez ? h('span', { class: 'projekt-float', style: span(fez, sez) }) : null,
                isMilestone(n) ? h('span', { class: `projekt-diamond${crit ? ' is-critical' : ''}`, style: `left:${at(faz)}` }) : h('span', { class: `projekt-work${crit ? ' is-critical' : ''}`, style: span(faz, fez) }),
              ]));
        })),
      h('p', { class: 'small projekt-key' }, 'Gestrichelt: Gesamtpuffer. Schraffiert und ⚑: kritisch.', state.deadline === null ? '' : ` Senkrechte Linie: Termin Tag ${state.deadline}.`));
  }

  // ---- dock ----

  function drawSummary() {
    const { state } = api;
    const chip = (label, value, kind = null) => h('span', { class: `projekt-chip${kind ? ` is-${kind}` : ''}` }, `${label} `, h('b', {}, value), kind ? h('span', { 'aria-hidden': 'true' }, kind === 'ok' ? ' ✓' : ' ✗') : null, kind === 'bad' ? h('span', { class: 'visually-hidden' }, ', Grenze nicht eingehalten') : null);
    const noteLine = note?.state === state ? h('p', { class: 'projekt-note' }, note.text) : null;
    if (self()) {
      redraw(summary, chip('Ausgefüllt', `${countEntries(state)} von ${state.nodes.length * state.open.length}`),
        h('button', { type: 'button', class: 'button projekt-check', id: 'projekt-check', onClick: check }, 'Prüfen'), noteLine);
      return;
    }
    const { end } = schedule(state, state.calc === 'sheet' ? state.entries : {});
    const cost = totalCost(state);
    const late = end !== null && state.deadline !== null && end > state.deadline;
    const fine = late ? (end - state.deadline) * (state.penalty ?? 0) : 0;
    redraw(summary,
      state.deadline === null ? chip('Ende', end === null ? 'nie' : `Tag ${end}`)
        : chip('Ende', end === null ? 'nie' : `Tag ${end} / ${state.deadline}`, end === null ? 'bad' : !late ? 'ok' : state.penalty ? null : 'bad'), // with a penalty being late is allowed, only the sum counts
      state.penalty ? chip('Kosten + Strafe', `${euro(cost + fine)} / ${euro(state.limit)}`, cost + fine > state.limit ? 'bad' : 'ok')
        : state.budget !== null ? chip('Kosten', `${euro(cost)} / ${euro(state.budget)}`, cost > state.budget ? 'bad' : 'ok')
          : cost ? chip('Mehrkosten', euro(cost)) : null, noteLine);
  }

  function check() {
    const { state } = api;
    const changed = act({ type: 'check' });
    if (!changed && countEntries(state) && JSON.stringify(state.entries) !== JSON.stringify(state.checked)) return; // no room for another step
    const marks = api.state.nodes.flatMap((n) => api.state.open.map((f) => mark(api.state, n.id, f)));
    const wrong = marks.filter((m) => m === 'wrong').length;
    const all = !wrong && marks.length > 0 && marks.every(Boolean);
    const text = !countEntries(api.state) ? 'Trag zuerst etwas ein.' : wrong ? `${wrong} ${wrong === 1 ? 'Feld stimmt' : 'Felder stimmen'} noch nicht (✗).`
      : schedule(api.state).cycle ? 'Solange der Plan einen Kreis hat, lässt sich nicht alles prüfen.' : !all ? 'Alles richtig, was du bisher eingetragen hast.' : api.isDone && !api.isDemo ? 'Alle Felder sind richtig. Auftrag gelöst!' : 'Alle Felder sind richtig.';
    tell(text, changed);
    update();
    if (all && api.isDone) api.announce();
  }

  /** Large box with labelled fields: input where the learner may type, else the value. */
  function entryBox(state, n) {
    const cell = (f) => {
      if (!state.open.includes(f)) {
        const value = h('b', {});
        syncs.push(() => { value.textContent = show(shownRows(api.state)[n.id][f]); });
        return h('div', { class: 'projekt-field' }, h('span', { class: 'projekt-field-label' }, SHORT[f]), value);
      }
      const id = `projekt-${f}`;
      const refuse = () => api.toast('Trag eine ganze Zahl mit höchstens vier Stellen ein.');
      const input = h('input', {
        id, type: 'text', inputmode: 'numeric', autocomplete: 'off', enterkeyhint: 'next', 'aria-label': `${n.id}: ${FIELD_LABELS[f]}`,
        onInput: () => {
          const text = input.value.trim().replace('−', '-');
          const value = text === '' && self() ? null : /^-?\d{1,4}$/.test(text) ? Number(text) : undefined;
          input.classList.toggle('is-invalid', value === undefined);
          if (value !== undefined) act({ type: 'entry', id: n.id, field: f, value, merge: `${n.id}-${f}` });
        },
        onBlur: () => {
          if (input.classList.contains('is-invalid')) refuse();
          sync(true);
        },
        onKeydown: (e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (input.classList.contains('is-invalid')) { refuse(); return; } // stay, or the entry would be lost
          const all = [...detail.querySelectorAll('.projekt-entry input')];
          const next = all[all.indexOf(input) + 1];
          if (next) next.focus();
          else { step(1); detail.querySelector('.projekt-entry input')?.focus({ preventScroll: true }); }
        },
      });
      const sign = h('span', { class: 'projekt-sign', 'aria-hidden': 'true' });
      const sync = (force) => {
        const value = shownRows(api.state)[n.id]?.[f] ?? null;
        const m = mark(api.state, n.id, f);
        sign.textContent = m === 'ok' ? ' ✓' : m === 'wrong' ? ' ✗' : '';
        input.className = m ? `is-${m}` : '';
        input.setAttribute('aria-invalid', String(m === 'wrong'));
        if (force === true || input !== document.activeElement) input.value = value === null ? '' : String(value);
      };
      syncs.push(sync);
      return h('div', { class: 'projekt-field' }, h('label', { class: 'projekt-field-label', for: id }, SHORT[f], sign), input);
    };
    const wrong = h('div', { class: 'projekt-wrong' });
    syncs.push(() => {
      const bad = api.state.open.filter((f) => mark(api.state, n.id, f) === 'wrong');
      wrong.replaceChildren(...bad.map((f) => h('p', { class: 'small' }, h('b', {}, `✗ ${SHORT[f]}: `), diagnose(api.state, n.id, f))));
    });
    const late = shownRows(state)[n.id].saz !== null || state.open.includes('saz'); // not part of a pure forward pass
    const dur = h('b', {});
    syncs.push(() => { dur.textContent = String(duration(nodeById(api.state, n.id) ?? n)); });
    return [h('div', { class: 'projekt-entry' },
      cell('faz'), h('div', { class: 'projekt-field' }, h('span', { class: 'projekt-field-label' }, 'Dauer'), dur), cell('fez'),
      late ? [cell('saz'), h('div', { class: 'projekt-pair' }, cell('gp'), cell('fp')), cell('sez')] : null), wrong];
  }

  function step(by) {
    const ids = api.state.nodes.map((n) => n.id);
    select(ids[(ids.indexOf(selected) + by + ids.length) % ids.length]);
  }

  function drawDetail() {
    const { state } = api;
    const n = selected && nodeById(state, selected);
    if (!n) selected = null;
    if (from && !nodeById(state, from)) from = null;
    const prev = n ? predecessors(state.edges, n.id) : [];
    // Always built from the state, but only swapped in if something looks different: a needless swap would swallow
    // the tap that just left a field. What changes while typing (values, name, duration) comes from `syncs`.
    const old = syncs;
    syncs = [];
    const fresh = [n ? nodeDetail(state, n, prev) : hintLine(state)].flat(Infinity).filter(Boolean);
    const key = `${selected} ${fresh.map((x) => x.outerHTML).join('')}`;
    if (key === dockKey) syncs = old;
    else {
      dockKey = key;
      const field = shown === selected && detail.contains(document.activeElement) && document.activeElement.type === 'text' ? document.activeElement : null;
      const typed = field && [field.id, field.value, field.selectionStart, field.selectionEnd];
      redraw(detail, fresh);
      if (typed && document.activeElement.id === typed[0]) {
        document.activeElement.value = typed[1];
        document.activeElement.setSelectionRange(typed[2], typed[3]);
      }
      if (shown !== selected) detail.scrollTop = 0;
      shown = selected;
    }
    syncs.forEach((f) => f());
  }

  function hintLine(state) {
    if (tool === 'link') {
      return [h('p', { class: 'projekt-tip-line' }, from ? h('span', {}, h('b', {}, from), ' ist zuerst fertig. Tippe jetzt an, was danach kommt.') : 'Tippe den Vorgang an, der zuerst fertig sein muss. Derselbe Pfeil noch einmal löst ihn wieder.'),
        from ? h('button', { type: 'button', class: 'link-button', id: 'projekt-cancel', onClick: () => { const first = from; from = null; update(); focusNode(first); } }, 'Abbrechen') : null];
    }
    const what = state.calc !== 'auto' ? 'um Zahlen einzutragen' : state.rescue ? 'um Maßnahmen zu sehen' : 'um mehr zu erfahren';
    return h('p', { class: 'projekt-tip-line' }, `Tippe einen Vorgang an, ${what}.`);
  }

  function nodeDetail(state, n, prev) {
    const typing = state.calc !== 'auto';
    const open = mayTell();
    /** Number field for a value of the activity; after a refused input it shows the real value again. */
    const dayField = (type, value, options) => {
      const sync = () => { const x = nodeById(api.state, n.id); if (x) f.set(value(x)); };
      const f = numberField({
        ...options, id: `projekt-${type}`, value: value(n),
        onChange: (v) => {
          if (act({ type, id: n.id, value: v, merge: `${type}-${n.id}` })) return;
          if (!Number.isInteger(v)) api.toast('Hier zählen nur ganze Tage.');
          sync();
        },
      });
      syncs.push(sync);
      return f.el;
    };
    const free = state.nodes.filter((x) => x.id !== n.id && !prev.includes(x.id));
    const at = state.nodes.indexOf(n);
    const nextTo = state.nodes[at + 1] ?? state.nodes[at - 1];
    const title = h('h3', { tabindex: '-1' });
    let before = n.name; // comes back if the field is left empty
    const rename = h('input', {
      id: 'projekt-rename', type: 'text', maxlength: MAX_NAME, autocomplete: 'off',
      // Taken over while typing: redrawing only when the field is left would swallow the tap that left it.
      onFocus: () => { before = nodeById(api.state, n.id).name; },
      onInput: () => act({ type: 'rename', id: n.id, name: rename.value.trim() || before, merge: `rename-${n.id}` }),
      onBlur: () => { rename.value = nodeById(api.state, n.id)?.name ?? ''; },
    });
    syncs.push(() => {
      const { name } = nodeById(api.state, n.id) ?? n;
      title.textContent = `${n.id} · ${name}`;
      if (rename !== document.activeElement) rename.value = name;
    });
    const says = n.says ? h('p', { class: 'projekt-says' }, `„${n.says}“`) : null;
    return [
      h('div', { class: 'projekt-head' },
        h('button', { type: 'button', class: 'icon-button', id: 'projekt-prev', 'aria-label': 'Vorheriger Vorgang', onClick: () => step(-1) }, '‹'),
        title,
        h('button', { type: 'button', class: 'icon-button', id: 'projekt-next', 'aria-label': 'Nächster Vorgang', onClick: () => step(1) }, '›'),
        h('button', { type: 'button', class: 'icon-button', id: 'projekt-close', 'aria-label': 'Schließen', onClick: () => { select(null); focusNode(n.id); } }, '✕')),
      typing ? entryBox(state, n) : says,
      maxCut(n) ? dayField('cut', (x) => x.cut, {
        label: `Mehr Leute: jeder gesparte Tag kostet ${euro(n.crash.cost)}`, unit: `von ${maxCut(n)}`, max: maxCut(n),
      }) : null,
      n.ext ? h('button', { type: 'button', class: `button block ${n.out ? '' : 'secondary'} projekt-ext`, id: 'projekt-ext', 'aria-pressed': String(n.out), onClick: () => act({ type: 'out', id: n.id, on: !n.out }) },
        `${n.out ? '✓ ' : ''}Fremdfirma: ${days(n.ext.dur)}, ${euro(n.ext.cost)}`) : null,
      state.rescue && !maxCut(n) && !n.ext ? h('p', { class: 'small muted' }, 'Dieser Vorgang lässt sich nicht verkürzen.') : null,
      state.can.dur ? dayField('dur', (x) => x.dur, { label: 'Dauer in Tagen', max: MAX_DUR }) : null,
      state.can.late ? dayField('late', (x) => x.late, { label: 'Verzögerung in Tagen', max: MAX_LATE }) : null,
      h('div', { class: 'projekt-prev' }, h('span', {}, 'Wartet auf: '), prev.length ? null : 'niemanden',
        prev.map((p) => (state.can.link
          ? h('button', { type: 'button', class: 'projekt-pred', 'data-key': `pred-${p}`, 'aria-label': `Pfeil ${p} nach ${n.id} lösen`, onClick: () => setLink('unlink', p, n.id) }, `${p} ✕`)
          : h('b', {}, `${p} `)))),
      state.can.link && free.length ? selectField({
        id: 'projekt-pred', label: 'Vorgänger hinzufügen', value: '',
        options: [{ value: '', label: 'Auswählen …' }, ...free.map((x) => ({ value: x.id, label: `${x.id} ${x.name}${open && reaches(state.edges, n.id, x.id) ? ' (ergibt einen Kreis)' : ''}` }))],
        onChange: (value) => { if (value && !setLink('link', value, n.id)) detail.querySelector('#projekt-pred').value = ''; },
      }) : null,
      typing ? says : null,
      fold(n, typing),
      state.can.nodes ? [
        h('div', { class: 'lab-field' }, h('label', { for: 'projekt-rename' }, 'Name'), rename),
        state.nodes.length > 1 ? h('button', { type: 'button', class: 'button secondary block', id: 'projekt-remove', onClick: () => { act({ type: 'remove', id: n.id }); focusNode(nextTo.id); } }, `Vorgang ${n.id} löschen`) : null,
      ] : null,
    ];
  }

  let rulesOpen = false;
  /** How the six values are computed; without numbers while the learner has to find them. */
  function fold(n, typing) {
    const list = h('ul', { class: 'projekt-rules small' });
    syncs.push(() => {
      const { state } = api;
      if (!nodeById(state, n.id)) return;
      const plan = schedule(state);
      if (plan.end === null) list.replaceChildren(h('li', {}, mayTell() ? 'Solange der Plan einen Kreis hat, lässt sich nicht alles berechnen.' : 'Mit diesem Plan lässt sich nicht alles berechnen.'));
      else list.replaceChildren(...FIELDS.map((f) => h('li', {}, ruleText(state, n.id, f, typing ? null : plan.rows))));
    });
    const rules = h('details', { class: 'projekt-fold', onToggle: () => { rulesOpen = rules.open; cue(); } }, h('summary', {}, typing ? 'So wird gerechnet' : 'Rechenweg'), list);
    syncs.push(() => { rules.open = rulesOpen; });
    return rules;
  }

  function legend() {
    return h('details', { class: 'projekt-fold projekt-legend' }, h('summary', {}, 'So liest du einen Kasten'),
      h('div', { class: 'projekt-box projekt-sample' },
        h('span', { class: 'projekt-line' }, h('span', {}, 'FAZ'), h('span', { class: 'projekt-dur' }, 'Dauer'), h('span', {}, 'FEZ')),
        h('span', { class: 'projekt-name' }, h('span', {}, h('b', {}, 'Nr.'), ' Vorgang')),
        h('span', { class: 'projekt-line' }, h('span', {}, 'SAZ'), h('span', {}, 'GP | FP'), h('span', {}, 'SEZ'))),
      h('ul', { class: 'small' },
        h('li', {}, 'FAZ und FEZ: frühester Anfang und frühestes Ende'),
        h('li', {}, 'SAZ und SEZ: spätester Anfang und spätestes Ende'),
        h('li', {}, 'GP: Gesamtpuffer, FP: freier Puffer'),
        h('li', {}, '⚑ und dicker Rahmen: kritisch, also ohne Gesamtpuffer. ◆: Meilenstein mit Dauer 0')));
  }

  function update() {
    const held = el.contains(document.activeElement);
    drawControls();
    if (tool !== 'link') from = null;
    const bars = tool === 'gantt';
    stage.hidden = bars;
    gantt.hidden = !bars;
    drawDetail(); // drops a selection that no longer exists
    if (bars) drawGantt(); else drawNet();
    drawSummary();
    cue();
    // The control that was used is gone (arrow removed, last choice taken): stay in the dock.
    if (held && !el.contains(document.activeElement)) {
      detail.scrollTop = 0;
      detail.querySelector('h3')?.focus({ preventScroll: true });
    }
    // At the top of the page the dock begins below the screen, and its message with it.
    if (note?.fresh) { note.fresh = false; intoSight(el.querySelector('.projekt-note')); }
  }

  // The width is known only after the lab is in the page; it changes when the phone is turned.
  let width = 0;
  const watcher = new ResizeObserver(() => {
    const now = stage.clientWidth;
    if (now && now !== width) { width = now; drawNet(); }
    cue();
  });
  watcher.observe(stage);
  update();
  return { update, destroy: () => { watcher.disconnect(); el.removeEventListener('focusin', onFocus); } };
}
