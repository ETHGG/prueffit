// Storage and backup lab: every rule with its limits, expected values worked out by hand.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  lab, blocksOf, raidPreview, raidFigures, remainingSafe, rebuildHours, usableSpare, planInfo, chainOf, bestStand, fileIn, OLD_VERSION, timeText, lossText,
} from '../js/labs/speicher.js';
import { generateTask } from '../js/generator.js';
import { fillText, isSolved, visibleStatus } from '../js/labs/engine.js';
import { createSeededRandom } from '../js/questions.js';
import { mount } from '../js/ui/labs/speicherView.js';

const content = JSON.parse(readFileSync(new URL('../data/labs/speicher.json', import.meta.url), 'utf8'));
const task = (id) => content.tasks.find((t) => t.id === id);
const run = (state, ...actions) => actions.flat().reduce((s, a) => lab.apply(s, a), state);
const ids = (state) => lab.status(state).map((s) => s.id);
const entry = (state, id) => lab.status(state).find((s) => s.id === id);
const solved = (state, id) => isSolved(lab.goals(state, task(id)));
const goal = (state, id, g) => lab.goals(state, task(id)).find((x) => x.id === g).ok;

// ---- RAID helpers: free scene has p1–p4 with 4 TB, p5/p6 with 8 TB, p7/p8 with 2 TB and 6 bays
const freeRaid = () => lab.create(task('sp-frei-raid'), 1).state;
const insert = (disk, bay) => ({ type: 'insert', disk, bay });
const pull = (bay) => ({ type: 'pull', bay });
const tick = { type: 'tick' };
const ticks = (n) => Array(n).fill(tick);
const build = (level, disks) => run(freeRaid(), disks.map((d, i) => insert(d, i)), { type: 'level', level }, { type: 'create' });
const FOUR = ['p1', 'p2', 'p3', 'p4'];

describe('RAID: capacity and minimum number of disks', () => {
  it.each([
    [0, FOUR, 16, 0], [1, ['p1', 'p2'], 4, 1], [1, ['p1', 'p2', 'p3'], 4, 2], [5, ['p1', 'p2', 'p3'], 8, 1], [5, FOUR, 12, 1],
    [6, FOUR, 8, 2], [10, FOUR, 8, 1], [10, [...FOUR, 'p5', 'p6'], 12, 1], [6, [...FOUR, 'p5', 'p6'], 16, 2],
  ])('RAID %i with %j: %i TB, %i failures', (level, disks, net, safe) => {
    const f = raidFigures(build(level, disks));
    expect([f.net, f.safe]).toEqual([net, safe]);
    expect(f.net + f.extra + f.unused).toBe(f.raw);
  });

  it('the smallest disk counts: RAID 5 of 4 + 4 + 4 + 2 TB = 6 TB, 6 TB unused (note-raid)', () => {
    const f = raidFigures(build(5, ['p1', 'p2', 'p3', 'p7']));
    expect([f.net, f.extra, f.unused]).toEqual([6, 2, 6]);
  });

  it.each([[0, ['p1']], [1, ['p1']], [5, ['p1', 'p2']], [6, ['p1', 'p2', 'p3']], [10, ['p1', 'p2']], [10, [...FOUR, 'p5']]])('RAID %i with %j is refused with a reason', (level, disks) => {
    const st = run(freeRaid(), disks.map((d, i) => insert(d, i)), { type: 'level', level });
    expect(raidPreview(st).error).toMatch(/Platten/);
    expect(lab.apply(st, { type: 'create' })).toBe(st);
  });

  it('a hot spare does not count: 5 disks of 4 TB, one as spare = 12 TB', () => {
    const st = run(freeRaid(), [...FOUR, 'p5'].map((d, i) => insert(d, i)), { type: 'spare', bay: 4, on: true }, { type: 'level', level: 5 }, { type: 'create' });
    expect(raidFigures(st).net).toBe(12);
    expect(usableSpare(st)).toBe(true);
  });

  it('agrees with the calculation training (js/generator.js)', () => {
    let seen = 0;
    for (let seed = 1; seed <= 300; seed += 1) {
      const q = generateTask('raid', seed);
      const m = /^Ein RAID (\d+) besteht aus (\d+) Festplatten mit je (\d+) TB/.exec(q.question);
      if (!m) continue;
      seen += 1;
      const [, level, n, k] = m.map(Number);
      const disks = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, size: k, health: 'ok' }));
      expect(raidPreview({ ...freeRaid(), level, disks, bays: disks.map((d) => d.id) }).net, q.question).toBe(q.answer.value);
    }
    expect(seen).toBeGreaterThan(30);
  });

  it('rebuild time: 8 TB at 100 MB/s = 22.2 h', () => {
    expect(rebuildHours(8)).toBeCloseTo(22.222, 3);
  });

  it('block layout: parity moves in RAID 5, two parities in RAID 6, equal mirror halves in RAID 10', () => {
    expect([0, 1, 2, 3].map((i) => blocksOf(5, 4, i))).toEqual([['A1', 'B1', 'C1', 'Dp'], ['A2', 'B2', 'Cp', 'D1'], ['A3', 'Bp', 'C2', 'D2'], ['Ap', 'B3', 'C3', 'D3']]);
    expect([0, 1, 2, 3].map((i) => blocksOf(6, 4, i)[0])).toEqual(['A1', 'A2', 'Ap', 'Aq']);
    for (const n of [4, 5, 6]) {
      for (let r = 0; r < 4; r += 1) {
        const row = Array.from({ length: n }, (_, i) => blocksOf(6, n, i)[r].slice(1)).sort();
        expect(row).toEqual([...Array.from({ length: n - 2 }, (_, i) => String(i + 1)), 'p', 'q']);
      }
    }
    expect(blocksOf(10, 4, 0)).toEqual(blocksOf(10, 4, 1));
    expect(blocksOf(10, 4, 1)).not.toEqual(blocksOf(10, 4, 2));
  });
});

describe('RAID: failures', () => {
  const survives = (level, disks, bays) => !run(build(level, disks), bays.map(pull)).array.lost;
  it.each([
    [0, ['p1', 'p2'], [0], false], [1, ['p1', 'p2'], [0], true], [1, ['p1', 'p2'], [0, 1], false], [1, ['p1', 'p2', 'p3'], [0, 1], true],
    [5, FOUR, [2], true], [5, FOUR, [2, 0], false], [6, FOUR, [3, 0], true], [6, FOUR, [3, 0, 1], false],
    [10, FOUR, [0], true], [10, FOUR, [0, 2], true], [10, FOUR, [1, 2], true], [10, FOUR, [0, 1], false], [10, FOUR, [3, 2], false],
    [10, [...FOUR, 'p5', 'p6'], [0, 3, 4], true], [10, [...FOUR, 'p5', 'p6'], [0, 3, 2], false],
  ])('RAID %i of %j, bays %j pulled: survives = %s', (level, disks, bays, expected) => {
    expect(survives(level, disks, bays)).toBe(expected);
  });

  it('a lost array means lost data, inserting the disks again does not help', () => {
    const st = run(build(5, FOUR), pull(0), pull(1));
    expect([st.data, ids(st)]).toEqual(['lost', ['lost']]);
    const again = run(st, insert('p1', 0), insert('p2', 1), tick);
    expect(again.data).toBe('lost');
    expect(again.array.lost).toBe(true);
  });

  it('a new array after the loss is empty until the backup is restored', () => {
    const before = run(build(5, FOUR), { type: 'backup' }, pull(0), pull(1), insert('p1', 0), insert('p2', 1), { type: 'destroy' }, { type: 'create' });
    expect(before.data).toBe('empty');
    expect(run(before, { type: 'restore' }).data).toBe('ok');
  });

  it('rebuild: four steps, until then the disk counts as missing', () => {
    let st = run(build(5, FOUR), pull(1), insert('p5', 1));
    expect(remainingSafe(st)).toBe(0);
    expect(entry(st, 'rebuild').text).toContain('0 %');
    st = run(st, ticks(3));
    expect(entry(st, 'rebuild').text).toContain('75 %');
    expect(run(st, pull(3)).array.lost, 'second failure during the rebuild').toBe(true);
    st = run(st, tick);
    expect(remainingSafe(st)).toBe(1);
    expect(lab.apply(st, tick), 'nothing left to rebuild').toBe(st);
    expect(run(st, pull(3)).array.lost).toBe(false);
  });

  it('RAID 6 survives a second failure during the rebuild, but not a third', () => {
    const st = run(build(6, FOUR), pull(0), insert('p5', 0), tick, pull(1));
    expect(st.array.lost).toBe(false);
    expect(run(st, pull(2)).array.lost).toBe(true);
  });

  it('RAID 10: with one disk missing or rebuilding, no further arbitrary disk may fail', () => {
    const full = build(10, FOUR);
    expect(remainingSafe(full)).toBe(1);
    const missing = run(full, pull(0));
    expect(remainingSafe(missing)).toBe(0);
    const building = run(missing, insert('p5', 0), ticks(3));
    expect(remainingSafe(building)).toBe(0);
    expect(remainingSafe(run(building, tick))).toBe(1);
  });

  it('a pulled disk has to be rebuilt even if the same one comes back', () => {
    const st = run(build(1, ['p1', 'p2']), pull(0), insert('p1', 0));
    expect(st.array.members[0]).toEqual({ disk: 'p1', rows: 0 });
    expect(run(st, pull(1)).array.lost).toBe(true);
  });

  it('a replacement that is too small is not used, a larger one is', () => {
    const small = run(build(5, FOUR), pull(0), insert('p7', 0));
    expect(ids(small)).toContain('no-rebuild');
    expect(entry(small, 'no-rebuild').why).toContain('4 TB');
    expect(lab.apply(small, tick)).toBe(small);
    const large = run(build(5, FOUR), pull(0), insert('p5', 0), ticks(4));
    expect(raidFigures(large).net).toBe(12);
    expect(raidFigures(large).unused).toBe(4);
  });

  it('a hot spare steps in by itself, a small one does not', () => {
    const base = run(build(5, FOUR), insert('p5', 4), { type: 'spare', bay: 4, on: true });
    const st = run(base, { type: 'fail', bay: 2 });
    expect(st.array.members[2]).toEqual({ disk: 'p5', rows: 0 });
    expect(st.spares).toEqual([]);
    const small = run(build(5, FOUR), insert('p7', 4), { type: 'spare', bay: 4, on: true });
    expect(ids(small)).toContain('no-rebuild');
    expect(run(small, { type: 'fail', bay: 2 }).array.members[2].disk).toBe(null);
  });

  it('a broken hot spare is named, before and after another disk fails', () => {
    const st = run(build(5, FOUR), insert('p5', 4), { type: 'spare', bay: 4, on: true }, { type: 'fail', bay: 4 });
    expect(entry(st, 'no-rebuild').text).toBe('Die Reserveplatte in Schacht 5 ist defekt.');
    const worse = run(st, { type: 'fail', bay: 0 });
    expect(worse.array.members[0].disk).toBe(null);
    expect(entry(worse, 'no-rebuild').why).toBe('Die Reserveplatte in Schacht 5 ist selbst defekt.');
    expect(ids(run(st, pull(4)))).not.toContain('no-rebuild');
  });

  it('an extra disk that is no hot spare is not touched until it is made one', () => {
    const st = run(build(5, FOUR), insert('p5', 4), pull(0));
    expect(entry(st, 'no-rebuild').why).toContain('Hot-Spare');
    expect(run(st, { type: 'spare', bay: 4, on: true }).array.members[0].disk).toBe('p5');
  });

  it('a broken disk is never used again', () => {
    const st = run(build(5, FOUR), { type: 'fail', bay: 0 }, pull(0), insert('p1', 0));
    expect(st.array.members[0].disk).toBe(null);
  });
});

