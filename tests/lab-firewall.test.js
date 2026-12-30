// Firewall lab: rule evaluation, stateful and stateless, goals over all packets, repairs, random runs.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { lab, walk, connect, explain, scan, idleReason, ruleText, objectsOf, MAX_RULES, RULE_SERVICES } from '../js/labs/firewall.js';
import { isSolved, visibleStatus, fillText } from '../js/labs/engine.js';

const { tasks } = JSON.parse(readFileSync(new URL('../data/labs/firewall.json', import.meta.url), 'utf8'));
const task = (id) => tasks.find((t) => t.id === id);
const start = (id, seed = 1) => lab.create(task(id), seed).state;
const run = (state, ...actions) => actions.reduce((st, a) => lab.apply(st, a), state);
const add = (src, dst, svc, act = 'allow', side = 'req') => ({ type: 'add', src, dst, svc, side, act });
const solved = (state) => isSolved(lab.goals(state));
const goal = (state, id) => lab.goals(state).find((g) => g.id === id).ok;
const findRule = (state, test) => state.rules.find(test);
/** Empty rule list on the devices of a task. */
const empty = (id) => { const st = start(id); return run(st, ...st.rules.map((r) => ({ type: 'delete', id: r.id }))); };
const conn = (src, dst, svc) => ({ src, dst, svc });

describe('rules', () => {
  it('default deny without any rule', () => {
    const st = empty('fw-frei-dmz');
    const c = connect(st, conn('net', 'web', 'https'));
    expect(c.ok).toBe(false);
    expect(c.req.hit).toBe(-1);
    expect(explain(st, c)).toContain('Default Deny');
  });

  it('the first match decides, not the most special rule', () => {
    const base = empty('fw-frei-dmz');
    const st = run(base, add('any', 'web', 'ssh', 'deny'), add('admin', 'web', 'ssh'));
    expect(connect(st, conn('admin', 'web', 'ssh')).req).toMatchObject({ hit: 0, allow: false });
    const swapped = run(st, { type: 'move', id: st.rules[1].id, by: -1 });
    expect(connect(swapped, conn('admin', 'web', 'ssh')).req).toMatchObject({ hit: 0, allow: true });
    expect(connect(swapped, conn('pc', 'web', 'ssh')).req).toMatchObject({ hit: 1, allow: false });
  });

  it('source, destination, service and switch must all fit', () => {
    const st = run(empty('fw-frei-dmz'), add('lan', 'net', 'https'));
    const steps = (p) => walk(st, { rep: false, ...p }).steps;
    expect(steps(conn('web', 'net', 'https'))).toEqual(['src']);
    expect(steps(conn('pc', 'web', 'https'))).toEqual(['dst']);
    expect(steps(conn('pc', 'net', 'http'))).toEqual(['svc']);
    expect(steps(conn('pc', 'net', 'https'))).toEqual([null]);
    const off = run(st, { type: 'toggle', id: st.rules[0].id });
    expect(walk(off, { ...conn('pc', 'net', 'https'), rep: false })).toMatchObject({ steps: ['off'], hit: -1, allow: false });
  });

  it('a rule has a direction', () => {
    const st = run(empty('fw-frei-dmz'), add('lan', 'net', 'https'));
    expect(connect(st, conn('pc', 'net', 'https')).ok).toBe(true);
    expect(connect(st, conn('net', 'pc', 'https')).ok).toBe(false);
  });

  it('the same zone does not pass the firewall', () => {
    const st = empty('fw-frei-dmz');
    expect(connect(st, conn('pc', 'db', 'db'))).toMatchObject({ local: true, ok: true });
    expect(connect(st, conn('web', 'mail', 'ssh')).local).toBe(true);
    expect(explain(st, connect(st, conn('pc', 'db', 'db')))).toContain('derselben Zone');
  });

  it('stateful: answers come back; stateless: they need their own rule', () => {
    const full = run(empty('fw-frei-filter'), add('lan', 'net', 'https'));
    const c = connect(full, conn('pc', 'net', 'https'));
    expect(c.req.allow).toBe(true);
    expect(c.rep).toMatchObject({ hit: -1, allow: false });
    expect(c.ok).toBe(false);
    expect(connect(run(full, add('net', 'lan', 'https', 'allow', 'rep')), conn('pc', 'net', 'https')).ok).toBe(true);
    // wrong direction, request rule instead of answer rule, wrong service
    for (const bad of [add('lan', 'net', 'https', 'allow', 'rep'), add('net', 'lan', 'https'), add('net', 'lan', 'http', 'allow', 'rep')]) {
      expect(connect(run(full, bad), conn('pc', 'net', 'https')).ok).toBe(false);
    }
    expect(connect(run(full, { type: 'tracking', on: true }), conn('pc', 'net', 'https'))).toMatchObject({ ok: true, rep: null });
  });

  it('an answer rule does not open requests', () => {
    const st = run(empty('fw-frei-filter'), add('net', 'lan', 'https', 'allow', 'rep'));
    expect(connect(st, conn('net', 'pc', 'https')).req.allow).toBe(false);
  });

  it('names rules that never decide', () => {
    let st = run(empty('fw-frei-dmz'), add('lan', 'net', 'any'), add('pc', 'net', 'https', 'deny'), add('pc', 'db', 'db'));
    expect(idleReason(st, st.rules[0])).toBeNull();
    expect(idleReason(st, st.rules[1])).toBe('Greift nie: Regel 1 passt auf dieselben Pakete und steht weiter oben.');
    expect(idleReason(st, st.rules[2])).toContain('derselben Zone');
    st = run(st, { type: 'move', id: st.rules[1].id, by: -1 });
    expect(idleReason(st, st.rules[0])).toBeNull();
    // Two rules together; ports without a name keep a rule for all services alive.
    st = run(empty('fw-frei-dmz'), add('web', 'net', 'ssh'), add('mail', 'net', 'ssh'), add('dmz', 'net', 'ssh'));
    expect(idleReason(st, st.rules[2])).toBe('Greift nie: Die Regeln 1 und 2 passen auf dieselben Pakete und stehen weiter oben.');
    st = run(empty('fw-frei-filter'), ...RULE_SERVICES.map((x) => add('pc', 'net', x)), add('pc', 'net', 'any'));
    expect(idleReason(st, st.rules.at(-1))).toBeNull();
    st = run(empty('fw-frei-filter'), add('net', 'lan', 'https', 'allow', 'rep'), { type: 'tracking', on: true });
    expect(idleReason(st, st.rules[0])).toContain('von selbst zurück');
  });
});

