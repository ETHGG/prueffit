// Permissions lab: evaluation of share and NTFS permissions with values worked out by hand, a second
// independently written model as reference, other right ways and tempting wrong ones for every task.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { lab, access, rightsOf, reason, attempt, changes, principals, wantedLevel, pathsOf, LEVELS } from '../js/labs/rechte.js';
import { replay, newRun, isSolved, visibleStatus, fillText } from '../js/labs/engine.js';
import { createSeededRandom } from '../js/questions.js';

const { tasks } = JSON.parse(readFileSync(new URL('../data/labs/rechte.json', import.meta.url), 'utf8'));
const task = (id) => tasks.find((t) => t.id === id);
const start = (id, seed = 1) => lab.create(task(id), seed);
const run = (st, ...actions) => actions.reduce(lab.apply, st);
const solved = (id, st) => isSolved(lab.goals(st, task(id)));
const right = (at, who, level, kind = 'allow') => ({ type: 'right', at, who, kind, level });
const member = (g, m, on = true) => ({ type: 'member', g, m, on });
const group = (st, name) => st.groups.find((g) => g.name === name).id;
const personId = (st, name) => st.people.find((p) => p.name === name).id;
const folder = (st, name) => st.folders.find((f) => f.name === name).id;
const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);

/** Ada (p1) in G-A, G-A in DL-X; Ben (p2) in no group. Root f0, subfolder f1, share open. */
const base = (over = {}) => ({
  people: [{ id: 'p1', name: 'Ada', team: 'A' }, { id: 'p2', name: 'Ben', team: 'B' }],
  groups: [{ id: 'g1', name: 'G-A', kind: 'G' }, { id: 'g2', name: 'G-B', kind: 'G' }, { id: 'd1', name: 'DL-X', kind: 'DL' }],
  members: { g1: ['p1'], g2: [], d1: ['g1'] },
  folders: [{ id: 'f0', name: 'Daten', file: 'a.txt' }, { id: 'f1', name: 'Sub', file: 'b.txt' }],
  inherit: { f1: true }, acl: { share: [{ who: 'jeder', allow: 'voll', deny: null }], f0: [], f1: [] }, wants: [], targets: [], agdlp: false, ...over,
});
const e = (who, allow, deny = null) => ({ who, allow, deny });
const acl = (f0, f1 = [], share = [e('jeder', 'voll')]) => ({ share, f0, f1 });

