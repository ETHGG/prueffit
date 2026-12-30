// Lab "Systemhaus": every rule of the simulation against values calculated by hand (since 2.24).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  lab, de, divRound, eur, pct, rightMethods, basesFor, percentAmount, calculate, scorePoints, utility, demandAt, breakEven, realPlan, limits, outcome, account, kalkReality, contracts, days, quotient,
} from '../js/labs/systemhaus.js';
import { fillText, visibleStatus } from '../js/labs/engine.js';
import { round2 } from '../js/generator.js';
import { createSeededRandom } from '../js/questions.js';

const { tasks } = JSON.parse(readFileSync(new URL('../data/labs/systemhaus.json', import.meta.url), 'utf8'));
const task = (id) => tasks.find((t) => t.id === `sys-${id}`);
const run = (state, actions) => actions.reduce(lab.apply, state);
const solved = (state, t) => { const g = lab.goals(state, t); return g.length > 0 && g.every((x) => x.ok); };
const SEEDS = [1, 2, 3, 5, 8, 13, 21, 34, 55, 89];
const SEND = { type: 'abgeben' };

/** Percentages as shown, amounts in euros. */
const calc = (dir, v, m = {}) => calculate({
  dir, m: { ...rightMethods(dir), ...m },
  v: Object.fromEntries(['list', 'rabatt', 'skonto', 'bezug', 'hk', 'gewinn', 'kskonto', 'krabatt', 'vk'].map((k) => [k, Math.round((v[k] ?? 0) * 100)])),
});

describe('numbers', () => {
  it('rounds commercially, also where binary fractions fail', () => {
    expect([divRound(5, 10), divRound(4, 10), divRound(-5, 10), divRound(5, -10), divRound(0, 7), divRound(6, 3)]).toEqual([1, 0, -1, -1, 0, 2]);
    expect(percentAmount(201, 5000, 'vom')).toBe(101); // 50 % of 2,01 € = 1,005 €
    expect((1.005).toFixed(2)).toBe('1.00'); // the trap
    expect(round2(1.005)).toBe(1.01);
  });

  it('rounds like the calculation trainer', () => {
    for (let base = 1; base < 200000; base += 997) for (const p of [200, 250, 300, 1500, 1900]) expect(percentAmount(base, p, 'vom') / 100).toBe(round2((base * p) / 1000000));
  });

  it('writes German amounts', () => {
    expect([de(1234567), de(0), de(86.43, 2), de(7, 2)]).toEqual(['1.234.567', '0', '86,43', '7,00']);
    expect(eur(123456)).toBe('1.234,56\u00a0€');
    expect(eur(-50)).toBe('−0,50\u00a0€');
    expect(pct(250)).toBe('2,5\u00a0%');
    expect(pct(10000)).toBe('100\u00a0%');
    expect(pct(-0)).toBe('0\u00a0%'); // a tiny loss rounded to nothing
  });
});

describe('Handelskalkulation', () => {
  it('vom, im and auf Hundert', () => {
    expect(percentAmount(110000, 200, 'vom')).toBe(2200); // 1.100 × 2 %
    expect(percentAmount(110000, 200, 'im')).toBe(2245); // 1.100 ÷ 0,98 = 1.122,45
    expect(percentAmount(110000, 1000, 'auf')).toBe(10000); // 1.100 ÷ 1,10 = 1.000
  });

  it('forwards, purchase side', () => {
    const r = calc('vor', { list: 1200, rabatt: 15, skonto: 2, bezug: 20, hk: 25, gewinn: 10 });
    expect(r).toMatchObject({ rabatt: 18000, ziel: 102000, skonto: 2040, bar: 99960, ep: 101960, hk: 25490, sk: 127450, gewinn: 12745, bvp: 140195, lvp: 140195 });
  });

  it('forwards, sales side: Skonto and Rabatt im Hundert', () => {
    const r = calc('vor', { list: 800, hk: 25, gewinn: 10, kskonto: 2, krabatt: 5 });
    expect(r).toMatchObject({ sk: 100000, bvp: 110000, kskonto: 2245, zvp: 112245, krabatt: 5908, lvp: 118153 });
    // Backwards check like in the exam: 5 % and then 2 % off give the Barverkaufspreis again.
    expect(118153 - 5908 - 2245).toBe(110000);
  });

  it('backwards', () => {
    const r = calc('rueck', { vk: 1181.53, krabatt: 5, kskonto: 2, gewinn: 10, hk: 25, bezug: 25, skonto: 2, rabatt: 15 });
    expect(r).toMatchObject({ krabatt: 5908, zvp: 112245, kskonto: 2245, bvp: 110000, gewinn: 10000, sk: 100000, hk: 20000, ep: 80000, bar: 77500, skonto: 1582, ziel: 79082, rabatt: 13956, list: 93038 });
  });

  it('difference', () => {
    const r = calc('diff', { list: 1200, rabatt: 15, skonto: 2, bezug: 25, hk: 20, vk: 1500, krabatt: 10, kskonto: 2 });
    expect(r).toMatchObject({ ep: 102460, sk: 122952, krabatt: 15000, zvp: 135000, kskonto: 2700, bvp: 132300, gewinn: 9348, gewinnPct: 760 });
    expect(calc('diff', { list: 100, vk: 90 })).toMatchObject({ gewinn: -1000, gewinnPct: -1000 });
    expect(calc('diff', { vk: 90 }).gewinnPct).toBeNull();
  });

  it('typical mistakes give the wrong price', () => {
    const v = { list: 800, hk: 25, gewinn: 10, kskonto: 2, krabatt: 5 };
    expect(calc('vor', v, { kskonto: { base: 'bvp', how: 'vom' } }).zvp).toBe(112200);
    expect(calc('vor', v, { gewinn: { base: 'ep', how: 'vom' } }).bvp).toBe(108000);
  });

  it('offers only bases that are already known', () => {
    expect(basesFor('vor', 'skonto')).toEqual(['list', 'ziel']);
    expect(basesFor('rueck', 'gewinn')).toEqual(['bvp', 'zvp', 'lvp']);
    expect(basesFor('diff', 'gewinn')).toEqual([]);
    expect(basesFor('vor', '__proto__')).toEqual([]);
  });

  it('customers accept, refuse and pay', () => {
    const t = task('b1');
    const { state, solution } = lab.create(t, 5);
    expect(account(state)).toBe(state.konto);
    const good = run(state, solution);
    expect(outcome(good).kind).toBe('gut');
    expect(account(good) - state.konto).toBe(calculate(good).gewinn);
    // Without profit the boss does not let the offer out, nothing is earned.
    const cheap = run(state, [SEND]);
    expect(outcome(cheap)).toMatchObject({ kind: 'schlecht', wer: 'Chefin', money: 0 });
    expect(solved(cheap, t)).toBe(false);
    const dear = run(state, [{ type: 'set', field: 'gewinn', value: 50 }, SEND]);
    expect(outcome(dear)).toMatchObject({ kind: 'schlecht', money: 0 });
    expect(solved(dear, t)).toBe(false);
  });

  it('a wrong sheet does not change what the customer really takes off', () => {
    const { state } = lab.create(task('r2'), 5);
    const real = kalkReality(state);
    expect(real.profit).toBeLessThan(calculate(state).gewinn);
    expect(real.profit).toBeLessThan(real.goal);
  });
});