describe('RAID is no backup', () => {
  it('delete, ransom and backup exist only in the free scene, even in a tampered log', () => {
    for (const t of content.tasks.filter((x) => x.mode !== 'frei')) {
      const { state, solution } = lab.create(t, 3);
      if (state.kind !== 'raid') continue;
      for (const st of [state, run(state, solution)]) {
        for (const type of ['delete', 'ransom', 'backup']) expect(lab.apply(st, { type }), `${t.id} ${type}`).toBe(st);
      }
    }
  });

  it.each(['delete', 'ransom'])('%s hits all disks; pulling and rebuilding does not help, the backup does', (type) => {
    const st = run(build(1, ['p1', 'p2']), { type: 'backup' }, { type });
    const bad = st.data;
    expect(bad).not.toBe('ok');
    const rebuilt = run(st, pull(0), insert('p3', 0), ticks(4));
    expect(rebuilt.data).toBe(bad);
    expect(run(rebuilt, { type: 'restore' }).data).toBe('ok');
  });

  it('a backup taken after the damage overwrites the good one', () => {
    const st = run(build(1, ['p1', 'p2']), { type: 'backup' }, { type: 'ransom' }, { type: 'backup' });
    expect(ids(st)).toContain('copy-bad');
    expect(run(st, { type: 'restore' }).data).toBe('encrypted');
    // The first backup may come too late as well: then there was no good one to overwrite.
    const late = run(build(1, ['p1', 'p2']), { type: 'ransom' }, { type: 'backup' });
    const said = lab.status(late).find((x) => x.id === 'copy-bad');
    expect(`${said.text} ${said.why}`).not.toMatch(/überschr|die alte/);
  });

  it('without a backup the restore does nothing', () => {
    const st = run(build(0, ['p1', 'p2']), { type: 'delete' });
    expect(lab.apply(st, { type: 'restore' })).toBe(st);
  });
});

describe('RAID tasks: other ways and wrong ways', () => {
  const start = (id, seed = 3) => lab.create(task(id), seed);

  it('first task: RAID 0 does not solve it', () => {
    const { state } = start('sp-raid-start');
    expect(solved(run(state, insert('p1', 0), insert('p2', 1), { type: 'level', level: 0 }, { type: 'create' }), 'sp-raid-start')).toBe(false);
    expect(solved(run(state, insert('p2', 3), insert('p1', 1), { type: 'level', level: 1 }, { type: 'create' }), 'sp-raid-start'), 'other bays').toBe(true);
  });

  it('capacity: with the small disk, RAID 0 and RAID 6 fail in every variant', () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const { state } = start('sp-raid-platz', seed);
      const all = run(state, state.disks.map((d, i) => insert(d.id, i)), { type: 'level', level: 5 }, { type: 'create' });
      expect(solved(all, 'sp-raid-platz'), `seed ${seed}`).toBe(false);
      const big = state.disks.filter((d) => d.size === Math.max(...state.disks.map((x) => x.size)));
      for (const level of [0, 6]) expect(solved(run(state, big.map((d, i) => insert(d.id, i)), { type: 'level', level }, { type: 'create' }), 'sp-raid-platz')).toBe(false);
    }
  });

  it('two failures: RAID 10 has the capacity but not the safety', () => {
    for (let seed = 1; seed <= 30; seed += 1) {
      const { state } = start('sp-raid-zwei', seed);
      const st = run(state, state.disks.map((d, i) => insert(d.id, i)), { type: 'level', level: 10 }, { type: 'create' });
      expect([goal(st, 'sp-raid-zwei', 'net'), goal(st, 'sp-raid-zwei', 'safe')]).toEqual([true, false]);
    }
  });

  it('spare task: the small disk as spare is not accepted, the spare can also be added later', () => {
    for (let seed = 1; seed <= 30; seed += 1) {
      const { state, vars } = start('sp-raid-reserve', seed);
      const big = state.disks.filter((d) => d.size === vars.k);
      const small = state.disks.find((d) => d.size !== vars.k);
      const array = run(state, big.slice(0, vars.n).map((d, i) => insert(d.id, i)), { type: 'level', level: 5 }, { type: 'create' });
      expect(solved(run(array, insert(small.id, 5), { type: 'spare', bay: 5, on: true }), 'sp-raid-reserve')).toBe(false);
      expect(solved(run(array, insert(big[vars.n].id, 5), { type: 'spare', bay: 5, on: true }), 'sp-raid-reserve')).toBe(true);
    }
  });

  it('broken disk: solved without pulling it if the new disk goes into a free bay; not before the rebuild is done', () => {
    const { state, vars } = start('sp-fix-platte');
    const st = run(state, insert(`p${vars.n + 1}`, 5), ticks(3));
    expect(solved(st, 'sp-fix-platte')).toBe(false);
    expect(solved(run(st, tick), 'sp-fix-platte')).toBe(true);
  });

  it('broken disk: pulling a healthy one loses everything', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const { state, vars } = start('sp-fix-platte', seed);
      const healthy = state.bays.findIndex((id, i) => id && i !== vars.bay - 1);
      expect(run(state, pull(healthy)).data).toBe('lost');
    }
  });

  it('mirrors: every broken disk is in another mirror, pulling a partner loses everything', () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const { state, vars } = start('sp-fix-spiegel', seed);
      expect(state.array.lost).toBe(false);
      const partner = (vars.a - 1) ^ 1;
      expect(run(state, pull(partner)).array.lost).toBe(true);
    }
  });

  it('weak disk first or too early: data lost', () => {
    const { state, vars } = start('sp-fix-smart');
    expect(run(state, pull(vars.weak - 1)).data).toBe('lost');
    const early = run(state, pull(vars.bay - 1), insert(`p${vars.n + 1}`, vars.bay - 1), ticks(2), pull(vars.weak - 1));
    expect(early.data).toBe('lost');
  });

  it('lost array: the small new disk, or no restore, is not enough', () => {
    for (let seed = 1; seed <= 30; seed += 1) {
      const { state, solution, vars } = start('sp-fix-totalausfall', seed);
      expect(state.array.lost).toBe(true);
      expect(solved(run(state, solution.slice(0, -1)), 'sp-fix-totalausfall')).toBe(false);
      const small = state.disks.find((d) => d.size < vars.k);
      const wrong = run(state, solution.map((a) => (a === solution[3] ? { ...a, disk: small.id } : a)));
      expect(wrong.msg).toBe('platz');
      expect(solved(wrong, 'sp-fix-totalausfall')).toBe(false);
    }
  });
});

// ---- backup helpers
const freeBackup = () => ({ ...lab.create(task('sp-frei-backup'), 1).state, cells: Array(14).fill(null), targets: [] });
const cell = (day, kind, slot = 1) => ({ type: 'cell', i: 2 * day + slot, kind });
const target = (id) => ({ type: 'target', id, on: true });
const fill = (kind, slot = 1) => ({ type: 'fill', slot, kind });
const restore = (id, from) => ({ type: 'restore', id, from });
const step = (name) => ({ type: 'step', step: name });
const half = (days) => ticks(2 * days);
/** Sunday full, other nights `kind`, `days` days run; full 500 GB, 20 GB change a day. */
const week = (kind, days, targets = ['nas', 'band']) => run(freeBackup(), fill(kind), cell(0, 'voll'), targets.map(target), { type: 'start' }, half(days));

describe('backup plan', () => {
  const info = (...actions) => planInfo(run(freeBackup(), actions));
  it('one full, six incremental: 500 + 6 × 20 = 620 GB, 7 sets, gap 24 h', () => {
    expect(info(fill('inkr'), cell(0, 'voll'))).toMatchObject({ store: 620, sets: 7, gap: 24 });
  });
  it('one full, six differential: 500 + 20 × 21 = 920 GB, 2 sets', () => {
    expect(info(fill('diff'), cell(0, 'voll'))).toMatchObject({ store: 920, sets: 2, gap: 24 });
  });
  it('full every night: 3,500 GB, 1 set', () => {
    expect(info(fill('voll'))).toMatchObject({ store: 3500, sets: 1, gap: 24 });
  });
  it('only full on Sunday: gap of a week; Monday to Friday: weekend gap of 72 h', () => {
    expect(info(cell(0, 'voll')).gap).toBe(168);
    expect(info(cell(1, 'voll'), ...[2, 3, 4, 5].map((d) => cell(d, 'inkr'))).gap).toBe(72);
  });
  it('mixed: differential at 22, incremental at 10: 500 + 20 × 21 + 7 × 10 = 990 GB, 3 sets, 12 h', () => {
    expect(info(fill('diff'), fill('inkr', 0), cell(0, 'voll'))).toMatchObject({ store: 990, sets: 3, gap: 12 });
  });
  it('the week may start with a partial backup: the full one of the week before counts', () => {
    expect(info(fill('inkr'), cell(3, 'voll'))).toMatchObject({ store: 620, sets: 7 });
  });
  it('no full backup in the plan is reported', () => {
    const st = run(freeBackup(), fill('inkr'));
    expect(planInfo(st).noFull).toBe(true);
    expect(ids(st)).toContain('no-full');
  });
  it('3-2-1: NAS and USB are one medium in one house, NAS and tape or cloud are fine', () => {
    expect(info(target('nas'), target('usb'))).toMatchObject({ copies: 3, media: 1, offsite: false, safe: true });
    expect(info(target('nas'), target('band'))).toMatchObject({ copies: 3, media: 2, offsite: true, safe: true });
    expect(info(target('nas'))).toMatchObject({ copies: 2, media: 1, offsite: false, safe: false });
    expect(info(target('nas'), target('cloud'))).toMatchObject({ copies: 3, media: 2, offsite: true });
  });
});

