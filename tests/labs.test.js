// Every lab of the Werkstatt: content files (data/labs) and proof that every task is unsolved at the
// start and solved by the stored solution, for many random variants. One lab only: npx vitest run tests/labs.test.js -t netzwerk
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { LABS, labText } from '../js/labs/registry.js';
import { replay, newRun, fillText, isSolved, visibleStatus, appendAction } from '../js/labs/engine.js';
import { normalizeLabs } from '../js/labs/store.js';
import { JOB_IDS, topicsForJob } from '../js/curriculum.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const topics = new Set(read('data/topics.json').map((t) => t.id));
const noteTopics = new Set(readdirSync(new URL('../data/notes/', import.meta.url)).filter((f) => f.endsWith('.json')).flatMap((f) => read(`data/notes/${f}`).map((n) => n.topic)));
const SEEDS = Array.from({ length: 200 }, (_, i) => (i < 100 ? i + 1 : 1 + ((i * 7919 * 104729) % 2147483000)));
const MODES = ['bauen', 'reparieren', 'frei'];

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); }
  return o;
}
const isText = (v, min) => typeof v === 'string' && v.trim().length >= min;

describe('Werkstatt registry', () => {
  it('has unique labs with known topics', () => {
    expect(new Set(LABS.map((l) => l.id)).size).toBe(LABS.length);
    for (const l of LABS) {
      for (const t of l.topics) expect(topics.has(t), `${l.id}: ${t}`).toBe(true);
      for (const k of ['short', 'title', 'icon', 'text']) expect(isText(l[k], 1), `${l.id}.${k}`).toBe(true);
    }
  });

  it('the description does not promise RAID to jobs without that topic', () => {
    const lab = LABS.find((l) => l.id === 'speicher');
    expect(labText(lab, new Set(lab.topics))).toMatch(/RAID.*Sicherungen/);
    expect(labText(lab, new Set(['sicherheit.backup']))).toMatch(/^Sicherungen/);
    for (const l of LABS) for (const t of Object.keys(l.textWithout ?? {})) expect(l.topics).toContain(t);
  });

  it('lists exactly the files in data/labs, task ids are unique across labs', () => {
    expect(readdirSync(new URL('../data/labs/', import.meta.url)).sort()).toEqual(LABS.map((l) => `${l.id}.json`).sort());
    const ids = LABS.flatMap((l) => read(`data/labs/${l.id}.json`).tasks.map((t) => t.id));
    expect(new Set(ids).size).toBe(ids.length);
  });
});

