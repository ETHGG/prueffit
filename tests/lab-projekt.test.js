// Project lab: every rule with values computed by hand, impossible actions, several right solutions, wrong "solutions".
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  lab, schedule, criticalPaths, problems, findCycle, reaches, ruleText, diagnose, mark, shownRows, duration, totalCost, allRescues, costOf, FIELDS, MAX_NODES, MAX_DUR, MAX_LATE, isMilestone,
} from '../js/labs/projekt.js';
import { layout } from '../js/ui/labs/projektView.js';
import { isSolved, visibleStatus, safeApply, fillText } from '../js/labs/engine.js';
import { generateTask } from '../js/generator.js';

const content = JSON.parse(readFileSync(new URL('../data/labs/projekt.json', import.meta.url), 'utf8'));
const task = (id) => content.tasks.find((t) => t.id === id);
const run = (state, ...actions) => actions.reduce(lab.apply, state);
const solved = (t, r, state) => isSolved(lab.goals(state, t, r.vars));
const ids = (list) => list.map((x) => x.id);

/** Plan from { A: 3 } and ['AB', …]; needs = the same arrows unless given. */
function plan(durations, arrows, more = {}) {
  const pair = (x) => [x[0], x[1]];
  return {
    nodes: Object.entries(durations).map(([id, dur]) => ({ id, name: `Vorgang ${id}`, says: '', dur, real: dur, late: 0, lateText: null, cut: 0, out: false, crash: null, ext: null, effort: null })),
    edges: arrows.map(pair), needs: (more.needs ?? arrows).map((x) => [...pair(x), 'Es fehlt etwas.']),
    can: { link: true, dur: true, late: true, nodes: false, calc: true }, calc: 'auto', open: [], entries: {}, checked: {},
    deadline: null, budget: null, penalty: null, limit: null, rescue: false, ...more.state,
  };
}
const row = (p, id) => FIELDS.map((f) => p.rows[id][f]); // faz, fez, sez, saz, gp, fp

describe('forward and backward pass', () => {
  // Example of the notes (picture netzplan-kritischer-pfad).
  const notes = plan({ A: 2, B: 3, C: 5, D: 1, E: 3 }, ['AB', 'AC', 'BD', 'CE', 'DE']);
  it('gives the values of the picture in the notes', () => {
    const p = schedule(notes);
    expect(row(p, 'A')).toEqual([0, 2, 2, 0, 0, 0]);
    expect(row(p, 'B')).toEqual([2, 5, 6, 3, 1, 0]);
    expect(row(p, 'C')).toEqual([2, 7, 7, 2, 0, 0]);
    expect(row(p, 'D')).toEqual([5, 6, 7, 6, 1, 1]);
    expect(row(p, 'E')).toEqual([7, 10, 10, 7, 0, 0]);
    expect(p.end).toBe(10);
    expect(criticalPaths(notes, p)).toEqual([['A', 'C', 'E']]);
  });

  it('agrees with the network tasks of the generator', () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const t = generateTask('netzplan', seed);
      const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((x) => Number(new RegExp(`${x} (\\d+) \\(`).exec(t.question)[1]));
      const p = schedule(plan({ A: a, B: b, C: c, D: d }, ['AB', 'AC', 'BD', 'CD']));
      const value = Object.fromEntries(t.answer.rows.map((r) => [r.label, r.value]));
      expect([p.rows.B.fez, p.rows.C.fez, p.rows.D.faz, p.end]).toEqual([value['FEZ von B'], value['FEZ von C'], value['FAZ von D'], value.Projektdauer]);
      const short = t.answer.rows.at(-1).label.at(-1);
      expect(p.rows[short].gp).toBe(t.answer.rows.at(-1).value);
    }
  });

  it('handles several starts and ends', () => {
    // A 4 and B 6 start together; C 3 after both, D 1 after A only.
    const p = schedule(plan({ A: 4, B: 6, C: 3, D: 1 }, ['AC', 'BC', 'AD']));
    expect(p.end).toBe(9);
    expect(row(p, 'A')).toEqual([0, 4, 6, 2, 2, 0]);
    expect(row(p, 'B')).toEqual([0, 6, 6, 0, 0, 0]);
    expect(row(p, 'C')).toEqual([6, 9, 9, 6, 0, 0]);
    expect(row(p, 'D')).toEqual([4, 5, 9, 8, 4, 4]); // last activity: free buffer up to the project end
  });

  it('a milestone follows the duration that counts right now', () => {
    const n = { dur: 0, late: 0, cut: 0, out: false, ext: null, effort: null };
    expect(isMilestone(n)).toBe(true);
    expect(isMilestone({ ...n, dur: 4 })).toBe(false);
    expect(isMilestone({ ...n, late: 2 })).toBe(false);
    expect(isMilestone({ ...n, dur: 2, cut: 2 })).toBe(false);
    expect(isMilestone({ ...n, effort: { people: 2, hours: 8, total: 32 } })).toBe(false); // still to be worked out
  });

  it('extra people never shorten real work to 0 days, not even after a changed duration', () => {
    const { state } = lab.create(task('pr-f2'), 3);
    const { id, crash } = state.nodes.find((n) => n.crash);
    const dur = (value) => run(state, { type: 'dur', id, value });
    expect(run(dur(1), { type: 'cut', id, value: 1 }).nodes.find((n) => n.id === id).cut).toBe(0);
    const most = run(dur(crash.max + 1), { type: 'cut', id, value: crash.max });
    expect(duration(most.nodes.find((n) => n.id === id))).toBe(1);
  });

  it('own values are not marked as wrong while a circle leaves nothing to compare them with', () => {
    const { state } = lab.create(task('pr-f1'), 5);
    const { A } = schedule(state).rows;
    const typed = run(state, { type: 'calc', on: true }, ...FIELDS.map((field) => ({ type: 'entry', id: 'A', field, value: A[field] })), { type: 'check' });
    expect(FIELDS.map((f) => mark(typed, 'A', f))).toEqual(FIELDS.map(() => 'ok'));
    const [, next] = state.edges.find(([a]) => a === 'A');
    const ring = run(typed, { type: 'link', from: next, to: 'A' });
    expect(schedule(ring).cycle).not.toBeNull();
    expect(FIELDS.map((f) => mark(ring, 'A', f))).toEqual(FIELDS.map(() => null));
  });

  it('handles milestones, a single activity and an unconnected one', () => {
    const p = schedule(plan({ A: 3, M: 0 }, ['AM']));
    expect(row(p, 'M')).toEqual([3, 3, 3, 3, 0, 0]);
    expect(row(schedule(plan({ A: 5 }, [])), 'A')).toEqual([0, 5, 5, 0, 0, 0]);
    expect(row(schedule(plan({ A: 5, B: 2 }, [])), 'B')).toEqual([0, 2, 5, 3, 3, 3]);
    expect(schedule(plan({ A: 0 }, [])).end).toBe(0);
    expect(schedule({ nodes: [], edges: [] }).end).toBeNull();
  });

  it('finds several critical paths', () => {
    const s = plan({ A: 1, B: 4, C: 4, D: 2 }, ['AB', 'AC', 'BD', 'CD']);
    expect(criticalPaths(s, schedule(s))).toEqual([['A', 'B', 'D'], ['A', 'C', 'D']]);
    // Critical ends of an arrow, but with a gap between them: not a critical path. A3→B4→C2 and A→C.
    const gap = plan({ A: 3, B: 4, C: 2 }, ['AB', 'BC', 'AC']);
    expect(criticalPaths(gap, schedule(gap))).toEqual([['A', 'B', 'C']]);
  });

  it('survives a circle: only the activities before it get early dates', () => {
    const s = plan({ A: 2, B: 3, C: 1, D: 1 }, ['AB', 'BC', 'CB', 'CD']);
    const p = schedule(s);
    expect(p.end).toBeNull();
    expect(p.cycle).toEqual(['B', 'C']);
    expect(row(p, 'A')).toEqual([0, 2, null, null, null, null]);
    expect(row(p, 'D')).toEqual([null, null, null, null, null, null]);
    expect(findCycle(s.nodes, s.edges)).toEqual(['B', 'C']);
    expect(criticalPaths(s, p)).toEqual([]);
    expect(lab.status(s, task('pr-r1'), {}).map((x) => x.id)).toContain('cycle');
    expect(reaches(s.edges, 'B', 'B')).toBe(true);
    expect(reaches(s.edges, 'D', 'A')).toBe(false);
    // A long circle over all activities.
    expect(schedule(plan({ A: 1, B: 1, C: 1 }, ['AB', 'BC', 'CA'])).cycle).toEqual(['A', 'B', 'C']);
  });

  it('shows every step of the calculation', () => {
    const { rows } = schedule(notes);
    expect(ruleText(notes, 'E', 'faz', rows)).toBe('FAZ = größter FEZ der Vorgänger (C 7, D 6) = 7.');
    expect(ruleText(notes, 'B', 'fez', rows)).toBe('FEZ = FAZ 2 + Dauer 3 = 5.');
    expect(ruleText(notes, 'A', 'sez', rows)).toBe('SEZ = kleinster SAZ der Nachfolger (B 3, C 2) = 2.');
    expect(ruleText(notes, 'B', 'gp', rows)).toBe('Gesamtpuffer = SAZ − FAZ = 3 − 2 = 1.');
    expect(ruleText(notes, 'D', 'fp', rows)).toBe('Freier Puffer = FAZ des Nachfolgers E − FEZ = 7 − 6 = 1.');
    expect(ruleText(notes, 'E', 'fp', rows)).toContain('Projektende − FEZ = 10 − 10 = 0');
  });
});