describe('new data is not in the old backup', () => {
  it('after new data the old copy is an older state: it can be replaced or restored', () => {
    const steps = (s, list) => list.reduce((x, type) => lab.apply(x, typeof type === 'string' ? { type } : type), s);
    const build = (s) => steps(s, [{ type: 'level', level: 1 }, 'create', 'fill']);
    const { state } = lab.create(task('sp-frei-raid'), 5);
    const shelf = state.disks.filter((d) => !state.bays.includes(d.id));
    const ready = shelf.slice(0, 2).reduce((s, d, bay) => lab.apply(s, { type: 'insert', disk: d.id, bay }), state);
    const saved = steps(build(ready), ['backup']);
    expect(saved.copy).toBe('ok');
    const fresh = build(steps(saved, ['destroy']));
    expect(fresh).toMatchObject({ data: 'ok', copy: 'old' });
    expect(steps(fresh, ['backup'])).toMatchObject({ data: 'ok', copy: 'ok' });
    expect(steps(fresh, ['ransom', 'restore'])).toMatchObject({ data: 'ok', copy: 'ok' });
  });
});

describe('restore', () => {
  it('incremental: full and every set in order; the loss is the time since the last backup', () => {
    let st = run(week('inkr', 4), { type: 'event', event: 'disk' }); // Wed 22:00 + 11 h = Thu 9:00
    expect(timeText(st.incident.t)).toBe('Do 9:00');
    expect(lab.apply(st, restore('b1', 'nas')).msg).toBe('no-server');
    st = run(st, step('hw'), restore('b1', 'nas'), restore('b2', 'band'), restore('b3', 'nas'));
    expect(entry(st, 'stand').kind).toBe('warn');
    st = run(st, restore('b4', 'nas'));
    expect([st.server.data, st.server.stand, bestStand(st)]).toEqual(['ok', 94, 94]); // 3 × 24 + 22
    expect(entry(st, 'stand').text).toContain('11 Stunden');
    expect(entry(st, 'stand').kind).toBe('ok');
  });

  it('incremental: a gap or the wrong order spoils the data, a new full backup cures it', () => {
    const base = run(week('inkr', 4), { type: 'event', event: 'disk' }, step('hw'));
    expect(run(base, restore('b2', 'nas'))).toMatchObject({ msg: 'no-base', server: { data: 'empty' } });
    expect(run(base, restore('b1', 'nas'), restore('b4', 'nas'))).toMatchObject({ msg: 'hole', server: { data: 'mixed' } });
    const old = run(base, ['b1', 'b2', 'b3', 'b2'].map((id) => restore(id, 'nas')));
    expect(old).toMatchObject({ msg: 'older', server: { data: 'mixed' } });
    expect(run(old, restore('b3', 'nas')).server.data).toBe('mixed');
    expect(run(old, restore('b1', 'nas'), restore('b2', 'nas')).server).toMatchObject({ data: 'ok', stand: 46 });
  });

  it('differential: full and the last one are enough, the ones between do no harm', () => {
    const base = run(week('diff', 5), { type: 'event', event: 'disk' }, step('hw'), restore('b1', 'nas'));
    expect(run(base, restore('b5', 'nas')).server).toMatchObject({ data: 'ok', stand: 118 });
    expect(run(base, restore('b3', 'nas'), restore('b5', 'nas')).server.stand).toBe(118);
    expect(run(base, restore('b5', 'nas'), restore('b3', 'nas')).server.data).toBe('mixed');
  });

  it('a differential set needs its own full backup', () => {
    const st = run(freeBackup(), fill('diff'), cell(0, 'voll'), cell(3, 'voll'), target('nas'), { type: 'start' }, half(5), { type: 'event', event: 'disk' }, step('hw'));
    expect(st.backups.map((b) => b.type)).toEqual(['voll', 'diff', 'diff', 'voll', 'diff']);
    expect(st.backups[4].size).toBe(20);
    expect(run(st, restore('b1', 'nas'), restore('b5', 'nas')).server.data).toBe('mixed');
    expect(run(st, restore('b4', 'nas'), restore('b5', 'nas')).server.stand).toBe(118);
  });

  it('mixed plan: full, last differential, then the incremental after it', () => {
    const st = run(freeBackup(), fill('diff'), fill('inkr', 0), cell(0, 'voll'), target('nas'), { type: 'start' }, ticks(5), { type: 'event', event: 'disk' }, step('hw'));
    // Sun 10 (automatically full), Sun 22 full, Mon 10 incr, Mon 22 diff, Tue 10 incr
    expect(st.backups.map((b) => b.type)).toEqual(['voll', 'voll', 'inkr', 'diff', 'inkr']);
    expect(chainOf(st.backups, st.backups[4]).map((b) => b.id)).toEqual(['b2', 'b4', 'b5']);
    expect(run(st, ['b2', 'b4', 'b5'].map((id) => restore(id, 'nas'))).server.stand).toBe(58);
  });

  it('fire destroys everything in the house, only the copy elsewhere is left', () => {
    const st = run(week('inkr', 3, ['nas', 'usb', 'cloud']), { type: 'event', event: 'fire' }, step('hw'));
    expect(st.backups[0].on).toEqual({ nas: 'weg', usb: 'weg', cloud: 'ok' });
    expect(run(st, restore('b1', 'usb'))).toMatchObject({ msg: 'weg', server: { data: 'empty' } });
    expect(run(st, restore('b1', 'cloud')).server.data).toBe('ok');
    const none = run(week('inkr', 3, ['nas']), { type: 'event', event: 'fire' });
    expect(bestStand(none)).toBe(null);
    expect(ids(none)).toContain('hopeless');
  });
});

describe('ransomware', () => {
  // Wed 22:00 + 11 h = Thu 9:00, in the system for 36 h: since Tue 21:00. Last clean backup: Mon 22:00.
  const base = () => run(week('inkr', 4), { type: 'event', event: 'ransom' });
  it('encrypts the connected copy, not the tape; the last clean state is before the infection', () => {
    const st = base();
    expect(timeText(st.incident.infected)).toBe('Di 21:00');
    expect(st.backups[0].on).toEqual({ nas: 'crypt', band: 'ok' });
    expect(bestStand(st)).toBe(46);
  });
  it('order: isolate, clean, restore', () => {
    expect(run(base(), step('clean'))).toMatchObject({ msg: 'spread', steps: [] });
    expect(run(base(), step('isolate'), restore('b1', 'band'))).toMatchObject({ msg: 'active', server: { data: 'crypt' } });
    const clean = run(base(), step('isolate'), step('clean'));
    expect(run(clean, restore('b1', 'nas'))).toMatchObject({ msg: 'crypt', server: { data: 'empty' } });
    const ok = run(clean, restore('b1', 'band'), restore('b2', 'band'));
    expect(ok.server).toMatchObject({ data: 'ok', stand: 46 });
    expect(lossText(ok.incident.t - ok.server.stand)).toBe('59 Stunden (2 Tage und 11 h)');
    const again = run(ok, restore('b3', 'band'));
    expect(again).toMatchObject({ msg: 'dormant', steps: ['isolate'], server: { data: 'crypt' } });
    expect(run(again, step('clean'), restore('b1', 'band'), restore('b2', 'band')).server.data).toBe('ok');
  });
  it('with a NAS only nothing is left', () => {
    expect(bestStand(run(week('inkr', 4, ['nas']), { type: 'event', event: 'ransom' }))).toBe(null);
  });
});

describe('a deleted file', () => {
  it('incremental: only in the set of the evening it was changed; differential: in all sets until it was deleted', () => {
    for (let seed = 1; seed <= 80; seed += 1) {
      const { state, vars } = lab.create(task('sp-fix-datei'), seed);
      const { changed, deleted } = state.file;
      const newest = state.backups.filter((b) => fileIn(state, b) === changed);
      const nights = Math.floor(deleted / 24) - Math.floor(changed / 24);
      expect(newest.length, `seed ${seed}`).toBe(vars.kind === 'inkr' ? 1 : nights);
      expect(fileIn(state, state.backups[0])).toBe(-1);
      expect(state.backups.at(-1).t).toBeGreaterThan(deleted);
      expect(fileIn(state, state.backups.at(-1))).toBe(null);
      const old = run(state, { type: 'restoreFile', id: 'b1', from: 'nas' });
      expect([solved(old, 'sp-fix-datei'), ids(old)]).toEqual([false, ['file-old']]);
      for (const b of newest) expect(solved(run(old, { type: 'restoreFile', id: b.id, from: 'nas' }), 'sp-fix-datei')).toBe(true);
    }
  });
  it('restoring the whole server costs the work of the others', () => {
    const { state } = lab.create(task('sp-fix-datei'), 4);
    const st = run(state, restore('b1', 'nas'), ...state.backups.slice(1).filter((b) => b.t < state.file.deleted).map((b) => restore(b.id, 'nas')));
    expect(goal(st, 'sp-fix-datei', 'file')).toBe(true);
    expect(solved(st, 'sp-fix-datei')).toBe(false);
    expect(ids(st)).toContain('others');
  });
});