describe('actions', () => {
  it('nonsense returns the same state and never throws', () => {
    const st = start('fw-frei-dmz');
    const id = st.rules[0].id;
    const good = { src: 'any', dst: 'web', svc: 'https', side: 'req', act: 'allow' };
    const junk = [null, undefined, 5, 'add', [], {}, { type: null }, { type: '__proto__' }, { type: 'add' },
      ...['src', 'dst', 'svc', 'side', 'act'].flatMap((k) => [null, NaN, 7, '', '__proto__', 'constructor', {}, ['any'], 'wan', 'other'].map((v) => ({ type: 'add', ...good, [k]: v }))),
      { type: 'add', ...good, side: 'rep' }, // no answer rules where answers come back by themselves
      { type: 'set', id: 99, ...good }, { type: 'set', id: String(id), ...good }, { type: 'set', id }, { type: 'delete', id: '1' }, { type: 'delete' }, { type: 'toggle', id: null },
      { type: 'move', id, by: -1 }, { type: 'move', id, by: 0 }, { type: 'move', id, by: 2 }, { type: 'move', id, by: NaN }, { type: 'move', id, by: '1' }, { type: 'move', id: st.rules.at(-1).id, by: 1 }, { type: 'move', by: 1 },
      { type: 'tracking' }, { type: 'tracking', on: true }, { type: 'tracking', on: 'no' }];
    for (const a of junk) expect(lab.apply(st, a), JSON.stringify(a)).toBe(st);
    const { id: sameId, src, dst, svc, side, act } = st.rules[0];
    expect(lab.apply(st, { type: 'set', id: sameId, src, dst, svc, side, act })).toBe(st);
    expect(lab.apply(start('fw-website'), { type: 'tracking', on: false }).stateful).toBe(true); // only in free scenes
    const filter = start('fw-frei-filter');
    expect(lab.apply(filter, { ...add('any', 'web', 'any'), side: 'rep' })).toBe(filter);
    // An answer rule from before stays an answer rule when the firewall starts to remember connections.
    const kept = run(filter, add('web', 'any', 'https', 'allow', 'rep'), { type: 'tracking', on: true });
    const rep = kept.rules.at(-1);
    expect(kept.stateful && lab.apply(kept, { ...rep, type: 'set' })).toBe(kept);
    expect(lab.apply(kept, { ...rep, type: 'set', act: 'deny' }).rules.at(-1)).toMatchObject({ side: 'rep', act: 'deny' });
  });

  it('keeps the limit, ids stay unique after deleting', () => {
    let st = empty('fw-frei-dmz');
    for (let i = 0; i < MAX_RULES + 3; i += 1) st = run(st, add('any', 'web', 'https'));
    expect(st.rules).toHaveLength(MAX_RULES);
    st = run(st, { type: 'delete', id: st.rules.at(-1).id }, add('any', 'web', 'https'));
    expect(new Set(st.rules.map((r) => r.id)).size).toBe(MAX_RULES);
  });
});