describe('faults in a plan and their consequences', () => {
  const t = { mode: 'bauen' };
  const arrows = ['AB', 'AC', 'BD', 'CD'];
  const good = plan({ A: 2, B: 3, C: 5, D: 1 }, arrows);
  it('a right plan has no problem', () => {
    expect(problems(good)).toEqual({ cycle: null, loose: [], missing: [], extra: [], dur: [] });
    expect(isSolved(lab.goals(good, t, {}))).toBe(true);
    expect(ids(lab.status(good, t, {}))).toEqual(['path']);
  });
  it('missing arrow: the team comes too early', () => {
    const s = run(good, { type: 'unlink', from: 'C', to: 'D' });
    const x = lab.status(s, t, {}).find((y) => y.id === 'missing-C-D');
    expect(x.kind).toBe('bad');
    expect(x.text).toContain('Tag 5');
    expect(x.why).toContain('Tag 7');
    expect(isSolved(lab.goals(s, t, {}))).toBe(false);
  });
  it('missing arrow that is hidden by the dates is still a warning', () => {
    const s = run(good, { type: 'unlink', from: 'B', to: 'D' });
    expect(lab.status(s, t, {}).find((y) => y.id === 'missing-B-D').kind).toBe('warn');
    expect(isSolved(lab.goals(s, t, {}))).toBe(false);
  });
  it('an indirect way counts, an additional shortcut does no harm', () => {
    expect(isSolved(lab.goals(run(good, { type: 'link', from: 'A', to: 'D' }), t, {}))).toBe(true);
  });
  it('unnecessary arrow: the team waits', () => {
    const s = run(good, { type: 'link', from: 'C', to: 'B' });
    const x = lab.status(s, t, {}).find((y) => y.id === 'extra-C-B');
    expect(x).toMatchObject({ kind: 'bad' });
    expect(x.text).toMatch(/bis Tag 7 .*an Tag 2/);
    expect(isSolved(lab.goals(s, t, {}))).toBe(false);
    // Putting everything in one line is not a solution either.
    const line = plan({ A: 2, B: 3, C: 5, D: 1 }, ['AB', 'BC', 'CD'], { needs: arrows });
    expect(isSolved(lab.goals(line, t, {}))).toBe(false);
  });
  it('wrong direction, unconnected activity, wrong duration', () => {
    const turned = run(good, { type: 'unlink', from: 'C', to: 'D' }, { type: 'link', from: 'D', to: 'C' });
    expect(problems(turned)).toMatchObject({ extra: [['D', 'C']] });
    expect(problems(turned).missing.map((e) => e.slice(0, 2))).toEqual([['C', 'D']]);
    const loose = run(good, { type: 'unlink', from: 'A', to: 'B' }, { type: 'unlink', from: 'B', to: 'D' });
    expect(ids(lab.status(loose, t, {}))).toEqual(['loose-B', 'path']);
    const slow = run(good, { type: 'dur', id: 'C', value: 9 });
    expect(lab.status(slow, t, {}).find((x) => x.id === 'dur-C').text).toMatch(/an Tag 7 fertig.*an Tag 11/);
    const quick = run(good, { type: 'dur', id: 'C', value: 1 });
    expect(lab.status(quick, t, {}).find((x) => x.id === 'dur-C').text).toMatch(/an Tag 3 fertig.*bis Tag 7/);
  });
});

describe('delays and rescue', () => {
  // A2 → B5, A → C3, both → D4 → E1. End 12, C has 2 days of buffer.
  const base = plan({ A: 2, B: 5, C: 3, D: 4, E: 1 }, ['AB', 'AC', 'BD', 'CD', 'DE'], { state: { rescue: true, deadline: 12, budget: 700 } });
  base.nodes = base.nodes.map((n) => ({ ...n, crash: { C: { max: 2, cost: 100 }, D: { max: 3, cost: 300 }, B: { max: 1, cost: 200 } }[n.id] ?? null, ext: n.id === 'B' ? { dur: 2, cost: 900 } : null }));
  const t = { mode: 'bauen' };
  const late = (id, value) => run(base, { type: 'late', id, value });

  it('shift of the end = delay − total buffer', () => {
    expect(schedule(base).end).toBe(12);
    expect(schedule(late('C', 2)).end).toBe(12);
    expect(schedule(late('C', 3)).end).toBe(13);
    expect(schedule(late('B', 3)).end).toBe(15);
    const x = lab.status(late('C', 3), t, {}).find((y) => y.id === 'late-C');
    expect(x.why).toContain('3 − 2 = 1 Tag');
    expect(lab.status(late('C', 1), t, {}).find((y) => y.id === 'late-C').why).toContain('1 − 1 = 0 Tage');
  });

  it('shortening helps only on the critical path and costs per day', () => {
    const s = run(late('B', 2), { type: 'cut', id: 'D', value: 2 });
    expect(schedule(s).end).toBe(12);
    expect(totalCost(s)).toBe(600);
    expect(isSolved(lab.goals(s, t, {}))).toBe(true);
    // Another right way: one day from B and one from D.
    expect(isSolved(lab.goals(run(late('B', 2), { type: 'cut', id: 'B', value: 1 }, { type: 'cut', id: 'D', value: 1 }), t, {}))).toBe(true);
    const wrong = run(late('B', 2), { type: 'cut', id: 'C', value: 2 });
    expect(schedule(wrong).end).toBe(14);
    expect(isSolved(lab.goals(wrong, t, {}))).toBe(false);
    const x = lab.status(wrong, t, {}).find((y) => y.id === 'useless-C');
    expect(x.text).toContain('200');
    expect(x.why).toContain('nicht auf dem kritischen Pfad');
    const dear = run(late('B', 2), { type: 'cut', id: 'D', value: 3 });
    expect(isSolved(lab.goals(dear, t, {}))).toBe(false); // on time, but 900 € > 700 €
    expect(ids(lab.status(dear, t, {}))).toContain('budget');
  });

  it('the critical path can change: more days than useful are reported', () => {
    // Contractor: B takes 2 instead of 5 days, now C (3) is critical: end 10 instead of 12.
    const s = run(base, { type: 'out', id: 'B', on: true });
    expect(schedule(s).end).toBe(10);
    expect(costOf(s.nodes[1])).toBe(900);
    expect(lab.status(s, t, {}).find((x) => x.id === 'path').text).toContain('Der kritische Pfad hat gewechselt. Kritischer Pfad: A → C → D → E');
    // B 5 against C 4: of two days saved in B... only one counts.
    const wide = { ...base, nodes: base.nodes.map((n) => (n.id === 'C' ? { ...n, dur: 4 } : n.id === 'B' ? { ...n, crash: { max: 2, cost: 200 } } : n)) };
    const x = (mode) => lab.status(run(wide, { type: 'cut', id: 'B', value: 2 }), { mode }, {}).find((y) => y.id === 'useless-B');
    expect(x('frei').text).toContain('nur 1 von 2');
    expect(x('bauen').text).toContain('nicht alle 2 eingesparten Tage'); // how many is the task
  });

  it('two critical paths: shortening one of them does nothing, both together help', () => {
    const twin = { ...base, nodes: base.nodes.map((n) => (n.id === 'C' ? { ...n, dur: 5 } : n)) };
    const one = run(twin, { type: 'cut', id: 'C', value: 1 });
    expect(schedule(one).end).toBe(12);
    expect(lab.status(one, t, {}).find((x) => x.id === 'useless-C')).toBeTruthy();
    const both = run(one, { type: 'cut', id: 'B', value: 1 });
    expect(schedule(both).end).toBe(11);
    expect(ids(lab.status(both, t, {})).filter((x) => x.startsWith('useless'))).toEqual([]);
  });

  it('contractor and extra people exclude each other; a contractor also absorbs the delay', () => {
    const s = run(late('B', 4), { type: 'cut', id: 'B', value: 1 }, { type: 'out', id: 'B', on: true });
    expect(duration(s.nodes[1])).toBe(2);
    expect(s.nodes[1].cut).toBe(0);
    const back = run(s, { type: 'cut', id: 'B', value: 1 });
    expect(back.nodes[1]).toMatchObject({ out: false, cut: 1 });
    expect(duration(back.nodes[1])).toBe(8); // 5 + 4 − 1
  });

  it('the stored budget is the cheapest rescue, checked by brute force over the actions', () => {
    for (const id of ['pr-b5', 'pr-b6', 'pr-b7']) {
      for (let seed = 1; seed <= 12; seed += 1) {
        const r = lab.create(task(id), seed);
        const all = allRescues(r.state);
        for (const x of all.filter((_, i) => i % 17 === 0)) {
          const s = run(r.state, ...x.actions);
          expect([schedule(s).end, totalCost(s)]).toEqual([x.end, x.cost]);
        }
        const total = (x) => x.cost + (r.state.penalty ? Math.max(0, x.end - r.state.deadline) * r.state.penalty : 0);
        const ok = all.filter((x) => solved(task(id), r, run(r.state, ...x.actions)));
        const best = Math.min(...all.filter((x) => r.state.penalty || x.end <= r.state.deadline).map(total));
        expect(best).toBeLessThanOrEqual(r.state.limit ?? r.state.budget);
        expect(ok.length).toBeGreaterThan(0);
        if (id === 'pr-b6') expect(Math.min(...ok.map((x) => x.actions.length))).toBeGreaterThanOrEqual(2);
        if (id === 'pr-b7') expect(best).toBe(r.state.limit);
      }
    }
  });

  it('a rescue that ignores technical needs is not accepted', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const r = lab.create(task('pr-b6'), seed);
      const s = r.state.edges.reduce((x, [from, to]) => run(x, { type: 'unlink', from, to }), r.state);
      expect(schedule(s).end).toBeLessThanOrEqual(r.state.deadline);
      expect(solved(task('pr-b6'), r, s)).toBe(false);
    }
  });
});

describe('calculating by hand', () => {
  const t = { mode: 'bauen' };
  const s0 = plan({ A: 2, B: 3, C: 5, D: 1, E: 3 }, ['AB', 'AC', 'BD', 'CE', 'DE'], { state: { can: {}, calc: 'self', open: [...FIELDS] } });
  const why = (id, field, value, before = []) => {
    const s = run(s0, ...before, { type: 'entry', id, field, value }, { type: 'check' });
    expect(mark(s, id, field)).toBe('wrong');
    return diagnose(s, id, field);
  };
  it('names typical mistakes', () => {
    expect(why('A', 'faz', 1)).toContain('startet bei 0');
    expect(why('E', 'faz', 6)).toContain('kleinsten FEZ');
    expect(why('B', 'faz', 3)).toContain('beginnt genau dort, wo der Vorgänger aufhört');
    expect(why('B', 'fez', 4)).toContain('immer die ganze Dauer addiert');
    expect(why('A', 'sez', 3)).toContain('größten SAZ');
    expect(why('B', 'sez', 5)).toContain('FAZ des Nachfolgers');
    expect(why('B', 'saz', 4)).toContain('ganze Dauer abgezogen');
    expect(why('B', 'gp', 0)).toContain('nicht mit dem freien Puffer');
    expect(why('B', 'fp', 1)).toContain('nicht mit dem Gesamtpuffer');
    expect(why('C', 'fez', 99)).toBe('FEZ = FAZ + Dauer.');
  });
  it('recognizes a value that is only wrong because of an earlier one', () => {
    expect(why('B', 'fez', 6, [{ type: 'entry', id: 'B', field: 'faz', value: 3 }])).toContain('Folgefehler');
  });
  it('marks only checked and unchanged values, right values solve without pressing anything else', () => {
    let s = run(s0, { type: 'entry', id: 'A', field: 'faz', value: 0 });
    expect(mark(s, 'A', 'faz')).toBeNull();
    s = run(s, { type: 'check' });
    expect(mark(s, 'A', 'faz')).toBe('ok');
    expect(run(s, { type: 'check' })).toBe(s);
    s = run(s, { type: 'entry', id: 'A', field: 'faz', value: 5 });
    expect(mark(s, 'A', 'faz')).toBeNull();
    s = run(s, { type: 'entry', id: 'A', field: 'faz', value: null });
    expect(s.entries).toEqual({});
    const { rows } = schedule(s0);
    for (const id of 'EDCBA') for (const field of FIELDS) s = run(s, { type: 'entry', id, field, value: rows[id][field] });
    expect(isSolved(lab.goals(s, t, {}))).toBe(true);
  });
  it('does not give the answers away before checking', () => {
    const text = JSON.stringify(lab.status(s0, t, {}));
    expect(text).not.toMatch(/Kritischer|endet/);
    expect(shownRows(s0).B).toEqual({ faz: null, fez: null, sez: null, saz: null, gp: null, fp: null });
  });
  it('a typed-over field changes everything behind it, repairing the cause repairs the rest', () => {
    const s = { ...s0, calc: 'sheet', entries: { E: { faz: 6 } } };
    expect(shownRows(s).E).toEqual({ faz: 6, fez: 9, sez: 9, saz: 6, gp: 0, fp: 0 });
    expect(shownRows(s).C.gp).toBe(-1);
    expect(isSolved(lab.goals(s, t, {}))).toBe(false);
    // Only correcting the consequence is not enough.
    expect(isSolved(lab.goals(run(s, { type: 'entry', id: 'E', field: 'fez', value: 10 }), t, {}))).toBe(false);
    const fixed = run(s, { type: 'entry', id: 'E', field: 'faz', value: 7 });
    expect(isSolved(lab.goals(fixed, t, {}))).toBe(true);
    expect(run(fixed, { type: 'entry', id: 'E', field: 'faz', value: null })).toBe(fixed);
  });
});