describe('Nutzwertanalyse', () => {
  const state = (a, b) => ({
    crit: [{ w: a, less: true }, { w: b, less: false }],
    offers: [{ raw: [100, 100] }, { raw: [150, 150] }, { raw: [200, 200] }].map((o) => ({ ...o, out: false })),
  });

  it('gives 1 to 10 points', () => {
    expect(scorePoints([100, 150, 200], true)).toEqual([10, 6, 1]); // 1 + 4,5 → 6
    expect(scorePoints([100, 150, 200], false)).toEqual([1, 6, 10]);
    expect(scorePoints([7, 7, 7], true)).toEqual([10, 10, 10]);
  });

  it('the customer judges no offer before the weights fit the talk', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const { state, solution } = lab.create(task('b3'), seed);
      const winner = solution.at(-1).nr;
      state.offers.forEach((o, nr) => {
        const { kind, text } = outcome(lab.apply(state, { type: 'zuschlag', nr }));
        expect(kind).toBe('schlecht');
        if (o.muss) expect(text, `${seed}`).toMatch(/kann ich so noch nicht sagen\. .*passt nicht zum Gesprächsprotokoll/);
      });
      const weighted = run(state, solution.slice(0, -1));
      state.offers.forEach((o, nr) => {
        const { kind, text } = outcome(lab.apply(weighted, { type: 'zuschlag', nr }));
        expect(kind, `${seed}`).toBe(nr === winner ? 'gut' : 'schlecht');
        if (o.muss && nr !== winner) expect(text).toMatch(/^Mit .* sind wir unzufrieden/);
      });
    }
  });

  it('weights decide who wins', () => {
    expect(utility(state(60, 40))).toMatchObject({ totals: [640, 600, 460], sum: 100, winners: [0] });
    expect(utility(state(50, 50))).toMatchObject({ totals: [550, 600, 550], winners: [1] });
    expect(utility(state(40, 60))).toMatchObject({ totals: [460, 600, 640], winners: [2] });
    expect(utility(state(0, 0))).toMatchObject({ sum: 0, winners: [0, 1, 2] });
  });

  it('an excluded offer cannot win', () => {
    const s = state(60, 40);
    s.offers[0].out = true;
    expect(utility(s).winners).toEqual([1]);
    s.offers.forEach((o) => { o.out = true; });
    expect(utility(s).winners).toEqual([]);
  });

  it('an order without the must-have criterion is stopped', () => {
    const { state: s } = lab.create(task('r11'), 5);
    const nr = s.offers.findIndex((o) => !o.muss);
    expect(outcome(run(s, [{ type: 'zuschlag', nr }])).kind).toBe('schlecht');
    expect(run(s, [{ type: 'raus', nr, out: true }, { type: 'zuschlag', nr }]).order).toBeNull();
  });
});

describe('Gewinnschwelle', () => {
  const plan = (more = {}) => ({
    price: 12000, items: [{ v: 7000, kind: 'var', truth: 'var', fact: [7000, 7000] }, { v: 3000000, kind: 'fix', truth: 'fix', fact: [3000000, 3000000] }],
    menge: 650, demand: null, extras: null, teiler: 'db', runden: 'auf', facts: {}, ...more,
  });

  it('fixed costs divided by contribution margin', () => {
    expect(breakEven(plan())).toMatchObject({ db: 5000, be: 600, revenue: 7800000, cost: 7550000, result: 250000 });
    expect(breakEven(plan({ menge: 600 })).result).toBe(0);
    expect(breakEven(plan({ price: 11900 }))).toMatchObject({ db: 4900, be: 613 }); // 612,24
    expect(breakEven(plan({ price: 11900, runden: 'ab' })).be).toBe(612);
    expect(breakEven(plan({ teiler: 'preis' })).be).toBe(250);
  });

  it('never reached without a positive margin', () => {
    expect(breakEven(plan({ price: 7000 })).be).toBeNull();
    expect(breakEven(plan({ price: 5000 }))).toMatchObject({ db: -2000, be: null });
    expect(breakEven(plan({ price: 0, teiler: 'preis' })).be).toBeNull();
  });

  it('higher price, fewer contracts', () => {
    const s = plan({ demand: { at: 3700, n: 93, per: 3 } });
    expect([demandAt(s, 3700), demandAt(s, 4000), demandAt(s, 3500), demandAt(s, 99900)]).toEqual([93, 84, 99, 0]);
  });

  it('extra orders bring their own margin', () => {
    const s = plan({ extras: [{ n: 10, price: 8000, on: true }, { n: 10, price: 6000, on: false }] });
    expect(breakEven(s)).toMatchObject({ extra: 10000, result: 260000 });
    s.extras[1].on = true;
    expect(breakEven(s).extra).toBe(0);
  });

  it('reality uses the agreed costs', () => {
    const s = plan();
    s.items[0] = { ...s.items[0], v: 1000, kind: 'fix' };
    expect(realPlan(s)).toMatchObject({ db: 5000, be: 600, result: 250000 });
  });
});

describe('actions', () => {
  const values = [null, undefined, NaN, Infinity, -1, 1.5, 99, 1e12, '', '5', '__proto__', 'constructor', {}, [], true, () => 1];

  it('ignores nonsense and never throws', () => {
    for (const t of tasks) {
      const { state } = lab.create(t, 7);
      for (const x of [...values, { type: '__proto__' }, { type: 'toString' }, { type: 'hasOwnProperty' }, { type: null }]) expect(lab.apply(state, x), t.id).toBe(state);
      for (const x of values) {
        const bad = [
          { type: 'set', field: x, value: 5 }, { type: 'weg', row: x, base: 'ep', how: 'vom' }, { type: 'weg', row: 'hk', base: x, how: 'vom' }, { type: 'weg', row: 'hk', base: 'ep', how: x },
          { type: 'richtung', dir: x }, { type: 'lieferant', nr: x }, { type: 'gewicht', nr: x, value: 5 }, { type: 'punkte', nr: x, less: true }, { type: 'punkte', nr: 0, less: x === true ? null : x },
          { type: 'raus', nr: x, out: true }, { type: 'zuschlag', nr: x }, { type: 'art', nr: x, kind: 'fix' }, { type: 'art', nr: 0, kind: x }, { type: 'extra', nr: x, on: true }, { type: 'schwelle', teiler: x, runden: 'auf' },
        ];
        for (const a of bad) expect(lab.apply(state, a), `${t.id} ${JSON.stringify(a)}`).toBe(state);
      }
      for (const value of [null, undefined, NaN, Infinity, 'x', {}, []]) {
        for (const field of ['hk', 'preis', 'k0', 'menge']) expect(lab.apply(state, { type: 'set', field, value }), t.id).toBe(state);
        expect(lab.apply(state, { type: 'gewicht', nr: 0, value }), t.id).toBe(state);
      }
    }
  });

  it('extreme values keep every scene alive', () => {
    for (const t of tasks) {
      for (const end of [0, 1]) {
        const { state: start, vars } = lab.create(t, 11);
        let state = start;
        for (const f of ['list', 'rabatt', 'skonto', 'bezug', 'hk', 'gewinn', 'kskonto', 'krabatt', 'vk', 'preis', 'k0', 'k1', 'k2', 'menge']) {
          const range = limits(state, f);
          if (range) state = lab.apply(state, { type: 'set', field: f, value: range[end] / (f === 'menge' ? 1 : 100) });
        }
        state.crit?.forEach((_, nr) => { state = lab.apply(state, { type: 'gewicht', nr, value: end * 100 }); });
        for (const s of [state, lab.apply(state, SEND), lab.apply(state, { type: 'zuschlag', nr: 0 })]) {
          const text = [...lab.status(s, t, vars).map((x) => x.text + (x.why ?? '')), ...lab.goals(s, t).map((g) => g.text), outcome(s).text, eur(account(s))].join('\n');
          expect(text, t.id).not.toMatch(/NaN|∞|undefined|null/);
        }
      }
    }
  });

  // Every percentage row with every way of calculating, together with every mix of lowest and highest values.
  const kalk = tasks.filter((t) => lab.create(t, 5).state.scene === 'kalk')
    .flatMap((t) => (t.mode === 'frei' ? ['vor', 'rueck', 'diff'] : [lab.create(t, 5).state.dir]).map((dir) => [t.id, dir, t]));

  it.each(kalk)('%s, %s: no way and no limit gives NaN, no impossible price is accepted', (_, dir, t) => {
    const { state, vars } = lab.create(t, 5);
    const start = lab.apply(state, { type: 'richtung', dir });
    expect(start.dir).toBe(dir);
    const rows = Object.keys(rightMethods(dir));
    const waysOf = (row) => basesFor(dir, row).flatMap((base) => ['vom', 'im', 'auf'].map((how) => ({ type: 'weg', row, base, how })));
    let corners = [start];
    for (const field of ['list', 'rabatt', 'skonto', 'bezug', 'hk', 'gewinn', 'kskonto', 'krabatt', 'vk']) {
      const range = limits(start, field);
      if (range) corners = corners.flatMap((s) => [range[0], range[1]].map((x) => lab.apply(s, { type: 'set', field, value: x / 100 })));
    }
    const bad = [];
    const check = (s, text) => {
      const r = calculate(s);
      const real = kalkReality(s);
      const said = outcome(lab.apply(s, SEND));
      const prices = ['list', 'ziel', 'bar', 'ep', 'sk', 'bvp', 'zvp', 'lvp'].map((p) => r[p]);
      const numbers = [...prices, ...rows.map((x) => r[x]), r.gewinn, r.gewinnPct ?? 0, real.income, real.cost, real.profit, real.goal, said.money];
      const wrong = !numbers.every(Number.isSafeInteger) || (said.kind === 'gut' && prices.some((x) => x < 0))
        || (text && /NaN|∞|undefined|null/.test([...lab.status(s, t, vars), ...lab.goals(s, t), said].map((x) => x.text + (x.why ?? '')).join()));
      if (wrong) bad.push(JSON.stringify({ v: s.v, m: s.m }));
    };
    for (const row of rows) for (const way of waysOf(row)) corners.forEach((s, i) => check(lab.apply(s, way), i === corners.length - 1));
    // All rows changed at once, drawn at random.
    const rnd = createSeededRandom(7);
    const draw = (list) => list[Math.floor(rnd() * list.length)];
    for (let i = 0; i < 2000; i += 1) check(run(draw(corners), rows.map((row) => draw(waysOf(row)))), i % 20 === 0);
    expect(bad.slice(0, 3)).toEqual([]);
  });

  it('a price below zero is refused and named', () => {
    const t = task('f1');
    const { state } = lab.create(t, 5);
    const s = run(state, [
      { type: 'set', field: 'rabatt', value: 50 }, { type: 'weg', row: 'rabatt', base: 'list', how: 'im' },
      { type: 'set', field: 'skonto', value: 10 }, { type: 'weg', row: 'skonto', base: 'list', how: 'vom' }, { type: 'set', field: 'bezug', value: 0 }, SEND,
    ]);
    expect(calculate(s).lvp).toBeLessThan(0); // 50 % im Hundert = the whole price, then another 10 % off
    expect(outcome(s)).toMatchObject({ kind: 'schlecht', money: 0 });
    expect(lab.status(s, t).some((x) => x.id === 'negativ' && x.kind === 'bad')).toBe(true);
  });

  it('a change takes the offer back', () => {
    const t = task('b1');
    const { state, solution } = lab.create(t, 3);
    const done = run(state, solution);
    expect(solved(done, t)).toBe(true);
    expect(run(done, [{ type: 'set', field: 'gewinn', value: 0 }]).sent).toBe(false);
  });
});