describe('orders: other right ways and tempting wrong ones', () => {
  const everything = add('any', 'any', 'any');

  it('allow everything, delete everything or deny everything never solves an order', () => {
    for (const t of tasks.filter((x) => x.mode !== 'frei')) {
      for (let seed = 1; seed <= 40; seed += 1) {
        const st = lab.create(t, seed).state;
        const cleared = run(st, ...st.rules.map((r) => ({ type: 'delete', id: r.id })));
        expect(solved(cleared), t.id).toBe(false);
        expect(solved(run(cleared, everything)), t.id).toBe(false);
        expect(solved(run(cleared, everything, add('any', 'any', 'any', 'allow'))), t.id).toBe(false);
        expect(solved(run(cleared, { ...everything, act: 'deny' })), t.id).toBe(false);
        // every service by name instead of "all": still too much
        const named = RULE_SERVICES.reduce((x, svc) => run(x, add('any', 'any', svc)), cleared);
        expect(solved(named), t.id).toBe(false);
      }
    }
  });

  it('website: one rule for all or one per zone; too wide is refused with an example', () => {
    const st = start('fw-website');
    expect(solved(run(st, add('any', 'web', 'https')))).toBe(true);
    expect(solved(run(st, add('net', 'web', 'https'), add('lan', 'web', 'https')))).toBe(true);
    expect(solved(run(st, add('any', 'dmz', 'https')))).toBe(true); // the web server is the only device there
    expect(solved(run(st, add('net', 'web', 'https')))).toBe(false);
    const wide = run(st, add('any', 'web', 'any'));
    expect(goal(wide, 'web')).toBe(true);
    expect(goal(wide, 'tight')).toBe(false);
    expect(lab.status(wide).find((x) => x.id === 'leak-wan-dmz-own').text).toContain('Internet → Webserver, HTTP (TCP 80)');
    // the same allowed twice or an extra deny at the end does no harm
    expect(solved(run(st, add('any', 'web', 'https'), add('any', 'web', 'https'), add('any', 'any', 'any', 'deny')))).toBe(true);
  });

  it('exception: deny above, or single permits instead of the zone; below it has no effect', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const { state } = lab.create(task('fw-ausnahme'), seed);
      const x = state.hosts.find((d) => !['net', 'pc', 'admin', 'web'].includes(d.id)).id;
      const lan = findRule(state, (r) => r.src === 'lan');
      expect(solved(run(state, add(x, 'net', 'any', 'deny')))).toBe(false);
      expect(solved(run(state, { type: 'delete', id: lan.id }, add('pc', 'net', 'https'), add('admin', 'net', 'https')))).toBe(true);
      expect(solved(run(state, { type: 'delete', id: lan.id }))).toBe(false);
      // denying the device everything also takes the website away (where the rule stands on top)
      const all = run(state, add(x, 'any', 'any', 'deny'), { type: 'move', id: state.next, by: -1 }, { type: 'move', id: state.next, by: -1 });
      expect(goal(all, 'ban')).toBe(true);
      expect(goal(all, 'web')).toBe(false);
    }
  });

  it('open port: delete, switch off or deny above are all right', () => {
    for (let seed = 1; seed <= 30; seed += 1) {
      const { state } = lab.create(task('fw-port-offen'), seed);
      const [id] = state.planted;
      const hole = findRule(state, (r) => r.id === id);
      expect(solved(run(state, { type: 'delete', id }))).toBe(true);
      expect(solved(run(state, { type: 'toggle', id }))).toBe(true);
      expect(solved(run(state, { type: 'set', id, ...hole, act: 'deny' }))).toBe(true);
      expect(solved(run(state, { type: 'set', id, ...hole, src: 'net', svc: 'https' }))).toBe(false);
    }
  });

  it('order: moving, deleting or switching off the block; an open "any" on top is refused', () => {
    for (let seed = 1; seed <= 30; seed += 1) {
      const { state } = lab.create(task('fw-reihenfolge'), seed);
      const [id] = state.planted;
      expect(solved(run(state, { type: 'delete', id }))).toBe(true);
      expect(solved(run(state, { type: 'toggle', id }))).toBe(true);
      expect(solved(run(state, { type: 'delete', id }, everything))).toBe(false);
    }
  });

  it('answers: a permit for all packets back in is refused', () => {
    for (let seed = 1; seed <= 30; seed += 1) {
      const { state, solution } = lab.create(task('fw-antwort'), seed);
      const st = run(state, ...solution);
      expect(solved(st)).toBe(true);
      expect(solved(run(state, everything))).toBe(false);
      expect(solved(run(st, add('net', 'lan', 'ssh', 'allow', 'rep')))).toBe(false); // unneeded answers count, too
    }
  });

  it('wide DMZ: deleting the rule breaks the database, the whole LAN is too much', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const { state } = lab.create(task('fw-dmz-offen'), seed);
      const [id] = state.planted;
      const none = run(state, { type: 'delete', id });
      expect(goal(none, 'db')).toBe(false);
      expect(goal(none, 'ban')).toBe(true);
      expect(solved(run(none, add('web', 'db', 'db')))).toBe(true);
      expect(solved(run(none, add('web', 'lan', 'db')))).toBe(false);
      expect(solved(run(none, add('dmz', 'db', 'db')))).toBe(false); // the mail server needs no database
      // a deny for the DMZ above the permit: the database stays cut off
      expect(solved(run(state, { type: 'set', id, src: 'dmz', dst: 'any', svc: 'any', side: 'req', act: 'deny' }, add('web', 'db', 'db')))).toBe(false);
    }
  });

  it('two faults: one repair is not enough', () => {
    const { state } = lab.create(task('fw-doppelt'), 3);
    expect(solved(run(state, { type: 'delete', id: 1 }))).toBe(false);
    expect(solved(run(state, { type: 'delete', id: 2 }))).toBe(false);
    expect(solved(run(state, { type: 'delete', id: 1 }, { type: 'delete', id: 2 }))).toBe(true);
  });
});