describe('actions', () => {
  const free = lab.create(task('pr-f2'), 5).state;
  it('returns the same state for nonsense and never throws', () => {
    const values = [null, undefined, NaN, Infinity, -1, 1.5, '3', '__proto__', 'constructor', 'A', 'Z', {}, [], true, 1e9];
    const starts = [free, lab.create(task('pr-f1'), 1).state, lab.create(task('pr-b4'), 1).state, lab.create(task('pr-r6'), 1).state, lab.create(task('pr-r1'), 1).state];
    for (const s of starts) {
      for (const junk of [null, undefined, 5, 'link', [], {}, { type: '__proto__' }, { type: 'toString' }, { type: 5 }]) expect(lab.apply(s, junk)).toBe(s);
      for (const type of ['link', 'unlink', 'dur', 'late', 'cut', 'out', 'remove', 'rename', 'entry', 'calc']) {
        expect(lab.apply(s, { type })).toBe(s);
        for (const v of values) {
          for (const w of values) {
            const next = lab.apply(s, { type, id: v, from: v, to: w, value: w, on: w, name: w, field: w });
            if (next !== s) { expect(() => lab.status(next, task('pr-f2'), {})).not.toThrow(); expect(JSON.stringify(next)).not.toMatch(/null,"real":NaN|undefined/); }
          }
        }
      }
    }
  });
  it('refuses duplicates, loops onto itself and what the task does not allow', () => {
    expect(run(free, { type: 'link', from: 'A', to: 'A' })).toBe(free);
    expect(run(free, { type: 'link', from: 'A', to: 'B' })).toBe(free);
    expect(run(free, { type: 'cut', id: 'C', value: 2 })).toBe(free); // only one day possible
    expect(run(free, { type: 'cut', id: 'A', value: 1 })).toBe(free);
    const b5 = lab.create(task('pr-b5'), 1).state;
    expect(run(b5, { type: 'unlink', from: 'A', to: 'B' })).toBe(b5);
    expect(run(b5, { type: 'late', id: 'B', value: 0 })).toBe(b5);
    expect(run(b5, { type: 'dur', id: 'B', value: 1 })).toBe(b5);
    expect(run(b5, { type: 'add' })).toBe(b5);
  });
  it('adds, renames and removes activities up to the limit', () => {
    let s = lab.create(task('pr-f1'), 1).state;
    s = run(s, { type: 'remove', id: 'B' }, { type: 'add' });
    expect(s.nodes.map((n) => n.id)).toEqual(['A', 'C', 'B']);
    expect(s.edges).toEqual([['A', 'C']]);
    s = run(s, { type: 'rename', id: 'B', name: '  Prüfen  ' });
    expect(s.nodes[2].name).toBe('Prüfen');
    expect(run(s, { type: 'rename', id: 'B', name: '   ' })).toBe(s);
    for (let i = 0; i < 20; i += 1) s = run(s, { type: 'add' });
    expect(s.nodes.length).toBe(MAX_NODES);
    for (const n of s.nodes) s = run(s, { type: 'remove', id: n.id });
    expect(s.nodes.length).toBe(1);
  });
  it('a team without groundwork is not said to come too early', () => {
    const { state } = lab.create(task('pr-r2'), 5);
    const loose = (s, id) => lab.status(s, task('pr-r2')).find((m) => m.id === `loose-${id}`)?.text;
    const s = run(state, { type: 'unlink', from: 'A', to: 'C' });
    expect(loose(s, 'A')).toMatch(/ist fertig, aber im Plan wartet niemand auf das Ergebnis\.$/);
    const late = s.needs.map(([, b]) => b).find((id) => !s.needs.some(([a]) => a === id)); // the last one waits for others
    const cut = run(s, ...s.edges.filter((e) => e.includes(late)).map(([from, to]) => ({ type: 'unlink', from, to })), { type: 'link', from: 'A', to: 'C' });
    expect(loose(cut, late)).toMatch(/„Was sollen wir hier schon\?“/);
  });
  it('every value of the longest possible plan can be entered by hand', () => {
    let s = lab.create(task('pr-f1'), 1).state;
    for (let i = 0; i < MAX_NODES; i += 1) s = run(s, { type: 'add' });
    for (const [from, to] of s.edges) s = run(s, { type: 'unlink', from, to });
    s.nodes.forEach((n, i) => {
      s = run(s, { type: 'dur', id: n.id, value: MAX_DUR }, { type: 'late', id: n.id, value: MAX_LATE });
      if (i) s = run(s, { type: 'link', from: s.nodes[i - 1].id, to: n.id });
    });
    const last = s.nodes.at(-1).id;
    const row = schedule(s).rows[last];
    expect(row.fez).toBe(MAX_NODES * (MAX_DUR + MAX_LATE)); // 1080
    s = run(s, { type: 'calc', on: true }, ...FIELDS.map((field) => ({ type: 'entry', id: last, field, value: row[field] })), { type: 'check' });
    expect(FIELDS.map((f) => mark(s, last, f))).toEqual(FIELDS.map(() => 'ok'));
  });
  it('free scenes survive random play', () => {
    let seed = 7;
    const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    for (const id of ['pr-f1', 'pr-f2']) {
      let s = lab.create(task(id), 3).state;
      for (let i = 0; i < 1500; i += 1) {
        const a = 'ABCDEFGHIJKL'[rnd(12)];
        const b = 'ABCDEFGHIJKL'[rnd(12)];
        const type = ['link', 'link', 'link', 'unlink', 'unlink', 'dur', 'late', 'cut', 'out', 'add', 'remove', 'entry', 'check', 'calc'][rnd(14)];
        s = safeApply(lab, s, { type, id: a, from: a, to: b, value: rnd(8), on: rnd(3) === 0, field: FIELDS[rnd(6)] });
        const list = lab.status(s, task(id), {});
        expect(new Set(ids(list)).size).toBe(list.length);
        expect(JSON.stringify(list)).not.toMatch(/undefined|NaN|Infinity|null/);
        const l = layout(s.nodes, s.edges, i % 2 ? 288 : 356);
        expect(l.paths.length).toBe(s.edges.length);
        expect(l.paths.every((p) => !/NaN|undefined|Infinity/.test(p.d))).toBe(true);
      }
    }
  });
});

describe('orders', () => {
  it('the needs of every order are a minimal plan without a circle, and the teams name exactly them', () => {
    for (const t of content.tasks) {
      const { nodes, needs } = t.plan;
      expect(findCycle(nodes, needs), t.id).toBeNull();
      for (const [a, b] of needs) expect(reaches(needs.filter((e) => e[0] !== a || e[1] !== b), a, b), `${t.id} ${a}${b} is redundant`).toBe(false);
      for (const n of nodes.filter((x) => x.says)) {
        const named = [...n.says.matchAll(/\(([A-Z])\)/g)].map((m) => m[1]).sort();
        expect(named, `${t.id} ${n.id}`).toEqual(needs.filter((e) => e[1] === n.id).map((e) => e[0]).sort());
      }
    }
  });
  it('while repairing, the cause stays hidden and is not told by the symptom', () => {
    for (const t of content.tasks.filter((x) => x.mode === 'reparieren')) {
      for (let seed = 1; seed <= 40; seed += 1) {
        const r = lab.create(t, seed);
        const list = visibleStatus(lab, t, { ...r, start: r.state }, false).filter((x) => x.kind !== 'ok');
        expect(list.every((x) => x.why === null), t.id).toBe(true);
        expect(list.map((x) => x.text).join(' '), t.id).not.toMatch(/→|Kreis|Pfeil|Gesamtpuffer/);
        if (t.plan.faults.length === 3) expect(list.map((x) => x.id.split('-')[0]).sort()).toEqual(['dur', 'extra', 'missing']);
      }
    }
  });
  it('removing the wrong arrow of a circle or half a repair does not count', () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const t = task('pr-r1');
      const r = lab.create(t, seed);
      const [fix] = r.solution;
      const ring = findCycle(r.state.nodes, r.state.edges);
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length];
        const s = run(r.state, { type: 'unlink', from: a, to: b });
        expect(solved(t, r, s)).toBe(a === fix.from && b === fix.to);
      });
      for (const id of ['pr-r5', 'pr-r9']) {
        const x = lab.create(task(id), seed);
        for (let i = 0; i < x.solution.length; i += 1) expect(solved(task(id), x, run(x.state, ...x.solution.filter((_, k) => k !== i))), `${id} without step ${i}`).toBe(false);
        expect(solved(task(id), x, run(x.state, ...[...x.solution].reverse()))).toBe(true); // any order
      }
    }
  });
  it('duration from effort: 96 h ÷ (3 × 8 h) = 4 days as in the notes', () => {
    for (let seed = 1; seed <= 100; seed += 1) {
      for (const n of lab.create(task('pr-r4'), seed).state.nodes.filter((x) => x.effort)) {
        expect(n.effort.total / (n.effort.people * n.effort.hours)).toBe(n.real);
        expect(n.says).toContain(`${n.effort.total} Stunden`);
      }
    }
  });
});