describe('backup tasks: other ways and wrong ways', () => {
  const seeds = Array.from({ length: 60 }, (_, i) => i + 1);
  const each = (id, fn) => { for (const seed of seeds) fn(lab.create(task(id), seed), seed); };

  it('first plan: differential also works, full every night does not', () => each('sp-backup-start', ({ state }) => {
    expect(solved(run(state, fill('diff'), cell(4, 'voll')), 'sp-backup-start')).toBe(true);
    expect(solved(run(state, fill('voll')), 'sp-backup-start')).toBe(false);
    expect(solved(run(state, fill('inkr')), 'sp-backup-start')).toBe(false);
    expect(solved(run(state, fill('inkr'), cell(0, 'voll'), cell(6, null)), 'sp-backup-start')).toBe(false);
  }));
  it('3-2-1: cloud works, USB in the cabinet does not', () => each('sp-backup-321', ({ state }) => {
    expect(solved(run(state, target('cloud')), 'sp-backup-321')).toBe(true);
    expect(solved(run(state, target('usb')), 'sp-backup-321')).toBe(false);
  }));
  it('fast restore: incremental and full every night fail', () => each('sp-backup-schnell', ({ state }) => {
    expect(solved(run(state, fill('inkr'), cell(0, 'voll')), 'sp-backup-schnell')).toBe(false);
    expect(solved(run(state, fill('voll')), 'sp-backup-schnell')).toBe(false);
    expect(solved(run(state, fill('diff'), cell(5, 'voll')), 'sp-backup-schnell')).toBe(true);
  }));
  it('twice a day: one kind alone fails, the mix works also the other way round', () => each('sp-backup-profi', ({ state }) => {
    const plan = (a, b) => run(state, target('nas'), target('cloud'), fill(a, 0), fill(b, 1), cell(0, 'voll'));
    expect(solved(plan('diff', 'diff'), 'sp-backup-profi')).toBe(false);
    expect(solved(plan('inkr', 'inkr'), 'sp-backup-profi')).toBe(false);
    expect(solved(plan('diff', 'inkr'), 'sp-backup-profi')).toBe(true);
  }));
  it('drill: with the NAS only it cannot be won, after changing the plan it can', () => {
    const { state } = lab.create(task('sp-backup-alarm'), 2);
    const lost = run(state, fill('inkr'), cell(0, 'voll'), target('nas'), { type: 'start' }, ticks(4), { type: 'event', event: 'ransom' }, step('isolate'), step('clean'), restore('b1', 'nas'));
    expect(solved(lost, 'sp-backup-alarm')).toBe(false);
    const won = run(lost, { type: 'stop' }, fill('diff'), cell(0, 'voll'), target('usb'), { type: 'start' }, ticks(6), { type: 'event', event: 'ransom' }, step('isolate'), step('clean'), restore('b1', 'usb'), restore('b5', 'usb'));
    expect(lab.goals(won, task('sp-backup-alarm')).filter((g) => !g.ok)).toEqual([]);
  });
  it('broken link: nothing after it can be used, stopping earlier is not enough', () => each('sp-fix-luecke', ({ state, solution }) => {
    const done = run(state, solution);
    const from = Object.keys(state.backups[0].on)[0];
    const bad = state.backups.findIndex((b) => b.on[from] === 'bad');
    expect(done.server.stand).toBe(state.backups[bad - 1].t);
    expect(run(done, restore(state.backups[bad].id, from)).server).toEqual(done.server);
    expect(run(done, restore(state.backups[bad + 1].id, from)).server.data).toBe('mixed');
  }));
  it('full target: leaving out days does not help, differential does', () => each('sp-fix-voll', ({ state }) => {
    expect(ids(state)).toContain('overflow');
    expect(solved(run(state, ...[2, 3, 4, 5, 6].map((d) => cell(d, null))), 'sp-fix-voll')).toBe(false);
    expect(solved(run(state, ...[1, 2, 3, 4, 5, 6].map((d) => cell(d, 'diff'))), 'sp-fix-voll')).toBe(true);
  }));
  it('ransomware: the newest backup is always infected', () => each('sp-fix-ransom', ({ state }) => {
    expect(state.backups.at(-1).t).toBeGreaterThan(state.incident.infected);
    expect(state.server.data).toBe('crypt');
  }));
});

describe('expert review: messages match what really happened', () => {
  const why = (st, id) => entry(st, id).why;

  it('the empty folder does not claim that all disks run', () => {
    for (let seed = 1; seed <= 20; seed += 1) expect(entry(lab.create(task('sp-fix-trotzraid'), seed).state, 'deleted').text).not.toContain('laufen');
  });
  it('a missing file is explained for both kinds of partial backups', () => {
    const { state } = lab.create(task('sp-fix-datei'), 5);
    const text = why(run(state, { type: 'restoreFile', id: state.backups.at(-1).id, from: 'nas' }), 'msg-not-in');
    expect(text).toContain('differenzielle alle seit der Vollsicherung');
  });
  it('failed runs count as a gap: full every night, room for two = only Sun and Mon, 144 h until Sunday', () => {
    const st = run({ ...freeBackup(), limit: 1250 }, fill('voll')); // 500 GB each
    expect(planInfo(st)).toMatchObject({ failsAt: 5, gap: 144 });
    expect(entry(st, 'gap')).toMatchObject({ kind: 'warn', text: expect.stringContaining('144 Stunden') });
    expect(ids(st)).not.toContain('sets');
    const none = run({ ...freeBackup(), limit: 400 }, fill('voll')); // not even one fits
    expect(planInfo(none).gap).toBe(null);
    expect(ids(none)).toEqual(['overflow', 'no-target']);
    const first = run(lab.create(task('sp-backup-start'), 5).state, fill('voll'));
    expect(lab.status(first).filter((s) => s.kind === 'ok')).toEqual([]);
    const profi = run(lab.create(task('sp-backup-schnell'), 3).state, fill('voll'));
    expect(goal(profi, 'sp-backup-schnell', 'sets')).toBe(false);
  });
  it('the goals of the overflow task do not name the space', () => {
    const { state } = lab.create(task('sp-fix-voll'), 3);
    for (const g of lab.goals(state, task('sp-fix-voll'))) expect(g.text).not.toMatch(/GB|Platz/);
  });
  it('as few sets as possible: all sets in a row are not accepted, starting again with the full one is', () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const { state } = lab.create(task('sp-fix-diff'), seed);
      const from = Object.keys(state.backups[0].on)[0];
      const last = state.backups.at(-1).id;
      const all = run(state, step('hw'), state.backups.map((b) => restore(b.id, from)));
      expect(solved(all, 'sp-fix-diff'), `seed ${seed}`).toBe(false);
      expect(entry(all, 'too-many').text).toContain(`${state.backups.length} Sicherungen`);
      expect(solved(run(all, restore('b1', from), restore(last, from)), 'sp-fix-diff')).toBe(true);
      expect(solved(run(state, step('hw'), restore('b1', from), restore(last, from), restore(last, from)), 'sp-fix-diff'), 'refused twice does not count').toBe(true);
    }
  });
  it('hopeless: infected copies need an older state, reachable ones a separate copy', () => {
    const drill = (targets, days) => run(lab.create(task('sp-backup-alarm'), 2).state, fill('inkr'), cell(0, 'voll'), targets.map(target), { type: 'start' }, ticks(days), { type: 'event', event: 'ransom' });
    expect(why(drill(['nas', 'band'], 1), 'hopeless')).toContain('älterer Stand');
    expect(why(drill(['nas'], 1), 'hopeless')).toContain('älterer Stand');
    // More time alone does not help if every copy hangs on the network.
    expect(why(drill(['nas'], 1), 'hopeless')).toContain('nicht dauerhaft verbunden');
    expect(why(drill(['nas', 'band'], 1), 'hopeless')).not.toContain('dauerhaft verbunden');
    expect(why(drill(['nas'], 4), 'hopeless')).toContain('getrennten Kopie');
    expect(ids(drill(['nas', 'band'], 4))).not.toContain('hopeless');
  });
  it('an old version of the file: a later backup is only promised if there is one', () => {
    const only = run(freeBackup(), cell(0, 'voll'), target('nas'), { type: 'start' }, ticks(8), { type: 'event', event: 'file' }, { type: 'restoreFile', id: 'b1', from: 'nas' });
    expect(why(only, 'file-old')).toContain('nie gesichert');
    const { state } = lab.create(task('sp-fix-datei'), 4);
    expect(why(run(state, { type: 'restoreFile', id: 'b1', from: 'nas' }), 'file-old')).toContain('späteren Sicherung');
  });
  it('every refused RAID plan gets its own reason', () => {
    const plan = (level, disks) => entry(run(freeRaid(), disks.map((d, i) => insert(d, i)), { type: 'level', level }), 'plan').why;
    expect(entry(run(freeRaid(), insert('p1', 0)), 'plan').why).toContain('Level');
    expect(plan(0, ['p1'])).toContain('Striping');
    expect(plan(5, ['p1', 'p2'])).toContain('Parität');
    expect(plan(10, [...FOUR, 'p5'])).toContain('Spiegelpartner');
    const { state } = lab.create(task('sp-fix-totalausfall'), 3);
    expect(why(run(state, { type: 'destroy' }), 'plan')).toContain('heilen Platten');
  });
  it('after a swap for a larger disk the unused space is explained with the size used so far', () => {
    const st = run(build(1, ['p7', 'p5']), pull(0), insert('p6', 0), ticks(4)); // 2 and 8 TB, the small one replaced by 8 TB
    expect(raidFigures(st).unused).toBe(12);
    expect(why(st, 'unused')).toBe('Das RAID nutzt auf jeder Platte 2 TB. So groß war beim Anlegen die kleinste Platte.');
  });
});