describe('several ways lead to the goal, tricks do not', () => {
  it('b1: more than the minimum profit is fine as long as the customer pays', () => {
    for (const seed of SEEDS) {
      const t = task('b1');
      const { state, solution } = lab.create(t, seed);
      expect(solved(run(state, [{ ...solution[0], value: solution[0].value + 1 }, SEND]), t), String(seed)).toBe(true);
    }
  });

  it('b2: the solution also counts in reverse order and as difference calculation', () => {
    for (const seed of SEEDS) {
      const t = task('b2');
      const { state, solution } = lab.create(t, seed);
      const sets = solution.slice(0, -1);
      expect(solved(run(state, [...sets].reverse().concat(SEND)), t)).toBe(true);
      expect(solved(run(state, [...sets, { type: 'richtung', dir: 'diff' }, SEND]), t), String(seed)).toBe(true);
    }
  });

  it('b4: any price between need and competition', () => {
    for (const seed of SEEDS) {
      const t = task('b4');
      const { state } = lab.create(t, seed);
      const cap = state.facts.price[1] / 100;
      expect(solved(run(state, [{ type: 'set', field: 'preis', value: cap }, SEND]), t)).toBe(true);
      expect(solved(run(state, [{ type: 'set', field: 'preis', value: cap + 1 }, SEND]), t)).toBe(false);
      // Costs that only exist in the sheet do not help.
      expect(solved(run(state, [{ type: 'set', field: 'k1', value: 0 }, SEND]), t)).toBe(false);
    }
  });

  it('b9: taking every order is not the solution', () => {
    for (const seed of SEEDS) {
      const t = task('b9');
      const { state } = lab.create(t, seed);
      expect(solved(run(state, [...state.extras.map((_, nr) => ({ type: 'extra', nr, on: true })), SEND]), t)).toBe(false);
    }
  });

  it('faults: only handing in or covering up the loss is not accepted', () => {
    for (const t of tasks.filter((x) => x.mode === 'reparieren')) {
      for (const seed of SEEDS) {
        const { state } = lab.create(t, seed);
        const tries = [[SEND], ...(state.offers ?? []).map((_, nr) => [{ type: 'zuschlag', nr }])];
        if (state.scene === 'kalk') for (const [f, by] of [['gewinn', 1], ['gewinn', 3], ['krabatt', 1], ['kskonto', 1], ['hk', 2]]) tries.push([{ type: 'set', field: f, value: state.v[f] / 100 + by }, SEND]);
        if (state.scene === 'be') for (const value of [state.price / 100 + 5, state.lim.price[1] / 100]) tries.push([{ type: 'set', field: 'preis', value }, SEND]);
        for (const a of tries) expect(solved(run(state, a), t), `${t.id} ${seed} ${JSON.stringify(a)}`).toBe(false);
      }
    }
  });
});