describe('drawing', () => {
  it('boxes never overlap and stay inside, successors stand below', () => {
    for (const t of content.tasks) {
      for (const width of [286, 356, 686]) {
        const { state } = lab.create(t, 9);
        const l = layout(state.nodes, state.edges, width);
        const list = Object.entries(l.pos);
        for (const [a, p] of list) {
          expect(p.x >= 0 && p.x + l.boxW <= width && p.y + 88 <= l.height, `${t.id} ${a} ${width}`).toBe(true);
          for (const [b, q] of list) if (a !== b && p.row === q.row) expect(Math.abs(p.x - q.x)).toBeGreaterThanOrEqual(l.boxW + 6);
        }
        if (!findCycle(state.nodes, state.edges)) for (const [a, b] of state.edges) expect(l.pos[b].y).toBeGreaterThan(l.pos[a].y);
        expect(l.boxW).toBeGreaterThanOrEqual(98);
      }
    }
  });
});

describe('texts fit every variant', () => {
  const variants = (id, n = 200) => Array.from({ length: n }, (_, seed) => ({ t: task(id), seed, ...lab.create(task(id), seed) }));
  const texts = (t, r) => [t.brief, ...(t.hints ?? []), ...Object.values(t.debrief ?? {})].map((x) => fillText(x, r.vars));

  it('singular and plural in all orders, messages and goals', () => {
    const wrong = /(?<![\d.,])1 (Tage|Vorgänge|Felder|weitere|Leute|Personen|Stunden)\b|(?<![\d.,])(?!1 )\d+ Tag\b|(stehen|sind|standen|bringen nur) 1 |[A-Z] und [A-Z] (wartet|braucht)\b|kritische Pfad(:| ist)[^.]* und |[{}]/;
    for (const t of content.tasks) {
      for (const r of variants(t.id, 120)) {
        const all = [...texts(t, r), ...r.state.nodes.map((n) => n.says)];
        let s = r.state;
        for (const a of [null, ...r.solution]) {
          if (a) s = lab.apply(s, a);
          for (const x of [...lab.status(s, t, r.vars), ...lab.goals(s, t, r.vars)]) all.push(x.text, x.why ?? '');
        }
        for (const x of all) expect(x, `${t.id} ${r.seed}`).not.toMatch(wrong);
      }
    }
    // One of two saved days counts; five wrong fields.
    const base = plan({ A: 5, B: 4, C: 1 }, ['AC', 'BC'], { state: { rescue: true, deadline: 6, budget: 900 } });
    base.nodes[0].crash = { max: 2, cost: 100 };
    expect(lab.status(run(base, { type: 'cut', id: 'A', value: 2 }), { mode: 'frei' }, {}).find((x) => x.id === 'useless-A').text).toContain('bringt nur 1 von 2');
    let s = plan({ A: 2, B: 3 }, ['AB'], { state: { can: {}, calc: 'self', open: [...FIELDS] } });
    for (const field of FIELDS.slice(0, 5)) s = run(s, { type: 'entry', id: 'A', field, value: 50 });
    expect(lab.status(run(s, { type: 'check' }), { mode: 'bauen' }, {}).at(-1).text).toBe('Noch ein weiteres Feld stimmt nicht.');
  });

  it('pr-b6, pr-b7: the buffer before the delay stays the one of the original plan', () => {
    for (const id of ['pr-b5', 'pr-b6', 'pr-b7']) {
      for (const r of variants(id, 100)) {
        const why = (s) => lab.status(s, r.t, r.vars).find((x) => x.id.startsWith('late-')).why;
        const first = why(r.state);
        let s = r.state;
        for (const a of r.solution) {
          s = lab.apply(s, a);
          if (!s.nodes.find((n) => n.late).out) expect(why(s), `${id} ${r.seed}`).toBe(first);
        }
      }
    }
  });

  it('free mode: own arrows count for the buffer, measures do not', () => {
    // A2 → C1, B5 → C1: A has 3 days. Delay 4 → end + 1, also after one day was saved.
    const s = plan({ A: 2, B: 5, C: 1 }, ['AC', 'BC']);
    s.nodes[0].crash = { max: 1, cost: 100 };
    const late = run(s, { type: 'late', id: 'A', value: 4 });
    const why = (x) => lab.status(x, { mode: 'frei' }, {}).find((y) => y.id === 'late-A').why;
    expect(why(late)).toContain('4 − 3 = 1 Tag');
    expect(why(run(late, { type: 'cut', id: 'A', value: 1 }))).toBe(why(late));
  });

  it('pr-r3: the two activities really overlap without the arrow', () => {
    for (const r of variants('pr-r3')) {
      const { rows } = schedule({ ...r.state, edges: r.state.needs });
      const [a, b] = [rows[r.vars.von2], rows[r.vars.nach2]];
      expect(Math.max(a.faz, b.faz), `seed ${r.seed}`).toBeLessThan(Math.min(a.fez, b.fez));
    }
  });

  it('pr-r9: three different teams complain', () => {
    for (const r of variants('pr-r9')) expect(new Set([r.vars.nach, r.vars.nach2, r.vars.vorgang]).size, `seed ${r.seed}`).toBe(3);
  });

  it('repair: no goal names the wrong duration as the cause', () => {
    for (const t of content.tasks.filter((x) => x.mode === 'reparieren')) {
      const r = lab.create(t, 1);
      expect(lab.goals(r.state, t, r.vars).map((g) => g.text).join(' '), t.id).not.toMatch(/Dauer|Pfeil|Kreis/);
    }
  });

  it('pr-b2: a harmless shortcut is accepted, but mentioned', () => {
    const r = lab.create(task('pr-b2'), 1);
    const s = run(r.state, ...r.solution);
    const ofType = (x) => lab.status(x, task('pr-b2'), r.vars).filter((y) => y.id.startsWith('double'));
    expect(ofType(s)).toEqual([]);
    const more = run(s, { type: 'link', from: 'A', to: 'D' });
    expect(solved(task('pr-b2'), r, more)).toBe(true);
    expect(ofType(more).map((x) => [x.id, x.kind])).toEqual([['double-A-D', 'ok']]);
  });

  it('start at another value than 1 is not called "1"', () => {
    const s = plan({ A: 2, B: 3 }, ['AB'], { state: { can: {}, calc: 'self', open: [...FIELDS] } });
    expect(diagnose(run(s, { type: 'entry', id: 'A', field: 'faz', value: 4 }), 'A', 'faz')).not.toContain('bei 1');
    expect(diagnose(run(s, { type: 'entry', id: 'A', field: 'faz', value: 1 }), 'A', 'faz')).toContain('nicht bei 1');
  });
});

describe('no display gives the answer away', () => {
  const said = (s, t, r) => lab.status(s, t, r.vars).map((x) => `${x.text} ${x.why ?? ''}`).join(' ');

  it('pr-b2: the missing or wrong duration is never told, only the formula', () => {
    for (let seed = 0; seed < 100; seed += 1) {
      const t = task('pr-b2');
      const r = lab.create(t, seed);
      const effort = r.state.nodes.filter((n) => n.effort);
      const linked = run(r.state, ...r.solution.filter((a) => a.type === 'link'));
      const tooLong = run(linked, ...effort.map((n) => ({ type: 'dur', id: n.id, value: n.real + 3 })));
      const tooShort = run(linked, ...effort.filter((n) => n.real > 1).map((n) => ({ type: 'dur', id: n.id, value: n.real - 1 })));
      for (const s of [r.state, linked, tooLong, tooShort]) {
        const list = lab.status(s, t, r.vars).filter((x) => x.id.startsWith('dur-'));
        expect(list.length).toBeGreaterThan(0);
        for (const x of list) {
          expect(`${x.text} ${x.why}`, `seed ${seed}`).not.toMatch(/\d/);
          expect(x.why).toContain('Aufwand ÷ (Personen × Stunden pro Tag)');
        }
      }
    }
  });

  it('half a network: no message names the missing predecessor', () => {
    for (const id of ['pr-b2', 'pr-r5', 'pr-b6']) {
      const t = task(id);
      const r = lab.create(t, 3);
      const full = run(r.state, ...r.solution);
      for (const [a, b] of full.needs) {
        const s = run(full, { type: 'unlink', from: a, to: b });
        const x = lab.status(s, t, r.vars).find((y) => y.id === `missing-${a}-${b}`);
        if (!x) continue; // the activity has no arrow at all now
        expect(`${x.text} ${x.why}`.match(/\b[A-H]\b/g).every((c) => c === b), `${id} ${a}${b}: ${x.why}`).toBe(true);
        expect(x.why).toContain(`Lies bei ${b} nach`);
      }
    }
  });

  it('pr-b3 gives neither late dates nor buffers, pr-b4 only the forward pass', () => {
    for (const [id, given] of [['pr-b3', []], ['pr-b4', ['faz', 'fez']]]) {
      const { state } = lab.create(task(id), 5);
      for (const row of Object.values(shownRows(state))) expect(FIELDS.filter((f) => row[f] !== null)).toEqual(given);
    }
  });

  it('calculating: no "all right" for empty or unchecked fields', () => {
    const t = task('pr-b3');
    const r = lab.create(t, 5);
    expect(lab.status(r.state, t, r.vars).map((x) => [x.text, x.kind])).toEqual([['Noch ist kein Feld ausgefüllt.', 'warn']]);
    const one = run(r.state, { type: 'entry', id: 'A', field: 'faz', value: 7 });
    expect(lab.status(one, t, r.vars).map((x) => [x.id, x.kind])).toEqual([['filled', 'warn']]);
    expect(lab.status(run(one, { type: 'check' }), t, r.vars).map((x) => x.kind)).toEqual(['bad']);
    const good = run(r.state, { type: 'entry', id: 'A', field: 'faz', value: 0 }, { type: 'check' });
    expect(said(good, t, r)).toContain('1 von 10 Feldern geprüft und richtig');
  });
});