describe('messages never contradict the state', () => {
  const UNDO = 'Rückgängig';
  const missingData = (st) => (st.kind === 'raid' ? ['lost', 'empty'].includes(st.data) : st.phase === 'crisis' && st.server.data === 'mixed');
  /** Position of a printed time ("Mo 9:00 (Woche 3)") on the real time line. */
  const hoursOf = (text) => {
    const [, day, h, week] = /^(So|Mo|Di|Mi|Do|Fr|Sa) (\d+):00(?: \(Woche (\d+)\))?$/.exec(text);
    return ((week ?? 1) - 1) * 168 + ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'].indexOf(day) * 24 + Number(h);
  };

  /** Every rule that a message has to keep, whatever has been tapped before. */
  // Wording that would give away what was broken from the start. The log and the labels of the sets are evidence, not listed here.
  const CAUSES = {
    'sp-fix-kette': /Platten? defekt|[Nn]eue Platten|Platten im Server|Hardware/, 'sp-fix-diff': /Platten? defekt|[Nn]eue Platten|Platten im Server|Hardware/,
    'sp-fix-luecke': /Platten? defekt|[Nn]eue Platten|Platten im Server|Hardware/,
    'sp-fix-datei': /gelöscht|Löschen/, 'sp-fix-ransom': /dauerhaft|steckte|Ransomware|schon auf dem Server/, 'sp-fix-trotzraid': /gelöscht|Löschen|Eine Platte fehlt/,
    'sp-fix-reserve': /hat nur \d|so groß|muss mindestens/, 'sp-fix-voll': /passen aber nur|Ziel voll/, 'sp-fix-smart': /meldet über SMART/,
  };

  /** What was wrong at the beginning and still is. */
  const leftOver = (begin, st, t) => {
    const before = lab.status(begin, t).filter((x) => x.kind !== 'ok').map((x) => x.id);
    return lab.status(st, t).filter((x) => x.kind !== 'ok' && before.includes(x.id)).map((x) => x.id);
  };

  it('a finished repair leaves nothing of the first fault', () => {
    for (const t of content.tasks.filter((x) => x.mode === 'reparieren')) {
      for (let seed = 1; seed <= 100; seed += 1) {
        const { state, solution } = lab.create(t, seed);
        expect(leftOver(state, run(state, solution), t), `${t.id} seed ${seed}`).toEqual([]);
      }
    }
  });

  it('reserve: solved only when a reserve can step in, in any order', () => {
    const t = task('sp-fix-reserve');
    for (let seed = 1; seed <= 40; seed += 1) {
      const { state, solution, vars } = lab.create(t, seed);
      const [bad, old] = [vars.bay - 1, vars.spareBay - 1];
      const [first, second] = solution.filter((a) => a.type === 'insert').map((a) => a.disk);
      const half = run(state, pull(bad), insert(first, bad), ticks(4));
      expect(solved(half, t.id), `seed ${seed}`).toBe(false); // whole again, but the reserve is as useless as before
      expect(ids(half)).toContain('no-rebuild');
      const other = run(state, pull(old), insert(first, old), ticks(4), pull(bad), insert(second, bad), { type: 'spare', bay: bad, on: true });
      expect(solved(other, t.id), `seed ${seed}`).toBe(true);
      if (half.bays.includes(null)) { // the small one may stay if a second reserve works
        const both = run(half, insert(second, half.bays.indexOf(null)), { type: 'spare', bay: half.bays.indexOf(null), on: true });
        expect(solved(both, t.id)).toBe(true);
        expect(ids(both)).not.toContain('no-rebuild');
      }
    }
  });

  /** „In Ordnung“ next to a requirement that is not met: which message, which goal. */
  function wrongPraise(st, t) {
    const open = (state, ...skip) => lab.goals(state, t).filter((g) => !g.ok && !skip.includes(g.id)).map((g) => g.id);
    const ok = lab.status(st, t).filter((x) => x.kind === 'ok').map((x) => x.id);
    const out = [];
    const check = (id, missed) => { if (ok.includes(id) && missed.length) out.push(`${id}: ${missed}`); };
    if (st.kind === 'raid') { // a new RAID is still empty, the data comes afterwards
      check('plan', open(lab.apply(st, { type: 'create' }), 'data'));
      check('fine', open(st));
      check('unused', open(st, 'data')); // only about space; missing data has its own message
    } else {
      for (const id of ['gap', 'sets', 'store']) check(id, open(st).filter((x) => x === id));
      check('stand', open(st).filter((x) => ['best', 'loss'].includes(x))); // „few“ has its own message
    }
    return out;
  }

  it('raid-start: RAID 0 is not praised, the level that fits is', () => {
    const t = task('sp-raid-start');
    const { state } = lab.create(t, 1);
    const with2 = (level) => run(state, insert('p1', 0), insert('p2', 1), { type: 'level', level });
    for (const st of [with2(0), run(with2(0), { type: 'create' })]) {
      const [message] = lab.status(st, t);
      expect(message.kind).toBe('warn');
      expect(message.why).toContain('Eine beliebige Platte darf ausfallen');
    }
    for (const st of [with2(1), run(with2(1), { type: 'create' })]) expect(lab.status(st, t).map((x) => x.kind)).toEqual(['ok']);
  });

  /** Sentences of the explanation that are only true for some ways to solve the task, and when they are true. */
  const CLAIMS = [
    [/NAS (war|wurde|hing)/, (st) => st.targets?.includes('nas')],
    [/USB-Platte (war|wurde)/, (st) => st.targets?.includes('usb')],
    [/(Band|Cloud) (war|wurde)/, (st) => st.targets?.some((x) => ['band', 'cloud'].includes(x))],
    [/inkrementelle Sicherung am Vormittag/, (st) => st.cells.every((kind, i) => i % 2 || kind === 'inkr' || !kind)],
    [/differenzielle am Abend/, (st) => st.cells.every((kind, i) => !(i % 2) || kind !== 'inkr')],
    [/Sie wächst jeden Tag, am Ende der Woche auf/, (st) => st.cells.filter((kind) => kind === 'voll').length === 1 && st.cells.includes('diff')],
    [/ein RAID aus \d Platten/, (st, text) => st.array.members.length === Number(/ein RAID aus (\d) Platten/.exec(text)[1])],
    [/das RAID 5|bleiben \d für das RAID 5|RAID 5 legt/, (st) => st.array.level === 5],
    [/RAID 1 spiegelt/, (st) => st.array.level === 1],
  ];

  it('the explanation is true for every way to solve a building task', () => {
    const rnd = createSeededRandom(5);
    const any = (list) => list[Math.floor(rnd() * list.length)];
    for (const t of content.tasks.filter((x) => x.mode === 'bauen')) {
      const ways = new Set();
      for (let i = 0; i < 1500; i += 1) {
        const { state, vars, solution } = lab.create(t, 1 + (i % 25));
        let st = state;
        if (state.kind === 'raid') {
          const disks = state.disks.filter(() => rnd() < 0.85).slice(0, state.bays.length);
          st = run(st, disks.map((d, bay) => insert(d.id, bay)), rnd() < 0.5 ? { type: 'spare', bay: Math.floor(rnd() * disks.length), on: true } : [], { type: 'level', level: any([1, 5, 6, 10]) }, { type: 'create' });
        } else {
          if (!state.lockPlan) {
            const kinds = any([['inkr'], ['diff'], ['inkr', 'diff'], ['voll', 'inkr', 'diff']]);
            st = run(st, [0, 1].filter((slot) => state.slots.includes([10, 22][slot])).map((slot) => ({ type: 'fill', slot, kind: any(kinds) })), Array.from({ length: any([1, 2, 3]) }, () => ({ type: 'cell', i: 1 + 2 * Math.floor(rnd() * 7), kind: any(['voll', 'voll', ...kinds]) })));
          }
          if (!state.lockTargets) for (const id of ['nas', 'usb', 'band', 'cloud']) st = lab.apply(st, { ...target(id), on: rnd() < 0.5 });
          if (state.events.length) {
            st = run(st, { type: 'start' }, ticks(4), { type: 'event', event: 'ransom' }, { type: 'step', step: 'isolate' }, { type: 'step', step: 'clean' });
            for (const b of st.phase === 'crisis' ? st.backups : []) {
              const next = Object.keys(b.on).map((from) => lab.apply(st, restore(b.id, from))).find((x) => x.server.data === 'ok' && x.server.stand === b.t);
              if (next && next.server.stand <= bestStand(st)) st = next;
            }
          }
        }
        if (i < 25) st = run(state, solution);
        if (!isSolved(lab.goals(st, t))) continue;
        ways.add(JSON.stringify([st.cells, st.targets, st.array?.level, st.array?.members.length]));
        const text = fillText(`${t.debrief.problem} ${t.debrief.why}`, vars);
        for (const [claim, holds] of CLAIMS) if (claim.test(text)) expect(Boolean(holds(st, text)), `${t.id} ${claim} ${JSON.stringify([st.cells, st.targets])}`).toBe(true);
      }
      if (/sp-backup/.test(t.id)) expect(ways.size, t.id).toBeGreaterThan(3); // the search really finds other ways
    }
  });

  it('the explanation of a repair names the loss that is really there', () => {
    for (const t of content.tasks.filter((x) => x.mode === 'reparieren' && /\{loss\}/.test(x.debrief.why))) {
      for (let seed = 1; seed <= 60; seed += 1) {
        const { state, vars, solution } = lab.create(t, seed);
        const st = run(state, solution);
        expect(vars.loss, `${t.id} ${seed}`).toBe(lossText(st.incident.t - st.server.stand));
      }
    }
  });

  /** Answers that a message gives away while somebody is still building: only their own plan and what the order says may be named. */
  const num = (x) => x.toLocaleString('de-DE');
  function spoilers(st, t, vars) {
    const list = lab.status(st, t).filter((x) => !x.id.startsWith('msg-') && x.id !== 'no-full'); // „no-full“ names both kinds alike
    const text = list.map((x) => `${x.text} ${x.why ?? ''}`).join(' | ');
    const amounts = (x) => [...x.matchAll(/([\d.,]*\d)\s(?:TB|GB)/g)].map((m) => m[1]);
    const out = [];
    const given = amounts(`${fillText(t.brief, vars)} ${lab.goals(st, t).map((g) => g.text).join(' ')}`);
    if (st.kind === 'raid') {
      const f = raidFigures(st);
      const mine = [f.k, f.net, f.raw, f.unused, st.array?.k, ...st.disks.map((d) => d.size)].filter((x) => x !== undefined).map(num);
      out.push(...amounts(text).filter((x) => ![...given, ...mine].includes(x)));
      const level = String(st.array?.level ?? st.level);
      out.push(...[...text.matchAll(/RAID (\d+)/g)].map((m) => m[1]).filter((x) => x !== level).map((x) => `RAID ${x}`));
    } else if (st.phase === 'plan') {
      const p = planInfo(st);
      out.push(...amounts(text).filter((x) => ![...given, num(st.full), num(st.change), num(st.limit), num(p.store ?? 0)].includes(x)));
      if (/[Ii]nkrementell/.test(text) && !st.cells.includes('inkr')) out.push('inkrementell');
      if (/[Dd]ifferenziell/.test(text) && !st.cells.includes('diff')) out.push('differenziell');
    } else if (st.server?.data === 'empty' && /Vollsicherung zuerst/.test(text)) out.push('order');
    return out;
  }

  /** Messages that give the reason for an open goal of a backup building task; one of them has to be there. */
  const PLAN = ['no-sets', 'no-full'];
  const LOST = ['incident', 'empty', 'mixed', 'hopeless'];
  const REASONS = {
    gap: [...PLAN, 'overflow', 'gap'], store: [...PLAN, 'overflow', 'store'], runs: [...PLAN, 'overflow'], sets: [...PLAN, 'overflow', 'sets'],
    copies: [...PLAN, 'no-target', 'copies'], media: [...PLAN, 'no-target', 'media'], offsite: [...PLAN, 'no-target', 'onsite'], ransom: [...PLAN, 'no-target', 'online'],
    alarm: [...PLAN, 'alarm'], clean: [...PLAN, 'alarm', ...LOST], data: [...PLAN, 'alarm', ...LOST], loss: [...PLAN, 'alarm', ...LOST, 'stand'],
  };
  /** Open goals nobody explains. The untouched empty bench (no message at all) is the only exception. */
  function unexplained(st, t) {
    if (st.kind !== 'backup' || t.mode !== 'bauen') return [];
    const said = lab.status(st, t).filter((x) => x.kind !== 'ok' && x.why).map((x) => x.id);
    if (!said.length && !st.targets.length && !st.cells.some(Boolean)) return [];
    return lab.goals(st, t).filter((g) => !g.ok && !REASONS[g.id].some((id) => said.includes(id))).map((g) => g.id);
  }

  it('backup building tasks: every open goal has a message with the reason, for all targets and many plans', () => {
    const plans = [[], [cell(0, 'voll')], fill('voll'), fill('inkr'), fill('diff'), [fill('inkr'), cell(0, 'voll')], [fill('diff'), cell(0, 'voll')],
      [{ type: 'fill', slot: 0, kind: 'inkr' }, fill('diff'), cell(0, 'voll')], [{ type: 'fill', slot: 0, kind: 'inkr' }, fill('inkr'), cell(0, 'voll')], [cell(0, 'voll'), cell(3, 'inkr')]];
    for (const t of content.tasks.filter((x) => x.mode === 'bauen' && /^sp-backup/.test(x.id))) {
      for (let seed = 1; seed <= 10; seed += 1) {
        const { state } = lab.create(t, seed);
        for (const plan of plans) {
          for (let mask = 0; mask < 16; mask += 1) {
            const st = run(state, plan, ['nas', 'usb', 'band', 'cloud'].map((id, i) => ({ ...target(id), on: Boolean(mask & (1 << i)) })));
            const weeks = st.events.length ? [st, run(st, { type: 'start' }), run(st, { type: 'start' }, ticks(3)), run(st, { type: 'start' }, ticks(3), { type: 'event', event: 'ransom' })] : [st];
            for (const x of weeks) expect(unexplained(x, t), `${t.id} ${seed} ${x.phase} ${JSON.stringify([x.cells, x.targets])}`).toEqual([]);
          }
        }
      }
    }
  });

  it.each(['sp-backup-321', 'sp-backup-profi'])('%s: NAS and USB disk are one medium, and the message says so without naming the missing one', (id) => {
    const with3 = (...list) => {
      const { state, solution } = lab.create(task(id), 4);
      return run(state, solution, ['nas', 'usb', 'band', 'cloud'].map((x) => ({ ...target(x), on: list.includes(x) })));
    };
    const both = with3('nas', 'usb');
    expect(goal(both, id, 'media')).toBe(false);
    const { kind, text, why } = entry(both, 'media');
    expect(kind).toBe('warn');
    expect(why).toMatch(/NAS und USB-Platte/);
    expect(`${text} ${why}`).toMatch(/Festplatte/);
    expect(lab.status(both).map((x) => `${x.text} ${x.why}`).join(' ')).not.toMatch(/\bBand|Cloud/);
    expect(entry(with3('nas'), 'media').why).not.toContain('USB');
    expect(entry(with3('usb'), 'media').why).not.toContain('NAS');
    expect(ids(with3('nas'))).toContain('copies');
    expect(ids(both)).not.toContain('copies');
    for (const x of ['band', 'cloud']) for (const gone of ['media', 'copies']) expect(ids(with3('nas', x))).not.toContain(gone);
  });

  it('weekly size: changes are only mentioned if the plan backs them up', () => {
    const { state } = lab.create(task('sp-frei-backup'), 1);
    const clear = state.cells.map((_, i) => ({ type: 'cell', i, kind: null }));
    const why = (...kinds) => entry(run(state, clear, kinds.map((kind, x) => ({ type: 'cell', i: 1 + 2 * x, kind }))), 'store').why;
    expect(why('voll')).toMatch(/^Voll: [\d.]+ GB\.$/);
    expect(why(...Array(7).fill('voll'))).toMatch(/^7 Vollsicherungen mit je [\d.]+ GB\.$/);
    expect(why('voll', 'inkr')).toMatch(/Dazu kommen die Änderungen, etwa \d+ GB am Tag\.$/);
    expect(why('voll', 'voll', 'diff')).toMatch(/^2 Vollsicherungen .+ Dazu kommen .+ wachsen von Tag zu Tag\.$/);
  });

  it('number of backups to restore: explained for the kinds in the plan', () => {
    const why = (...kinds) => {
      const { state } = lab.create(task('sp-backup-profi'), 1);
      return entry(run(state, { type: 'cell', i: 1, kind: 'voll' }, kinds.map((kind, x) => ({ type: 'cell', i: 3 + 2 * x, kind }))), 'sets').why;
    };
    expect(why('inkr')).toContain('alle danach');
    expect(why('diff')).toContain('nur die letzte');
    expect(why('diff', 'inkr')).toContain('die letzte differenzielle (falls es schon eine gibt) und alle inkrementellen danach');
    expect(why()).toContain('enthält alles');
  });

  it('every first tap gets a message', () => {
    for (const t of content.tasks) {
      for (const seed of [1, 2, 3]) {
        const { state } = lab.create(t, seed);
        const raid = state.kind === 'raid';
        const all = raid
          ? [...state.disks.map((d) => insert(d.id, state.bays.includes(null) ? state.bays.indexOf(null) : 0)), ...state.bays.flatMap((_, bay) => [pull(bay), { type: 'fail', bay }, { type: 'spare', bay, on: true }]),
            ...[0, 1, 5, 6, 10].map((level) => ({ type: 'level', level })), ...['create', 'destroy', 'tick', 'restore'].map((type) => ({ type }))]
          : [...state.cells.flatMap((_, i) => ['voll', 'diff', 'inkr', null].map((kind) => ({ type: 'cell', i, kind }))), ...state.slots.flatMap((_, slot) => ['voll', 'diff', 'inkr', null].map((kind) => ({ type: 'fill', slot, kind }))),
            ...['nas', 'usb', 'band', 'cloud'].flatMap((id) => [true, false].map((on) => ({ type: 'target', id, on }))), { type: 'start' }, ...['hw', 'isolate', 'clean'].map((step) => ({ type: 'step', step })),
            ...state.backups.flatMap((b) => Object.keys(b.on).flatMap((from) => [{ type: 'restore', id: b.id, from }, { type: 'restoreFile', id: b.id, from }]))];
        const real = all.map((a) => [a, lab.apply(state, a)]).filter(([, st]) => st !== state);
        expect(real.length, t.id).toBeGreaterThan(0);
        for (const [a, st] of real) expect(lab.status(st, t).length, `${t.id} ${JSON.stringify(a)}`).toBeGreaterThan(0);
      }
    }
  });

  function contradictions(st, t) {
    const list = lab.status(st, t);
    const out = [];
    const rule = (name, ok) => { if (!ok) out.push(name); };
    const all = list.map((s) => `${s.text} ${s.why ?? ''}`);
    const says = (re) => all.some((x) => re.test(x));
    const everything = all.join(' | ');
    rule('placeholder', !/undefined|NaN|null|\{|\}/.test(everything));
    for (const s of list) if (s.kind !== 'ok') rule(`why missing: ${s.text}`, s.why?.length >= 15);
    if (t.mode !== 'frei' && isSolved(lab.goals(st, t))) {
      rule('solved, but something is wrong', list.every((s) => s.kind !== 'bad' && !/ist weg|sind weg|ist (aber )?(noch )?leer|durcheinander|nicht zurück/.test(s.text)));
    }
    if (st.kind === 'raid') {
      const running = Boolean(st.array) && !st.array.lost;
      rule('people reach data that is not there', !says(/kommen noch an ihre Daten/) || (running && st.data === 'ok'));
      rule('loss of data that never existed', st.free || st.want.data || !says(/Daten sind weg\.|an die Daten|ist aber leer/));
      rule('no way back without a copy', !st.want.data || st.copy || !missingData(st) || says(new RegExp(UNDO)));
      rule('advice: use the copy', !says(/kommen erst mit der Sicherung/) || st.copy === 'ok');
      rule('advice: pull the broken disk', !says(/Zieh sie zuerst heraus/) || st.bays.some((id) => st.disks.some((d) => d.id === id && d.health === 'defekt')));
      if (running) {
        const works = st.array.members.filter((m) => m.disk && m.rows === 4).map((m) => st.bays.indexOf(m.disk));
        const survives = works.filter((bay) => !lab.apply(st, { type: 'fail', bay }).array.lost).length;
        rule('one more failure is said to be fine', !says(/Noch (eine|\d) weitere/) || survives === works.length);
        rule('one more failure is said to be the end', !says(/Fällt jetzt noch eine (Platte|der alten Platten) aus/) || survives === 0);
        rule('the disk being rebuilt may fail', !says(/Fällt jetzt noch eine Platte aus/) || works.length === st.array.members.filter((m) => m.disk).length);
        rule('names a disk that is too small although another one fits', !says(/^Die Platte in Schacht \d+ hat nur/m)
          || !st.bays.some((id) => id && !st.array.members.some((m) => m.disk === id) && st.disks.some((d) => d.id === id && d.health !== 'defekt' && d.size >= st.array.k)));
        rule('the partner of a missing disk is said to be the end', !says(/Fällt jetzt der Partner/) || survives < works.length);
        rule('RAID 10 copies only from the partner', st.array.level !== 10 || !says(/aus den übrigen/));
      } else if (st.array?.level === 10) rule('share of the blocks', !says(/Hälfte|Drittel/));
      return out;
    }
    if (st.phase !== 'crisis') return out;
    const { data, stand } = st.server;
    const best = bestStand(st);
    const fulls = st.backups.filter((b) => b.type === 'voll').flatMap((b) => Object.keys(b.on).map((x) => restore(b.id, x)));
    for (const x of all.filter((a) => /Fang .*Vollsicherung|Vollsicherung (bringt|zuerst|als Grundlage)|Mit der Vollsicherung kannst/.test(a) && best !== null)) {
      rule(`advice leads nowhere: ${x}`, !st.file && (data === 'down' || data === 'crypt' || fulls.some((a) => lab.apply(st, a).server.data === 'ok')));
    }
    rule('advice: restore, but nothing is usable', !says(/Jetzt kannst du die Sicherungen|nimm einen älteren Stand/) || best !== null);
    rule('advice: newer backups', !says(/Schau nach einer neueren|noch neuere brauchbare/) || (data === 'ok' && stand < best));
    rule('nothing newer', !says(/Neuer geht es/) || stand === best);
    rule('advice: change the plan', !says(/zurück zum Plan/i) || lab.apply(st, { type: 'stop' }) !== st);
    rule('advice: only the file, but the server is not normal', !st.file || data === 'live' || says(new RegExp(UNDO)));
    if (st.file && data !== 'mixed') {
      const newest = st.backups.some((b) => fileIn(st, b) === st.file.changed);
      rule('promised version of the file', !says(/steckt in einer späteren/) || newest);
      rule('version of the file', ids(st).includes('file-old') === (st.file.have === OLD_VERSION) && ids(st).includes('file-ok') === (st.file.have === st.file.changed));
    }
    const times = [...st.backups.map((b) => b.t), st.incident.t];
    rule('times out of order', times.every((x) => hoursOf(timeText(x)) === x));
    return out;
  }

  // Taps on what the view really offers, so that no button is left out and disabled ones are not used.
  // Every walk begins somewhere on the way to the solution (or to an incident), otherwise chance rarely gets there.
  function start(t, seed, rnd) {
    const made = lab.create(t, seed);
    const fails = ['disk', 'file', 'ransom', 'fire'];
    const extra = {
      'sp-frei-raid': [...FOUR.map((d, i) => insert(d, i)), { type: 'level', level: [0, 1, 5, 6, 10][seed % 5] }, { type: 'create' }],
      'sp-frei-backup': [...[[], [target('band')]][seed % 2], { type: 'start' }, ticks([1, 2, 5, 9, 28][seed % 5]), { type: 'event', event: fails[seed % 4] }].flat(),
      // One backup a week: the best stand of all is still too old.
      'sp-backup-alarm': seed % 2 ? null : [{ type: 'cell', i: 1, kind: 'voll' }, target('band'), { type: 'start' }, ticks(4), { type: 'event', event: 'ransom' }, { type: 'step', step: 'isolate' }, { type: 'step', step: 'clean' }, restore('b1', 'band')].flat(),
    }[t.id];
    const way = extra ?? made.solution;
    return run(made.state, way.slice(0, extra && seed % 3 ? way.length : Math.floor(rnd() * (way.length + 1))));
  }

  function walk(t, seed, taps, seen) {
    const rnd = createSeededRandom(seed);
    const toast = vi.fn();
    const path = [];
    const said = [];
    const begin = lab.create(t, seed);
    let view = null;
    const el = document.createElement('div');
    document.body.replaceChildren(el);
    const api = {
      state: start(t, seed, rnd), task: t, mode: t.mode, vars: {}, isDone: false, say: (text) => said.push(text), toast,
      act(action) {
        path.push(JSON.stringify(action));
        const next = lab.apply(api.state, action);
        if (next === api.state) return false;
        api.state = next;
        view.update();
        return true;
      },
    };
    const check = (html, changed = true) => {
      const where = `${t.id} seed ${seed}: ${path.slice(-6).join(' ')}`;
      if (changed) {
        expect(contradictions(api.state, t), where).toEqual([]);
        for (const id of ids(api.state)) seen.add(id);
        expect(wrongPraise(api.state, t), where).toEqual([]);
        if (t.mode === 'bauen') expect(spoilers(api.state, t, begin.vars), where).toEqual([]);
        expect(unexplained(api.state, t), where).toEqual([]);
        if (!lab.status(api.state, t).length) expect(api.state.kind === 'raid' ? api.state.bays : api.state.cells, where).toEqual(api.state.kind === 'raid' ? begin.state.bays : begin.state.cells); // back at the empty bench
        if (t.mode === 'reparieren' && isSolved(lab.goals(api.state, t))) expect(leftOver(begin.state, api.state, t), where).toEqual([]);
      }
      expect(el.textContent, where).not.toMatch(/undefined|NaN/);
      const open = api.state.file && el.querySelector('[data-key^="set-"][aria-expanded="true"]')?.dataset.key.slice(4);
      if (CAUSES[t.id] && !isSolved(lab.goals(api.state, t))) {
        const shown = visibleStatus(lab, t, { start: begin.state, state: api.state, vars: begin.vars }, false).map((x) => `${x.text} ${x.why ?? ''}`);
        const bench = html.replace(/<div class="speicher-log">.*?<\/ul>/, ''); // with labels and tooltips
        expect([...shown, ...said, bench].join(' | '), where).not.toMatch(CAUSES[t.id]);
      }
      const { state } = api;
      // Whatever looks fine has to be fine.
      if (el.querySelector('.speicher-server.is-ok')) {
        const said = lab.status(state, t).filter((x) => x.kind !== 'ok' && !x.id.startsWith('msg-')).map((x) => x.id);
        expect(said, `${where} – green server`).toEqual([]);
        if (state.phase === 'crisis') expect(lab.goals(state, t).filter((g) => !g.ok).map((g) => g.id), `${where} – green server`).toEqual([]);
      }
      const green = el.querySelectorAll('.speicher-led.is-ok').length;
      if (green) { // the light belongs to the disk, not to the data; the early warning is only in the log
        expect(state.array.lost, where).toBe(false);
        expect(green, where).toBe(state.array.members.filter((m) => m.disk && m.rows === 4 && state.disks.find((d) => d.id === m.disk).health !== 'defekt').length);
      }
      if (state.file) expect(el.querySelector('.speicher-incident').textContent, where).toContain('Verlust bemerkt'); // not the time of the deletion
      const back = el.querySelector('[data-key="restore"]');
      if (back?.disabled) expect(el.textContent, where).toMatch(/Zurückspielen geht erst|steckt derselbe Stand/);
      if (open) expect(/in einer alten Fassung dabei/.test(el.textContent), where).toBe(fileIn(api.state, api.state.backups.find((b) => b.id === open)) === OLD_VERSION);
      if (api.state.file && api.state.server.data === 'mixed') expect(el.textContent, where).toContain(UNDO);
    };
    view = mount(el, api);
    const look = () => [el.innerHTML, JSON.stringify(lab.status(api.state, t))];
    let before = look();
    check(before[0]);
    for (let i = 0; i < taps; i += 1) {
      const all = [...el.getElementsByTagName('button'), ...el.getElementsByTagName('input')].filter((x) => !x.disabled && !x.checked);
      // Leaving the incident or the array ends the interesting part, so it happens rarely.
      const options = all.filter((x) => !['stop', 'destroy'].includes(x.dataset.key) || rnd() < 0.2);
      const node = options[Math.floor(rnd() * options.length)];
      if (!node) break;
      const name = node.getAttribute('aria-label') ?? node.textContent;
      const old = api.state;
      toast.mockClear();
      node.click();
      const now = look();
      check(now[0], api.state !== old);
      const answered = now[0] !== before[0] || now[1] !== before[1] || toast.mock.calls.length || /"id":"(msg-|platz)/.test(now[1]) || node.type === 'radio';
      expect(Boolean(answered), `${t.id} seed ${seed}: „${name}“ does nothing and says nothing`).toBe(true);
      before = now;
    }
    view.destroy();
  }

  it('random taps in every task', { timeout: 60_000 * Number(process.env.LAB_WALKS ?? 1) }, async () => {
    const jsdom = await import('jsdom').catch(() => null);
    if (!jsdom && !process.env.VITEST) return; // scripts/offline without npm install
    const { window } = new jsdom.JSDOM('<!doctype html><body></body>');
    window.Element.prototype.scrollIntoView = () => {};
    window.scrollBy = () => {};
    // jsdom only prints what a listener throws, so it is collected here.
    const thrown = [];
    window.addEventListener('error', (e) => { e.preventDefault(); thrown.push(e.message); });
    vi.stubGlobal('window', window);
    vi.stubGlobal('getComputedStyle', window.getComputedStyle.bind(window));
    vi.stubGlobal('document', window.document);
    vi.stubGlobal('Node', window.Node);
    vi.stubGlobal('CSS', { escape: (x) => x });
    vi.useFakeTimers();
    try {
      const seen = new Set();
      const more = Number(process.env.LAB_WALKS ?? 1); // LAB_WALKS=20 for a long search
      for (const t of content.tasks) {
        for (let seed = 1; seed <= (t.mode === 'frei' ? 20 : t.id === 'sp-fix-datei' ? 8 : 2) * more; seed += 1) walk(t, seed, 12, seen);
      }
      expect([...new Set(thrown)]).toEqual([]);
      // The walks must really get to the interesting places.
      for (const id of ['degraded', 'rebuild', 'lost', 'empty', 'deleted', 'mixed', 'others', 'hopeless', 'stand', 'file-ok', 'file-old']) expect([...seen]).toContain(id);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  }); // takes 2 to 3 s, but far longer on a busy machine

  it('trotzraid: a new RAID without protection is no repair', () => {
    let tried = 0;
    for (let seed = 1; seed <= 40; seed += 1) {
      const { state, solution } = lab.create(task('sp-fix-trotzraid'), seed);
      const { level } = state.array;
      const bad = solution.find((a) => a.type === 'pull').bay;
      const again = (l) => run(state, { type: 'destroy' }, pull(bad), insert(solution.find((a) => a.type === 'insert').disk, bad), { type: 'level', level: l }, { type: 'create' }, { type: 'restore' });
      expect(solved(again(0), 'sp-fix-trotzraid'), `seed ${seed}`).toBe(false);
      expect(solved(again(level), 'sp-fix-trotzraid'), `seed ${seed}`).toBe(true);
      if (level === 6) { tried += 1; expect(solved(again(5), 'sp-fix-trotzraid')).toBe(false); }
    }
    expect(tried).toBeGreaterThan(0);
  });

  it('RAID 10 with three mirrors: a lost mirror is not half of the blocks', () => {
    const { state } = lab.create(task('sp-fix-spiegel'), 3);
    const bay = state.array.members.findIndex((m) => m.disk === null) ^ 1;
    expect(entry(run(state, pull(bay)), 'lost').why).toContain('alle Blöcke dieses Spiegels');
  });
  it.each(['sp-raid-start', 'sp-raid-platz', 'sp-raid-zwei', 'sp-raid-reserve'])('%s: a second try after a wrong level is as good as the first', (id) => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const { state, solution } = lab.create(task(id), seed);
      const places = solution.filter((a) => a.type === 'insert' || a.type === 'spare');
      const wrong = run(state, places, { type: 'level', level: 0 }, { type: 'create' });
      for (const st of [wrong, run(wrong, pull(0), insert('p1', 0))]) {
        expect(ids(run(st, { type: 'destroy' }))).not.toContain('lost');
      }
      const again = run(wrong, { type: 'destroy' }, solution.slice(-2));
      expect(lab.status(again)).toEqual(lab.status(run(state, solution)));
      expect(solved(again, id)).toBe(true);
      const broken = lab.status(run(again, { type: 'fail', bay: 0 }));
      expect(broken.map((x) => x.id)).toContain(solution.some((x) => x.type === 'spare') ? 'rebuild' : 'degraded');
      expect(broken.map((x) => `${x.text} ${x.why}`).join(' ')).not.toMatch(/ist aber leer|Daten sind weg\.|kommen die alten Daten/);
    }
  });
  it('the folder is empty: nobody is said to reach the data', () => {
    const { state } = lab.create(task('sp-fix-trotzraid'), 3);
    expect(entry(state, 'degraded').text).toBe('Der Server piept und arbeitet langsamer. Das Laufwerk läuft weiter.');
    expect(entry(run(state, { type: 'restore' }), 'degraded').text).toContain('Alle kommen noch an ihre Daten.');
  });
  it('one file: after resetting the server every message leads back with undo', () => {
    const { state } = lab.create(task('sp-fix-datei'), 3);
    const last = state.backups.at(-1).id;
    const reset = run(state, restore(last, 'nas'));
    expect(entry(reset, 'msg-older').why).toContain(UNDO);
    expect(entry(run(reset, { type: 'restoreFile', id: 'b1', from: 'nas' }), 'msg-too-late').why).toContain(UNDO);
    expect(entry(run(reset, restore('b1', 'nas')), 'others').why).toContain(UNDO);
    const twice = run(state, { type: 'restoreFile', id: 'b1', from: 'nas' }, { type: 'restoreFile', id: 'b1', from: 'nas' });
    expect(ids(twice)).toEqual(['file-old', 'msg-same-file']);
  });
  it('times from the third week on keep their order', () => {
    expect([timeText(334), timeText(345)]).toEqual(['Sa 22:00 (Woche 2)', 'So 9:00 (Woche 3)']);
    for (let t = 1; t < 400; t += 1) expect(hoursOf(timeText(t))).toBe(t);
  });
  it('a file changed last week is not an old version', () => {
    const st = run(lab.create(task('sp-frei-backup'), 1).state, { type: 'start' }, ticks(2), { type: 'event', event: 'file' });
    expect([st.file.changed, fileIn(st, st.backups[0])]).toEqual([-11, -11]);
    expect(ids(run(st, { type: 'restoreFile', id: 'b1', from: 'nas' }))).toEqual(['file-ok']);
  });
});