describe('evaluation, worked out by hand', () => {
  const cases = [
    ['no entry: no access', acl([]), 'f0', '', ''],
    ['Lesen', acl([e('d1', 'lesen')]), 'f0', 'r', ''],
    ['Ändern contains writing and deleting', acl([e('d1', 'aendern')]), 'f0', 'rwd', ''],
    ['Vollzugriff', acl([e('d1', 'voll')]), 'f0', 'rwdp', ''],
    ['Jeder', acl([e('jeder', 'lesen')]), 'f0', 'r', 'r'],
    ['directly for a person', acl([e('p2', 'aendern')]), 'f0', '', 'rwd'],
    ['rights add up', acl([e('g1', 'aendern'), e('jeder', 'lesen')]), 'f0', 'rwd', 'r'],
    ['deny Ändern denies reading, too', acl([e('d1', 'voll'), e('p1', null, 'aendern')]), 'f0', '', ''],
    ['deny goes before allow, whoever has it', acl([e('p1', 'voll'), e('d1', null, 'lesen')]), 'f0', '', ''],
    ['deny and allow in one entry', acl([e('p1', 'voll', 'lesen')]), 'f0', '', ''],
    ['inherited', acl([e('d1', 'aendern')]), 'f1', 'rwd', ''],
    ['inherited and own rights add up', acl([e('jeder', 'lesen')], [e('d1', 'aendern')]), 'f1', 'rwd', 'r'],
    ['own allow before inherited deny', acl([e('d1', null, 'voll')], [e('p1', 'lesen')]), 'f1', 'r', ''],
    ['own allow Lesen before inherited deny Lesen, the inherited Ändern still counts', acl([e('d1', 'aendern'), e('p1', null, 'lesen')], [e('p1', 'lesen')]), 'f1', 'rwd', ''],
    ['own deny before inherited allow', acl([e('d1', 'voll')], [e('p1', null, 'lesen')]), 'f1', '', ''],
    ['share Lesen limits NTFS Vollzugriff', acl([e('d1', 'voll')], [], [e('jeder', 'lesen')]), 'f0', 'r', ''],
    ['NTFS Lesen limits share Vollzugriff', acl([e('d1', 'lesen')], [], [e('jeder', 'voll')]), 'f0', 'r', ''],
    ['share Ändern: nobody changes permissions over the network', acl([e('d1', 'voll')], [], [e('jeder', 'aendern')]), 'f0', 'rwd', ''],
    ['deny in the share', acl([e('d1', 'voll')], [], [e('jeder', 'voll'), e('g1', null, 'lesen')]), 'f0', '', ''],
    ['the share counts for subfolders', acl([], [e('d1', 'aendern')], [e('jeder', 'lesen')]), 'f1', 'r', ''],
    // „Vollzugriff“ also contains „Unterordner und Dateien löschen“, which denying „Ändern“ does not cover.
    ['inherited: deny Ändern, allow Vollzugriff, own Lesen', acl([e('d1', 'voll'), e('p1', null, 'aendern')], [e('p1', 'lesen')]), 'f1', 'rdp', ''],
  ];
  for (const [name, list, f, ada, ben] of cases) {
    it(name, () => {
      const st = base({ acl: list });
      expect([rightsOf(st, 'p1', f), rightsOf(st, 'p2', f)]).toEqual([ada, ben]);
    });
  }

  it('at the server itself only NTFS counts', () => {
    const st = base({ acl: acl([e('d1', 'voll')], [], []) });
    expect([rightsOf(st, 'p1', 'f0'), rightsOf(st, 'p1', 'f0', true)]).toEqual(['', 'rwdp']);
  });

  it('broken inheritance: only own entries', () => {
    const st = base({ acl: acl([e('d1', 'voll')], [e('p1', 'lesen')]), inherit: { f1: false } });
    expect(rightsOf(st, 'p1', 'f1')).toBe('r');
  });

  it('names the entry that decides, the way to it and what it beats', () => {
    const st = base({ acl: acl([e('d1', 'aendern')], [e('g1', null, 'aendern')]) });
    expect(reason(st, access(st, 'p1', 'f0', 'w'))).toBe('NTFS: Zulassen „Ändern“ für „DL-X“ (über „G-A“). Freigabe: Zulassen „Vollzugriff“ für „Jeder“.');
    expect(reason(st, access(st, 'p1', 'f1', 'r'))).toBe('NTFS: Verweigern „Ändern“ für „G-A“. In „Ändern“ steckt auch das Lesen. Verweigern geht hier vor Zulassen. Freigabe: Zulassen „Vollzugriff“ für „Jeder“.');
    expect(reason(st, access(st, 'p1', 'f1', 'w'))).toMatch(/^Schon das Öffnen des Ordners geht nicht\. NTFS: Verweigern/);
    expect(reason(st, access(st, 'p2', 'f0', 'r', true))).toBe('NTFS: Kein Eintrag erlaubt Ben das Lesen. Direkt am Server zählt die Freigabe nicht.');
    expect(reason(st, access(st, 'p1', 'f1', 'r'), true)).toBe('NTFS: Ein Eintrag verweigert es. Freigabe: Ein Eintrag erlaubt es.');
    const own = base({ acl: acl([e('d1', null, 'lesen')], [e('p1', 'lesen')]) });
    expect(reason(own, access(own, 'p1', 'f1', 'r'))).toContain('geht dem geerbten Verweigern vor');
  });

  it('trial and changes', () => {
    const st = base({ acl: acl([e('d1', 'lesen')]) });
    expect(attempt(st, 'p1', 'f0', 'r', false).text).toBe('Ada öffnet „Daten“ und sieht den Inhalt.');
    expect(attempt(st, 'p1', 'f0', 'd', false)).toMatchObject({ ok: false, text: 'Ada kann „a.txt“ nicht löschen: „Zugriff verweigert“.' });
    expect(attempt(st, 'p2', 'f0', 'd', false).text).toContain('kommt gar nicht erst');
    expect(changes(st, run(st, member('g1', 'p2')))).toEqual(['Ben in „Daten“: jetzt Lesen.', 'Ben in „Sub“: jetzt Lesen.']);
    expect(changes(st, run(st, right('share', 'jeder', null)))).toEqual(['Ada in „Daten“ über das Netzwerk: jetzt kein Zugriff.', 'Ada in „Sub“ über das Netzwerk: jetzt kein Zugriff.']);
    // The ways differed before and end at the same: told once.
    const differ = base({ acl: acl([e('d1', 'aendern')], [], [e('jeder', 'lesen')]) });
    expect(changes(differ, run(differ, right('f0', 'd1', null)))).toEqual(['Ada in „Daten“: jetzt kein Zugriff.', 'Ada in „Sub“: jetzt kein Zugriff.']);
    expect(changes(st, run(st, member('g2', 'p2')))).toEqual(['An den Rechten der Personen ändert sich dadurch nichts.']);
    expect(pathsOf(st, 'p1')).toEqual([{ g: 'g1', outer: ['d1'] }]);
  });
});