describe('sheet: put a value back', () => {
  it('the field follows later corrections again, also after another change in between', () => {
    for (const id of ['pr-r6', 'pr-r7', 'pr-r8']) {
      for (let seed = 1; seed <= 40; seed += 1) {
        const r = lab.create(task(id), seed);
        const [fix] = r.solution;
        for (const n of r.state.nodes) {
          for (const field of FIELDS) {
            if (n.id === fix.id && field === fix.field) continue;
            const value = shownRows(r.state)[n.id][field];
            const other = r.state.nodes.find((x) => x.id !== n.id && x.id !== fix.id);
            const entry = (x, f, v) => ({ type: 'entry', id: x, field: f, value: v });
            const was = shownRows(r.state)[other.id].fp;
            const back = run(r.state, entry(n.id, field, value + 1), entry(other.id, 'fp', 99), entry(n.id, field, value), entry(other.id, 'fp', was));
            expect(back.entries[n.id]?.[field], `${id} ${seed} ${n.id}.${field}`).toBeUndefined();
            expect(solved(task(id), r, run(back, fix)), `${id} ${seed} ${n.id}.${field}`).toBe(true);
          }
        }
      }
    }
  });
});

describe('names', () => {
  it('are never cut in the middle of an emoji', () => {
    const free = lab.create(task('pr-f1'), 1).state;
    const named = (name) => run(free, { type: 'rename', id: 'A', name }).nodes[0].name;
    expect(named(`${'x'.repeat(27)}🎉`)).toBe('x'.repeat(27));
    expect(named(`${'x'.repeat(26)}🎉`)).toBe(`${'x'.repeat(26)}🎉`);
    expect(named(`${'x'.repeat(26)} 🎉`)).toBe('x'.repeat(26));
    const family = '👨‍👩‍👧‍👦'; // joined from four emojis
    expect(named(`${'x'.repeat(20)}${family}`)).toBe('x'.repeat(20));
    expect(named(`${'x'.repeat(17)}${family}`)).toBe(`${'x'.repeat(17)}${family}`);
    const { Segmenter } = Intl;
    try {
      Intl.Segmenter = undefined; // older browsers
      expect(named(`${'x'.repeat(27)}🎉`)).toBe('x'.repeat(27));
    } finally { Intl.Segmenter = Segmenter; }
  });
});

describe('messages while repairing', () => {
  it('pr-r4 to pr-r9: something is noticeable at the start, but the box to be found is not named', () => {
    for (const id of ['pr-r4', 'pr-r5', 'pr-r6', 'pr-r7', 'pr-r8', 'pr-r9']) {
      const t = task(id);
      for (let seed = 1; seed <= 40; seed += 1) {
        const r = lab.create(t, seed);
        const list = visibleStatus(lab, t, { ...r, start: r.state }, false).filter((x) => x.kind === 'bad');
        const complaint = list.find((x) => x.text.startsWith('Ein Team'));
        expect(complaint, `${id} ${seed}`).toBeDefined();
        expect(complaint.why).toBeNull();
        for (const x of list) {
          expect(x.text, `${id} ${seed}`).not.toContain(`(${r.vars.vorgang})`);
          if (r.state.calc === 'sheet') expect(x.text, `${id} ${seed}`).not.toMatch(/\d|Kasten|FAZ|FEZ|SAZ|SEZ|Gesamtpuffer|freier Puffer/);
        }
        expect(fillText(t.brief, r.vars)).not.toMatch(/freier Puffer|FAZ|FEZ|SAZ|SEZ/);
      }
    }
  });
  it('an own mistake is explained with box and field', () => {
    const t = task('pr-r6');
    const r = lab.create(t, 5);
    const own = r.state.nodes.find((n) => n.id !== r.vars.vorgang).id;
    const state = run(r.state, { type: 'entry', id: own, field: 'gp', value: 77 });
    const x = visibleStatus(lab, t, { ...r, start: r.state, state }, false).find((y) => y.id === `box-${own}-gp`);
    expect(x.why).toContain(`Im Kasten ${own} steht Gesamtpuffer 77`);
    const four = task('pr-r4');
    const q = lab.create(four, 5);
    const n = q.state.nodes.find((y) => y.effort && y.id !== q.vars.vorgang);
    const wrong = run(q.state, { type: 'dur', id: n.id, value: n.real + 1 });
    expect(visibleStatus(lab, four, { ...q, start: q.state, state: wrong }, false).find((y) => y.id === `dur-${n.id}`).why).toContain(`Dauer von ${n.id} im Plan`);
  });
  it('a negative value has a real minus sign', () => {
    const t = task('pr-r6');
    const r = lab.create(t, 5);
    const own = r.state.nodes.find((n) => n.id !== r.vars.vorgang).id;
    const x = lab.status(run(r.state, { type: 'entry', id: own, field: 'fp', value: -1 }), t, r.vars).find((y) => y.id === `box-${own}-fp`);
    expect(x.why).toContain('freier Puffer −1.');
  });
  it('free buffer of the last activity: nobody comes after it', () => {
    const t = task('pr-r8');
    const r = lab.create(t, 5);
    const last = r.state.nodes.find((n) => !r.state.edges.some(([a]) => a === n.id)).id;
    const x = lab.status(run(r.state, { type: 'entry', id: last, field: 'fp', value: 2 }), t, r.vars).find((y) => y.id === `box-${last}-fp`);
    expect(x.text).not.toContain('nächste Team');
    expect(x.text).toContain('verschiebt sich das Projektende');
  });
});

describe('several mishaps', () => {
  const t = task('pr-f2');
  const late = (id, value) => ({ type: 'late', id, value });
  const of = (state, id) => lab.status(state, t, {}).find((x) => x.id === id);
  it('pr-f2, seed 5: buffers of the plan without mishaps, one common shift', () => {
    const { state } = lab.create(t, 5);
    const s = run(state, late('B', 3), late('C', 4));
    expect(of(s, 'late-B').why).toContain('hat B 0 Tage Gesamtpuffer');
    expect(of(s, 'late-B').why).toContain('3 − 0 = 3 Tage');
    expect(of(s, 'late-C').why).toContain('hat C 2 Tage Gesamtpuffer');
    expect(of(s, 'late-C').why).toContain('4 − 2 = 2 Tage');
    expect(of(s, 'late-all').text).toContain('um 3 Tage: von Tag 11 auf Tag 14');
    expect(of(run(state, late('B', 3)), 'late-all')).toBeUndefined();
  });
  it('every pair: the numbers match the plan with only one and with both mishaps', () => {
    for (let seed = 1; seed <= 15; seed += 1) {
      const { state } = lab.create(t, seed);
      const { end } = schedule(state);
      const all = state.nodes.map((n) => n.id);
      for (const a of all) {
        for (const b of all.filter((x) => x > a)) {
          const s = run(state, late(a, 2), late(b, 5));
          for (const [id, value] of [[a, 2], [b, 5]]) {
            const shift = schedule(run(state, late(id, value))).end - end;
            expect(of(s, `late-${id}`).why, `${seed} ${a}${b}`).toContain(` = ${shift === 1 ? '1 Tag' : `${shift} Tage`}.`);
          }
          const now = schedule(s).end;
          expect(of(s, 'late-all').text, `${seed} ${a}${b}`).toContain(now > end ? `von Tag ${end} auf Tag ${now}.` : 'das Projektende nicht.');
        }
      }
    }
  });
});

describe('layout of boxes and arrows', () => {
  it('an arrow back to the first row stays inside the drawing', () => {
    for (const width of [288, 356]) {
      const l = layout(...((s) => [s.nodes, s.edges])(plan({ A: 1, B: 1, C: 1 }, ['AC', 'BC', 'CA'])), width);
      const [, high] = l.paths.find((p) => p.a === 'C').d.match(/V[\d.]+H[\d.]+V(-?[\d.]+)H/);
      expect(Number(high)).toBeGreaterThanOrEqual(3);
      expect(l.pos.A.y - Number(high)).toBeGreaterThanOrEqual(15); // room for the tip
    }
  });
  it('larger text: higher boxes, fewer in a row, nothing beside the page', () => {
    const { nodes, edges } = plan({ A: 1, B: 1, C: 1, D: 1 }, ['AB', 'AC', 'AD']);
    const inRow = (l) => new Set(['B', 'C', 'D'].map((id) => l.pos[id].row)).size;
    expect([1, 1.3, 2.2].map((scale) => inRow(layout(nodes, edges, 356, scale)))).toEqual([1, 2, 3]);
    for (const scale of [1, 1.3, 2.2]) {
      const l = layout(nodes, edges, 356, scale, 10);
      expect(l.boxH).toBe(Math.round(88 * scale) + 10);
      expect(l.pos.B.y - l.pos.A.y).toBeGreaterThan(l.boxH);
      for (const p of Object.values(l.pos)) expect(p.x + l.boxW).toBeLessThanOrEqual(356);
    }
  });
});

describe('free scene: a new activity is not the removed one', () => {
  it('gets a letter no team talks about, so nothing of the old one applies to it', () => {
    const t = task('pr-f2');
    const start = lab.create(t, 5).state;
    for (const { id } of start.nodes) {
      const removed = run(start, { type: 'late', id, value: 2 }, { type: 'remove', id });
      const added = run(removed, { type: 'add' });
      const own = added.nodes.at(-1);
      expect(start.nodes.map((n) => n.id)).not.toContain(own.id);
      expect(own).toMatchObject({ real: null, late: 0, crash: null, ext: null, says: '' });
      // Every arrow to or from the own activity: no message claims to know what it needs.
      for (const n of removed.nodes) {
        for (const [from, to] of [[own.id, n.id], [n.id, own.id]]) {
          const s = run(added, { type: 'link', from, to });
          expect(ids(lab.status(s, t, {})).filter((x) => /^(missing|extra|dur)-/.test(x) && x.includes(`-${own.id}`)), `${id} ${from}${to}`).toEqual([]);
        }
      }
      // Removed again: the letter of an own activity is free, but nothing is left of it.
      const again = run(added, { type: 'late', id: own.id, value: 3 }, { type: 'remove', id: own.id }, { type: 'add' });
      expect(again.nodes.at(-1)).toEqual(own);
      expect(again.edges.flat()).not.toContain(own.id);
    }
  });
});

/** Own calculation, written differently from the lab: longest ways over the arrows. */
function ways(nodes, edges, dur) {
  const all = nodes.map((n) => n.id);
  const next = (id) => edges.filter(([a]) => a === id).map(([, b]) => b);
  const prev = (id) => edges.filter(([, b]) => b === id).map(([a]) => a);
  const walk = (step) => {
    const known = new Map();
    const visit = (id) => {
      if (!known.has(id)) {
        known.set(id, 0); // only read inside a circle, where nothing is computed
        known.set(id, Math.max(0, ...step(id).map((x) => visit(x) + dur[x])));
      }
      return known.get(id);
    };
    return visit;
  };
  const reach = (step, id) => { const seen = new Set(); const todo = [...step(id)]; while (todo.length) { const x = todo.pop(); if (!seen.has(x)) { seen.add(x); todo.push(...step(x)); } } return seen; };
  const inCircle = (id) => reach(next, id).has(id);
  const behind = (id) => inCircle(id) || [...reach(prev, id)].some(inCircle);
  const circle = all.some(inCircle);
  const before = walk(prev);
  const start = Object.fromEntries(all.map((id) => [id, behind(id) ? null : before(id)]));
  if (circle) return { start, end: null, buffer: {}, paths: [] };
  const after = walk(next);
  const end = Math.max(...all.map((id) => start[id] + dur[id]));
  const buffer = Object.fromEntries(all.map((id) => [id, end - start[id] - dur[id] - after(id)]));
  const paths = [];
  const go = (path, length) => {
    const n = next(path.at(-1));
    if (!n.length && length === end) paths.push(path.join(' → '));
    n.forEach((x) => go([...path, x], length + dur[x]));
  };
  all.filter((id) => !prev(id).length).forEach((id) => go([id], dur[id]));
  return { start, end, buffer, paths };
}