describe('texts', () => {
  it('time and loss', () => {
    expect([timeText(22), timeText(33), timeText(168 + 10)]).toEqual(['So 22:00', 'Mo 9:00', 'So 10:00 (Woche 2)']);
    expect([lossText(1), lossText(11), lossText(24), lossText(35)]).toEqual(['1 Stunde', '11 Stunden', '24 Stunden (1 Tag)', '35 Stunden (1 Tag und 11 h)']);
  });
  it('symptoms of the repair tasks do not name the broken bay', () => {
    for (const t of content.tasks.filter((x) => x.mode === 'reparieren' && x.topic === 'hardware.raid')) {
      for (const s of lab.status(lab.create(t, 5).state)) expect(s.text, t.id).not.toMatch(/Schacht|zu klein|defekt/);
    }
  });
});

describe('nonsense actions return the same state and never throw', () => {
  const values = [undefined, null, NaN, Infinity, -1, 1.5, 99, '', '0', 'x', '__proto__', 'constructor', {}, [], true];
  const types = ['insert', 'pull', 'fail', 'spare', 'level', 'create', 'destroy', 'tick', 'delete', 'ransom', 'backup', 'restore', 'fill',
    'cell', 'target', 'start', 'event', 'stop', 'step', 'restoreFile', '__proto__', 'toString'];
  const keys = ['disk', 'bay', 'on', 'level', 'i', 'slot', 'kind', 'id', 'event', 'step', 'from'];
  const states = [
    freeRaid(), build(5, FOUR), run(build(5, FOUR), pull(0), pull(1)), freeBackup(), week('inkr', 4),
    run(week('inkr', 4), { type: 'event', event: 'ransom' }), run(week('diff', 4), { type: 'event', event: 'file' }),
  ];
  const free = new Set(['create', 'destroy', 'tick', 'delete', 'ransom', 'backup', 'start', 'stop']); // actions without parameters
  it('in every phase', () => {
    for (const st of states) {
      const before = JSON.stringify(st);
      for (const junk of [null, undefined, 5, 'tick', [], {}]) expect(lab.apply(st, junk)).toBe(st);
      for (const type of types) {
        for (const v of values) {
          const action = { type, ...Object.fromEntries(keys.map((k) => [k, v])) };
          const next = lab.apply(st, action);
          if (!free.has(type) && !(type === 'fill' && v === null) && !(type === 'cell' && v === null) && !(type === 'restore' && st.kind === 'raid')) expect(next, `${type} ${String(v)}`).toBe(st);
          for (const s of lab.status(next)) if (s.kind !== 'ok') expect(s.why, s.text).toBeTruthy();
        }
      }
      expect(JSON.stringify(st)).toBe(before);
    }
  });
  it('valid ids at impossible places', () => {
    const st = build(5, FOUR);
    for (const a of [insert('p1', 5), insert('p5', 0), insert('p5', 6), pull(5), { type: 'spare', bay: 0, on: true }, { type: 'level', level: 6 }, { type: 'create' }]) expect(lab.apply(st, a)).toBe(st);
    const crisis = run(week('inkr', 4), { type: 'event', event: 'disk' });
    for (const a of [tick, cell(1, 'voll'), target('usb'), step('clean'), step('isolate'), restore('b9', 'nas'), restore('b1', 'usb'), { type: 'restoreFile', id: 'b1', from: 'nas' }]) expect(lab.apply(crisis, a)).toBe(crisis);
    const same = run(crisis, restore('b1', 'nas'));
    expect(lab.apply(same, restore('b1', 'nas')), 'refused twice').toBe(same);
  });
  it('the week ends after two weeks', () => {
    const st = run(week('inkr', 14));
    expect(lab.apply(st, tick)).toBe(st);
    expect(st.backups.length).toBe(14);
  });
});