describe('repairs hide the cause', () => {
  it('nothing on the screen names the planted rule before the solution', () => {
    for (const t of tasks.filter((x) => x.mode === 'reparieren')) {
      for (let seed = 1; seed <= 40; seed += 1) {
        const { state, vars } = lab.create(t, seed);
        for (const x of visibleStatus(lab, t, { start: state, state, vars }, false)) {
          expect(x.why, t.id).toBeNull();
          expect(x.text, t.id).not.toMatch(/Regel|Reihenfolge|ausgeschaltet/);
        }
        const brief = fillText(t.brief, vars);
        for (const id of state.planted) if (t.scene !== 'late') expect(brief).not.toContain(ruleText(state, state.rules.find((r) => r.id === id)));
      }
    }
  });
});

describe('free scenes', () => {
  const ids = (st) => lab.status(st).map((x) => x.id);
  it('warn about what is dangerous in any network', () => {
    const st = start('fw-frei-dmz');
    expect(ids(st)).toEqual(['f-web', 'f-net']);
    expect(ids(run(st, add('net', 'pc', 'rdp')))).toContain('f-lan');
    expect(ids(run(st, add('net', 'web', 'ssh')))).toContain('f-admin');
    expect(ids(run(st, add('web', 'lan', 'smb')))).toContain('f-dmz');
    expect(ids(empty('fw-frei-dmz'))).toEqual(['f-none']);
    // Nothing gets through because of a rule: the fixed end must not be named as the only reason.
    const free = lab.create(task('fw-frei-dmz'), 1).state;
    const shut = { ...free, rules: [{ id: 'top', src: 'any', dst: 'any', svc: 'any', act: 'deny', side: 'req', on: true }, ...free.rules] };
    expect(lab.status(shut, task('fw-frei-dmz')).find((x) => x.id === 'f-none').why).toContain('erste passende Regel');
    expect(ids(run(st, { type: 'tracking', on: false }))).toEqual(['f-reply']);
  });
});