/** For the run over all measures. Seed 16 of pr-b6 had a contradiction. Longer run by hand: LAB_SEEDS=60. */
const SEEDS = process.env.LAB_SEEDS ? Array.from({ length: Number(process.env.LAB_SEEDS) }, (_, i) => i + 1) : [1, 2, 3, 4, 16];

describe('every claim of every message is true', () => {
  const DAY = '(\\d+) Tage?';
  const money = (x) => Number(x.replaceAll('.', ''));
  const own = (n, patch = {}) => { const x = { ...n, ...patch }; return x.out ? x.ext.dur : Math.max(0, x.dur + x.late - x.cut); };
  const calc = (s, patch = () => ({}), edges = s.edges) => ways(s.nodes, edges, Object.fromEntries(s.nodes.map((n) => [n.id, own(n, patch(n))])));
  const linked = (edges, a, b, seen = new Set()) => edges.some(([x, y]) => x === a && !seen.has(y) && (y === b || linked(edges, y, b, seen.add(y))));

  /** Checks one message; throws for a message without a rule here. */
  function verify(s, mode, x, at) {
    const now = calc(s);
    const node = (id) => s.nodes.find((n) => n.id === id);
    const all = `${x.text} ${x.why ?? ''}`;
    const [kind, a, b] = x.id.split('-');
    const is = (value, wanted) => { if (JSON.stringify(value) !== JSON.stringify(wanted)) expect(value, `${at} ${x.id}: ${all}`).toEqual(wanted); };
    const paths = (plan) => {
      const [, list, more] = /kritische[rn]? Pfade?: ([A-Z → und]*?)( und weitere)?\./i.exec(all);
      is(list.split(' und ').every((p) => plan.paths.includes(p)), true);
      is(Boolean(more), list.split(' und ').length < plan.paths.length);
    };
    const numbers = (pattern, text = all) => { const m = new RegExp(pattern).exec(text); is(m !== null, true); return m.slice(1).map(money); };
    const rules = {
      cycle() { is(now.end, null); is(/Kreis: (.*?)\./.exec(x.why)[1].split(' → ').every((id, i, l) => !i || s.edges.some(([p, q]) => p === l[i - 1] && q === id)), true); },
      loose() {
        const free = s.nodes.filter((n) => !s.edges.some((e) => e.includes(n.id))).map((n) => n.id);
        if (a) is(free.includes(a), true); else is(/: (.*)\./.exec(x.text)[1].split(/, | und /), free);
      },
      missing() {
        is(linked(s.edges, a, b), false);
        is(s.needs.some(([p, q]) => p === a && q === b), true);
        const fez = now.start[a] + own(node(a));
        is(Number.isInteger(now.start[b]) && now.start[a] !== null, true);
        if (x.kind === 'bad') { is(numbers('^Tag (\\d+)'), [now.start[b]]); is(now.start[b] < fez, true); if (x.why.includes('erst an Tag')) is(numbers('erst an Tag (\\d+)'), [fez]); } else is(now.start[b] >= fez, true);
      },
      extra() {
        is(linked(s.needs, a, b), false);
        if (x.kind !== 'bad') return;
        const [until, could] = numbers('bis Tag (\\d+) herum.*an Tag (\\d+) anfangen');
        is(until, now.start[b]);
        is(could < until, true);
        // Without this arrow the team starts when everything it needs is done.
        const edges = s.edges.filter(([p, q]) => p !== a || q !== b);
        const full = calc(s, undefined, [...edges, ...s.needs.filter(([p, q]) => node(p) && node(q))]);
        is(could, full.start[b]);
        for (const [p, q] of s.needs) if (q === b && node(p) && now.start[p] !== null) is(could >= now.start[p] + own(node(p)) || !linked(edges, p, b), true);
        for (const [p, q] of s.needs) if (q === b && node(p)) is(could >= own(node(p)), true);
      },
      dur() {
        const n = node(a);
        is(n.dur !== n.real, true);
        if (n.dur === 0) return is(x.text.includes('noch keine Dauer'), true);
        if (x.text.includes('längst fertig')) is(n.dur > n.real, true);
        else if (x.text.includes('arbeitet noch.')) is(n.dur < n.real, true);
        else if (x.text.includes('passt nicht')) is(now.start[a], null);
        else if (n.dur > n.real) is(numbers('an Tag (\\d+) fertig.*erst an Tag (\\d+)', x.text), [now.start[a] + n.real, now.start[a] + n.dur]);
        else is(numbers('an Tag (\\d+) fertig.*bis Tag (\\d+)', x.text), [now.start[a] + n.dur, now.start[a] + n.real]);
        if (x.why.includes('im Plan:')) is(numbers(`im Plan: ${DAY}. Nötig: ${DAY}`), [n.dur, n.real]);
        return undefined;
      },
      late() {
        const first = { ...s, edges: s.planEdges ?? s.edges };
        const plain = calc(first, () => ({ late: 0, cut: 0, out: false }));
        if (a === 'all') {
          const full = calc(first, () => ({ cut: 0, out: false }));
          if (full.end > plain.end) is(numbers(`um ${DAY}: von Tag (\\d+) auf Tag (\\d+)`), [full.end - plain.end, plain.end, full.end]); else is(x.text.includes('nicht.'), true);
          return paths(full);
        }
        is(numbers(`dauert ${DAY} länger`), [node(a).late]);
        if (node(a).out) return is(x.why.includes('Fremdfirma'), true);
        is(numbers(`${DAY} Gesamtpuffer`), [plain.buffer[a]]);
        const shift = calc(first, (n) => ({ late: n.id === a ? n.late : 0, cut: 0, out: false })).end - plain.end;
        is(x.why.endsWith(' Der Puffer fängt die Verzögerung ganz auf.'), shift === 0);
        return is(numbers(`= ${DAY}\\.`), [shift]);
      },
      deadline() {
        if (x.kind === 'ok') { is(numbers('Ende an Tag (\\d+), vereinbart ist Tag (\\d+)'), [now.end, s.deadline]); return is(now.end <= s.deadline, true); }
        is(numbers(`an Tag (\\d+)\\. Vereinbart ist Tag (\\d+), also ${DAY}`), [now.end, s.deadline, now.end - s.deadline]);
        if (s.penalty) is(numbers('= ([\\d.]+)\u00a0€'), [(now.end - s.deadline) * s.penalty]);
        return paths(now);
      },
      budget() { const [spent, allowed] = numbers('([\\d.]+)\u00a0€ Mehrkosten, freigegeben sind nur ([\\d.]+)'); is([spent, allowed], [s.nodes.reduce((sum, n) => sum + (n.out ? n.ext.cost : n.cut * (n.crash?.cost ?? 0)), 0), s.budget]); is(spent > allowed, true); },
      limit() {
        const spent = s.nodes.reduce((sum, n) => sum + (n.out ? n.ext.cost : n.cut * (n.crash?.cost ?? 0)), 0) + Math.max(0, now.end - s.deadline) * s.penalty;
        is(numbers('zusammen: ([\\d.]+)\u00a0€\\. Höchstens ([\\d.]+)'), [spent, s.limit]);
        is(spent > s.limit, true);
      },
      useless() {
        const n = node(a);
        // Always the plan as it is, with only this measure changed.
        const end = (cut) => calc(s, (y) => (y.id === a ? { out: false, cut } : {})).end;
        const offPath = () => {
          is(new RegExp(`${a} liegt nicht auf dem kritischen Pfad`).test(x.why), true);
          is(now.paths.some((p) => p.split(' → ').includes(a)), false);
          is(now.buffer[a] > 0, true);
          is(numbers(`sondern hat ${DAY} Gesamtpuffer`), [now.buffer[a]]);
          paths(now);
        };
        if (x.text.includes('nicht alle')) {
          // Some of the days help, but not all of them.
          is([mode, end(n.cut - 1) <= now.end, end(0) > now.end], ['bauen', true, true]);
          is(numbers('nicht alle (\\d+)'), [n.cut]);
          return offPath();
        }
        const useful = Number(/nur (\d+) von/.exec(x.text)?.[1] ?? 0);
        if (useful) is(numbers('nur (\\d+) von (\\d+)'), [useful, n.cut]); else is(x.text.includes('keinen Tag früher'), true);
        is(end(useful) <= now.end, true);
        if (useful) is(end(useful - 1) > now.end, true);
        is(numbers('([\\d.]+)\u00a0€'), [n.out ? n.ext.cost : (n.cut - useful) * n.crash.cost]);
        if (x.why.includes('nicht schneller')) return is(numbers(`${DAY}, das eigene Team ${DAY}`), [n.ext.dur, own(n, { out: false })]);
        return offPath();
      },
      double() { is(linked(s.edges.filter(([p, q]) => p !== a || q !== b), a, b), true); is(linked(s.needs, a, b), true); },
      path() {
        is(numbers('endet an Tag (\\d+)'), [now.end]);
        const old = calc({ ...s, edges: s.planEdges ?? s.edges }, () => ({ cut: 0, out: false }));
        is(x.text.includes('gewechselt'), now.paths.length === 1 && !old.paths.includes(now.paths[0]));
        paths(now);
      },
    };
    rules[kind]();
  }

  it('random play in all plans that are computed automatically', () => {
    const count = {};
    for (const t of content.tasks) {
      for (let seed = 1; seed <= 25; seed += 1) {
        const r = lab.create(t, seed);
        if (r.state.calc !== 'auto') continue;
        let x = seed * 7919;
        const rnd = (n) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor((x / 2147483648) * n); };
        let s = seed % 2 ? r.state : run(r.state, ...r.solution);
        for (let i = 0; i < 40; i += 1) {
          const list = s.nodes.map((n) => n.id);
          const [id, to] = [list[rnd(list.length)], list[rnd(list.length)]];
          s = run(s, [
            { type: 'link', from: id, to }, { type: 'unlink', ...Object.fromEntries((s.edges[rnd(s.edges.length)] ?? []).map((v, k) => [k ? 'to' : 'from', v])) },
            { type: 'dur', id, value: rnd(7) }, { type: 'late', id, value: rnd(5), event: 0 }, { type: 'cut', id, value: rnd(4) }, { type: 'out', id, on: rnd(2) === 1 },
            rnd(3) ? { type: 'cut', id, value: 1 } : { type: rnd(2) ? 'add' : 'remove', id },
          ][rnd(7)]);
          const messages = lab.status(s, t, r.vars);
          for (const m of messages) { verify(s, t.mode, m, `${t.id} ${seed}/${i}`); count[m.id.split('-')[0]] = (count[m.id.split('-')[0]] ?? 0) + 1; }
          // All advice about useless measures followed at once: no later end.
          const cuts = Object.fromEntries(lab.status(s, { mode: 'frei' }, r.vars).filter((m) => m.id.startsWith('useless')).map((m) => [m.id.at(-1), Number(/nur (\d+) von/.exec(m.text)?.[1] ?? 0)]));
          if (Object.keys(cuts).length) expect(calc(s, (n) => (n.id in cuts ? { out: false, cut: cuts[n.id] } : {})).end, `${t.id} ${seed}/${i} together`).toBeLessThanOrEqual(calc(s).end);
        }
      }
    }
    expect(Object.keys(count).sort()).toEqual(['budget', 'cycle', 'deadline', 'double', 'dur', 'extra', 'late', 'limit', 'loose', 'missing', 'path', 'useless']);
  }, 60000);

  it('pr-b5 to pr-b7, pr-f2: every combination of measures, also with a removed arrow', () => {
    const count = { useless: 0, partly: 0, shared: 0, states: 0 };
    for (const id of ['pr-b5', 'pr-b6', 'pr-b7', 'pr-f2']) {
      const t = task(id);
      for (const seed of SEEDS) {
        const r = lab.create(t, seed);
        const late = (...list) => run(r.state, ...list.map(([x, value]) => ({ type: 'late', id: x, value })));
        const starts = id === 'pr-f2' ? [r.state, late(['B', 1 + (seed % 4)]), late(['C', 1 + (seed % 3)], ['E', 2]), late(['D', 2], ['F', 1 + (seed % 5)])] : [r.state];
        for (const start of starts) {
          for (const { actions } of allRescues(start)) {
            const s = run(start, ...actions);
            const list = lab.status(s, t, r.vars);
            for (const m of list) verify(s, t.mode, m, `${id} ${seed} ${JSON.stringify(actions)}`);
            if (id === 'pr-b7' && !lab.goals(s, t, r.vars).find((g) => g.id === 'limit').ok) expect(list.map((m) => m.id), `${id} ${seed}`).toContain('limit');
            const useless = list.filter((m) => m.id.startsWith('useless'));
            // Something that can be taken back without a later end is always reported.
            const { end } = calc(s);
            const vain = s.nodes.filter((n) => (n.out || n.cut) && calc(s, (y) => (y.id === n.id ? { out: false, cut: Math.max(0, n.cut - 1) } : {})).end <= end);
            if (Boolean(vain.length) !== Boolean(useless.length)) expect(`${id} ${seed} ${JSON.stringify(actions)}`).toBe(vain.length ? 'reported' : 'not reported');
            count.states += 1;
            count.useless += useless.length;
            count.partly += useless.filter((m) => /nicht alle|nur \d/.test(m.text)).length;
            count.shared += Number(vain.length > useless.length);
          }
        }
      }
    }
    expect(Math.min(...Object.values(count)), JSON.stringify(count)).toBeGreaterThan(0);
  }, 15000 * SEEDS.length);

  it('pr-b6, seed 16: a contractor that is slower does not make the other measures useless', () => {
    const t = task('pr-b6');
    const { state, vars } = lab.create(t, 16);
    const s = run(state, { type: 'out', id: 'C', on: true }, { type: 'cut', id: 'D', value: 2 }, { type: 'cut', id: 'F', value: 1 });
    expect(schedule(run(s, { type: 'cut', id: 'F', value: 0 })).end).toBe(schedule(s).end + 1);
    const list = lab.status(s, t, vars);
    expect(ids(list)).not.toContain('useless-F');
    expect(list.find((x) => x.id === 'useless-C').why).toContain('nicht schneller');
  });

  it('pr-b1, seed 8: the team of C does not claim day 0 while A is still needed', () => {
    const t = task('pr-b1');
    const s = run(lab.create(t, 8).state, { type: 'link', from: 'C', to: 'D' }, { type: 'link', from: 'B', to: 'C' });
    expect(lab.status(s, t, {}).find((x) => x.id === 'extra-B-C').text).toContain('an Tag 2 anfangen');
  });

  it('pr-f2: a contractor that is not faster is not explained with several paths', () => {
    const t = task('pr-f2');
    const s = run(lab.create(t, 15).state, { type: 'dur', id: 'B', value: 2 }, { type: 'unlink', from: 'C', to: 'D' }, { type: 'unlink', from: 'C', to: 'F' }, { type: 'out', id: 'B', on: true });
    expect(lab.status(s, t, {}).find((x) => x.id === 'useless-B').why).toBe('Die Fremdfirma ist nicht schneller: Sie braucht 2 Tage, das eigene Team 2 Tage.');
  });

  it('more than four critical paths: the message says that there are more', () => {
    const s = plan({ A: 1, B: 2, C: 2, D: 2, E: 2, F: 2 }, ['AB', 'AC', 'AD', 'AE', 'AF']);
    expect(lab.status(s, { mode: 'frei' }, {}).find((x) => x.id === 'path').text).toBe('Mehrere kritische Pfade: A → B und A → C und A → D und A → E und weitere. Das Projekt endet an Tag 3.');
  });

  it('pr-b6: the reference path is named as the one of the cheapest rescue', () => {
    expect(task('pr-b6').debrief.why).toContain('Bei einer der günstigsten Rettungen heißt es: {kritischNeu}');
  });
});