it('ransomware solved: a tap on an encrypted copy no longer advises to look for another one', () => {
  const { state, solution } = lab.create(task('sp-fix-ransom'), 17);
  const done = run(state, ...solution);
  expect(solved(done, 'sp-fix-ransom')).toBe(true);
  const hit = done.backups.find((b) => b.type === 'voll' && b.on.nas === 'crypt');
  const st = run(done, restore(hit.id, 'nas'));
  expect(solved(st, 'sp-fix-ransom')).toBe(true);
  expect(entry(st, 'msg-crypt').why).toMatch(/schon auf dem besten Stand/);
});

describe('review round 19', () => {
  it('a new RAID with a hot spare: the message counts all disks in the bays and names the spare', () => {
    const disks = ['a', 'b', 'c'].map((id) => ({ id, size: 4, health: 'ok' }));
    const st = { ...freeRaid(), level: 5, disks, bays: ['a', 'b', 'c'], spares: ['c'] };
    expect(raidPreview(st).error).toBe('RAID 5 braucht mindestens 3 Platten. Eingebaut sind 3, davon eine als Hot-Spare.');
    expect(raidPreview({ ...st, spares: [] }).error).toBeNull();
    expect(raidPreview({ ...st, bays: ['a', 'b'], spares: [] }).error).toBe('RAID 5 braucht mindestens 3 Platten. Eingebaut sind 2.');
  });
});

it('repair: the full reason for a useless copy comes after the solution', () => {
  const t = content.tasks.find((x) => x.id === 'sp-fix-ransom');
  const m = lab.create(t, 5);
  const state = { ...m.state, msg: 'crypt', msgAt: m.state.backups[0].id };
  const why = (revealed) => visibleStatus(lab, t, { ...m, start: m.state, state }, revealed).find((x) => x.id === 'msg-crypt').why;
  expect(why(false)).toContain('ob es noch eine lesbare gibt');
  expect(why(true)).toContain('dauerhaft verbunden');
});