describe('actions', () => {
  it('sets, changes and removes entries', () => {
    let st = run(base(), right('f0', 'd1', 'lesen'), right('f0', 'd1', 'voll', 'deny'), right('f0', 'd1', 'aendern'));
    expect(st.acl.f0).toEqual([e('d1', 'aendern', 'voll')]);
    st = run(st, right('f0', 'd1', null), right('f0', 'd1', null, 'deny'));
    expect(st.acl.f0).toEqual([]);
  });

  it('breaking the inheritance with and without the entries', () => {
    const st = base({ acl: acl([e('d1', 'aendern'), e('p2', null, 'lesen')], [e('d1', 'lesen')]) });
    const copy = run(st, { type: 'inherit', f: 'f1', on: false, copy: true });
    expect(copy.acl.f1).toEqual([e('d1', 'aendern'), e('p2', null, 'lesen')]);
    expect(run(st, { type: 'inherit', f: 'f1', on: false, copy: false }).acl.f1).toEqual([e('d1', 'lesen')]);
    expect(rightsOf(run(copy, right('f0', 'd1', null)), 'p1', 'f1')).toBe('rwd'); // copies do not follow the folder above
  });

  it('nonsense returns the same state and never throws', () => {
    const st = base({ acl: acl([e('d1', 'lesen')]) });
    const junk = [undefined, null, NaN, 5, 'x', [], {}, { type: '__proto__' }, { type: 'right' },
      right('f0', 'd1', 'lesen'), right('f0', 'd1', '__proto__'), right('f0', 'd1', 'constructor'), right('f0', 'd1', undefined), right('__proto__', 'd1', 'lesen'), right('f9', 'd1', 'lesen'), right('f0', '__proto__', 'lesen'), right('f0', null, 'lesen'),
      right('f0', 'd1', 'lesen', '__proto__'), right(null, 'd1', 'lesen'), right(['f0'], 'd1', 'lesen'), right('f0', 'd1', ['voll']), right('f0', 'p1', null),
      member('g1', 'p1'), member('g1', 'g2'), member('d1', 'd1'), member('d1', 'jeder'), member('g1', 'p9'), member('jeder', 'p1'), member('__proto__', 'p1'), member('g1', 'p2', 1), member('g1', 'p2', 'ja'), member('g1', '__proto__'), member(null, null),
      { type: 'inherit', f: 'f1', on: true }, { type: 'inherit', f: 'f0', on: false }, { type: 'inherit', f: 'f1' }, { type: 'inherit', f: '__proto__', on: false }, { type: 'inherit', f: null, on: false }];
    for (const a of junk) expect(lab.apply(st, a) === st, JSON.stringify(a)).toBe(true);
  });
});