for (const entry of LABS) {
  describe(`lab ${entry.id}`, async () => {
    let content = { tasks: [] };
    let lab = null;
    let missing = null;
    try {
      content = read(`data/labs/${entry.id}.json`);
      ({ lab } = await import(`../js/labs/${entry.id}.js`));
    } catch (e) { missing = e; }

    it('exists', () => { expect(missing).toBeNull(); });

    it('content is complete', () => {
      expect(content.lab).toBe(entry.id);
      expect(content.simplifications.length).toBeGreaterThan(0);
      for (const x of content.simplifications) expect(isText(x.text ?? x, 20) && (!x.topic || entry.topics.includes(x.topic)), JSON.stringify(x)).toBe(true);
      for (const t of content.tasks) {
        const at = `${entry.id}/${t.id}`;
        expect(/^[a-z][a-z0-9-]{1,40}$/.test(t.id), at).toBe(true);
        expect(MODES.includes(t.mode), at).toBe(true);
        expect(topics.has(t.topic) && noteTopics.has(t.topic), `${at} topic`).toBe(true);
        expect(entry.topics.includes(t.topic), `${at} topic in registry`).toBe(true);
        expect(isText(t.title, 5), `${at} title`).toBe(true);
        expect(isText(t.brief, 40), `${at} brief`).toBe(true);
        if (t.mode === 'frei') continue;
        expect([1, 2, 3].includes(t.level), `${at} level`).toBe(true);
        expect(t.hints.length === 3 && t.hints.every((x) => isText(x, 25)), `${at} hints`).toBe(true);
        for (const k of ['problem', 'why', 'exam']) expect(isText(t.debrief[k], 40), `${at} debrief.${k}`).toBe(true);
      }
    });

    it('has the minimum number of tasks in three levels', () => {
      const of = (mode) => content.tasks.filter((t) => t.mode === mode);
      expect(of('bauen').length).toBeGreaterThanOrEqual(4);
      expect(of('reparieren').length).toBeGreaterThanOrEqual(6);
      expect(of('frei').length).toBeGreaterThanOrEqual(1);
      expect(new Set(content.tasks.filter((t) => t.level).map((t) => t.level)).size).toBe(3);
      expect(content.tasks[0].level).toBe(1);
      expect(content.tasks[0].mode).toBe('bauen');
    });

    it('every job that sees the lab gets a task and a free scene', () => {
      for (const job of JOB_IDS) {
        const mine = topicsForJob(job);
        if (!entry.topics.some((t) => mine.has(t))) continue;
        const tasks = content.tasks.filter((t) => mine.has(t.topic));
        expect(tasks.some((t) => t.mode === 'frei') && tasks.some((t) => t.mode !== 'frei'), `${job}`).toBe(true);
      }
    });

    for (const task of content.tasks) {
      it(`${task.id}: ${SEEDS.length} variants are ${task.mode === 'frei' ? 'valid' : 'unsolved at first and solvable'}`, () => {
        const texts = [task.brief, ...(task.hints ?? []), ...Object.values(task.debrief ?? {})];
        const starts = new Set();
        for (const seed of SEEDS) {
          const at = `${task.id} seed ${seed}`;
          const run = newRun(entry.id, seed);
          const m = deepFreeze(replay(lab, task, run));
          expect(JSON.stringify(lab.create(task, seed)), `${at}: same seed, same variant`).toBe(JSON.stringify(lab.create(task, seed)));
          expect(JSON.parse(JSON.stringify(m.state)), `${at}: plain JSON`).toEqual(m.state);
          starts.add(JSON.stringify([m.start, m.vars]));
          for (const text of texts) {
            const filled = fillText(text, m.vars);
            expect(/\{[a-zA-Z]\w*\}|undefined|NaN|\[object|null/.test(filled), `${at}: ${filled}`).toBe(false);
          }
          const checkStatus = (state) => {
            const list = lab.status(state, task, m.vars);
            expect(new Set(list.map((s) => s.id)).size, `${at}: status ids unique`).toBe(list.length);
            for (const s of list) {
              expect(['bad', 'warn', 'ok'].includes(s.kind) && isText(s.text, 3), `${at}: status ${s.id}`).toBe(true);
              if (s.kind !== 'ok') expect(isText(s.why, 15), `${at}: status ${s.id} needs a reason`).toBe(true);
              expect(/undefined|NaN|\[object|Infinity/.test(`${s.text}${s.why ?? ''}`), `${at}: ${s.text} ${s.why}`).toBe(false);
            }
            return list;
          };
          const before = checkStatus(m.state);
          for (const junk of [{ type: 'gibt-es-nicht' }, { type: 'constructor' }, { type: '' }]) expect(lab.apply(m.state, junk) === m.state, `${at}: junk`).toBe(true);
          if (task.mode === 'frei') { expect(lab.goals(m.state, task, m.vars), at).toEqual([]); continue; }

          expect(isSolved(lab.goals(m.state, task, m.vars)), `${at}: already solved`).toBe(false);
          if (task.mode === 'reparieren') expect(before.some((s) => s.kind !== 'ok'), `${at}: no symptom`).toBe(true);
          expect(m.solution.length, at).toBeGreaterThan(0);
          let state = m.state;
          let log = [];
          for (const a of m.solution) {
            const next = lab.apply(state, a); // must not throw
            expect(next === state, `${at}: useless step ${JSON.stringify(a)}`).toBe(false);
            state = deepFreeze(next);
            log = appendAction(log, a);
          }
          const goals = lab.goals(state, task, m.vars);
          expect(goals.filter((g) => !g.ok).map((g) => g.text), `${at}: solution fails`).toEqual([]);
          checkStatus(state);
          expect(visibleStatus(lab, task, { ...m, state }, true).length, at).toBeGreaterThanOrEqual(0);
          // Stored and loaded again, the run gives the same state.
          const stored = normalizeLabs(JSON.parse(JSON.stringify({ runs: { [task.id]: { ...run, log } } }))).runs[task.id];
          expect(JSON.stringify(replay(lab, task, stored).state), `${at}: replay`).toBe(JSON.stringify(state));
        }
        if (task !== content.tasks[0] && task.mode !== 'frei') expect(starts.size, `${task.id}: different variants`).toBeGreaterThan(20);
      });
    }
  });
}
