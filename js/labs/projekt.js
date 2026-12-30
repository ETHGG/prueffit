// Project lab (Werkstatt, since 2.24): activity network, forward and backward pass, buffers, rescue of a late
// project. Pure functions, no DOM access. Convention as in the notes (projekt.planung): the project starts at
// 0, FEZ = FAZ + Dauer, GP = SAZ − FAZ, FP = smallest FAZ of the successors − FEZ (last activity: project end − FEZ).
//
// State: { nodes, edges, needs, can, calc, open, entries, checked, deadline, budget, penalty, limit, rescue }
//   nodes[]: { id, name, says, dur, real (null = free choice), late, lateText, cut, crash, ext, out }
//   edges:   [[from, to]] the plan; needs: [[from, to, trouble]] what is technically necessary
//   calc:    'auto' computed | 'self' the learner fills in the fields `open` | 'sheet' computed, but
//            `entries` are typed over (everything after them is computed with the typed value)
//   planEdges: arrows of the original plan (rescue tasks only)
//   given:   unnecessary arrows of the start plan that a circle hides at first (message ids)

import { createSeededRandom } from '../questions.js';
import { int, pick } from '../generator.js';
import { fillText } from './engine.js';

export const FIELDS = ['faz', 'fez', 'sez', 'saz', 'gp', 'fp'];
export const FIELD_LABELS = { faz: 'FAZ', fez: 'FEZ', saz: 'SAZ', sez: 'SEZ', gp: 'Gesamtpuffer', fp: 'freier Puffer' };
export const MAX_NODES = 12;
export const MAX_DUR = 60;
export const MAX_LATE = 30;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const MAX_NAME = 28;
/** What can go wrong in free mode (action `late` with `event` = index). */
export const EVENTS = ['Der Lieferant kommt zu spät.', 'Eine Kollegin ist krank.', 'Die Zugriffsrechte fehlen.', 'Ein Bauteil ist defekt.', 'Der Kunde hat noch einen Änderungswunsch.'];

/** At most MAX_NAME long, without cutting an emoji in two (also joined ones such as a family). */
function shorten(name) {
  const signs = Intl.Segmenter ? Array.from(new Intl.Segmenter('de').segment(name), (x) => x.segment) : Array.from(name);
  let text = '';
  for (const sign of signs) {
    if (text.length + sign.length > MAX_NAME) break;
    text += sign;
  }
  return text;
}

const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
export const days = (n) => `${n} ${Math.abs(n) === 1 ? 'Tag' : 'Tage'}`;
export const euro = (n) => `${n.toLocaleString('de-DE')}\u00a0€`;
export const nodeById = (state, id) => state.nodes.find((n) => n.id === id) ?? null;
const quote = (state, id) => `„${nodeById(state, id).name}“ (${id})`;
export const predecessors = (edges, id) => edges.filter(([, b]) => b === id).map(([a]) => a);
export const successors = (edges, id) => edges.filter(([a]) => a === id).map(([, b]) => b);
const hasEdge = (edges, a, b) => edges.some(([x, y]) => x === a && y === b);

/** Duration that counts: contractor, or planned days plus delay minus days saved by extra people. */
export const duration = (n) => (n.out ? n.ext.dur : Math.max(0, n.dur + n.late - n.cut));
/** No real work: activities shortened to 0 or whose duration still has to be worked out are none. */
export const isMilestone = (n) => duration(n) === 0 && !n.cut && !n.effort;
/** Days that extra people can save: real work takes at least one day. */
export const maxCut = (n) => (n.crash ? Math.min(n.crash.max, Math.max(0, n.dur - 1)) : 0);
export const costOf = (n) => (n.out ? n.ext.cost : n.cut * (n.crash?.cost ?? 0));
export const totalCost = (state) => state.nodes.reduce((sum, n) => sum + costOf(n), 0);

// ---- network ----

/** Is there a way from a to b along the arrows? */
export function reaches(edges, a, b) {
  const seen = new Set();
  const stack = [a];
  while (stack.length) {
    for (const next of successors(edges, stack.pop())) {
      if (next === b) return true;
      if (!seen.has(next)) { seen.add(next); stack.push(next); }
    }
  }
  return false;
}

/** Ids of one circle in the order of the arrows, or null. */
export function findCycle(nodes, edges) {
  const start = nodes.find((n) => reaches(edges, n.id, n.id));
  if (!start) return null;
  // Shortest way back to the start (breadth first).
  const from = new Map();
  const queue = [start.id];
  while (queue.length) {
    const id = queue.shift();
    for (const next of successors(edges, id)) {
      if (next === start.id) {
        const path = [];
        for (let x = id; x !== undefined; x = from.get(x)) path.unshift(x);
        return path;
      }
      if (!from.has(next)) { from.set(next, id); queue.push(next); }
    }
  }
  return null;
}

/** One field of one box from the other fields: get(id, field). */
function formula(ctx, id, field, get) {
  const { nodes, edges } = ctx;
  const dur = () => duration(nodes.find((n) => n.id === id));
  const end = () => Math.max(...nodes.map((n) => get(n.id, 'fez')));
  const next = successors(edges, id);
  if (field === 'faz') return Math.max(0, ...predecessors(edges, id).map((p) => get(p, 'fez')));
  if (field === 'fez') return get(id, 'faz') + dur();
  if (field === 'sez') return next.length ? Math.min(...next.map((s) => get(s, 'saz'))) : end();
  if (field === 'saz') return get(id, 'sez') - dur();
  if (field === 'gp') return get(id, 'saz') - get(id, 'faz');
  return (next.length ? Math.min(...next.map((s) => get(s, 'faz'))) : end()) - get(id, 'fez');
}

/**
 * Forward and backward pass. `over` = { A: { faz: 3 } }: values typed over by hand, the rest is computed from them.
 * With a circle, the activities in and behind it get null, and nobody gets late dates.
 * @returns {{ rows: Object<string, object>, end: number|null, cycle: string[]|null, order: string[] }}
 */
export function schedule({ nodes, edges }, over = {}) {
  const ctx = { nodes, edges };
  const rows = Object.fromEntries(nodes.map((n) => [n.id, { faz: null, fez: null, sez: null, saz: null, gp: null, fp: null }]));
  const get = (id, f) => rows[id][f];
  const set = (id, f) => { rows[id][f] = over[id]?.[f] ?? formula(ctx, id, f, get); };
  const order = [];
  const open = new Map(nodes.map((n) => [n.id, predecessors(edges, n.id).length]));
  const ready = nodes.filter((n) => open.get(n.id) === 0).map((n) => n.id);
  while (ready.length) {
    const id = ready.shift();
    order.push(id);
    set(id, 'faz');
    set(id, 'fez');
    for (const next of successors(edges, id)) {
      open.set(next, open.get(next) - 1);
      if (open.get(next) === 0) ready.push(next);
    }
  }
  if (order.length < nodes.length || !nodes.length) return { rows, end: null, cycle: findCycle(nodes, edges), order };
  for (const id of [...order].reverse()) for (const f of ['sez', 'saz', 'gp', 'fp']) set(id, f);
  return { rows, end: Math.max(...nodes.map((n) => rows[n.id].fez)), cycle: null, order };
}

export const isCritical = (plan, id) => plan.end !== null && plan.rows[id].gp === 0;
/** Arrow on a critical path: both ends critical and no gap between them. */
export const isCriticalEdge = (plan, a, b) => isCritical(plan, a) && isCritical(plan, b) && plan.rows[a].fez === plan.rows[b].faz;