describe('repair: the reason of a start fault never appears, whatever is tried', () => {
  it('no arrow or right number of the solution in any message', () => {
    for (const t of content.tasks.filter((x) => x.mode === 'reparieren')) {
      for (let seed = 1; seed <= 25; seed += 1) {
        const r = lab.create(t, seed);
        const reason = (state) => visibleStatus(lab, t, { ...r, start: r.state, state }, false).map((x) => x.why ?? '').join(' ');
        if (r.state.calc === 'sheet') {
          for (const n of r.state.nodes) {
            for (const field of FIELDS) {
              const state = run(r.state, { type: 'entry', id: n.id, field, value: 77 });
              if (n.id === r.vars.vorgang && field === r.solution[0].field) continue;
              // Only the typed 77 itself: other numbers would differ from the boxes behind the fault.
              expect(reason(state).replace(' 77.', '').replace('FAZ = 0, weil', ''), `${t.id} ${seed} ${n.id} ${field}`).not.toMatch(/\d/);
            }
          }
          continue;
        }
        for (const [from, to] of r.state.edges) {
          for (const { from: a, to: b } of r.solution.filter((x) => x.type !== 'dur')) {
            if (from === a && to === b) continue;
            expect(reason(run(r.state, { type: 'unlink', from, to })), `${t.id} ${seed} without ${from}${to}`).not.toContain(`Pfeil ${a} → ${b}`);
          }
        }
      }
    }
  });
});

describe('calculating: messages agree with the goals', () => {
  it('reached goals are confirmed without "Prüfen", nothing is called unchecked then', () => {
    for (const id of ['pr-b3', 'pr-b4']) {
      const t = task(id);
      for (let seed = 1; seed <= 20; seed += 1) {
        const r = lab.create(t, seed);
        const total = r.state.nodes.length * r.state.open.length;
        expect(lab.status(run(r.state, ...r.solution), t, r.vars)).toEqual([{ id: 'right', kind: 'ok', text: `Alle ${total} Felder sind richtig.` }]);
        const half = lab.status(run(r.state, ...r.solution.filter((a) => ['sez', 'saz'].includes(a.field))), t, r.vars);
        if (id === 'pr-b4') expect(half.map((x) => x.text)).toEqual([`${total / 2} von ${total} Feldern geprüft und richtig.`]);
        expect(lab.status(run(r.state, ...r.solution.slice(0, 1)), t, r.vars)[0].text).toContain('noch nicht geprüft');
      }
    }
  });
});

describe('repair: no detour around the start fault', () => {
  it('no one or two steps solve an order as long as one of its faults is still in the plan', () => {
    let tried = 0;
    for (const t of content.tasks.filter((x) => x.mode === 'reparieren')) {
      for (let seed = 1; seed <= 3; seed += 1) {
        const r = lab.create(t, seed);
        const list = r.state.nodes.map((n) => n.id);
        // Own look at the faults of the start, not the goals.
        const way = (edges, a, b) => edges.some(([x, y]) => x === a && (y === b || way(edges.filter(([p]) => p !== a), y, b)));
        const gone = (s) => r.solution.every((f) => (f.type === 'unlink' ? !s.edges.some(([a, b]) => a === f.from && b === f.to)
          : f.type === 'link' ? way(s.edges, f.from, f.to)
            : f.type === 'dur' ? s.nodes.find((n) => n.id === f.id).dur === f.value : shownRows(s)[f.id][f.field] === f.value));
        const truth = schedule(r.state).rows;
        const steps = r.state.calc === 'sheet'
          ? list.flatMap((id) => FIELDS.flatMap((field) => [...new Set([0, truth[id][field], truth[id][field] + 1])].map((value) => ({ type: 'entry', id, field, value }))))
          : [...list.flatMap((from) => list.flatMap((to) => [{ type: 'link', from, to }, { type: 'unlink', from, to }])), ...list.flatMap((id) => [0, 1, 2, 3, 4].map((value) => ({ type: 'dur', id, value })))];
        for (const one of steps) {
          const s = lab.apply(r.state, one);
          if (s === r.state) continue;
          for (const two of [null, ...steps]) {
            const end = two ? lab.apply(s, two) : s;
            tried += 1;
            if (solved(t, r, end) && !gone(end)) expect(`${t.id} seed ${seed}: ${JSON.stringify([one, two])}`).toBe('no detour');
          }
        }
      }
    }
    expect(tried).toBeGreaterThan(10000);
  }, 60000);
});