describe('people agree only if nothing that was agreed is violated', () => {
  const within = (x, [lo, hi]) => (lo === null || x >= lo) && (hi === null || x <= hi);
  /** Everything a task demands, read from its facts and calculated here without the answers of the lab. */
  const violated = {
    kalk(s) {
      const r = calculate(s);
      const right = calculate({ ...s, m: rightMethods(s.dir) });
      // Calculated back, the purchase price is a limit: the agreed price may be lower, two cents are rounding.
      const limited = s.dir === 'rueck' && s.facts.list && s.facts.list[0] === s.facts.list[1];
      const real = calculate({ dir: 'diff', v: { ...s.v, list: limited ? Math.min(r.list, s.facts.list[0]) : r.list, vk: r.lvp }, m: rightMethods('diff') });
      const out = Object.entries(s.facts).filter(([f, fact]) => (f === 'gewinn' ? s.dir !== 'diff' && !s.short : true) && !within({ list: r.list, vk: r.lvp }[f] ?? s.v[f], f === 'list' && limited ? [fact[0] - 2, null] : fact)).map(([f]) => f);
      if (Object.keys(right).some((x) => right[x] !== r[x])) out.push('rechenweg');
      if (real.gewinn < divRound(real.sk * s.facts.gewinn[0], 10000) - 2) out.push('mindestgewinn');
      if (['list', 'ziel', 'bar', 'ep', 'sk', 'bvp', 'zvp', 'lvp'].some((x) => r[x] < 0)) out.push('unter null');
      if (s.suppliers) {
        const ep = (x) => calculate({ dir: 'vor', v: { ...s.v, list: x.list, rabatt: x.rabatt, skonto: x.skonto, bezug: x.bezug }, m: rightMethods('vor') }).ep;
        const mine = s.suppliers[s.supplier];
        if (mine.tage > s.tage) out.push('frist');
        if (s.suppliers.some((x) => x.tage <= s.tage && ep(x) < ep(mine))) out.push('lieferant');
      }
      return out;
    },
    nutz(s) {
      const totals = s.offers.map((_, i) => s.crit.reduce((sum, c, k) => sum + c.w * scorePoints(s.offers.map((o) => o.raw[k]), c.truth)[i], 0));
      const best = Math.max(...totals.filter((_, i) => s.offers[i].muss));
      return [
        s.crit.reduce((sum, c) => sum + c.w, 0) !== 100 && 'summe', s.crit.some((c) => c.want && !within(c.w, c.want)) && 'gewicht', s.crit.some((c) => c.less !== c.truth) && 'richtung',
        s.offers.some((o) => o.out === o.muss) && 'muss', !(s.offers[s.order].muss && totals[s.order] === best) && 'zuschlag',
      ].filter(Boolean);
    },
    be(s) {
      const n = s.demand ? Math.max(0, Math.floor(s.demand.n - (s.demand.per * (s.price - s.demand.at)) / 100)) : s.menge;
      const sum = (kind) => s.items.reduce((x, i) => x + (i.truth === kind ? i.v : 0), 0);
      const extras = (s.extras ?? []).filter((x) => x.on);
      const result = n * (s.price - sum('var')) - sum('fix') + extras.reduce((x, e) => x + e.n * (e.price - sum('var')), 0);
      return [
        s.facts.price && !within(s.price, s.facts.price) && 'preis', s.facts.menge && !within(s.menge, s.facts.menge) && 'menge', s.items.some((i) => i.fact && !within(i.v, i.fact)) && 'kosten',
        s.items.some((i) => i.kind !== i.truth) && 'art', (s.teiler !== 'db' || s.runden !== 'auf') && 'schwelle', result < s.target && 'ziel',
        s.capacity && n + extras.reduce((x, e) => x + e.n, 0) > s.capacity && 'kapazitaet',
      ].filter(Boolean);
    },
  };

  /** Any step the learner can take; values mostly close to the present one, so that many states nearly fit. */
  function step(s, rnd) {
    const draw = (list) => list[Math.floor(rnd() * list.length)];
    const near = (x, [min, max, by]) => (rnd() < 0.15 ? draw([min, max]) : Math.min(max, Math.max(min, x + Math.floor(rnd() * 7 - 3) * by)));
    if (s.scene === 'kalk') {
      const rows = Object.keys(rightMethods(s.dir));
      const row = draw(rows);
      const field = draw(['list', 'rabatt', 'skonto', 'bezug', 'hk', 'gewinn', 'kskonto', 'krabatt', 'vk'].filter((f) => limits(s, f)));
      return draw([
        { type: 'set', field, value: near(s.v[field], limits(s, field)) / 100 }, { type: 'set', field, value: near(s.v[field], limits(s, field)) / 100 },
        { type: 'weg', row, base: draw(basesFor(s.dir, row)), how: draw(['vom', 'im', 'auf']) }, { type: 'richtung', dir: draw(['vor', 'rueck', 'diff']) }, { type: 'lieferant', nr: Math.floor(rnd() * 3) },
      ]);
    }
    const nr = Math.floor(rnd() * 4);
    if (s.scene === 'nutz') return draw([{ type: 'gewicht', nr, value: near(s.crit[nr].w, [0, 100, 5]) }, { type: 'punkte', nr, less: rnd() < 0.5 }, { type: 'raus', nr: nr % 3, out: rnd() < 0.5 }]);
    const field = draw(['preis', 'menge', 'k0', 'k1', 'k2', 'k3'].filter((f) => limits(s, f)));
    const now = field === 'preis' ? s.price : field === 'menge' ? s.menge : s.items[field[1]].v;
    return draw([
      { type: 'set', field, value: near(now, limits(s, field)) / (field === 'menge' ? 1 : 100) }, { type: 'art', nr, kind: draw(['fix', 'var']) },
      { type: 'schwelle', teiler: draw(['db', 'preis']), runden: draw(['auf', 'ab']) }, { type: 'extra', nr, on: rnd() < 0.5 },
    ]);
  }

  it.each(tasks.filter((t) => t.id !== 'sys-b7').map((t) => [t.id, t]))('%s: agreement if and only if nothing is violated', (_, t) => {
    const rnd = createSeededRandom(11);
    const seen = { gut: 0, schlecht: 0 };
    const bad = [];
    for (let seed = 1; seed <= 25; seed += 1) {
      const { state, vars, solution } = lab.create(t, seed);
      for (let i = 0; i < 60; i += 1) {
        // From the start, from the solved task or from a solution with one step missing, then 0 to 3 steps.
        let s = run(state, [[], solution, solution, solution.filter((_a, k) => k !== i % (solution.length || 1))][i % 4]);
        for (let n = Math.floor(rnd() * 4); n > 0; n -= 1) s = lab.apply(s, step(s, rnd));
        if (s.scene === 'nutz') for (const nr of [utility(s).winners[0], i % 3]) s = lab.apply(s, { type: 'zuschlag', nr });
        else s = lab.apply(s, SEND);
        if (!s.sent) continue; // every offer is out
        const said = outcome(s);
        const list = violated[s.scene](s);
        seen[said.kind] += 1;
        const entries = lab.status(s, t, vars);
        const wrong = (said.kind === 'gut') !== (list.length === 0)
          // Whoever agrees has nothing left to complain about; the goals say the same.
          || (said.kind === 'gut' && entries.some((x) => x.kind === 'bad'))
          || (t.mode !== 'frei' && lab.goals(s, t).every((g) => g.ok) !== (said.kind === 'gut'));
        if (wrong) bad.push(`${seed}/${i} ${said.kind} „${said.text}“ ${list} | ${lab.goals(s, t).filter((g) => !g.ok).map((g) => g.id)}`);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
    expect(Math.min(seen.gut, seen.schlecht)).toBeGreaterThan(20);
  });

  it.each(tasks.filter((t) => t.scene !== 'nutz').map((t) => [t.id, t]))('%s: the same word always stands for the same amount as on the sheet', (_, t) => {
    const rnd = createSeededRandom(23);
    const bad = [];
    let found = 0;
    for (let seed = 1; seed <= 25; seed += 1) {
      const { state, vars, solution } = lab.create(t, seed);
      for (let i = 0; i < 40; i += 1) {
        let s = run(state, i % 2 ? solution : []);
        for (let n = i < 2 ? 0 : 1 + Math.floor(rnd() * 3); n > 0; n -= 1) s = lab.apply(s, step(s, rnd));
        const r = s.scene === 'kalk' ? calculate(s) : breakEven(s);
        const result = s.scene === 'kalk' ? r.gewinn : r.result;
        const terms = [
          [/([−\d.,]+)\u00a0€ Gewinn/g, result], [/([−\d.,]+)\u00a0€ Verlust/g, -result], [/Geplant\S* \S+ ([−\d.,]+)/g, result], [/Selbstkosten sind ([−\d.,]+)\u00a0€/g, r.sk],
          [/Monatsende fehlen ([−\d.,]+)/g, -result], [/Plan geht auf: ([−\d.,]+)/g, result], [/Nur ([−\d.,]+)\u00a0€ im Monat/g, result], [/variablen Kosten von ([−\d.,]+)/g, r.variable], [/für ([−\d.,]+)\u00a0€ liefert/gi, r.list],
        ];
        const answer = outcome(lab.apply(s, SEND)).text;
        const texts = [answer, ...lab.status(s, t, vars).flatMap((x) => (/^(Mit den Werten aus den Unterlagen|In Wirklichkeit \(.*?\)): /.test(x.text) ? [] : [`${x.text} ${x.why}`]))];
        for (const text of texts) for (const [term, value] of terms) for (const [all, shown] of text.matchAll(term)) {
          found += 1;
          if (`${shown}\u00a0€` !== eur(value)) bad.push(`${seed}/${i} „${all}“, sheet ${eur(value)}: ${text}`);
        }
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
    expect(found).toBeGreaterThan(20);
  });

  const switchable = ['b2', 'b5', 'b6', 'b10', 'f1'].map(task);
  const DIRECTIONS = ['vor', 'rueck', 'diff'];

  it('says that something is still wrong only while something is wrong, in every direction', () => {
    let cheaper = 0;
    for (const id of ['b2', 'b5', 'b6', 'b10']) {
      for (const seed of SEEDS) {
        const t = task(id);
        const { state, vars, solution } = lab.create(t, seed);
        for (const dir of DIRECTIONS) {
          for (const extra of [[], [{ type: 'set', field: 'vk', value: state.facts.vk[1] / 100 }], [{ type: 'set', field: 'gewinn', value: (state.facts.gewinn[0] + 400) / 100 }]]) {
            const s = run(state, [...solution, { type: 'richtung', dir }, ...extra, SEND]);
            const [papers] = lab.goals(s, t).filter((g) => g.id === 'unterlagen');
            const status = lab.status(s, t, vars);
            const text = JSON.stringify(status);
            const where = `${id} ${seed} ${dir} ${text}`;
            if (papers?.ok) expect(text.includes('sobald alle Angaben stimmen'), where).toBe(false);
            if (status.some((x) => x.id === 'limit')) expect(status.some((x) => x.id === 'gewinn' && x.kind === 'ok'), where).toBe(false);
            if (text.includes('unter deinem Limit')) cheaper += 1;
          }
        }
      }
    }
    expect(cheaper).toBeGreaterThan(10);
  });
  const turn = (dir) => ({ type: 'richtung', dir });

  it('the reason behind a price that is too high or too low fits the direction: typed in or calculated', () => {
    const seen = new Set();
    for (const t of switchable) {
      for (const seed of SEEDS) {
        const { state, vars, solution } = lab.create(t, seed);
        for (const dir of ['vor', 'rueck', 'diff']) {
          for (const extra of [[], ...[['vk', 1], ['gewinn', 1], ['list', 0], ['list', 1]].map(([field, end]) => [field, limits(run(state, [turn(dir)]), field)?.[end]])
            .filter(([, value]) => value !== undefined).map(([field, value]) => [{ type: 'set', field, value: value / 100 }])]) {
            const s = run(state, [...solution, turn(dir), ...extra]);
            for (const m of lab.status(s, t, vars)) {
              if (m.id === 'teuer') expect(/landet am Ende im Preis/.test(m.why), `${t.id} ${seed} ${dir}`).toBe(dir === 'vor');
              if (m.id === 'limit') expect(/bleibt für den Einkauf/.test(m.why), `${t.id} ${seed} ${dir}`).toBe(dir === 'rueck');
              if (m.id === 'teuer' || m.id === 'limit') seen.add(`${m.id} ${dir}`);
            }
          }
        }
      }
    }
    expect([...seen].sort()).toEqual(['limit diff', 'limit rueck', 'limit vor', 'teuer diff', 'teuer rueck', 'teuer vor']);
  });

  it.each(switchable.map((t) => [t.id, t]))('%s: changing the direction keeps every given value, and back again everything is as before', (_, t) => {
    const rnd = createSeededRandom(31);
    for (let seed = 1; seed <= 40; seed += 1) {
      const { state, vars, solution } = lab.create(t, seed);
      for (let i = 0; i < 12; i += 1) {
        let s = run(state, i % 2 ? solution : []);
        const typed = {};
        for (let n = Math.floor(rnd() * 5); n > 0; n -= 1) {
          const a = step(s, rnd);
          const next = lab.apply(s, a);
          if (next !== s && a.type === 'set') typed[a.field] = Math.round(a.value * 100);
          if (next !== s && a.type === 'lieferant') for (const f of ['list', 'rabatt', 'skonto', 'bezug']) delete typed[f];
          s = next;
        }
        if (i % 3 === 0) s = lab.apply(s, SEND);
        const shown = (x) => ({ dir: x.dir, v: x.v, m: x.m, sent: x.sent, sheet: calculate(x), status: lab.status(x, t, vars), goals: lab.goals(x, t) });
        const others = DIRECTIONS.filter((d) => d !== s.dir);
        for (const way of [[others[0]], [others[1]], others, [...others].reverse()]) {
          const there = run(s, way.map(turn));
          expect(there.v, `${seed}/${i} ${way}`).toMatchObject(typed);
          expect(shown(lab.apply(there, turn(s.dir))), `${seed}/${i} ${s.dir} ${way}`).toEqual(shown(s));
        }
      }
    }
  });

  it.each(switchable.filter((t) => t.mode !== 'frei').map((t) => [t.id, t]))('%s: a right sheet stays right in every direction', (_, t) => {
    const wrong = [];
    for (let seed = 1; seed <= 300; seed += 1) {
      const { state, solution } = lab.create(t, seed);
      const right = run(state, solution);
      for (const way of [['vor'], ['rueck'], ['diff'], ['vor', 'rueck'], ['rueck', 'vor'], ['diff', 'vor'], ['vor', 'diff'], ['rueck', 'diff'], ['diff', 'rueck']]) {
        const s = run(right, [...way.map(turn), SEND]);
        if (!solved(s, t)) wrong.push(`${seed} ${way}: ${outcome(s).text}`);
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
  });

  it.each(['b2', 'b10'].map((id) => [id, task(id)]))('%s: solved as difference calculation without ever entering a profit, still right in the other directions', (_, t) => {
    const wrong = [];
    for (let seed = 1; seed <= 300; seed += 1) {
      const { state, solution } = lab.create(t, seed);
      const rest = solution.filter((a) => a.field !== 'gewinn' && a.type !== 'abgeben');
      const s = run(state, [...rest, turn('diff'), { type: 'set', field: 'vk', value: state.facts.vk[1] / 100 }, SEND]);
      if (!solved(s, t)) wrong.push(`${seed} diff: ${outcome(s).text}`);
      for (const dir of ['vor', 'rueck']) if (!solved(run(s, [turn(dir), SEND]), t)) wrong.push(`${seed} ${dir}: ${outcome(run(s, [turn(dir), SEND])).text}`);
    }
    expect(wrong.slice(0, 5)).toEqual([]);
  });

  it.each(tasks.filter((t) => t.mode !== 'frei' && t.id !== 'sys-b7').map((t) => [t.id, t]))('%s: every single value the papers name counts, in every direction', (_, t) => {
    const missed = [];
    const found = new Set();
    for (const seed of SEEDS) {
      const { state, solution } = lab.create(t, seed);
      const right = run(state, solution);
      expect(solved(right, t)).toBe(true);
      const sheets = t.scene === 'kalk' && !right.fixed && !right.short ? DIRECTIONS.map((d) => run(right, [turn(d), SEND])) : [right];
      for (const s of sheets) {
        const fields = s.scene === 'nutz' ? s.crit.map((c, k) => [`w${k}`, c.want, [0, 100, 1], (value) => ({ type: 'gewicht', nr: k, value }), 1])
          : (s.scene === 'kalk' ? Object.entries(s.facts) : [['preis', s.facts.price], ['menge', s.facts.menge], ...s.items.map((x, k) => [`k${k}`, x.fact])])
            .map(([f, fact]) => [f, fact, limits(s, f), (value) => ({ type: 'set', field: f, value: value / (f === 'menge' ? 1 : 100) }), 100]);
        for (const [f, fact, range, action, unit] of fields) {
          if (!fact || !range) continue; // open, or a result in this direction
          const [min, max] = range;
          const clear = Math.max(unit, Math.round((fact[0] ?? fact[1]) / 10));
          for (const x of [0, min, max, (fact[0] ?? 0) - clear, (fact[1] ?? Infinity) + clear]) {
            if (x < min || x > max || within(x, fact)) continue;
            found.add(`${s.dir ?? ''} ${f}`);
            let now = lab.apply(s, action(x));
            expect(now, `${seed} ${f} ${x}`).not.toBe(s);
            now = lab.apply(now, s.scene === 'nutz' ? { type: 'zuschlag', nr: utility(now).winners[0] } : SEND);
            const goal = lab.goals(now, t).find((g) => ['unterlagen', 'stimmt', 'wunsch'].includes(g.id));
            // The customer's highest price is no value to copy, there the customer refuses.
            if (solved(now, t) || outcome(now).kind === 'gut' || (goal?.ok && fact[0] !== null)) missed.push(`${seed} ${s.dir ?? ''} ${f}=${x}: ${outcome(now).text}`);
          }
        }
      }
    }
    expect(missed.slice(0, 5)).toEqual([]);
    expect(found.size).toBeGreaterThan(0);
    if (['sys-b2', 'sys-b5', 'sys-b6', 'sys-b10'].includes(t.id)) expect([...found]).toEqual(expect.arrayContaining(['vor gewinn', 'rueck gewinn', 'vor list', 'rueck vk', 'diff krabatt', 'rueck hk'].filter((x) => t.id !== 'sys-b5' || x !== 'vor list')));
  });

  it('b10: backwards without a profit is refused with a message about the profit', () => {
    const t = task('b10');
    const { state, vars, solution } = lab.create(t, 5);
    const s = run(state, [solution[0], turn('rueck'), { type: 'set', field: 'vk', value: 3030 }, SEND]);
    expect(outcome(s)).toMatchObject({ wer: 'Chefin', kind: 'schlecht', text: expect.stringContaining('Gewinn: Bei dir steht ein anderer Wert') });
    expect(lab.status(s, t, vars).find((x) => x.id === 'wert-gewinn').why).toContain('mindestens 8\u00a0%');
    expect(lab.goals(s, t).filter((g) => !g.ok).map((g) => g.id)).toEqual(['unterlagen', 'auftrag']);
  });

  it.each(tasks.filter((t) => t.mode === 'reparieren').map((t) => [t.id, t]))('%s: never solved while one of the faults is untouched', (_, t) => {
    const rnd = createSeededRandom(61);
    const bad = [];
    let near = 0;
    for (let seed = 1; seed <= 40; seed += 1) {
      const { state, solution } = lab.create(t, seed);
      const repairs = solution.filter((a) => a.type !== 'abgeben' && a.type !== 'zuschlag');
      const part = (s, a) => JSON.stringify({ set: () => (a.field === 'preis' ? s.price : s.v?.[a.field] ?? s.items?.[a.field[1]].v), weg: () => s.m[a.row], art: () => s.items[a.nr].kind, schwelle: () => [s.teiler, s.runden], gewicht: () => s.crit[a.nr].w, punkte: () => s.crit[a.nr].less, raus: () => s.offers[a.nr].out }[a.type]());
      for (let i = 0; i < 60; i += 1) {
        const left = repairs[i % repairs.length];
        const before = part(state, left);
        let s = run(state, repairs.filter((a) => a !== left));
        for (let n = Math.floor(rnd() * 5); n > 0; n -= 1) {
          const next = lab.apply(s, step(s, rnd));
          if (part(next, left) === before) s = next;
        }
        for (const a of s.scene === 'nutz' ? s.offers.map((_o, nr) => ({ type: 'zuschlag', nr })) : [SEND]) {
          near += 1;
          const end = lab.apply(s, a);
          if (lab.goals(end, t).some((g) => g.id === 'stimmt' && g.ok) || outcome(end).kind === 'gut') bad.push(`${seed}/${i} ${outcome(end).text}`);
        }
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
    expect(near).toBeGreaterThan(2000);
  });

  it('a limit three cents below the agreed purchase price is not rounding, a higher limit is fine', () => {
    const { state, solution } = lab.create(task('b2'), 16);
    const s = run(state, [...solution.slice(0, -1), turn('rueck')]);
    const at = (cents) /* agreed price above the limit */ => ({ ...s, facts: { ...s.facts, list: [calculate(s).list + cents, calculate(s).list + cents] } });
    expect([-3, -2, 0, 2, 3].map((c) => lab.status(at(c), task('b2')).some((x) => x.id === 'wert-list'))).toEqual([false, false, false, false, true]);
  });

  it.each(tasks.filter((t) => lab.create(t, 1).state.docs.length === 0).map((t) => [t.id, t]))('%s: without papers nothing refers to papers', (_, t) => {
    const rnd = createSeededRandom(41);
    for (let seed = 1; seed <= 25; seed += 1) {
      const { state, vars } = lab.create(t, seed);
      let s = state;
      for (let i = 0; i < 30; i += 1) {
        s = lab.apply(s, i % 5 === 4 ? (s.scene === 'nutz' ? { type: 'zuschlag', nr: i % 3 } : SEND) : t.id === 'sys-b1' ? { type: 'set', field: 'gewinn', value: Math.floor(rnd() * 50) } : step(s, rnd));
        const text = JSON.stringify([outcome(s), lab.status(s, t, vars), lab.goals(s, t)]);
        expect(text).not.toMatch(/Unterlagen|Protokoll|protokoll|laut Vertrag/);
      }
    }
  });

  it('f1: with a fixed price the customer discount can eat up the profit', () => {
    for (const seed of SEEDS) {
      const { state } = lab.create(task('f1'), seed);
      expect(calculate(run(state, [turn('diff'), { type: 'set', field: 'krabatt', value: 50 }])).gewinn).toBeLessThan(0);
    }
  });

  // What would give the searched fault away, in the words a message could use.
  const CAUSE = {
    r1: /Bezugskosten|Fracht/, r2: /Kundenskonto/, r3: /Lieferskonto|Zieleinkaufspreis/, r4: /Kundenrabatt/, r5: /[Bb]rutto|Umsatzsteuer|Listeneinkaufspreis/, r6: /auf Hundert|Barverkaufspreis/, r7: /Gewinn wird|Gewinn: /,
    r9: /Gewichte|100\u00a0%/, r10: /Preis: Der|größte|kleinste/, r11: /Muss-Kriterium/, r12: /gerundet/, r13: /Hotline/, r14: /Leasing|im Jahr/, r15: /geteilt|teilen/,
  };
  it.each(tasks.filter((t) => t.mode === 'reparieren').map((t) => [t.id, t]))('%s: while the fault is still there, no message gives it away', (_, t) => {
    const rnd = createSeededRandom(53);
    const bad = [];
    let checked = 0;
    for (let seed = 1; seed <= 25; seed += 1) {
      const start = lab.create(t, seed);
      // The solution without its hand-in; r8 has two repairs, each alone leaves the other fault.
      const repairs = start.solution.filter((a) => a.type !== 'abgeben' && a.type !== 'zuschlag');
      const key = (a) => (a.type === 'set' ? a.field : a.type === 'schwelle' ? 'schwelle' : `${a.type}${a.row ?? a.nr}`);
      for (let i = 0; i < 40; i += 1) {
        const left = repairs[i % repairs.length];
        let s = run(start.state, repairs.filter((a) => a !== left && i % 3 === 0));
        for (let n = Math.floor(rnd() * 5); n > 0; n -= 1) {
          const a = step(s, rnd);
          if (key(a) !== key(left)) s = lab.apply(s, a);
        }
        s = s.scene === 'nutz' ? lab.apply(s, { type: 'zuschlag', nr: i % 3 }) : i % 2 ? lab.apply(s, SEND) : s;
        const given = { kalk: { set: `wert-${left.field}`, weg: `weg-${left.row}` } }[s.scene]?.[left.type];
        const texts = [outcome(s).text, ...lab.goals(s, t).map((g) => g.text), ...visibleStatus(lab, t, { start: start.state, state: s, vars: start.vars }, false).filter((x) => { if (x.id === given) bad.push(`${seed}/${i} ${x.id}`); return !/^(wert|weg|kosten|art|gewicht|richtung|muss)-|^(summe|preis|menge|teiler|runden)$/.test(x.id) || start.state.given.includes(x.id); }).flatMap((x) => [x.text, x.why ?? ''])];
        checked += 1;
        const cause = CAUSE[t.id.slice(4)];
        if (cause) for (const text of texts) if (cause.test(text)) bad.push(`${seed}/${i} ${text}`);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
    expect(checked).toBe(1000);
  });

  it('b7: a what-if calculation has no order to give', () => {
    const { state, solution } = lab.create(task('b7'), 5);
    expect(lab.apply(state, { type: 'zuschlag', nr: 0 })).toBe(state);
    expect(solved(run(state, solution), task('b7'))).toBe(true);
  });

  it.each(tasks.filter((t) => t.mode === 'reparieren' && t.scene !== 'nutz').map((t) => [t.id, t]))('%s: handing in the faulty sheet is refused without naming the fault', (_, t) => {
    for (const seed of SEEDS) {
      const { state } = lab.create(t, seed);
      expect(state.given.length).toBeGreaterThan(0);
      const said = outcome(run(state, [SEND]));
      expect(said.kind).toBe('schlecht');
      expect(said.text).toMatch(/noch einmal nach|^Zu teuer!|^Ihr könnt nicht liefern/);
    }
  });

  it('two cents below the wanted profit are rounding, three are too little', () => {
    const { state } = lab.create(task('b6'), 5);
    const at = (vk) => ({
      ...state, sent: true, v: { ...state.v, list: 100000, rabatt: 0, skonto: 0, bezug: 0, hk: 0, kskonto: 0, krabatt: 0, vk },
      facts: { gewinn: [1000, null], vk: [null, 200000] },
    });
    expect(kalkReality(at(110000))).toMatchObject({ profit: 10000, goal: 10000, ok: true });
    expect(kalkReality(at(109998)).ok).toBe(true);
    expect(outcome(at(109998)).kind).toBe('gut');
    expect(kalkReality(at(109997)).ok).toBe(false);
    expect(outcome(at(109997))).toMatchObject({ kind: 'schlecht', wer: 'Chefin' });
  });

  it('b10: a supplier who is too slow is refused and named', () => {
    const t = task('b10');
    const { state, solution } = lab.create(t, 5);
    const nr = state.suppliers.findIndex((x) => x.tage > state.tage);
    const s = run(state, [...solution, { type: 'lieferant', nr }, SEND]);
    expect(outcome(s)).toMatchObject({ kind: 'schlecht', text: expect.stringContaining('zu lange') });
    expect(lab.status(s, t).find((x) => x.id === 'frist').text).toContain(state.suppliers[nr].name);
  });

  it('r6: the market price is fixed, b5: less is allowed', () => {
    expect(task('b5').brief).toContain('etwas weniger');
    expect(task('r6').brief).toContain('das steht fest');
    for (const seed of SEEDS) {
      for (const [id, ok] of [['r6', false], ['b5', true]]) {
        const { state, solution } = lab.create(task(id), seed);
        const s = run(state, solution);
        expect(solved(s, task(id))).toBe(true);
        const less = run(s, [{ type: 'set', field: 'vk', value: s.v.vk / 100 - 1 }, SEND]);
        expect(solved(less, task(id)), `${id} ${seed}`).toBe(ok);
        expect(lab.status(less, task(id)).some((x) => x.id === 'wert-vk')).toBe(!ok);
      }
    }
  });

  it('a contribution margin of exactly zero is no loss per contract', () => {
    for (const id of ['b4', 'f4']) {
      const { state } = lab.create(task(id), 5);
      const variable = breakEven(state).variable / 100;
      const text = (value) => lab.status(run(state, [{ type: 'set', field: 'preis', value }]), task(id)).find((x) => x.id === 'db')?.text;
      expect(text(variable)).toBe('Von jedem Vertrag bleibt nichts für die Fixkosten übrig.');
      expect(text(variable - 1)).toBe('Jeder verkaufte Vertrag kostet dich 1,00\u00a0€ extra.');
      expect(text(variable + 1)).toBeUndefined();
    }
    expect(eur(-0)).toBe('0,00\u00a0€');
  });

  it.each(tasks.map((t) => [t.id, t]))('%s: after the first step there is always a message', (_, t) => {
    const rnd = createSeededRandom(71);
    for (let seed = 1; seed <= 40; seed += 1) {
      const { state, vars, solution } = lab.create(t, seed);
      const check = (s, where) => {
        const list = lab.status(s, t, vars);
        expect(list.length, `${seed} ${where}`).toBeGreaterThan(0);
        // Repairs: only green if handing it in would be accepted.
        if (t.mode === 'reparieren' && list.every((x) => x.kind === 'ok')) expect(solved(lab.apply(s, s.scene === 'nutz' ? { type: 'zuschlag', nr: utility(s).winners[0] } : SEND), t), `${seed} ${where} only green`).toBe(true);
        // "Everything fits, hand it in" only if that is accepted.
        if (list.some((x) => x.id === 'probe' && x.kind === 'ok') && !s.sent) expect(solved(lab.apply(s, SEND), t), `${seed} ${where}`).toBe(true);
      };
      solution.forEach((_a, k) => check(run(state, solution.slice(0, k + 1)), `solution ${k}`));
      for (const start of [state, run(state, solution)]) {
        let s = start;
        for (let i = 0; i < 25; i += 1) { s = lab.apply(s, step(s, rnd)); check(s, `random ${i}`); }
      }
    }
  });

  const BUILD = tasks.filter((t) => t.mode === 'bauen').map((t) => [t.id, t]);
  const EUROS = /[\d.]+,\d\d\u00a0€/g;

  it.each(BUILD)('%s: before the last hint nothing names a result the learner has to find', (_, t) => {
    const rnd = createSeededRandom(83);
    const bad = new Set();
    for (let seed = 1; seed <= 40; seed += 1) {
      const { state, vars, solution } = lab.create(t, seed);
      const papers = [fillText(t.brief, vars), state.wish, JSON.stringify(state.docs), ...(state.suppliers ?? []).flatMap((x) => [eur(x.list), eur(x.bezug)]), ...(state.extras ?? []).map((x) => eur(x.price))].join('\n').match(EUROS) ?? [];
      const check = (s) => {
        // Known: the task, the papers and what the own sheet shows. The result of a plan also with the agreed costs, that is no answer.
        const own = s.scene === 'kalk' ? Object.values({ ...calculate(s), over: calculate(s).lvp - (s.facts.vk[1] ?? 0) })
          : s.scene === 'be' ? [breakEven(s), realPlan(s)].flatMap((p) => [p.variable, p.db, p.result, p.fix, ...(s.extras ?? []).map((x) => x.n * (p.variable - x.price)), p.revenue + (s.extras ?? []).reduce((sum, x) => sum + (x.on ? x.n * x.price : 0), 0)]).concat(s.price)
            : s.offers.flatMap((o) => o.raw.map((x) => x));
        const known = new Set([...papers, ...own.map((x) => eur(Math.abs(x))), eur(Math.abs(account(s)))]);
        const said = [outcome(s).text, ...lab.goals(s, t).map((g) => g.text), ...lab.status(s, t, vars).flatMap((x) => [x.text, x.why ?? ''])];
        for (const text of said) for (const x of text.match(EUROS) ?? []) if (!known.has(x)) bad.add(`${x} in „${text}“`);
        // Choices: only what the learner has in hand may be named.
        const names = t.id === 'sys-b10' ? [vars.lieferant].filter((x) => x !== s.suppliers[s.supplier].name)
          : t.id === 'sys-b3' ? [vars.sieger].filter((x) => !utility(s).winners.some((i) => s.offers[i].name === x) && s.offers[s.order]?.name !== x)
            : t.id === 'sys-b9' ? s.extras.filter((x) => !x.on).map((x) => x.name) : [];
        for (const x of names) for (const text of said) if (text.includes(x)) bad.add(`${x} in „${text}“`);
      };
      for (const start of [state, run(state, solution)]) {
        let s = start;
        check(s);
        for (let i = 0; i < 25; i += 1) {
          s = lab.apply(s, step(s, rnd));
          check(s);
          check(lab.apply(s, s.scene === 'nutz' ? { type: 'zuschlag', nr: i % 3 } : SEND));
        }
      }
    }
    expect([...bad].slice(0, 6).join('\n')).toBe('');
  });

  it.each(tasks.filter((t) => t.debrief).map((t) => [t.id, t]))('%s: the debrief is true for every way the task was solved', (_, t) => {
    const rnd = createSeededRandom(97);
    const bad = new Set();
    let others = 0;
    for (let seed = 1; seed <= 30; seed += 1) {
      const { state, vars, solution } = lab.create(t, seed);
      // Amounts and percentages of one certain solution need a sentence that says so.
      const amounts = Object.values(t.debrief).join(' ').split(/(?<=[.!?:]) (?=[A-ZÄÖÜ{])/).filter((x) => !/zum Beispiel|Jeder Preis zwischen/.test(x))
        .flatMap((x) => (x.match(/\{\w+\}/g) ?? []).flatMap((y) => fillText(y, vars).match(/[\d.]+(,\d+)?\u00a0[€%]/g) ?? []));
      const sheetOf = (s) => (s.scene === 'kalk' ? Object.values(calculate(s)) : s.scene === 'be' ? [...Object.values(breakEven(s)), s.price] : []).map((x) => eur(Math.abs(x ?? 0)));
      const percents = (s) => (s.scene === 'kalk' ? Object.values(s.v).flatMap((x) => [pct(x), pct(10000 - x), pct(10000 + x)]) : []);
      const good = run(state, solution);
      // Results the debrief may add, calculated here from the start.
      const extra = {
        b6: () => sheetOf(run(state, solution.slice(0, 2))), b9: () => [eur(divRound(state.menge * breakEven(state).variable + breakEven(state).fix, state.menge))],
        r8: () => [eur(calculate(good).lvp - calculate(state).lvp)], r14: () => [eur(state.items[3].v / 12)],
      }[t.id.slice(4)]?.() ?? [];
      const first = [fillText(t.brief, vars), JSON.stringify(state.docs), ...sheetOf(state), ...percents(state), ...extra];
      const claims = {
        b1: (s) => calculate(s).lvp >= calculate(good).bvp,
        b3: (s) => s.offers[s.order].name !== vars.vorher,
        b4: () => breakEven(state).result < 0,
        b5: (s) => calculate(s).lvp <= s.facts.vk[1],
        b6: (s) => s.v.rabatt > state.v.rabatt && calculate(s).lvp <= s.facts.vk[1],
        b7: (s) => {
          const diff = (name) => { const k = s.crit.findIndex((c) => c.name === name); const at = (o) => utility(s).points[k][s.offers.findIndex((x) => x.name === o)]; return at(vars.anderer) - at(vars.sieger); };
          return diff(vars.hoch) > diff(vars.runter);
        },
        b8: () => breakEven(state).result < 0,
        b9: (s) => s.extras.every((x) => x.name !== vars.falle || !x.on),
        b10: (s) => s.suppliers[s.supplier].name === vars.lieferant,
      }[t.id.slice(4)] ?? (() => true);
      for (let i = 0; i < 60; i += 1) {
        let s = good;
        const start = JSON.stringify(sheetOf(s));
        for (let n = 1 + Math.floor(rnd() * 4); n > 0; n -= 1) {
          const next = lab.apply(s, step(s, rnd));
          const sent = s.scene !== 'nutz' ? lab.apply(next, SEND) : next.flip ? next : lab.apply(next, { type: 'zuschlag', nr: utility(next).winners[0] });
          if (solved(sent, t)) s = sent;
        }
        if (JSON.stringify(sheetOf(s)) !== start) others += 1;
        const known = ` ${[...first, ...sheetOf(s), ...percents(s)].join(' ')}`;
        for (const x of amounts) if (!new RegExp(`[^\\d.,]${x.replaceAll('.', '\\.')}`).test(known)) bad.add(`${seed}: ${x}`);
        if (!claims(s)) bad.add(`${seed}: claim`);
      }
    }
    expect([...bad].slice(0, 6).join('\n')).toBe('');
    if (['sys-b1', 'sys-b2', 'sys-b4', 'sys-b5', 'sys-b6', 'sys-b8', 'sys-b10'].includes(t.id)) expect(others).toBeGreaterThan(20);
  });

  it('r1, r5, r8: a changed but still wrong value is not all green', () => {
    for (const [id, field, value] of [['r1', 'bezug', 95], ['r8', 'bezug', 95], ['r5', 'list', 0]]) {
      const t = task(id);
      for (let seed = 1; seed <= 20; seed += 1) {
        const { state, vars, solution } = lab.create(t, seed);
        const right = solution.find((a) => a.field === field)?.value;
        if (right === undefined) continue; // r8 has two faults out of five
        const s = run(state, [...solution.slice(0, -1), { type: 'set', field, value: value || right + 10 }]);
        const list = lab.status(s, t, vars);
        expect(list.some((x) => x.kind !== 'ok'), `${id} ${seed}`).toBe(true);
        expect(list.map((x) => x.text).join(' '), `${id} ${seed}`).not.toMatch(/Bezugskosten|Listeneinkaufspreis/);
      }
    }
  });

  it('r12 to r15: the corrected plan says what to do next', () => {
    for (const id of ['r12', 'r13', 'r14', 'r15']) {
      const t = task(id);
      const { state, vars, solution } = lab.create(t, 9);
      const texts = (s) => lab.status(s, t, vars).map((x) => x.text).join(' ');
      expect(texts(state)).not.toContain('Leg ihn');
      expect(texts(run(state, solution.slice(0, -1)))).toBe('Der Plan passt jetzt zum Probemonat. Leg ihn der Chefin vor.');
      // The speech bubble must not contradict it.
      expect(outcome(run(state, solution.slice(0, -1))).text).not.toContain('passt nicht');
      expect(texts(run(state, solution))).toMatch(/Der Plan passt jetzt zum Probemonat\.$/);
    }
  });

  it('the trial month stays as it was, whatever the plan says', () => {
    for (const id of ['r12', 'r13', 'r14', 'r15']) {
      const t = task(id);
      const { state, vars } = lab.create(t, 5);
      const month = (actions) => lab.status(run(state, actions), t, vars).find((x) => x.id === 'plan')?.text.match(/Im Probemonat gab es (.*?), und .*?(es fehlten|das Geld hat) (?:trotzdem )?(.*)$/)?.slice(1);
      const before = month([]);
      expect(before).toHaveLength(3);
      for (const a of [{ type: 'schwelle', teiler: 'preis', runden: 'ab' }, { type: 'set', field: 'k2', value: 0 }, { type: 'set', field: 'preis', value: 0 }]) expect(month([a]), `${id} ${JSON.stringify(a)}`).toEqual(before);
    }
  });
});

describe('texts match the numbers', () => {
  const many = Array.from({ length: 300 }, (_, seed) => seed);

  it('singular and plural', () => {
    expect([contracts(1), contracts(1, 'Verträgen'), contracts(0), contracts(2, 'Verträgen')]).toEqual(['1 Vertrag', '1 Vertrag', '0 Verträge', '2 Verträgen']);
    expect([days(1), days(1, 'Tagen'), days(3)]).toEqual(['1 Tag', '1 Tag', '3 Tage']);
  });

  // One test per task, so each stays far below the time limit even on a busy machine.
  it.each(tasks.map((t) => [t.id, t]))('singular and plural in every variant of %s', (_, t) => {
    const plural = /(?<![\d.,])1[\u00a0 ](Verträge|Tage|Kunden|Punkte|Prozentpunkte)/;
    for (const seed of many) {
      const { state, vars, solution } = lab.create(t, seed);
      const states = [state, run(state, solution)];
      if (seed === 0 && state.scene === 'be') states.push(run(state, [{ type: 'set', field: 'menge', value: 1 }]), run(state, [{ type: 'set', field: 'k1', value: 10 }]));
      const text = [t.brief, ...(t.hints ?? []), ...Object.values(t.debrief ?? {})].map((x) => fillText(x, vars))
        .concat(JSON.stringify(state.docs), states.flatMap((s) => [outcome(s).text, ...lab.status(s, t, vars).map((x) => `${x.text} ${x.why}`), ...lab.goals(s, t).map((g) => g.text)]));
      expect(text.join('\n'), String(seed)).not.toMatch(plural);
    }
  });

  it('exactly at the break-even point there is neither profit nor loss', () => {
    const t = task('b4');
    const s = run(lab.create(t, 1).state, [{ type: 'set', field: 'preis', value: 95 }]);
    const text = (state) => lab.status(state, t, {}).find((x) => x.id === 'ergebnis').text;
    expect(realPlan(s).result).toBe(0);
    expect(text(s)).toMatch(/weder Gewinn noch Verlust\. Das ist genau die Gewinnschwelle\. Deine Chefin will mindestens [\d.,]+\s€\.$/);
    // Zero only because of an extra order: not the break-even point of the package.
    const { variable, menge } = realPlan(s); // no demand curve in b4
    const mixed = { ...s, price: s.price + 100, extras: [{ name: 'X', n: menge, price: variable - 100, on: true }], };
    expect(realPlan(mixed).result).toBe(0);
    expect(text(mixed)).toMatch(/weder Gewinn noch Verlust\. Deine Chefin will mindestens [\d.,]+\s€\.$/);
  });

  it('f3: the plan with a losing extra order is only approved with a reservation', () => {
    const said = (actions) => outcome(run(lab.create(task('f3'), 26).state, [...actions, SEND]));
    expect(said([]).text).toMatch(/im Monat\.$/);
    expect(said([{ type: 'extra', nr: 1, on: true }])).toMatchObject({ kind: 'gut', text: expect.stringMatching(/, aber ein Zusatzauftrag kostet uns Geld\.$/) });
  });

  it('f4: a price that leaves nothing per contract is only approved with a reservation', () => {
    const { state } = lab.create(task('f4'), 5);
    const items = state.items.map((x) => (x.kind === 'fix' ? { ...x, v: 0 } : x));
    const s = { ...state, items, price: realPlan(state).variable };
    expect(realPlan(s).db).toBe(0);
    expect(outcome(run(s, [SEND])).text).toMatch(/, aber an den Verträgen verdienen wir nichts\.$/);
  });

  it('b5: the debrief names the basis of the supplier discounts as well', () => {
    expect(task('b5').debrief.why).toMatch(/Lieferskonto und Lieferrabatt rechnest du im Hundert/);
  });

  it('r12: the quotient is rounded, not cut off', () => {
    expect(quotient(121000, 1400)).toBe('86,43'); // 86,4286
    expect(quotient(100500, 100000)).toBe('1,01'); // 1,005
    expect(lab.create(task('r12'), 1).vars.genau).toBe('86,43');
    for (const seed of many) expect(lab.create(task('r12'), seed).vars.genau).not.toMatch(/,00$/);
  });

  it('b3: the agreed weights always change the winner', () => {
    for (const seed of many) {
      const { state, solution } = lab.create(task('b3'), seed);
      const before = utility(state).winners;
      for (let up = 0; up < 4; up += 1) {
        const w = [20, 40, 10, 10].map((x, k) => ({ type: 'gewicht', nr: k, value: x + (k === up ? 20 : 0) }));
        expect(utility(run(state, w)).winners.some((i) => before.includes(i)), `${seed} ${up}`).toBe(false);
      }
      expect(before).not.toContain(run(state, solution).order);
    }
  });

  it('r10: nobody names the criterion with the wrong points', () => {
    for (const seed of many) {
      const { state, vars } = lab.create(task('r10'), seed);
      const wrong = utility(state).winners[0];
      const text = [...lab.status(state, task('r10'), vars).map((x) => x.text), outcome(run(state, [{ type: 'zuschlag', nr: wrong }])).text].join(' ');
      expect(text, String(seed)).not.toContain('Preis');
    }
  });
});

it('the searched fault is only named after the solution', () => {
  for (const t of tasks.filter((x) => x.mode === 'reparieren')) {
    const m = lab.create(t, 3);
    const ids = (revealed) => visibleStatus(lab, t, { ...m, start: m.state }, revealed).map((x) => x.id);
    for (const id of m.state.given) {
      expect(ids(false), t.id).not.toContain(id);
      expect(ids(true), t.id).toContain(id);
    }
  }
});
