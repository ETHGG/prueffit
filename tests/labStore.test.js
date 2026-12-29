// Stored state of the Werkstatt (js/labs/store.js) and the shared engine (js/labs/engine.js).
import { describe, it, expect } from 'vitest';
import {
  emptyLabs, normalizeLabs, parseLabs, withRun, withSolved, mergeLabs, hasLabsData, backupLabs, LABS_KEY, LABS_BACKUP_KEY, MAX_LOG, MAX_RUNS,
} from '../js/labs/store.js';
import { fillText, newRun, replay, appendAction, isSolved, visibleStatus, suggestTask, tasksForTopics } from '../js/labs/engine.js';

const at = (n) => new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString();
const run = (over = {}) => ({ lab: 'demo', seed: 5, log: [{ type: 'add', n: 1 }], help: 1, done: false, demo: false, at: at(1), ...over });

// Tiny lab: a counter that must reach vars.target.
const lab = {
  create: (task, seed) => ({ state: { n: 0, broken: true }, vars: { target: seed }, solution: [{ type: 'set', n: seed }] }),
  apply: (s, a) => {
    if (a.type === 'boom') throw new Error('boom');
    if (a.type === 'add' && Number.isInteger(a.n)) return { ...s, n: s.n + a.n };
    if (a.type === 'set' && Number.isInteger(a.n) && a.n !== s.n) return { ...s, n: a.n };
    return s;
  },
  status: (s) => [{ id: 'old', kind: 'bad', text: 'kaputt', why: 'geheim' }, ...(s.n < 0 ? [{ id: 'neg', kind: 'bad', text: 'negativ', why: 'zu wenig' }] : [])],
  goals: (s, t, v) => [{ id: 'g', text: 'Ziel', ok: s.n === v.target }],
};

describe('labs store', () => {
  it('keeps valid data and drops broken parts', () => {
    const good = { v: 1, solved: { 'demo-b1': { count: 2, help: 0, last: at(3) } }, runs: { 'demo-b2': run() } };
    expect(normalizeLabs(good)).toEqual(good);
    expect(normalizeLabs({
      solved: { 'demo-b1': { count: 0, help: 0 }, 'demo-b2': { count: 1, help: 9 }, 'BÖSE': { count: 1, help: 1 }, 'demo-b3': null, 'demo-b4': { count: 1, help: 3, last: 'gestern' } },
      runs: { a1: run({ seed: 0 }), a2: run({ at: 'x' }), a3: run({ log: 'x', help: 7, done: 'ja' }), a4: run({ log: [null, 5, {}, { type: 'ok' }, { type: 'zu lang', x: 'y'.repeat(2000) }] }), a5: 3 },
    })).toEqual({
      v: 1,
      solved: { 'demo-b4': { count: 1, help: 3, last: null } },
      runs: { a3: run({ log: [], help: 0 }), a4: run({ log: [{ type: 'ok' }] }) },
    });
  });

  it('never throws on broken text', () => {
    for (const text of [null, undefined, '', '{', '[]', '"x"', '5', '{"solved":[],"runs":7}', '{"__proto__":{"x":1}}']) expect(parseLabs(text)).toEqual(emptyLabs());
  });

  it('limits log and number of runs (newest stay)', () => {
    const runs = Object.fromEntries(Array.from({ length: MAX_RUNS + 5 }, (_, i) => [`t-${i}`, run({ at: at(i) })]));
    const res = normalizeLabs({ runs });
    expect(Object.keys(res.runs)).toHaveLength(MAX_RUNS);
    expect(res.runs['t-0']).toBeUndefined();
    expect(res.runs[`t-${MAX_RUNS + 4}`]).toBeDefined();
    expect(normalizeLabs({ runs: { a1: run({ log: Array(MAX_LOG + 9).fill({ type: 'x' }) }) } }).runs.a1.log).toHaveLength(MAX_LOG);
  });

  it('withSolved counts and keeps the best help level', () => {
    let l = withSolved(emptyLabs(), 'demo-b1', 2, new Date(at(1)));
    l = withSolved(l, 'demo-b1', 0, new Date(at(2)));
    l = withSolved(l, 'demo-b1', 3, new Date(at(3)));
    expect(l.solved['demo-b1']).toEqual({ count: 3, help: 0, last: at(3) });
  });

  it('withRun stores and removes', () => {
    const l = withRun(emptyLabs(), 'demo-b1', run());
    expect(hasLabsData(l)).toBe(true);
    expect(hasLabsData(withRun(l, 'demo-b1', null))).toBe(false);
  });

  it('mergeLabs: nothing added up, best help, newer run, idempotent, broken input', () => {
    const a = { solved: { x1: { count: 3, help: 2, last: at(5) } }, runs: { r1: run({ at: at(9) }), r2: run({ at: at(1) }) } };
    const b = { solved: { x1: { count: 2, help: 0, last: at(7) }, x2: { count: 1, help: 1, last: null } }, runs: { r1: run({ at: at(2), seed: 9 }), r2: run({ at: at(3), seed: 9 }) } };
    const { labs, added } = mergeLabs(a, b);
    expect(labs.solved).toEqual({ x1: { count: 3, help: 0, last: at(7) }, x2: { count: 1, help: 1, last: null } });
    expect(labs.runs.r1.seed).toBe(5);
    expect(labs.runs.r2.seed).toBe(9);
    expect(added).toBe(2);
    expect(mergeLabs(labs, b)).toEqual({ labs, added: 0 });
    expect(mergeLabs('kaputt', null)).toEqual({ labs: emptyLabs(), added: 0 });
  });

  it('backupLabs copies the stored text and reports a full storage', () => {
    const map = new Map([[LABS_KEY, 'x']]);
    const store = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
    expect(backupLabs(store)).toBe(true);
    expect(map.get(LABS_BACKUP_KEY)).toBe('x');
    expect(backupLabs({ ...store, setItem: () => { throw new Error('full'); } })).toBe(false);
    expect(backupLabs(null)).toBe(true);
  });
});