describe('there is always something to report', () => {
  it('status is never empty: at the start, along the solution and after random steps', () => {
    for (const t of content.tasks) {
      for (let seed = 1; seed <= 15; seed += 1) {
        const r = lab.create(t, seed);
        let s = r.state;
        const check = (at) => { if (!lab.status(s, t, r.vars).length) expect(`${t.id} seed ${seed} ${at}`).toBe('a message'); };
        check('start');
        for (const a of r.solution) { s = lab.apply(s, a); check(a.type); }
        s = r.state;
        let x = seed * 104729;
        const rnd = (n) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor((x / 2147483648) * n); };
        for (let i = 0; i < 80; i += 1) {
          const [id, to] = [s.nodes[rnd(s.nodes.length)].id, s.nodes[rnd(s.nodes.length)].id];
          const a = [{ type: 'link', from: id, to }, { type: 'unlink', from: id, to }, { type: 'dur', id, value: rnd(6) }, { type: 'late', id, value: rnd(4) }, { type: 'cut', id, value: rnd(3) }, { type: 'out', id, on: rnd(2) === 1 },
            { type: 'add' }, { type: 'remove', id }, { type: 'calc', on: rnd(2) === 1 }, { type: 'entry', id, field: FIELDS[rnd(6)], value: rnd(2) ? rnd(9) : null }, { type: 'check' }][rnd(11)];
          s = lab.apply(s, a);
          check(`${i} ${a.type}`);
        }
      }
    }
  });
});

/** Random steps with everything the order allows. */
function* play(start, seed, count) {
  let x = seed * 15485863;
  const rnd = (n) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor((x / 2147483648) * n); };
  let s = start;
  for (let i = 0; i < count; i += 1) {
    const [id, to] = [s.nodes[rnd(s.nodes.length)].id, s.nodes[rnd(s.nodes.length)].id];
    const [from, end] = s.edges[rnd(s.edges.length)] ?? [];
    s = lab.apply(s, [{ type: 'link', from: id, to }, { type: 'unlink', from, to: end }, { type: 'dur', id, value: rnd(7) }, { type: 'cut', id, value: rnd(4) }, { type: 'out', id, on: rnd(2) === 1 }][rnd(5)]);
    yield s;
  }
}

describe('building: no message gives away what is asked for', () => {
  const building = content.tasks.filter((t) => t.mode === 'bauen');
  it('pr-b1, pr-b2, pr-b5 to pr-b7: neither the missing arrow, the duration, the useless arrow nor the right number of days', () => {
    const seen = new Set();
    for (const t of building.filter((x) => !x.plan.open)) {
      for (let seed = 1; seed <= 40; seed += 1) {
        const r = lab.create(t, seed);
        const states = [r.state, ...play(r.state, seed, 60)];
        for (const s of states) {
          for (const x of lab.status(s, t, r.vars)) {
            const all = `${x.text} ${x.why ?? ''}`;
            const [kind, a, b] = x.id.split('-');
            const at = `${t.id} ${seed}: ${all}`;
            seen.add(kind);
            if (kind === 'missing' && all.match(/\b[A-H]\b/g).some((c) => c !== b)) expect(all, at).toBe('only the team that waits');
            if (kind === 'dur' && s.nodes.find((n) => n.id === a).effort && /\d/.test(all)) expect(all, at).toBe('no number');
            if (kind === 'useless' && /nur \d/.test(all)) expect(all, at).toBe('no number of useful days');
            if (t.id === 'pr-b6' && kind === 'extra') expect(all, at).toBe('no hint at the useless arrow');
          }
        }
      }
    }
    for (const kind of ['missing', 'dur', 'useless', 'late', 'deadline', 'budget']) expect([...seen]).toContain(kind);
  });

  it('pr-b3, pr-b4: "Prüfen" explains every wrong value without the right one', () => {
    for (const t of building.filter((x) => x.plan.open)) {
      for (let seed = 1; seed <= 25; seed += 1) {
        const r = lab.create(t, seed);
        const { rows } = schedule(r.state);
        for (const n of r.state.nodes) {
          for (const field of r.state.open) {
            // Every value that means something somewhere in the plan, and one beside the right one.
            const right = rows[n.id][field];
            for (const value of new Set([0, 1, right - 1, right + 1, 30, ...Object.values(rows).flatMap(Object.values)])) {
              if (value === right) continue;
              for (const before of [[], r.solution.filter((a) => a.id !== n.id)]) {
                const s = run(r.state, ...before, { type: 'entry', id: n.id, field, value }, { type: 'check' });
                const x = lab.status(s, t, r.vars).find((y) => y.id === `entry-${n.id}-${field}`);
                // The start at 0 is in the order; everything else has to be calculated.
                const said = x.why.replace('startet bei 0, nicht bei 1', '').replace('startet bei 0', '').replace('hat deshalb FAZ 0', '').replace('FAZ = 0, weil', '').replace('zählen ab 0', '');
                if (/\d|Tage? zu |Das ist der (freie|Gesamt)|Du hast/.test(said)) expect(x.why, `${t.id} ${seed} ${n.id} ${field} ${value}`).toBe('only the rule');
              }
            }
          }
        }
      }
    }
  });
});

describe('the explanation is true for every way to solve an order', () => {
  it('orders without measures: every solution has the dates and the critical path of the reference', () => {
    let others = 0;
    for (const t of content.tasks.filter((x) => x.mode !== 'frei' && !x.plan.rescue && !x.plan.open && !x.plan.faults?.[0].startsWith('box'))) {
      for (let seed = 1; seed <= 6; seed += 1) {
        const r = lab.create(t, seed);
        const reference = run(r.state, ...r.solution);
        const facts = (s) => JSON.stringify([schedule(s).rows, schedule(s).end, criticalPaths(s, schedule(s)).map(String).sort()]);
        const list = reference.nodes.map((n) => n.id);
        // Every pair of further arrows, and every step away from the solution.
        const links = list.flatMap((from) => list.map((to) => ({ type: 'link', from, to })));
        for (const one of [...links, ...reference.edges.map(([from, to]) => ({ type: 'unlink', from, to }))]) {
          // A wrong arrow stays wrong with a further one; a removed one could be replaced.
          if (one.type === 'link' && !solved(t, r, lab.apply(reference, one))) continue;
          for (const two of links) {
            const s = run(reference, one, two);
            if (s === reference || !solved(t, r, s)) continue;
            others += 1;
            // Every needed direct arrow is there, as the explanation says.
            if (facts(s) !== facts(reference) || !s.needs.every(([a, b]) => s.edges.some(([p, q]) => p === a && q === b))) expect(`${t.id} ${seed} ${JSON.stringify([one, two])}`).toBe('like the reference');
          }
        }
      }
    }
    expect(others).toBeGreaterThan(1000);
  }, 60000);

  it('pr-b5 to pr-b7: every combination of measures that solves the order', () => {
    const count = { rest: 0, none: 0, others: 0 };
    for (const id of ['pr-b5', 'pr-b6', 'pr-b7']) {
      const t = task(id);
      for (let seed = 1; seed <= 30; seed += 1) {
        const r = lab.create(t, seed);
        const at = `${id} ${seed}`;
        const start = r.state;
        const first = criticalPaths(start, schedule(start)).map(String);
        const { gp } = schedule({ ...start, nodes: start.nodes.map((n) => ({ ...n, late: 0 })) }).rows[r.vars.vorgang];
        // "Er hat keinen Puffer" / "größer als sein Gesamtpuffer"
        expect(id === 'pr-b5' ? gp === 0 : start.nodes.find((n) => n.id === r.vars.vorgang).late > gp, at).toBe(true);
        if (id === 'pr-b6') expect(r.vars.pfad, at).toContain('F → G');
        const sum = (x) => x.cost + Math.max(0, x.end - start.deadline) * (start.penalty ?? 0);
        const ways = allRescues(start);
        if (id === 'pr-b7') {
          // "Nur die Strafe zu zahlen ist zu teuer. Jeden möglichen Tag einzusparen aber auch"
          const most = Math.max(...ways.map((x) => x.cost));
          for (const x of ways.filter((y) => !y.actions.length || y.cost === most)) expect(sum(x), at).toBeGreaterThan(start.limit);
        }
        const right = ways.filter((x) => solved(t, r, run(start, ...x.actions)));
        expect(right.length, at).toBeGreaterThan(0);
        count.others += right.length - 1;
        for (const x of right) {
          const s = run(start, ...x.actions);
          const now = schedule(s);
          const paths = criticalPaths(s, now).map(String);
          if (id === 'pr-b5') expect(now.rows.C.fez, at).toBeLessThan(now.rows.B.fez); // "wartet danach trotzdem auf den Server"
          if (id === 'pr-b6') { // "Das Lösen des Pfeils ist kostenlos. Danach entscheidet ein anderer Weg"
            expect(x.actions.some((a) => a.type === 'unlink'), at).toBe(true);
            expect(paths.some((p) => first.includes(p)), at).toBe(false);
          }
          if (id === 'pr-b7') { // only on the critical path, no day dearer than the fine
            for (const a of x.actions) {
              expect(first[0].split(','), at).toContain(a.id);
              expect(start.nodes.find((n) => n.id === a.id).crash.cost, at).toBeLessThanOrEqual(start.penalty);
            }
            count[now.end > start.deadline ? 'rest' : 'none'] += 1;
          }
        }
      }
    }
    // Both happen: a rest of the delay, and none at all if a day costs exactly as much as the fine.
    expect(Math.min(count.rest, count.none, count.others)).toBeGreaterThan(0);
    expect(task('pr-b7').debrief.why).toContain('nicht mehr kostet als die {strafe} Strafe. Bleibt danach noch Verspätung übrig');
  });
});

it('rescue that has to move the critical path: the old path is no longer critical afterwards', () => {
  const list = content.tasks.filter((t) => t.plan?.rescue?.switches);
  expect(list.length).toBeGreaterThan(0);
  for (const t of list) for (let seed = 1; seed <= 100; seed += 1) {
    const { vars } = lab.create(t, seed);
    expect(vars.kritischNeu, `${t.id} ${seed}`).not.toContain(vars.pfad);
  }
});

it('a second fault that only comes to light later: veiled while searching, named once it is solved', () => {
  const t = content.tasks.find((x) => x.id === 'pr-r1');
  const m = lab.create(t, 5);
  const [hidden] = m.state.given;
  const [, a, b] = hidden.split('-');
  // One needed arrow less opens the circle, the needless arrow stays.
  const state = m.state.edges.map(([from, to]) => lab.apply(m.state, { type: 'unlink', from, to }))
    .find((s) => lab.status(s, t, m.vars).some((x) => x.id === hidden));
  const why = (revealed) => visibleStatus(lab, t, { ...m, start: m.state, state }, revealed).find((x) => x.id === hidden)?.why ?? '';
  expect(why(false)).toContain('Hier passt der Plan nicht');
  expect(why(true)).toContain(`Der Pfeil ${a} → ${b} hat keinen fachlichen Grund`);
});