/** Critical paths as lists of ids. */
export function criticalPaths({ nodes, edges }, plan) {
  if (plan.end === null) return [];
  const paths = [];
  const walk = (id, path) => {
    const next = successors(edges, id).filter((s) => isCriticalEdge(plan, id, s));
    if (!next.length) paths.push(path);
    for (const s of next) walk(s, [...path, s]);
  };
  for (const n of nodes) if (isCritical(plan, n.id) && !predecessors(edges, n.id).some((p) => isCriticalEdge(plan, p, n.id))) walk(n.id, [n.id]);
  return paths;
}
const pathText = (path) => path.join(' → ');
const pathsText = (paths) => (paths.length === 1 ? `Kritischer Pfad: ${pathText(paths[0])}` : `Mehrere kritische Pfade: ${paths.slice(0, 4).map(pathText).join(' und ')}${paths.length > 4 ? ' und weitere' : ''}`);

/** What differs between the plan and what is technically necessary. */
export function problems(state) {
  const { nodes, edges, needs } = state;
  const linked = new Set(edges.flat());
  const cycle = findCycle(nodes, edges);
  return {
    cycle,
    loose: nodes.length > 1 ? nodes.filter((n) => !linked.has(n.id)).map((n) => n.id) : [],
    missing: needs.filter(([a, b]) => nodeById(state, a) && nodeById(state, b) && !reaches(edges, a, b)),
    // Only activities of the task have known reasons; arrows to own activities (free mode) are the learner's business.
    extra: needs.length ? edges.filter(([a, b]) => nodeById(state, a).real !== null && nodeById(state, b).real !== null && !reaches(needs, a, b)) : [],
    dur: state.can.nodes ? [] : nodes.filter((n) => n.real !== null && n.dur !== n.real).map((n) => n.id),
  };
}

// ---- explanations ----