// ---- reference model: written independently, one sorted list of single entries per person ----

function reference(st, who, f, local) {
  const mine = new Set([who, 'jeder']);
  for (let i = 0; i < 3; i += 1) for (const g of Object.keys(st.members)) if (st.members[g].some((m) => mine.has(m))) mine.add(g);
  const BITS = { lesen: 1, aendern: 7, voll: 31 }; // 1 read, 2 write, 4 delete, 8 permissions, 16 delete children
  const mask = (lists) => {
    let granted = 0;
    let denied = 0;
    for (const list of lists) {
      for (const x of list) if (x.deny && mine.has(x.who)) denied |= BITS[x.deny] & ~granted;
      for (const x of list) if (x.allow && mine.has(x.who)) granted |= BITS[x.allow] & ~denied;
    }
    return granted;
  };
  const ntfs = mask(f !== 'f0' && st.inherit[f] ? [st.acl[f], st.acl.f0] : [st.acl[f]]);
  const share = local ? 31 : mask([st.acl.share]);
  const m = ntfs & share;
  if (!(m & 1)) return '';
  return `r${m & 2 ? 'w' : ''}${ntfs & 20 && share & 4 ? 'd' : ''}${m & 8 ? 'p' : ''}`;
}

function randomAction(st, r) {
  const one = (list) => list[Math.floor(r() * list.length)];
  const kind = r();
  if (kind < 0.55) return right(one(Object.keys(st.acl)), one(principals(st)), one([null, 'lesen', 'aendern', 'voll']), one(['allow', 'allow', 'deny']));
  if (kind < 0.85) return member(one(st.groups).id, one([...st.people, ...st.groups]).id, r() < 0.5);
  return { type: 'inherit', f: one(st.folders).id, on: r() < 0.5, copy: r() < 0.5 };
}

