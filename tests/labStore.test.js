// Stored state of the Werkstatt (js/labs/store.js) and the shared engine (js/labs/engine.js).
import { describe, it, expect } from 'vitest';
import {
  emptyLabs, normalizeLabs, parseLabs, withRun, withSolved, mergeLabs, hasLabsData, backupLabs, readLabs, writeLabs, replaceLabs, clearLabs, LABS_KEY, LABS_BACKUP_KEY, MAX_LOG, MAX_RUNS, MAX_SEEDS,
} from '../js/labs/store.js';
import { fillText, newRun, replay, step, appendAction, isSolved, visibleStatus, suggestTask, tasksForTopics } from '../js/labs/engine.js';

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

  it('keeps every unfinished run, finished and empty ones go first when the size limit is reached', () => {
    const started = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`t-${i}`, run({ at: at(i) })]));
    expect(Object.keys(withRun({ ...emptyLabs(), runs: started }, 'neu', run({ log: [], at: at(50) })).runs)).toHaveLength(14);
    const big = Array.from({ length: MAX_LOG }, () => ({ type: 'x', t: 'y'.repeat(380) }));
    const kept = normalizeLabs({ runs: { alt: run({ log: big, at: at(1) }), neu: run({ log: big, at: at(2) }), fertig: run({ log: big, done: true, at: at(9) }) } }).runs;
    expect(Object.keys(kept)).toEqual(['neu', 'alt']);
  });

  it('storage blocked or full: the state stays in memory until a write works again', () => {
    const map = new Map();
    let full = true;
    const store = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { if (full) throw new Error('full'); map.set(k, v); }, removeItem: (k) => map.delete(k) };
    const solved = withSolved(emptyLabs(), 'demo-b1', 0, new Date(at(1)));
    for (const s of [store, null]) {
      expect(writeLabs(s, solved)).toBe(false);
      expect(readLabs(s)).toEqual(solved);
      clearLabs(s);
      expect(readLabs(s)).toEqual(emptyLabs());
    }
    writeLabs(store, solved);
    map.set(LABS_KEY, JSON.stringify(withSolved(emptyLabs(), 'demo-b2', 1, new Date(at(2))))); // solved in another tab
    expect(Object.keys(readLabs(store).solved).sort()).toEqual(['demo-b1', 'demo-b2']);
    map.delete(LABS_KEY);
    full = false;
    expect(backupLabs(store)).toBe(true);
    expect(JSON.parse(map.get(LABS_BACKUP_KEY))).toEqual(solved);
    expect(writeLabs(store, solved)).toBe(true);
    map.set(LABS_KEY, 'null'); // another tab: read from the storage again
    expect(readLabs(store)).toEqual(emptyLabs());
    expect(readLabs({ getItem: () => { throw new Error('blocked'); } })).toEqual(emptyLabs());
  });

  it('mergeLabs: work in progress is never replaced by an empty or finished run, both ways', () => {
    const open = { runs: { r1: run({ at: at(1) }) } };
    for (const over of [{ log: [] }, { done: true }]) {
      const newer = { runs: { r1: run({ at: at(9), seed: 9, ...over }) } };
      expect(mergeLabs(open, newer).labs.runs.r1.seed).toBe(5);
      expect(mergeLabs(open, newer).added).toBe(0);
      expect(mergeLabs(newer, open).labs.runs.r1.seed).toBe(5);
    }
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

  it('mergeLabs: a run solved on the other device is not open any more, other values and newer runs stay', () => {
    const open = (n, seed = 7) => ({ solved: {}, runs: { 'demo-b1': run({ seed, at: at(n), done: false, log: [{ type: 'a' }] }) } });
    const solved = withSolved(emptyLabs(), 'demo-b1', 0, new Date(at(2)), 7);
    for (const [x, y] of [[open(1), solved], [solved, open(1)]]) {
      const { labs } = mergeLabs(x, y);
      expect(labs.runs).toEqual({});
      expect(labs.solved['demo-b1']).toMatchObject({ count: 1, seeds: { 7: Date.parse(at(2)) } });
    }
    expect(mergeLabs(open(1, 8), solved).labs.runs['demo-b1'].seed).toBe(8);
    expect(mergeLabs(open(3), solved).labs.runs['demo-b1'].seed).toBe(7);
    // Counted before and opened again by "undo": cannot count twice, so the work stays.
    const again = open(1);
    again.runs['demo-b1'].counted = true;
    expect(mergeLabs(again, solved).labs.runs['demo-b1'].seed).toBe(7);
    // Other values solved since then do not bring it back, on either side; the list stays short.
    let later = solved;
    for (let s = 8; s < 7 + MAX_SEEDS; s += 1) later = withSolved(later, 'demo-b1', 0, new Date(at(s)), s);
    for (const [x, y] of [[open(1), later], [later, open(1)], [mergeLabs(open(1), later).labs, open(1)]]) expect(mergeLabs(x, y).labs.runs).toEqual({});
    expect(Object.keys(withSolved(later, 'demo-b1', 0, new Date(at(99)), 99).solved['demo-b1'].seeds)).toEqual([...Array(MAX_SEEDS - 1).keys()].map((s) => String(s + 8)).concat('99'));
    expect(parseLabs(JSON.stringify(later))).toEqual(normalizeLabs(later));
    expect(withSolved(later, 'demo-b1', 0, new Date(at(0)), 99).solved['demo-b1'].seeds).toHaveProperty('99'); // the clock was ahead before
    expect(normalizeLabs({ solved: { x1: { count: 1, help: 0, seeds: { a: 1, 0: 2, 5: 'x' } } } }).solved.x1).toEqual({ count: 1, help: 0, last: null });
  });

  it('reset or replaced in another tab: what this tab could not store does not bring the old state back', () => {
    const map = new Map();
    let full = false;
    const store = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { if (full) throw new Error('full'); map.set(k, v); }, removeItem: (k) => map.delete(k) };
    const old = withSolved(withSolved(emptyLabs(), 'demo-b1', 0, new Date(at(1)), 3), 'demo-b3', 0, new Date(at(1)), 4);
    const other = withSolved(emptyLabs(), 'demo-b1', 0, new Date(at(2)), 9); // as often solved, but with other values
    for (const now of [null, emptyLabs(), other]) {
      full = false;
      writeLabs(store, old);
      full = true;
      expect(writeLabs(store, withRun(old, 'demo-b2', run()))).toBe(false);
      expect(readLabs(store).runs['demo-b2']).toBeTruthy();
      if (now) map.set(LABS_KEY, JSON.stringify(now));
      else map.delete(LABS_KEY);
      expect(readLabs(store)).toEqual(now ?? emptyLabs());
    }
    // Replaced by a backup from before variants were remembered: only the number tells.
    const many = { solved: { 'demo-b1': { count: 3, help: 0, last: at(3) } }, runs: {} };
    const few = { solved: { 'demo-b1': { count: 1, help: 0, last: at(1) } }, runs: {} };
    full = false;
    writeLabs(store, many);
    full = true;
    writeLabs(store, withRun(many, 'demo-b2', run()));
    map.set(LABS_KEY, JSON.stringify(few));
    expect(readLabs(store).solved).toEqual(few.solved);
    expect(readLabs(store).runs).toEqual({});
    // One more solved task in the other tab is no reset: both are kept.
    full = false;
    writeLabs(store, old);
    full = true;
    writeLabs(store, withRun(old, 'demo-b2', run()));
    map.set(LABS_KEY, JSON.stringify(withSolved(old, 'demo-b1', 0, new Date(at(5)), 77)));
    expect(readLabs(store).runs['demo-b2']).toBeTruthy();
    expect(readLabs(store).solved['demo-b1'].count).toBe(2);
    clearLabs(store);
  });

  it('a full storage: the solved run does not come back as an open one', () => {
    const map = new Map([[LABS_KEY, JSON.stringify({ solved: {}, runs: { 'demo-b1': run({ seed: 7, at: at(1), done: false, log: [{ type: 'a' }] }) } })]]);
    const store = { getItem: (k) => map.get(k) ?? null, setItem: () => { throw new Error('full'); }, removeItem: (k) => map.delete(k) };
    writeLabs(store, withRun(withSolved(readLabs(store), 'demo-b1', 0, new Date(at(2)), 7), 'demo-b1', null));
    expect(readLabs(store).runs).toEqual({});
    expect(readLabs(store).solved['demo-b1'].count).toBe(1);
    clearLabs(store);
  });

  it('mergeLabs: nothing added up, best help, newer run, idempotent, broken input', () => {
    const a = { solved: { x1: { count: 3, help: 2, last: at(5) } }, runs: { r1: run({ at: at(9) }), r2: run({ at: at(1) }) } };
    const b = { solved: { x1: { count: 2, help: 0, last: at(7) }, x2: { count: 1, help: 1, last: null } }, runs: { r1: run({ at: at(2), seed: 9 }), r2: run({ at: at(3), seed: 9 }) } };
    const { labs, added } = mergeLabs(a, b);
    expect(labs.solved).toEqual({ x1: { count: 3, help: 0, last: at(7) }, x2: { count: 1, help: 1, last: null } });
    expect(labs.runs.r1.seed).toBe(5);
    expect(labs.runs.r2.seed).toBe(9);
    expect(added).toBe(3); // x1 with less help, x2, the newer r2
    expect(mergeLabs(labs, b)).toEqual({ labs, added: 0 });
    expect(mergeLabs('kaputt', null)).toEqual({ labs: emptyLabs(), added: 0 });
  });

  it('backupLabs keeps what another tab has stored since this one could not', () => {
    let full = false;
    const data = {};
    const store = { getItem: (k) => data[k] ?? null, removeItem: (k) => { delete data[k]; }, setItem: (k, v) => { if (full) throw new Error('full'); data[k] = v; } };
    writeLabs(store, emptyLabs());
    full = true;
    expect(writeLabs(store, withSolved(emptyLabs(), 'sp-raid-start', 0, new Date(), 1))).toBe(false);
    full = false;
    data[LABS_KEY] = JSON.stringify(withSolved(emptyLabs(), 'pr-b2', 1, new Date(), 2));
    expect(backupLabs(store)).toBe(true);
    expect(Object.keys(parseLabs(data[LABS_BACKUP_KEY]).solved).sort()).toEqual(['pr-b2', 'sp-raid-start']);
    clearLabs(store);
  });

  it('backupLabs copies the stored text and reports a full storage', () => {
    const map = new Map([[LABS_KEY, 'x']]);
    const store = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
    expect(backupLabs(store)).toBe(true);
    expect(map.get(LABS_BACKUP_KEY)).toBe('x');
    expect(backupLabs({ ...store, setItem: () => { throw new Error('full'); } })).toBe(false);
    expect(backupLabs(null)).toBe(true);
    writeLabs(null, withSolved(emptyLabs(), 'pr-b1', 0)); // blocked storage: only kept in memory
    expect(backupLabs(null)).toBe(true);
    clearLabs(null);
  });

  it('backupLabs: a state without any progress does not replace an earlier copy', () => {
    const map = new Map([[LABS_BACKUP_KEY, JSON.stringify(withSolved(emptyLabs(), 'sp-raid-start', 0))]]);
    const store = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
    const opened = withRun(emptyLabs(), 'pr-b1', { lab: 'projekt', seed: 1, log: [], help: 0, done: false, demo: false, at: '2027-01-01T10:00:00Z' });
    map.set(LABS_KEY, JSON.stringify(opened));
    expect(backupLabs(store)).toBe(true);
    expect(parseLabs(map.get(LABS_BACKUP_KEY)).solved['sp-raid-start'].count).toBe(1);
    map.set(LABS_KEY, JSON.stringify(withSolved(opened, 'pr-b1', 0)));
    backupLabs(store);
    expect(parseLabs(map.get(LABS_BACKUP_KEY)).solved['pr-b1'].count).toBe(1);
    // Solved and started tasks after a reset join the earlier copy, neither pushes out the other.
    const started = withRun(emptyLabs(), 'pr-b2', { ...opened.runs['pr-b1'], log: [{ type: 'check' }] });
    map.set(LABS_KEY, JSON.stringify(withSolved(started, 'sp-raid-start', 1)));
    expect(backupLabs(store)).toBe(true);
    const copy = parseLabs(map.get(LABS_BACKUP_KEY));
    expect(Object.keys(copy.solved).sort()).toEqual(['pr-b1', 'sp-raid-start']);
    expect(copy.runs['pr-b2'].log).toHaveLength(1);
  });

  it('a time at the upper limit: the variant solved now is remembered', () => {
    let labs = normalizeLabs({ solved: { 'pr-b1': { count: 1, help: 0, last: null, seeds: { 9: 2 ** 52 - 1 } } } });
    for (const seed of [5, 6]) {
      labs = normalizeLabs(withSolved(labs, 'pr-b1', 0, new Date(), seed));
      expect(Object.keys(labs.solved['pr-b1'].seeds)).toContain(String(seed));
    }
  });

  it('impossible times in a tampered file do not push out a newly solved variant', () => {
    const seeds = Object.fromEntries(Array.from({ length: MAX_SEEDS }, (_, i) => [i + 1, 1e17]));
    const labs = normalizeLabs({ solved: { 'pr-b1': { count: 50, help: 0, last: null, seeds } } });
    expect(Object.keys(withSolved(labs, 'pr-b1', 0, new Date(), 2000000005).solved['pr-b1'].seeds)).toContain('2000000005');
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

  it('the live state is always what a reload computes, also when a setting replaces the last step', () => {
    // set after "check": the check depends on the value before it
    const l = { ...lab, create: () => ({ state: { n: 1, seen: null }, vars: {}, solution: [] }), apply: (s, a) => (a.type === 'check' ? { ...s, seen: s.n } : a.n === s.n ? s : { ...s, n: a.n, seen: null }) };
    let r = newRun('demo', 7);
    let model = replay(l, task, r);
    const act = (a) => { const next = step(l, task, r, model, a); if (next) { r = { ...r, log: next.log }; model = next.model; } return next; };
    act({ type: 'check' });
    act({ type: 'set', n: 2, merge: 'p' });
    act({ type: 'set', n: 1, merge: 'p' }); // back to the old value: the step is gone, the check counts again
    expect(r.log).toEqual([{ type: 'check' }]);
    expect(model.state).toEqual({ n: 1, seen: 1 });
    let x = 7;
    for (let i = 0; i < 2000; i += 1) {
      x = (x * 16807) % 2147483647;
      if (r.log.length > 30) { r = newRun('demo', 7); model = replay(l, task, r); }
      act(x % 4 ? { type: 'set', n: x % 3, merge: x % 5 ? 'p' : 'q' } : { type: 'check' });
      expect(model).toEqual(replay(l, task, r));
    }
    r = { ...r, log: Array(MAX_LOG).fill({ type: 'check' }) };
    expect(step(l, task, r, replay(l, task, r), { type: 'set', n: 9 }).log).toBeNull();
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

it('replaceLabs: other tabs hear of a removal, but only after the new state has found room', () => {
  const next = withRun(emptyLabs(), 'a', run({ seed: 77 }));
  const calls = [];
  const data = { [LABS_KEY]: 'old' };
  const store = (full) => ({
    getItem: (k) => data[k] ?? null,
    setItem: (k, v) => { if (full) throw new Error('full'); calls.push('set'); data[k] = v; },
    removeItem: (k) => { calls.push('remove'); delete data[k]; },
  });
  expect(replaceLabs(store(true), next)).toBe(false);
  expect([data[LABS_KEY], calls]).toEqual(['old', []]);
  expect(replaceLabs(store(false), next)).toBe(true);
  expect(calls).toEqual(['set', 'remove', 'set']);
  expect(parseLabs(data[LABS_KEY])).toEqual(next);
});

it('clearing tells other tabs even if nothing was stored: something is removed', () => {
  const calls = [];
  const data = {};
  clearLabs({
    getItem: (k) => data[k] ?? null,
    setItem: (k, v) => { calls.push('set'); data[k] = v; },
    removeItem: (k) => { calls.push('remove'); delete data[k]; },
  });
  expect(calls).toEqual(['set', 'remove']);
  expect(data).toEqual({});
});