const listText = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} und ${items.at(-1)}`);

/** How a field is computed. With `rows` the numbers are filled in. */
export function ruleText(state, id, field, rows = null) {
  const v = (x, f) => (rows ? ` ${rows[x][f]}` : '');
  const res = rows ? ` = ${rows[id][field]}` : '';
  const dur = rows ? ` ${duration(nodeById(state, id))}` : '';
  const prev = predecessors(state.edges, id);
  const next = successors(state.edges, id);
  const end = rows ? ` ${Math.max(...state.nodes.map((n) => rows[n.id].fez))}` : '';
  const minus = (a, b) => (rows ? `${a.trim()} − ${b.trim()}` : null);
  if (field === 'faz') {
    if (!prev.length) return 'FAZ = 0, weil es keinen Vorgänger gibt.';
    if (prev.length === 1) return `FAZ = FEZ des Vorgängers ${prev[0]}${res}.`;
    return `FAZ = größter FEZ der Vorgänger (${prev.map((p) => p + v(p, 'fez')).join(', ')})${res}.`;
  }
  if (field === 'fez') return `FEZ = FAZ${v(id, 'faz')} + Dauer${dur}${res}.`;
  if (field === 'sez') {
    if (!next.length) return `SEZ = Projektende (größter FEZ im Plan)${res}, weil es keinen Nachfolger gibt.`;
    if (next.length === 1) return `SEZ = SAZ des Nachfolgers ${next[0]}${res}.`;
    return `SEZ = kleinster SAZ der Nachfolger (${next.map((s) => s + v(s, 'saz')).join(', ')})${res}.`;
  }
  if (field === 'saz') return `SAZ = SEZ${v(id, 'sez')} − Dauer${dur}${res}.`;
  if (field === 'gp') return `Gesamtpuffer = SAZ − FAZ${rows ? ` = ${minus(v(id, 'saz'), v(id, 'faz'))}` : ''}${res}.`;
  if (!next.length) return `Freier Puffer = Projektende − FEZ${rows ? ` = ${minus(end, v(id, 'fez'))}` : ''}${res}, weil es keinen Nachfolger gibt.`;
  const first = rows ? ` ${Math.min(...next.map((s) => rows[s].faz))}` : '';
  return `Freier Puffer = ${next.length > 1 ? `kleinster FAZ der Nachfolger (${next.map((s) => s + v(s, 'faz')).join(', ')})` : `FAZ des Nachfolgers ${next[0]}`} − FEZ${rows ? ` = ${minus(first, v(id, 'fez'))}` : ''}${res}.`;
}

/**
 * Why a value filled in by the learner is wrong: typical mix-ups first, then the rule. The mix-up is explained, but not
 * confirmed as a number: "one day too many" or "that is the free buffer" would give away a value that is asked for.
 */
export function diagnose(state, id, field) {
  const { rows } = schedule(state);
  const value = state.entries[id][field];
  const own = (x, f) => state.entries[x]?.[f] ?? rows[x][f];
  const { edges } = state;
  const prev = predecessors(edges, id);
  const next = successors(edges, id);
  const dur = duration(nodeById(state, id));
  const rule = ruleText(state, id, field);
  if (value === formula(state, id, field, own)) return `Folgefehler: Hier hast du richtig gerechnet, aber ein Wert davor stimmt nicht. ${rule}`;
  const all = (list, f) => list.map((x) => rows[x][f]);
  if (field === 'faz') {
    if (!prev.length) return `Das Projekt startet bei 0${value === 1 ? ', nicht bei 1' : ''}. Ein Vorgang ohne Vorgänger hat deshalb FAZ 0.`;
    if (prev.length > 1 && value === Math.min(...all(prev, 'fez'))) return `Nimm nicht den kleinsten FEZ: Anfangen geht erst, wenn auch der letzte Vorgänger fertig ist. ${rule}`;
    if (value === Math.max(...all(prev, 'fez')) + 1) return `Zähle beim Übergang nichts dazu: Der Vorgang beginnt genau dort, wo der Vorgänger aufhört. ${rule}`;
  }
  if (field === 'fez' && value === own(id, 'faz') + dur - 1) return `Wir zählen ab 0, deshalb wird immer die ganze Dauer addiert. ${rule}`;
  if (field === 'sez') {
    if (!next.length && value === rows[id].fez) return `Das ist der eigene FEZ. Dieser Vorgang darf aber bis zum Projektende dauern. ${rule}`;
    if (next.length > 1 && value === Math.max(...all(next, 'saz'))) return `Nimm nicht den größten SAZ: Sonst käme ein anderer Nachfolger zu spät dran. ${rule}`;
    if (next.length && value === Math.min(...all(next, 'faz'))) return `Das ist der FAZ des Nachfolgers. Rückwärts zählt sein SAZ. ${rule}`;
  }
  if (field === 'saz' && value === own(id, 'sez') - dur + 1) return `Rückwärts wird immer die ganze Dauer abgezogen. ${rule}`;
  if (field === 'gp' && value === rows[id].fp) return `Verwechsle ihn nicht mit dem freien Puffer: Der Gesamtpuffer bezieht sich auf das Projektende, nicht auf den Nachfolger. ${rule}`;
  if (field === 'fp' && value === rows[id].gp) return `Verwechsle ihn nicht mit dem Gesamtpuffer: Der freie Puffer sagt, wie viel Zeit bleibt, ohne dass ein Nachfolger warten muss. ${rule}`;
  return rule;
}

// ---- actions ----

const withNode = (state, id, patch) => ({ ...state, nodes: state.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) });

const ACTIONS = {
  link(state, { from, to }) {
    if (!state.can.link || from === to || !nodeById(state, from) || !nodeById(state, to) || hasEdge(state.edges, from, to)) return state;
    return { ...state, edges: [...state.edges, [from, to]] };
  },
  unlink(state, { from, to }) {
    if (!state.can.link || !hasEdge(state.edges, from, to)) return state;
    return { ...state, edges: state.edges.filter(([a, b]) => a !== from || b !== to) };
  },
  dur(state, { id, value }) {
    const n = nodeById(state, id);
    if (!state.can.dur || !n || !isInt(value, 0, MAX_DUR) || n.dur === value) return state;
    return withNode(state, id, { dur: value, cut: 0 });
  },
  late(state, { id, value, event }) {
    const n = nodeById(state, id);
    if (!state.can.late || !n || !isInt(value, 0, MAX_LATE) || n.late === value) return state;
    return withNode(state, id, { late: value, lateText: value && isInt(event, 0, EVENTS.length - 1) ? EVENTS[event] : null });
  },
  cut(state, { id, value }) {
    const n = nodeById(state, id);
    if (!n?.crash || !isInt(value, 0, maxCut(n)) || (n.cut === value && !n.out)) return state;
    return withNode(state, id, { cut: value, out: false });
  },
  out(state, { id, on }) {
    const n = nodeById(state, id);
    if (!n?.ext || typeof on !== 'boolean' || n.out === on) return state;
    return withNode(state, id, { out: on, cut: 0 });
  },
  add(state) {
    // A letter of the task stays reserved after removal: its needs and what the teams say still mean the old activity.
    const id = [...LETTERS].find((x) => !nodeById(state, x) && !state.needs.some((e) => e[0] === x || e[1] === x));
    if (!state.can.nodes || state.nodes.length >= MAX_NODES || !id) return state;
    return { ...state, nodes: [...state.nodes, makeNode({ id, name: `Vorgang ${id}`, says: '', dur: 1, real: null })] };
  },
  remove(state, { id }) {
    if (!state.can.nodes || state.nodes.length < 2 || !nodeById(state, id)) return state;
    const drop = (map) => Object.fromEntries(Object.entries(map).filter(([k]) => k !== id));
    return {
      ...state, nodes: state.nodes.filter((n) => n.id !== id), edges: state.edges.filter((e) => !e.includes(id)),
      entries: drop(state.entries), checked: drop(state.checked),
    };
  },
  rename(state, { id, name }) {
    const n = nodeById(state, id);
    const text = typeof name === 'string' ? shorten(name.trim()).trim() : '';
    if (!state.can.nodes || !n || !text || n.name === text) return state;
    return withNode(state, id, { name: text });
  },
  calc(state, { on }) {
    if (!state.can.calc || typeof on !== 'boolean' || (state.calc === 'self') === on) return state;
    return { ...state, calc: on ? 'self' : 'auto', open: on ? [...FIELDS] : [], entries: {}, checked: {} };
  },
  entry(state, { id, field, value }) {
    if (state.calc === 'auto' || !nodeById(state, id) || !state.open.includes(field)) return state;
    if (value !== null && !isInt(value, -9999, 9999)) return state; // the longest chain ends on day 1080
    const old = state.entries[id] ?? {};
    if (state.calc === 'sheet') {
      if (value === null || schedule(state, state.entries).rows[id][field] === value) return state;
      // The value the sheet computes by itself: no longer overwritten, so it follows later corrections.
      const others = { ...state.entries, [id]: Object.fromEntries(Object.entries(old).filter(([f]) => f !== field)) };
      if (schedule(state, others).rows[id][field] === value) return { ...state, entries: others };
    } else if ((old[field] ?? null) === value) return state;
    const row = { ...old, [field]: value };
    if (value === null) delete row[field];
    const entries = { ...state.entries, [id]: row };
    if (!Object.keys(row).length) delete entries[id];
    return { ...state, entries };
  },
  check(state) {
    if (state.calc !== 'self' || !countEntries(state) || JSON.stringify(state.entries) === JSON.stringify(state.checked)) return state;
    return { ...state, checked: state.entries };
  },
};

function apply(state, action) {
  if (!action || typeof action !== 'object' || typeof action.type !== 'string' || !Object.hasOwn(ACTIONS, action.type)) return state;
  return ACTIONS[action.type](state, action);
}

export const countEntries = (state) => Object.values(state.entries).reduce((n, row) => n + Object.keys(row).length, 0);

/** 'ok' | 'wrong' for a value the learner had checked and has not changed since, else null. */
export function mark(state, id, field) {
  const value = state.entries[id]?.[field];
  if (state.calc !== 'self' || value === undefined || state.checked[id]?.[field] !== value) return null;
  const right = schedule(state).rows[id][field];
  if (right === null) return null; // a circle: nothing to compare with
  return value === right ? 'ok' : 'wrong';
}

/** The fields a box shows; null = empty. While the learner calculates, only what comes before the asked fields is given. */
export function shownRows(state) {
  const { rows } = schedule(state, state.calc === 'sheet' ? state.entries : {});
  if (state.calc !== 'self') return rows;
  const given = FIELDS.slice(0, FIELDS.indexOf(state.open[0]));
  return Object.fromEntries(state.nodes.map((n) => [n.id,
    Object.fromEntries(FIELDS.map((f) => [f, given.includes(f) ? rows[n.id][f] : state.entries[n.id]?.[f] ?? null]))]));
}

// ---- what happens ----

/**
 * Except in free mode, no message says which arrow is missing or how long an activity takes: that is the task.
 * While repairing, a box that has to be found is not named either; `why` names it (hidden for given faults).
 */
function planStatus(state, plan, mode) {
  const list = [];
  const free = mode === 'frei';
  const p = problems(state);
  const name = (id) => quote(state, id);
  const team = (id) => (mode === 'reparieren' ? 'Ein Team' : `Das Team für ${name(id)}`);
  if (p.cycle) {
    const ring = pathText([...p.cycle, p.cycle[0]]);
    list.push({
      id: 'cycle', kind: 'bad', text: 'Das Projekt kommt nicht in Gang. Mehrere Teams sagen: „Wir warten noch auf die anderen.“',
      why: `Der Plan hat einen Kreis: ${ring}. Jeder Vorgang wartet am Ende auf sich selbst. Ab dort lässt sich kein FAZ berechnen, und das Projekt kann nie enden.`,
    });
  }
  if (p.loose.length > 2) {
    list.push({
      id: 'loose', kind: 'warn', text: `${p.loose.length} Vorgänge hängen noch in der Luft: ${listText(p.loose)}.`,
      why: 'Ohne Pfeile weiß niemand, was zuerst kommt. Alle würden an Tag 0 gleichzeitig anfangen.',
    });
  } else {
    for (const id of p.loose) {
      // Who waits for nobody comes at the right time; only the arrow to the next one is missing.
      const early = state.needs.some(([a, b]) => b === id && nodeById(state, a));
      const later = state.needs.some(([a, b]) => a === id && nodeById(state, b));
      list.push({
        id: `loose-${id}`, kind: 'bad', text: `${team(id)} ${early ? `kommt an Tag 0 und fragt: „Was sollen wir hier schon?“${later ? ' Später fragt niemand mehr nach dem Ergebnis.' : ''}` : 'ist fertig, aber im Plan wartet niemand auf das Ergebnis.'}`,
        why: `${id} hat im Plan weder Vorgänger noch Nachfolger. Der Vorgang hängt in der Luft und wird bei der Terminrechnung nicht richtig eingeordnet.`,
      });
    }
  }
  // In and behind a circle there are no dates to talk about.
  const dated = ([a, b]) => plan.rows[a].fez !== null && plan.rows[b].faz !== null && !p.loose.includes(a) && !p.loose.includes(b);
  for (const [a, b, trouble] of p.missing.filter(dated).slice(0, 3)) {
    const faz = plan.rows[b].faz;
    const fez = plan.rows[a].fez;
    const clash = faz < fez;
    list.push({
      id: `missing-${a}-${b}`, kind: clash ? 'bad' : 'warn',
      text: clash ? `Tag ${faz}: Das Team für ${name(b)} will loslegen. ${trouble}` : `${name(b)} passt im Plan nur zufällig. Verschiebt sich vorher etwas, steht das Team vielleicht umsonst da.`,
      why: !free ? `${clash ? `Laut Plan beginnt ${b} an Tag ${faz}. Eine nötige Vorarbeit ist aber erst an Tag ${fez} fertig.` : `Im Plan fehlt eine Abhängigkeit von ${b}.`} Lies bei ${b} nach, was das Team braucht, und vergleiche es mit „Wartet auf“.`
        : `${b} braucht das Ergebnis von ${a}, aber im Plan führt kein Pfeil von ${a} zu ${b}. ${clash ? `Deshalb beginnt ${b} an Tag ${faz}, obwohl ${a} erst an Tag ${fez} fertig ist.` : 'Die Terminrechnung berücksichtigt diese Abhängigkeit deshalb nicht.'}`,
    });
  }
  if (!state.rescue && !p.cycle) {
    for (const [a, b] of p.extra) {
      // The team knows what it needs, even if the plan lacks that arrow.
      const needs = state.needs.filter(([x, y]) => nodeById(state, x) && nodeById(state, y));
      const early = schedule({ ...state, edges: [...without(state.edges, a, b), ...needs.filter(([x, y]) => !hasEdge(state.edges, x, y))] }).rows[b].faz;
      const faz = plan.rows[b].faz;
      const waits = early !== null && early < faz;
      // The frame hides the reason of what is visible at the start; this fault only comes to light later.
      const given = state.given?.includes(`extra-${a}-${b}`);
      list.push({
        id: `extra-${a}-${b}`, kind: waits ? 'bad' : 'warn',
        text: waits ? `Das Team für ${name(b)} sitzt bis Tag ${faz} herum. Es sagt: „Wir könnten schon an Tag ${early} anfangen.“` : `${given ? 'Ein Team' : name(b)} ist an einen Vorgang gebunden, mit dem es nichts zu tun hat.`,
        ...(given ? { veiled: 'Hier passt der Plan nicht zu dem, was das Team wirklich braucht.' } : {}),
        why: `Der Pfeil ${a} → ${b} hat keinen fachlichen Grund. ${b} braucht nichts von ${a}.${waits ? ' Der Pfeil erzwingt trotzdem, dass gewartet wird.' : ` Verspätet sich ${a} zu stark, müsste ${b} grundlos mit warten.`}`,
      });
    }
  }
  for (const id of p.dur) {
    const n = nodeById(state, id);
    const { faz, fez } = plan.rows[id];
    let text = `Die Zeitangabe für ${name(id)} passt nicht zu dem, was das Team braucht.`;
    if (n.dur === 0) text = `${name(id)} hat noch keine Dauer und wäre im selben Moment fertig.`;
    else if (n.effort && n.dur > n.real) text = `${team(id)} ist längst fertig. Laut Plan geht es aber noch nicht weiter.`;
    else if (n.effort) text = `${team(id)} arbeitet noch. Laut Plan ist es aber schon fertig.`;
    else if (faz !== null && n.dur > n.real) text = `Das Team für ${name(id)} ist an Tag ${faz + n.real} fertig. Laut Plan geht es aber erst an Tag ${fez} weiter.`;
    else if (faz !== null) text = `Laut Plan ist ${name(id)} an Tag ${fez} fertig. Das Team arbeitet aber noch bis Tag ${faz + n.real}.`;
    list.push({
      id: `dur-${id}`, kind: n.dur === 0 ? 'warn' : 'bad', text,
      why: n.effort && mode === 'bauen' ? 'Dauer = Aufwand ÷ (Personen × Stunden pro Tag). Die Zahlen dafür nennt das Team, wenn du den Vorgang antippst.'
        : `Dauer von ${id} im Plan: ${days(n.dur)}. Nötig: ${days(n.real)}. ${n.effort ? `Dauer = Aufwand ÷ (Personen × Stunden pro Tag) = ${n.effort.total} ÷ (${n.effort.people} × ${n.effort.hours}) = ${days(n.real)}.` : 'Das steht in der Angabe des Teams.'}`,
    });
  }
  return list;
}

/** The plan before any measure: original arrows, no extra people, no contractor. */
const original = (state) => ({ ...state, edges: state.planEdges ?? state.edges, nodes: state.nodes.map((n) => ({ ...n, cut: 0, out: false })) });

function rescueStatus(state, plan, mode) {
  const list = [];
  if (plan.end === null) return list;
  // Buffers and shifts are measured against the plan without any mishap and without any measure.
  const late = state.nodes.filter((x) => x.late > 0);
  const first = original(state);
  const before = schedule({ ...first, nodes: first.nodes.map((n) => ({ ...n, late: 0 })) });
  for (const n of late) {
    const { gp } = before.rows[n.id];
    const used = Math.min(gp, n.late);
    const part = used < gp ? `, davon verbraucht: ${days(used)}` : '';
    const sum = `${n.late} − ${used} = ${days(n.late - used)}.${used === n.late ? ' Der Puffer fängt die Verzögerung ganz auf.' : ''}`;
    list.push({
      id: `late-${n.id}`, kind: 'warn', text: `${n.lateText ?? 'Panne!'} ${quote(state, n.id)} dauert ${days(n.late)} länger als geplant.`,
      why: n.out ? 'Die Fremdfirma übernimmt den Vorgang. Die Verzögerung spielt dadurch keine Rolle mehr.'
        : late.length > 1 ? `Im Plan ohne Pannen hat ${n.id} ${days(gp)} Gesamtpuffer${part}. Gäbe es nur diese Panne: Verschiebung des Projektendes = ${sum}`
          : `Vor der Verzögerung hatte ${n.id} ${days(gp)} Gesamtpuffer${part}. Ohne Gegenmaßnahme: Verschiebung des Projektendes = ${sum}`,
    });
  }
  if (late.length > 1) {
    const all = schedule(first);
    list.push({
      id: 'late-all', kind: 'warn',
      text: `Ohne Gegenmaßnahme verschieben alle Pannen zusammen das Projektende ${all.end > before.end ? `um ${days(all.end - before.end)}: von Tag ${before.end} auf Tag ${all.end}` : 'nicht'}.`,
      why: `Zähle die einzelnen Verschiebungen nicht zusammen. Es gilt der längste Weg im Plan mit allen Verzögerungen. ${pathsText(criticalPaths(first, all))}.`,
    });
  }
  if (state.deadline !== null) {
    const over = plan.end - state.deadline;
    if (over > 0) {
      const fine = state.penalty ? ` Das kostet ${over} × ${euro(state.penalty)} = ${euro(over * state.penalty)} Vertragsstrafe.` : '';
      list.push({
        id: 'deadline', kind: state.penalty ? 'warn' : 'bad', text: `Das Projekt endet an Tag ${plan.end}. Vereinbart ist Tag ${state.deadline}, also ${days(over)} zu spät.${fine}`,
        why: `Der längste Weg durch den Plan bestimmt das Ende. ${pathsText(criticalPaths(state, plan))}.`,
      });
    } else list.push({ id: 'deadline', kind: 'ok', text: `Der Termin hält: Ende an Tag ${plan.end}, vereinbart ist Tag ${state.deadline}.` });
  }
  const cost = totalCost(state);
  if (state.budget !== null && cost > state.budget) {
    list.push({ id: 'budget', kind: 'bad', text: `Die Chefin stoppt dich: ${euro(cost)} Mehrkosten, freigegeben sind nur ${euro(state.budget)}.`, why: 'Jede Maßnahme kostet Geld. Suche die günstigsten Tage auf dem kritischen Pfad und nimm zurück, was nichts bringt.' });
  }
  if (state.limit !== null) {
    const total = cost + Math.max(0, plan.end - state.deadline) * state.penalty;
    if (total > state.limit) {
      list.push({ id: 'limit', kind: 'warn', text: `Mehrkosten und Vertragsstrafe zusammen: ${euro(total)}. Höchstens ${euro(state.limit)} sind erlaubt.`, why: 'Ein Tag früher lohnt sich nur, wenn er weniger kostet, als er an Vertragsstrafe spart. Vergleiche beides für jeden Tag.' });
    }
  }
  // Judged at the plan as it is, by taking back this measure alone: only what is longer than the buffer helped.
  // Two measures may share one buffer: dearest first, the next one is reported only if both can be taken back together.
  let lean = state;
  for (const n of state.nodes.filter((x) => x.cut > 0 || x.out).sort((a, b) => costOf(b) - costOf(a))) {
    const { gp } = plan.rows[n.id];
    const own = duration({ ...n, out: false });
    const useful = n.out ? Number(own - n.ext.dur > gp) : Math.max(0, n.cut - gp);
    if (useful === (n.out ? 1 : n.cut)) continue;
    const less = withNode(lean, n.id, { out: false, cut: useful });
    if (schedule(less).end > plan.end) continue;
    lean = less;
    const wasted = n.out ? n.ext.cost : (n.cut - useful) * n.crash.cost;
    list.push({
      id: `useless-${n.id}`, kind: 'warn',
      // How many days are worth it is the learner's task, except in free mode.
      text: useful && mode !== 'frei' ? `Bei ${quote(state, n.id)} bringen nicht alle ${n.cut} eingesparten Tage etwas. Ein Teil des Geldes ist umsonst ausgegeben.`
        : useful ? `Bei ${quote(state, n.id)} ${useful === 1 ? 'bringt' : 'bringen'} nur ${useful} von ${n.cut} eingesparten Tagen etwas. ${euro(wasted)} sind umsonst ausgegeben.` : `Die Maßnahme bei ${quote(state, n.id)} kostet ${euro(wasted)}, aber das Projekt endet keinen Tag früher.`,
      // Shorter without an earlier end: then there is buffer. The rest are contractors that are not faster.
      why: n.out && n.ext.dur >= own ? `Die Fremdfirma ist nicht schneller: Sie braucht ${days(n.ext.dur)}, das eigene Team ${days(own)}.`
        : `${n.id} liegt nicht auf dem kritischen Pfad${useful ? ' (mehr)' : ''}, sondern hat ${days(gp)} Gesamtpuffer. Schneller werden zählt nur dort, wo kein Puffer ist. ${pathsText(criticalPaths(state, plan))}.`,
    });
  }
  return list;
}

/** What a wrong value leads to: [too small, too large]. Neither box nor field is named, finding them is the task. */
const SHEET_TEXTS = {
  faz: ['Ein Team stand umsonst vor der Tür und musste wieder nach Hause. Die Vorarbeiten waren noch nicht fertig.', 'Ein Team hat später angefangen als nötig und ärgert sich: „Das ging früher!“'],
  fez: ['Ein Team arbeitet noch. Laut Plan ist es aber schon fertig.', 'Ein Team ist längst fertig. Laut Plan geht es aber noch nicht weiter.'],
  sez: ['Ein Team macht Überstunden, um rechtzeitig fertig zu sein. Danach wartet niemand auf das Ergebnis.', 'Ein Team hat sich so viel Zeit gelassen, wie der Plan höchstens erlaubt. Trotzdem wird das ganze Projekt zu spät fertig.'],
  saz: ['Ein Team hetzt, um rechtzeitig anzufangen. Nötig war das nicht.', 'Ein Team hat so spät angefangen, wie der Plan höchstens erlaubt. Trotzdem wird das ganze Projekt zu spät fertig.'],
  gp: ['Ein Team glaubt, es hätte kaum Spielraum, und macht unnötig Druck.', 'Ein Team hat länger gebraucht. Laut Plan war das erlaubt, trotzdem verschiebt sich das Projektende.'],
  fp: ['Ein Team glaubt, es hätte kaum Spielraum, und macht unnötig Druck.', 'Ein Team hat länger gebraucht, weil laut Plan genug Puffer da war. Jetzt konnte das nächste Team nicht pünktlich anfangen.'],
};

function sheetStatus(state) {
  const { rows } = schedule(state);
  const shown = shownRows(state);
  const list = [];
  for (const n of state.nodes) {
    for (const f of FIELDS) {
      const v = state.entries[n.id]?.[f];
      if (v === undefined || v === rows[n.id][f]) continue;
      // Without a successor the free buffer is the total buffer: only the end of the project can shift.
      const kind = f === 'fp' && !successors(state.edges, n.id).length ? 'gp' : f;
      list.push({
        id: `box-${n.id}-${f}`, kind: 'bad', text: SHEET_TEXTS[kind][v < rows[n.id][f] ? 0 : 1],
        // Without the right numbers: compared with the boxes they would point at the one overwritten before.
        why: `Im Kasten ${n.id} steht ${FIELD_LABELS[f]} ${String(v).replace('-', '−')}. ${ruleText(state, n.id, f)}`,
      });
    }
  }
  if (!list.length) list.push({ id: 'sheet', kind: 'ok', text: `Alle Kästen passen zusammen. Das Projekt endet an Tag ${Math.max(...state.nodes.map((n) => shown[n.id].fez))}.` });
  return list;
}

/** Fields that become right together, as in the goals. */
const FIELD_GROUPS = [['forward', ['faz', 'fez']], ['backward', ['sez', 'saz']], ['buffer', ['gp', 'fp']]];
const groupRight = (state, rows, fields) => fields.every((f) => state.nodes.every((n) => state.entries[n.id]?.[f] === rows[n.id][f]));

function selfStatus(state) {
  // A goal that is reached needs no "Prüfen" any more.
  const { rows } = schedule(state);
  const sure = FIELD_GROUPS.filter(([, fields]) => groupRight(state, rows, fields)).flatMap(([, fields]) => fields);
  const total = state.nodes.length * state.open.length;
  const filled = countEntries(state);
  const wrong = [];
  let right = 0;
  for (const f of state.open) {
    for (const n of state.nodes) {
      const m = mark(state, n.id, f);
      if (m === 'ok' || sure.includes(f)) right += 1;
      if (m === 'wrong') wrong.push({ id: `entry-${n.id}-${f}`, kind: 'bad', text: `Kasten ${n.id}: ${FIELD_LABELS[f]} ${String(state.entries[n.id][f]).replace('-', '−')} stimmt nicht.`, why: diagnose(state, n.id, f) });
    }
  }
  const list = wrong.slice(0, 4);
  if (right === total) list.unshift({ id: 'right', kind: 'ok', text: `Alle ${total} Felder sind richtig.` });
  else if (right) list.unshift({ id: 'right', kind: 'ok', text: `${right} von ${total} Feldern geprüft und richtig.` });
  else if (!wrong.length) {
    list.push(filled ? { id: 'filled', kind: 'warn', text: `${filled} von ${total} Feldern ausgefüllt, noch nicht geprüft.`, why: 'Mit „Prüfen“ siehst du, welche Werte stimmen.' }
      : { id: 'empty', kind: 'warn', text: 'Noch ist kein Feld ausgefüllt.', why: `Tippe ${state.can.link ? 'im Werkzeug „Ansehen“ ' : ''}einen Vorgang an und trag deine Werte ein.` });
  }
  if (wrong.length > 4) list.push({ id: 'more', kind: 'warn', text: wrong.length === 5 ? 'Noch ein weiteres Feld stimmt nicht.' : `Noch ${wrong.length - 4} weitere Felder stimmen nicht.`, why: 'Rechne der Reihe nach. Oft verschwinden spätere Fehler von selbst, wenn der erste behoben ist.' });
  return list;
}

function status(state, task) {
  if (state.calc === 'sheet') return sheetStatus(state);
  const plan = schedule(state);
  const hidden = state.calc === 'self';
  if (hidden && !state.can.link) return selfStatus(state);
  const list = planStatus(state, plan, task.mode);
  if (hidden) return [...list.filter((x) => x.id === 'cycle'), ...(plan.end === null ? [] : selfStatus(state))];
  if (task.mode === 'bauen' && !state.rescue && plan.end !== null) {
    // Harmless shortcuts: A → D although D waits for A anyway.
    for (const [a, b] of state.edges.filter(([x, y]) => reaches(state.needs, x, y) && !hasEdge(state.needs, x, y) && reaches(without(state.edges, x, y), x, y))) {
      list.push({ id: `double-${a}-${b}`, kind: 'ok', text: `Der Pfeil ${a} → ${b} ist nicht falsch, aber überflüssig: ${b} wartet über andere Pfeile schon auf ${a}. Üblich sind nur die direkten Vorgänger.` });
    }
  }
  list.push(...rescueStatus(state, plan, task.mode));
  if (plan.end !== null) {
    const paths = criticalPaths(state, plan);
    const old = original(state);
    const changed = paths.length === 1 && criticalPaths(old, schedule(old)).every((x) => pathText(x) !== pathText(paths[0]));
    list.push({ id: 'path', kind: 'ok', text: `${changed ? 'Der kritische Pfad hat gewechselt. ' : ''}${pathsText(paths)}. Das Projekt endet an Tag ${plan.end}.` });
  }
  return list;
}

function goals(state, task) {
  if (task.mode === 'frei') return [];
  if (state.calc === 'sheet') {
    const { rows } = schedule(state);
    const shown = shownRows(state);
    return [{ id: 'sheet', text: 'Alle Zahlen in allen Kästen stimmen', ok: state.nodes.every((n) => FIELDS.every((f) => shown[n.id][f] === rows[n.id][f])) }];
  }
  if (state.calc === 'self') {
    const { rows } = schedule(state);
    const texts = {
      forward: 'Vorwärts gerechnet: FAZ und FEZ stimmen in allen Kästen',
      backward: 'Rückwärts gerechnet: SEZ und SAZ stimmen in allen Kästen',
      buffer: 'Gesamtpuffer und freier Puffer stimmen in allen Kästen',
    };
    return FIELD_GROUPS.filter(([, fields]) => state.open.includes(fields[0])).map(([id, fields]) => ({ id, text: texts[id], ok: groupRight(state, rows, fields) }));
  }
  const p = problems(state);
  const needsOk = !p.cycle && !p.missing.length;
  if (state.rescue) {
    const { end } = schedule(state);
    const cost = totalCost(state);
    const list = [{ id: 'needs', text: 'Kein Team fängt an, bevor seine Vorarbeiten fertig sind', ok: needsOk }];
    if (state.penalty) {
      const fine = end === null ? 0 : Math.max(0, end - state.deadline) * state.penalty;
      list.push({ id: 'limit', text: `Mehrkosten und Vertragsstrafe zusammen höchstens ${euro(state.limit)}`, ok: end !== null && cost + fine <= state.limit });
    } else {
      list.push({ id: 'deadline', text: `Das Projekt endet spätestens an Tag ${state.deadline}`, ok: end !== null && end <= state.deadline });
      list.push({ id: 'budget', text: `Mehrkosten höchstens ${euro(state.budget)}`, ok: cost <= state.budget });
    }
    return list;
  }
  const list = [
    { id: 'cycle', text: 'Das Projekt kann starten und auch enden', ok: !p.cycle && !p.loose.length },
    { id: 'needs', text: 'Kein Team fängt an, bevor seine Vorarbeiten fertig sind', ok: needsOk },
    { id: 'extra', text: 'Kein Team wartet ohne Grund', ok: !p.cycle && !p.extra.length },
  ];
  if (state.can.dur) list.push({ id: 'dur', text: task.mode === 'reparieren' ? 'Jedes Team wird dann fertig, wenn der Plan es sagt' : 'Alle Dauern passen zu den Angaben der Teams', ok: !p.dur.length });
  return list;
}

// ---- start of a task ----

function makeNode({ id, name, says, dur, real = dur, crash = null, ext = null, effort = null }) {
  return { id, name, says, dur, real, late: 0, lateText: null, cut: 0, out: false, crash, ext, effort };
}

/** A number or a range [min, max]. */
const draw = (rnd, v) => (Array.isArray(v) ? int(rnd, v[0], v[1]) : v);
const drawCost = (rnd, v) => (Array.isArray(v) ? int(rnd, v[0] / 50, v[1] / 50) * 50 : v);

function drawPlan(task, rnd) {
  const nodes = task.plan.nodes.map((spec) => {
    const dur = draw(rnd, spec.dur);
    const people = spec.people ? draw(rnd, spec.people) : 0;
    const effort = people ? { people, hours: 8, total: dur * people * 8 } : null;
    return makeNode({
      ...spec, dur, effort,
      crash: spec.crash && dur > 1 ? { max: Math.min(draw(rnd, spec.crash.max), dur - 1), cost: drawCost(rnd, spec.crash.cost) } : null, // no work takes 0 days
      ext: spec.ext ? { dur: draw(rnd, spec.ext.dur), cost: drawCost(rnd, spec.ext.cost) } : null,
      says: effort ? `${spec.says} Das sind ${effort.total} Stunden Arbeit. Wir sind zu ${['', '', 'zweit', 'dritt', 'viert'][people]}, jeder schafft 8 Stunden am Tag.`
        : `${spec.says}${dur ? ` Dauer: ${days(dur)}.` : ''}`.trim(),
    });
  });
  const needs = task.plan.needs.map((e) => [...e]);
  return {
    nodes, needs, edges: [...needs.map(([a, b]) => [a, b]), ...(task.plan.soft ?? []).map((e) => [...e])],
    can: { link: false, dur: false, late: false, nodes: false, calc: false, ...(task.plan.can ?? {}) },
    calc: 'auto', open: [], entries: {}, checked: {}, deadline: null, budget: null, penalty: null, limit: null, rescue: false,
  };
}

const without = (edges, a, b) => edges.filter(([x, y]) => x !== a || y !== b);
const single = (state) => criticalPaths(state, schedule(state)).length === 1;

/** Each fault: (state, rnd) → { state, fix, vars } or null if this variant does not suit. */
const FAULTS = {
  // A backward arrow over at least two steps closes a circle.
  cycle(state, rnd) {
    const pairs = state.nodes.flatMap((u) => state.nodes.filter((v) => reaches(state.needs, v.id, u.id) && !hasEdge(state.edges, v.id, u.id)).map((v) => [u.id, v.id]));
    const [a, b] = pick(rnd, pairs);
    const next = { ...state, edges: [...state.edges, [a, b]] };
    return { state: next, fix: [{ type: 'unlink', from: a, to: b }], vars: { von: a, nach: b, kreis: pathText([...findCycle(next.nodes, next.edges), findCycle(next.nodes, next.edges)[0]]) } };
  },
  missing(state, rnd) {
    const [a, b] = pick(rnd, state.edges.filter(([x, y]) => hasEdge(state.needs, x, y)));
    const next = { ...state, edges: without(state.edges, a, b) };
    const { rows } = schedule(next);
    if (problems(next).loose.length || !(rows[b].faz < rows[a].fez)) return null;
    return { state: next, fix: [{ type: 'link', from: a, to: b }], vars: { von: a, nach: b, vonName: nodeById(state, a).name, nachName: nodeById(state, b).name } };
  },
  extra(state, rnd) {
    const ids = state.nodes.map((n) => n.id);
    const pairs = ids.flatMap((a) => ids.filter((b) => a !== b && !reaches(state.needs, a, b) && !reaches(state.needs, b, a)).map((b) => [a, b]));
    const [a, b] = pick(rnd, pairs);
    const next = { ...state, edges: [...state.edges, [a, b]] };
    const [old, plan] = [schedule(state), schedule(next)];
    if (plan.end === null || plan.end <= old.end) return null;
    // Without the arrow the two really run at the same time.
    if (old.rows[a].fez <= old.rows[b].faz || old.rows[b].fez <= old.rows[a].faz) return null;
    return { state: next, fix: [{ type: 'unlink', from: a, to: b }], vars: { zuviel: `${a} → ${b}`, von2: a, nach2: b, ist: plan.end, soll: old.end } };
  },
  // The plan was made as if one person did all the work.
  dur(state, rnd) {
    const n = pick(rnd, state.nodes.filter((x) => x.effort));
    const wrong = n.effort.total / n.effort.hours;
    const next = withNode(state, n.id, { dur: wrong });
    if (schedule(next).end <= schedule(state).end) return null;
    return { state: next, fix: [{ type: 'dur', id: n.id, value: n.real }], vars: { vorgang: n.id, name: n.name, falsch: days(wrong), richtig: days(n.real), aufwand: n.effort.total, personen: n.effort.people } };
  },
  loose(state, rnd) {
    const inner = state.nodes.filter((n) => predecessors(state.edges, n.id).length && successors(state.edges, n.id).length);
    const { id, name } = pick(rnd, inner);
    const gone = state.edges.filter((e) => e.includes(id));
    const next = { ...state, edges: state.edges.filter((e) => !e.includes(id)) };
    const p = problems(next);
    if (p.loose.length !== 1 || p.missing.some(([a, b]) => a !== id && b !== id)) return null;
    // Nobody else may lose the only neighbour on one side.
    if (state.nodes.some((n) => n.id !== id && ['0', '1'].some((side) => state.edges.some((e) => e[side] === n.id) && !next.edges.some((e) => e[side] === n.id)))) return null;
    return {
      state: next, fix: gone.map(([from, to]) => ({ type: 'link', from, to })),
      vars: { vorgang: id, name, vorher: listText(predecessors(state.edges, id)), nachher: listText(successors(state.edges, id)), warten: successors(state.edges, id).length === 1 ? 'wartet' : 'warten' },
    };
  },
  boxFaz: (state, rnd) => boxFault(state, rnd, 'faz', (rows, id) => {
    const prev = predecessors(state.edges, id);
    return prev.length > 1 ? Math.min(...prev.map((p) => rows[p].fez)) : null;
  }),
  boxSez: (state, rnd) => boxFault(state, rnd, 'sez', (rows, id) => {
    const next = successors(state.edges, id);
    return next.length > 1 ? Math.max(...next.map((s) => rows[s].saz)) : null;
  }),
  boxFp: (state, rnd) => boxFault(state, rnd, 'fp', (rows, id) => rows[id].gp),
};

function boxFault(state, rnd, field, wrongValue) {
  const { rows } = schedule(state);
  const spots = state.nodes.map((n) => [n, wrongValue(rows, n.id)]).filter(([n, v]) => v !== null && v !== rows[n.id][field]);
  if (!spots.length) return null;
  const [n, wrong] = pick(rnd, spots);
  const right = rows[n.id][field];
  return {
    state: { ...state, calc: 'sheet', open: [...FIELDS], entries: { [n.id]: { [field]: wrong } } },
    fix: [{ type: 'entry', id: n.id, field, value: right }],
    vars: {
      vorgang: n.id, name: n.name, falsch: wrong, richtig: right, rechnung: ruleText(state, n.id, field, rows), gp: rows[n.id].gp, fp: rows[n.id].fp,
      vorher: listText(predecessors(state.edges, n.id)), nachher: listText(successors(state.edges, n.id)),
    },
  };
}

function describe(state, a) {
  const name = (id) => quote(state, id);
  if (a.type === 'link') return `Verbinde ${a.from} mit ${a.to}`;
  if (a.type === 'unlink') return `Löse den Pfeil ${a.from} → ${a.to}`;
  if (a.type === 'dur') return `Stelle bei ${name(a.id)} die Dauer auf ${a.value}`;
  if (a.type === 'cut') return `Verkürze ${name(a.id)} mit zusätzlichen Leuten um ${days(a.value)} (${euro(a.value * nodeById(state, a.id).crash.cost)})`;
  if (a.type === 'out') return `Vergib ${name(a.id)} an die Fremdfirma (${euro(nodeById(state, a.id).ext.cost)})`;
  return `Ändere bei ${name(a.id)} das Feld ${FIELD_LABELS[a.field]} auf ${a.value}`;
}
const describeAll = (state, list) => list.map((a) => `${describe(state, a)}.`).join(' ');

/** Every combination of measures: { actions, cost, end } (extra people, contractor, unnecessary arrows removed). */
export function allRescues(state) {
  // Hundreds of combinations per variant: each holds only its durations, and the order of the plan is found once.
  let list = [{ durs: state.nodes.map(duration), actions: [], cost: 0 }];
  state.nodes.forEach((n, i) => {
    const options = [];
    for (let k = 1; k <= maxCut(n); k += 1) options.push([{ type: 'cut', id: n.id, value: k }, { ...n, cut: k }]);
    if (n.ext) options.push([{ type: 'out', id: n.id, on: true }, { ...n, out: true }]);
    list = [...list, ...options.flatMap(([action, changed]) => {
      const dur = duration(changed);
      const cost = costOf(changed);
      return list.map((x) => {
        const durs = x.durs.slice();
        durs[i] = dur;
        return { durs, actions: [...x.actions, action], cost: x.cost + cost };
      });
    })];
  });
  let plans = [{ edges: state.edges, cuts: [] }];
  for (const [a, b] of state.edges.filter(([x, y]) => !reaches(state.needs, x, y))) {
    plans = [...plans, ...plans.map((p) => ({ edges: without(p.edges, a, b), cuts: [{ type: 'unlink', from: a, to: b }, ...p.cuts] }))];
  }
  return plans.flatMap(({ edges, cuts }) => {
    const end = endOf(state.nodes, edges);
    return list.map((x) => ({ actions: [...cuts, ...x.actions], cost: x.cost, end: end(x.durs) }));
  });
}

/** Forward pass only, for many durations (by index) of the same plan without a circle: durations → end. */
function endOf(nodes, edges) {
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const before = nodes.map((n) => predecessors(edges, n.id).map((id) => index.get(id)));
  const order = [];
  const visit = (i) => {
    if (order.includes(i)) return;
    before[i].forEach(visit);
    order.push(i);
  };
  nodes.forEach((_, i) => visit(i));
  const fez = nodes.map(() => 0);
  return (durs) => {
    let end = 0;
    for (const i of order) {
      let start = 0;
      for (const p of before[i]) if (fez[p] > start) start = fez[p];
      fez[i] = start + durs[i];
      if (fez[i] > end) end = fez[i];
    }
    return end;
  };
}

function startRescue(task, base, rnd) {
  const { rescue } = task.plan;
  const planned = schedule(base);
  if (!single(base)) return null;
  const spot = pick(rnd, rescue.events);
  const late = draw(rnd, spot.days);
  const state = { ...withNode(base, spot.id, { late, lateText: spot.text }), planEdges: base.edges, rescue: true, deadline: planned.end };
  const start = schedule(state);
  if (start.end <= state.deadline || !single(state)) return null;
  const critical = criticalPaths(state, start)[0];
  // At least one tempting measure lies off the critical path.
  if (!state.nodes.some((n) => n.crash && !critical.includes(n.id))) return null;
  const list = allRescues(state);
  const over = (x) => Math.max(0, x.end - state.deadline);
  let best;
  if (rescue.penalty) {
    state.penalty = drawCost(rnd, rescue.penalty);
    const sum = (x) => x.cost + over(x) * state.penalty;
    best = list.reduce((a, b) => (sum(b) < sum(a) || (sum(b) === sum(a) && b.actions.length < a.actions.length) ? b : a));
    state.limit = sum(best);
    // Neither "pay the fine only" nor "save every possible day" may be the answer.
    if (!best.actions.length || !over(best) || !state.nodes.some((n) => n.crash?.cost > state.penalty && critical.includes(n.id))) return null;
  } else {
    const fits = list.filter((x) => !over(x));
    if (!fits.length) return null;
    best = fits.reduce((a, b) => (b.cost < a.cost || (b.cost === a.cost && b.actions.length < a.actions.length) ? b : a));
    state.budget = best.cost + drawCost(rnd, rescue.slack);
    const steps = rescue.steps ?? 1;
    if (fits.some((x) => x.actions.length < steps && x.cost <= state.budget)) return null;
  }
  if (!best.cost || (task.plan.soft && !best.actions.some((a) => a.type === 'unlink'))) return null;
  const saved = best.actions.reduce(apply, state);
  const after = criticalPaths(saved, schedule(saved));
  if (rescue.switches && after.some((p) => pathText(p) === pathText(critical))) return null;
  return {
    state, solution: best.actions,
    vars: {
      vorgang: spot.id, name: nodeById(state, spot.id).name, tage: days(late), termin: state.deadline, start: start.end, zuspaet: days(start.end - state.deadline),
      budget: euro(state.budget ?? 0), limit: euro(state.limit ?? 0), strafe: euro(state.penalty ?? 0), restStrafe: euro(over(best) * (state.penalty ?? 0)), rest: days(over(best)),
      pfad: pathText(critical), kritischNeu: pathsText(after), ende: best.end, kosten: euro(best.cost),
    },
  };
}

/** One attempt; null if the random values do not suit. */
function attempt(task, rnd) {
  const base = drawPlan(task, rnd);
  const { plan } = task;
  const { rows, end } = schedule(base);
  const paths = criticalPaths(base, schedule(base));
  const vars = {
    ...Object.fromEntries(base.nodes.map((n) => [`d${n.id}`, days(n.real)])),
    ...Object.fromEntries(base.nodes.filter((n) => n.effort).flatMap((n) => [[`h${n.id}`, n.effort.total], [`p${n.id}`, n.effort.people]])),
    pfad: paths.map(pathText).join(' und '), kritisch: pathsText(paths), ende: end,
  };
  const done = (state, solution, more = {}) => ({ state, vars: { ...vars, loesung: describeAll(state, solution), ...more }, solution });

  if (task.mode === 'frei') return { state: { ...base, nodes: base.nodes.map((n) => ({ ...n, says: n.says ?? '' })), deadline: plan.deadline ? end : null }, vars, solution: [] };
  if (plan.rescue) {
    const r = startRescue(task, base, rnd);
    return r && done(r.state, r.solution, r.vars);
  }
  if (plan.open) {
    // Interesting numbers: one critical path and, if buffers are asked, an activity whose two buffers differ.
    if (paths.length !== 1 || (plan.open.includes('fp') && !base.nodes.some((n) => rows[n.id].gp !== rows[n.id].fp))) return null;
    const solution = schedule(base).order.flatMap((id) => plan.open.map((field) => ({ type: 'entry', id, field, value: rows[id][field], merge: `${id}-${field}` })));
    const line = (id) => `${id}: ${plan.open.map((f) => `${{ gp: 'GP', fp: 'FP' }[f] ?? FIELD_LABELS[f]} ${rows[id][f]}`).join(', ')}`;
    return done({ ...base, calc: 'self', open: [...plan.open] }, solution, { werte: base.nodes.map((n) => line(n.id)).join('. ') });
  }
  if (plan.build) {
    if (paths.length !== 1) return null;
    const keep = plan.build.edges;
    const state = { ...base, edges: keep.map((e) => [...e]), nodes: base.nodes.map((n) => (n.effort ? { ...n, dur: 0 } : n)) };
    const solution = [
      ...base.nodes.filter((n) => n.effort).map((n) => ({ type: 'dur', id: n.id, value: n.real })),
      ...base.edges.filter(([a, b]) => !hasEdge(keep, a, b)).map(([from, to]) => ({ type: 'link', from, to })),
    ];
    return done(state, solution);
  }
  let state = base;
  let solution = [];
  let more = {};
  for (const fault of plan.faults) {
    const r = FAULTS[fault](state, rnd);
    if (!r) return null;
    state = r.state;
    solution = [...solution, ...r.fix];
    more = { ...more, ...r.vars };
  }
  // Exactly the planned faults, each with its own symptom and its own team.
  if (plan.faults.length > 1) {
    if (new Set([more.nach, more.nach2, more.vorgang]).size < 3) return null;
    const p = problems(state);
    if (p.cycle || p.loose.length || p.missing.length !== 1 || p.extra.length !== 1 || p.dur.length !== 1) return null;
    if (planStatus(state, schedule(state), task.mode).some((x) => x.kind !== 'bad')) return null;
  }
  if (plan.deadline) state = { ...state, deadline: end };
  const p = problems(state);
  if (p.cycle) state = { ...state, given: p.extra.map(([a, b]) => `extra-${a}-${b}`) };
  return done(state, solution, more);
}

let last = {}; // undo and restart ask for the same variant again
function create(task, seed) {
  if (last.task !== task || last.seed !== seed) last = { task, seed, result: search(task, seed) };
  return last.result;
}

function search(task, seed) {
  const rnd = createSeededRandom(seed);
  const texts = (r) => ({ ...r, state: { ...r.state, nodes: r.state.nodes.map((n) => ({ ...n, says: fillText(n.says, r.vars) })) } });
  for (let i = 0; i < 1000; i += 1) {
    const r = attempt(task, rnd);
    if (r) return texts(r);
  }
  throw new Error(`${task.id}: no variant for seed ${seed}`);
}

export const lab = { create, apply, status, goals };