describe('labs engine', () => {
  const task = { id: 'demo-r1', mode: 'reparieren', topic: 'a' };

  it('fills placeholders and leaves unknown ones visible', () => {
    expect(fillText('{a} und {b}', { a: 0 })).toBe('0 und {b}');
  });

  it('replays the log and skips impossible or throwing actions', () => {
    const r = { ...newRun('demo', 7), log: [{ type: 'add', n: 2 }, { type: 'boom' }, { type: '?' }, { type: 'add', n: 3 }] };
    expect(replay(lab, task, r).state.n).toBe(5);
    expect(replay(lab, task, r).start.n).toBe(0);
  });

  it('merges repeated settings of the same control only', () => {
    let log = appendAction([], { type: 'set', n: 1, merge: 'p' });
    log = appendAction(log, { type: 'set', n: 2, merge: 'p' });
    log = appendAction(log, { type: 'set', n: 3, merge: 'q' });
    log = appendAction(log, { type: 'add', n: 1 });
    log = appendAction(log, { type: 'add', n: 1 });
    expect(log.map((a) => a.n)).toEqual([2, 3, 1, 1]);
    expect(appendAction(Array(MAX_LOG).fill({ type: 'x' }), { type: 'x' })).toBeNull();
  });

  it('hides only the causes that were there from the start', () => {
    const model = replay(lab, task, { ...newRun('demo', 7), log: [{ type: 'add', n: -1 }] });
    const why = (list) => Object.fromEntries(list.map((s) => [s.id, s.why]));
    expect(why(visibleStatus(lab, task, model, false))).toEqual({ old: null, neg: 'zu wenig' });
    expect(why(visibleStatus(lab, task, model, true))).toEqual({ old: 'geheim', neg: 'zu wenig' });
    expect(why(visibleStatus(lab, { ...task, mode: 'bauen' }, model, false)).old).toBe('geheim');
  });

  it('lists problems before warnings and confirmations, otherwise in the order of the lab', () => {
    const mixed = { status: () => ['ok1', 'bad1', 'warn1', 'ok2', 'bad2'].map((id) => ({ id, kind: id.slice(0, -1), text: id, why: '' })) };
    const list = visibleStatus(mixed, { mode: 'bauen' }, { start: {}, state: {}, vars: {} }, false);
    expect(list.map((s) => s.id)).toEqual(['bad1', 'bad2', 'warn1', 'ok1', 'ok2']);
  });
  it('isSolved needs at least one goal', () => {
    expect(isSolved([])).toBe(false);
    expect(isSolved([{ ok: true }, { ok: false }])).toBe(false);
    expect(isSolved([{ ok: true }])).toBe(true);
  });

  it('suggests the running task, then the topic, then the first open one', () => {
    const tasks = [{ id: 't1', topic: 'a' }, { id: 't2', topic: 'b' }, { id: 't3', topic: 'c' }, { id: 't4', topic: 'd', mode: 'frei' }];
    expect(suggestTask(tasks, emptyLabs()).id).toBe('t1');
    expect(suggestTask(tasks, emptyLabs(), 'c').id).toBe('t3');
    expect(suggestTask(tasks, { ...emptyLabs(), runs: { t2: run() } }, 'c').id).toBe('t2');
    expect(suggestTask(tasks, { ...emptyLabs(), solved: { t1: {}, t2: {}, t3: {} } })).toBeNull();
    expect(tasksForTopics({ tasks }, ['b', 'd']).map((t) => t.id)).toEqual(['t2', 't4']);
  });
});