// ---- independent model: written from the note, not from the lab ----

const ZONE = { pc: 'lan', admin: 'lan', file: 'lan', db: 'lan', kasse: 'lan', praktikum: 'lan', drucker: 'lan', kamera: 'lan', web: 'dmz', mail: 'dmz', net: 'net' };
const fits = (o, host) => ({ any: true, [ZONE[host]]: true, [host]: true })[o] === true;
function referenceAllows(rules, from, to, svc, answer) {
  const active = rules.filter((r) => r.on && fits(r.src, from) && fits(r.dst, to) && (r.svc === 'any' || (r.svc === svc && r.side === (answer ? 'rep' : 'req'))));
  return active.length > 0 && active[0].act === 'allow';
}

describe('random runs', () => {
  it('agree with the model, replay equally, and never say solved next to a problem', () => {
    let a = 12345;
    const rnd = (n) => { a = (a * 1103515245 + 12345) % 2147483648; return Math.floor((a / 2147483648) * n); };
    const services = [...RULE_SERVICES, 'other'];
    for (const t of tasks) {
      for (let seed = 1; seed <= 12; seed += 1) {
        const { state: first, vars } = lab.create(t, seed);
        const before = JSON.stringify(first);
        let st = first;
        const log = [];
        for (let n = 0; n < 25; n += 1) {
          const objects = objectsOf(st);
          const id = st.rules[rnd(st.rules.length)]?.id;
          const svc = ['any', ...RULE_SERVICES][rnd(RULE_SERVICES.length + 1)];
          const fields = { src: objects[rnd(objects.length)], dst: objects[rnd(objects.length)], svc, side: !st.stateful && svc !== 'any' && rnd(2) ? 'rep' : 'req', act: rnd(4) ? 'allow' : 'deny' };
          const action = [{ type: 'add', ...fields }, { type: 'set', id, ...fields }, { type: 'toggle', id }, { type: 'delete', id }, { type: 'move', id, by: rnd(2) ? 1 : -1 }, { type: 'tracking', on: !st.stateful }][rnd(6)];
          st = lab.apply(st, action);
          log.push(action);

          const forward = (from, to, x) => ZONE[from] === ZONE[to] || (referenceAllows(st.rules, from, to, x, false) && (st.stateful || referenceAllows(st.rules, to, from, x, true)));
          const table = (works) => st.hosts.flatMap(({ id: from }) => st.hosts.filter((x) => x.id !== from).flatMap(({ id: to }) => services.map((x) => `${from} ${to} ${x} ${works(from, to, x)}`))).join('\n');
          const now = table((from, to, x) => connect(st, conn(from, to, x)).ok);
          expect(now).toBe(table(forward));

          const list = lab.status(st);
          const goals = lab.goals(st);
          const texts = [...list.flatMap((x) => [x.text, x.why ?? '', x.veiled ?? '']), ...goals.map((g) => g.text), ...st.rules.map((r) => `${ruleText(st, r)} ${idleReason(st, r) ?? ''}`)].join(' ');
          expect(texts).not.toMatch(/undefined|null|NaN|\[object|\{|\.\./);
          if (t.mode !== 'frei') {
            expect(solved(st)).toBe(!list.some((x) => x.kind === 'bad'));
            const { needs, leaks } = scan(st);
            expect(solved(st)).toBe(!leaks.length && needs.every((x) => !x.broken.length));
          }
          for (const r of st.rules) if (idleReason(st, r)) {
            // Taking away a rule that never decides changes nothing.
            const less = lab.apply(st, { type: 'delete', id: r.id });
            expect(table((from, to, x) => connect(less, conn(from, to, x)).ok)).toBe(now);
          }
        }
        expect(JSON.stringify(run(lab.create(t, seed).state, ...log))).toBe(JSON.stringify(st));
        expect(JSON.stringify(first)).toBe(before);
        expect(fillText([t.brief, ...(t.hints ?? []), ...Object.values(t.debrief ?? {})].join(' '), vars)).not.toMatch(/\{|undefined/);
      }
    }
  }, 60000);
});