describe('random walks', () => {
  for (const t of tasks) {
    it(`${t.id}: agrees with the reference model, messages and goals never contradict each other`, () => {
      for (const seed of SEEDS.slice(0, 12)) {
        const r = createSeededRandom(seed * 77);
        const model = replay(lab, t, newRun('rechte', seed));
        let { state } = model;
        const log = [];
        for (let i = 0; i < 40; i += 1) {
          const a = randomAction(state, r);
          const next = lab.apply(state, a);
          if (next === state) continue;
          log.push(a);
          const news = changes(state, next);
          state = next;
          for (const p of state.people) {
            for (const f of state.folders) {
              for (const local of [false, true]) {
                const have = rightsOf(state, p.id, f.id, local);
                expect(have, `${t.id} ${seed} ${JSON.stringify(log)}`).toBe(reference(state, p.id, f.id, local));
                for (const x of 'rwdp') {
                  const tried = attempt(state, p.id, f.id, x, local, false);
                  expect(tried.ok).toBe(have.includes(x));
                  if (!tried.ok) expect(tried.why).toMatch(/Kein Eintrag|Verweigern/);
                }
              }
            }
          }
          const list = lab.status(state, t, model.vars);
          const goals = lab.goals(state, t, model.vars);
          if (isSolved(goals)) expect(list.filter((x) => x.kind === 'bad')).toEqual([]);
          if (t.mode !== 'frei' && !state.agdlp) expect(isSolved(goals)).toBe(!list.some((x) => x.kind === 'bad'));
          expect(new Set(list.map((x) => x.id)).size).toBe(list.length);
          const texts = [...news, ...list.flatMap((x) => [x.text, x.why ?? '', x.veiled ?? '']), ...goals.map((g) => g.text)].join('\n');
          expect(texts).not.toMatch(/undefined|null|NaN|\[object|\{|\}|\.\.| {2}|\(über \)/);
          if (t.mode === 'reparieren') for (const x of visibleStatus(lab, t, { ...model, state }, false)) if (x.kind === 'bad' && x.why) expect(x.why).not.toMatch(/DL-|„G-/); // names no entry
        }
        expect(replay(lab, t, { ...newRun('rechte', seed), log }).state).toEqual(state);
      }
    });
  }
});

describe('tasks', () => {
  const each = (id, fn) => { for (const seed of SEEDS) { const m = start(id, seed); fn(m.state, m.vars, `${id} seed ${seed}`); } };
  /** Everybody gets everything: never a solution. */
  it('„allow everything“ and „remove everything“ solve nothing', () => {
    for (const t of tasks.filter((x) => x.mode !== 'frei')) {
      each(t.id, (st, v, at) => {
        const all = run(st, right('share', 'jeder', 'voll'), ...st.folders.map((f) => right(f.id, 'jeder', 'voll')));
        expect(solved(t.id, all), at).toBe(false);
        const none = { ...st, acl: Object.fromEntries(Object.keys(st.acl).map((k) => [k, []])) };
        expect(solved(t.id, none), at).toBe(false);
      });
    }
  });

  it('every person and folder has a wanted level in tasks, none in free scenes', () => {
    for (const t of tasks) {
      const { state: st } = start(t.id);
      for (const p of st.people) for (const f of st.folders) expect(wantedLevel(st, p.id, f.id, false) !== undefined, `${t.id} ${p.name} ${f.name}`).toBe(t.mode !== 'frei');
    }
  });

  it('repairing: exactly the wanted fault, everything else is right at the start', () => {
    const first = { 're-r1': 2, 're-r2': 1, 're-r3': 2, 're-r4': 1, 're-r5': 1, 're-r8': 1 };
    for (const [id, n] of Object.entries(first)) each(id, (st, v, at) => expect(lab.status(st, task(id)).filter((x) => x.kind === 'bad').length, at).toBe(n));
  });

  it('b1: Ändern is too much, directly for the person works', () => each('re-b1', (st, v, at) => {
    const p = personId(st, v.azubi);
    expect(solved('re-b1', run(st, right('f0', group(st, v.dl), 'aendern'))), at).toBe(false);
    expect(solved('re-b1', run(st, right('f0', p, 'lesen'))), at).toBe(true);
  }));

  it('b2: AGDLP is checked, not only the result', () => each('re-b2', (st, v, at) => {
    const [gA, gB, dlA, dlB] = [v.gA, v.gB, v.dlA, v.dlB].map((x) => group(st, x));
    const short = run(st, right('f0', gA, 'aendern'), right('f0', gB, 'lesen')); // AGP
    expect(lab.goals(short, task('re-b2')).map((g) => g.ok), at).toEqual([true, true, true, false]);
    const people = run(st, right('f0', dlA, 'aendern'), right('f0', dlB, 'lesen'), ...st.members[gA].map((p) => member(dlA, p)), ...st.members[gB].map((p) => member(dlB, p)));
    expect(lab.goals(people, task('re-b2')).map((g) => g.ok), at).toEqual([true, true, false, false]);
  }));

  it('b3: denying Ändern locks out completely; an own deny does not help', () => each('re-b3', (st, v, at) => {
    const p = personId(st, v.p);
    const denied = run(st, right('f0', p, 'aendern', 'deny'));
    expect(rightsOf(denied, p, 'f0'), at).toBe('');
    expect(solved('re-b3', denied), at).toBe(false);
    expect(solved('re-b3', run(st, member(group(st, v.gA), p, false), right('f0', p, 'lesen'))), at).toBe(true);
  }));

  it('b4: denying the other team works, too; copying the inherited entries does not', () => each('re-b4', (st, v, at) => {
    const [fa, fb] = [folder(st, v.ordnerA), folder(st, v.ordnerB)];
    const [dA, dB] = [group(st, v.dlA), group(st, v.dlB)];
    const give = [right(fa, dA, 'aendern'), right(fb, dB, 'aendern')];
    expect(solved('re-b4', run(st, ...give, right(fa, dB, 'voll', 'deny'), right(fb, dA, 'voll', 'deny'))), at).toBe(true);
    expect(solved('re-b4', run(st, ...give, { type: 'inherit', f: fa, on: false, copy: true }, { type: 'inherit', f: fb, on: false, copy: true })), at).toBe(false);
  }));

  it('r3: NTFS cannot make up for the share; Vollzugriff in the share is fine', () => each('re-r3', (st, v, at) => {
    expect(solved('re-r3', run(st, right(folder(st, v.ordnerA), 'jeder', 'voll'))), at).toBe(false);
    expect(solved('re-r3', run(st, right('share', 'jeder', 'voll'))), at).toBe(true);
  }));

  it('r4: taking the reading away from everybody is no solution', () => each('re-r4', (st, v, at) => {
    expect(solved('re-r4', run(st, right('f0', group(st, v.alle), null))), at).toBe(false);
  }));

  it('r5: removing the deny works, a stronger allow does not', () => each('re-r5', (st, v, at) => {
    const f = folder(st, v.ordner);
    expect(solved('re-r5', run(st, right(f, group(st, v.dl), null, 'deny'))), at).toBe(true);
    expect(solved('re-r5', run(st, right(f, personId(st, v.p), 'voll'))), at).toBe(false);
  }));

  it('r7: Jeder with Lesen is enough for the readers; limiting only the share changes nothing', () => each('re-r7', (st, v, at) => {
    const dlA = group(st, v.dlA);
    expect(solved('re-r7', run(st, right('f0', 'jeder', 'lesen'), right('f0', dlA, 'aendern'))), at).toBe(true);
    expect(solved('re-r7', run(st, right('share', group(st, v.dlB), null))), at).toBe(false);
    expect(lab.status(st, task('re-r7')).filter((x) => x.kind === 'bad').every((x) => x.text.includes('direkt am Server')), at).toBe(true);
  }));

  it('r8: lowering the entry hits the other team', () => each('re-r8', (st, v, at) => {
    expect(solved('re-r8', run(st, right(folder(st, v.ordner), group(st, v.dlA), 'lesen'))), at).toBe(false);
  }));

  it('free scenes start without a message', () => {
    for (const id of ['re-f1', 're-f2']) each(id, (st, v, at) => expect(lab.status(st, task(id)), at).toEqual([]));
  });

  it('free: an empty list is explained, a person in a list is named', () => {
    const { state: st } = start('re-f1');
    expect(lab.status(run(st, right('share', 'jeder', null)), task('re-f1'))[0]).toMatchObject({ kind: 'warn', id: 'niemand-f0' });
    expect(lab.status(run(st, right('f0', 'p1', 'lesen')), task('re-f1'))[0].text).toMatch(/steht direkt in der NTFS-Liste/);
  });

  it('the server itself counts in every task: r3 and b5 with Vollzugriff in NTFS, b1 limited only by the share', () => {
    const local = (id, st) => lab.status(st, task(id)).filter((x) => x.kind === 'bad').every((x) => x.text.includes('direkt am Server')) && !solved(id, st);
    each('re-r3', (st, v, at) => expect(local('re-r3', run(st, right(folder(st, v.ordnerA), group(st, v.dl), 'voll'), right('share', 'jeder', 'aendern'))), at).toBe(true));
    each('re-b5', (st, v, at) => expect(local('re-b5', run(st, ...lab.create(task('re-b5'), Number(at.split(' ').at(-1))).solution, right(folder(st, 'Vorlagen'), group(st, v.dlV), 'voll'))), at).toBe(true));
    each('re-b1', (st, v, at) => {
      const [dl, change] = [group(st, v.dl), st.acl.f0[0].who];
      expect(local('re-b1', run(st, right('f0', dl, 'aendern'), right('share', 'jeder', null), right('share', dl, 'lesen'), right('share', change, 'aendern'))), at).toBe(true);
    });
  });

  it('hints: r4 compares with a folder that is closed for this person, r3 names a folder where the ways differ', () => {
    each('re-r4', (st, v, at) => expect(rightsOf(st, personId(st, v.neugier), folder(st, v.gut)), at).toBe(''));
    each('re-r3', (st, v, at) => expect([false, true].map((x) => access(st, personId(st, v.kollege), folder(st, v.ordnerA), 'w', x).ok), at).toEqual([false, true]));
  });

  it('r4, b4, b5: the last hint also works after the inherited entries were taken over', () => {
    for (const id of ['re-r4', 're-b4', 're-b5']) {
      each(id, (st, v, at) => {
        const { solution } = lab.create(task(id), Number(at.split(' ').at(-1)));
        const tried = run(st, ...solution.map((a) => (a.type === 'inherit' ? { ...a, copy: true } : a)));
        expect(solved(id, tried), at).toBe(false);
        const all = group(st, 'DL-Daten-Lesen');
        expect(solved(id, run(tried, ...solution.filter((a) => a.type === 'inherit').map((a) => right(a.f, all, null)))), at).toBe(true);
      });
    }
  });

  it('a problem at the server itself is told if it hits somebody else than over the network', () => each('re-b4', (st, v, at) => {
    const f = folder(st, v.ordnerA);
    const strangers = st.members[st.groups.find((g) => g.name === `G-${v.teamB}`).id];
    const texts = lab.status(run(st, right('share', strangers[0], 'lesen', 'deny')), task('re-b4')).map((x) => x.text);
    const name = st.people.find((p) => p.id === strangers[0]).name;
    expect(texts.some((x) => x.includes(name) && x.includes('direkt am Server') && x.includes(st.folders.find((y) => y.id === f).name)), at).toBe(true);
  }));

  it('b3: the last hint also works after denying', () => each('re-b3', (st, v, at) => {
    const p = personId(st, v.p);
    const tried = run(st, right('f0', p, 'aendern', 'deny'), member(group(st, v.gA), p, false), member(group(st, v.gP), p));
    expect(solved('re-b3', tried), at).toBe(false);
    expect(solved('re-b3', run(tried, right('f0', p, null, 'deny'))), at).toBe(true);
  }));

  it('deleting through Vollzugriff in the folder needs only Ändern in the share', () => {
    const { state } = start('re-f2');
    const p = state.people[0].id;
    const st = { ...state, inherit: { ...state.inherit, f1: true }, acl: { ...state.acl, share: [{ who: 'jeder', allow: 'aendern', deny: null }], f0: [{ who: 'jeder', allow: 'voll', deny: null }, { who: p, allow: null, deny: 'aendern' }], f1: [{ who: p, allow: 'lesen', deny: null }] } };
    expect(rightsOf(st, p, 'f1')).toBe(reference(st, p, 'f1', false));
    expect(rightsOf(st, p, 'f1')).toBe('rd');
    expect(reason(st, access(st, p, 'f1', 'd'))).toContain('Freigabe: Zulassen „Ändern“');
  });

  it('level names in the texts match the levels', () => {
    expect(LEVELS).toEqual({ lesen: 'r', aendern: 'rwd', voll: 'rwdp' });
    for (const t of tasks) for (const text of [t.brief, ...(t.hints ?? []), ...Object.values(t.debrief ?? {})]) expect(fillText(text, start(t.id).vars)).not.toMatch(/\{|[–—]/);
  });
});
