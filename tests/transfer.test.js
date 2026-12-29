import { describe, it, expect } from 'vitest';
import {
  EXPORT_FORMAT,
  buildProgressExport,
  parseProgressImport,
  buildCustomExport,
  parseCustomImport,
  mergeCustom,
  mergeProgress,
  mergeProject,
  mergeSummaryText, hasLocalData,
  normalizeCustom,
  exportFileName,
} from '../js/transfer.js';
import { addDays } from '../js/leitner.js';
import { createDefaultState, recordAnswer } from '../js/storage.js';
import { SCHEMA_VERSION } from '../js/config.js';

const topics = [
  { id: 'netzwerke.subnetting', area: 'Netzwerke', name: 'Subnetting', exams: ['AP1', 'AP2'] },
  { id: 'recht.datenschutz', area: 'Recht', name: 'Datenschutz', exams: ['AP1', 'AP2'] },
];
const topicIds = new Set(topics.map((t) => t.id));
const builtin = { questionIds: new Set(['net-0001']), cardIds: new Set(['fc-0001']) };
const q = (id, extra = {}) => ({
  id, exam: ['AP1'], topic: 'netzwerke.subnetting', difficulty: 1, type: 'single',
  question: `Frage ${id}?`, options: ['a', 'b'], answer: 0, points: 1, explanation: 'Weil a.', ...extra,
});
const card = (id, extra = {}) => ({ id, topic: 'recht.datenschutz', front: 'Vorne', back: 'Hinten', ...extra });
const now = new Date('2026-11-17T09:00:00Z');

describe('progress export', () => {
  it('wraps the state with format, kind, versions and date', () => {
    const state = recordAnswer(createDefaultState(), 'net-0001', true, now);
    const file = buildProgressExport(state, { now, appVersion: '9.9.9' });
    expect(file).toEqual({ format: EXPORT_FORMAT, version: 1, kind: 'fortschritt', appVersion: '9.9.9', exportedAt: now.toISOString(), data: state });
  });
  it('names files with the Berlin date', () => {
    expect(exportFileName('fortschritt', new Date('2026-11-17T23:30:00Z'))).toBe('prueffit-fortschritt-2026-11-18.json');
  });
});

describe('progress import', () => {
  it('round-trips an export', () => {
    const state = recordAnswer(createDefaultState(), 'net-0001', true, now);
    const text = JSON.stringify(buildProgressExport(state, { now }));
    const res = parseProgressImport(text);
    expect(res.ok).toBe(true);
    expect(res.state).toEqual(state);
  });
  it('migrates exports from older schema versions', () => {
    const old = { schemaVersion: 1, answers: { x: { attempts: 2, correct: 1 } }, settings: { theme: 'dark', dailyGoal: 30 } };
    const res = parseProgressImport(JSON.stringify({ format: EXPORT_FORMAT, version: 1, kind: 'fortschritt', data: old }));
    expect(res.ok).toBe(true);
    expect(res.state.schemaVersion).toBe(SCHEMA_VERSION);
    expect(res.state.answers.x).toEqual({ attempts: 2, correct: 1, lastAt: null });
    expect(res.state.settings.theme).toBe('dark');
    // Version 1 had no job; since schema 6 that is „no job yet“ (null), never „alle“.
    expect(res.state.settings.job).toBeNull();
    expect(res.state.settings.jobConfirmed).toBe(false);
  });
  it('also accepts a bare progress object', () => {
    const res = parseProgressImport(JSON.stringify(createDefaultState()));
    expect(res.ok).toBe(true);
  });
  it('rejects broken files with a German message', () => {
    for (const text of ['', 'kein json', '[]', '42', JSON.stringify({ format: 'anderes', data: {} }),
      JSON.stringify({ format: EXPORT_FORMAT, kind: 'fragen', data: {} }),
      JSON.stringify({ format: EXPORT_FORMAT, kind: 'fortschritt', data: 'x' })]) {
      const res = parseProgressImport(text);
      expect(res.ok, text).toBe(false);
      expect(res.errors.length).toBeGreaterThan(0);
      expect(res.state).toBeNull();
    }
  });
  it('rejects extremely nested data instead of throwing', () => {
    const deep = `${'['.repeat(200000)}${']'.repeat(200000)}`;
    expect(parseProgressImport(`{"schemaVersion":6,"exams":[{"x":${deep}}]}`).ok).toBe(false);
  });

  it('rejects data from a newer app version it cannot understand safely', () => {
    const res = parseProgressImport(JSON.stringify({ ...createDefaultState(), schemaVersion: SCHEMA_VERSION + 5 }));
    expect(res.ok).toBe(false);
    expect(res.errors.join()).toMatch(/neueren/);
  });
});

describe('custom questions import', () => {
  it('accepts the export format, a plain array and {questions, flashcards}', () => {
    const variants = [
      buildCustomExport({ questions: [q('my-1')], flashcards: [card('my-fc-1')] }, { now }),
      [q('my-1')],
      { questions: [q('my-1')], flashcards: [card('my-fc-1')] },
    ];
    for (const v of variants) {
      const res = parseCustomImport(JSON.stringify(v), { topicIds, builtin });
      expect(res.ok).toBe(true);
      expect(res.questions.map((x) => x.id)).toEqual(['my-1']);
    }
  });
  it('skips invalid items, id clashes with built-in content and duplicates, and reports them', () => {
    const data = {
      questions: [q('my-1'), q('net-0001'), q('my-1'), q('my-2', { topic: 'gibt.es.nicht' }), q('my-3', { answer: 7 })],
      flashcards: [card('fc-0001'), card('my-fc-1'), card('my-fc-2', { back: '' })],
    };
    const res = parseCustomImport(JSON.stringify(data), { topicIds, builtin });
    expect(res.ok).toBe(true);
    expect(res.questions.map((x) => x.id)).toEqual(['my-1']);
    expect(res.flashcards.map((x) => x.id)).toEqual(['my-fc-1']);
    const text = res.errors.join('\n');
    expect(text).toMatch(/net-0001/);
    expect(text).toMatch(/my-1.*doppelt/);
    expect(text).toMatch(/my-2/);
    expect(text).toMatch(/my-3/);
    expect(text).toMatch(/fc-0001/);
    expect(text).toMatch(/my-fc-2/);
  });
  it('fails if nothing usable is in the file', () => {
    expect(parseCustomImport('nope', { topicIds, builtin }).ok).toBe(false);
    expect(parseCustomImport('{}', { topicIds, builtin }).ok).toBe(false);
    expect(parseCustomImport(JSON.stringify([q('net-0001')]), { topicIds, builtin }).ok).toBe(false);
  });
  it('limits the file to a sensible size', () => {
    const many = Array.from({ length: 2001 }, (_, i) => q(`my-${i}`));
    const res = parseCustomImport(JSON.stringify(many), { topicIds, builtin });
    expect(res.ok).toBe(false);
    expect(res.errors.join()).toMatch(/höchstens/);
  });
});

describe('mergeCustom / normalizeCustom', () => {
  it('adds new items and replaces items with the same id', () => {
    const merged = mergeCustom(
      { questions: [q('a'), q('b')], flashcards: [card('c1')] },
      { questions: [q('b', { points: 5 }), q('c')], flashcards: [] },
    );
    expect(merged.questions.map((x) => [x.id, x.points])).toEqual([['a', 1], ['b', 5], ['c', 1]]);
    expect(merged.flashcards.map((x) => x.id)).toEqual(['c1']);
  });
  it('re-validates stored custom content and drops what no longer fits', () => {
    const stored = { v: 1, questions: [q('ok-1'), q('net-0001'), { kaputt: true }], flashcards: [card('ok-fc'), 'x'] };
    expect(normalizeCustom(stored, { topicIds, builtin })).toEqual({ v: 1, questions: [q('ok-1')], flashcards: [card('ok-fc')] });
    expect(normalizeCustom(null, { topicIds, builtin })).toEqual({ v: 1, questions: [], flashcards: [] });
  });
});

describe('project data in the progress export (since 2.6)', () => {
  const project = { checked: { 'a-echt': true, 'p-zeit': true }, points: { ap1: 72, project: 60 } };

  it('exports checklists and calculator points next to the progress and imports them again', () => {
    const file = buildProgressExport(createDefaultState(), { project });
    expect(file.project).toEqual(project);
    expect(file.data.project).toBeUndefined();
    const res = parseProgressImport(JSON.stringify(file));
    expect(res.ok).toBe(true);
    expect(res.project).toEqual(project);
  });

  it('leaves the field out when there is nothing to save, and older files import with project = null', () => {
    expect(buildProgressExport(createDefaultState(), { project: { checked: {}, points: {} } }).project).toBeUndefined();
    expect(buildProgressExport(createDefaultState()).project).toBeUndefined();
    expect(parseProgressImport(JSON.stringify(buildProgressExport(createDefaultState()))).project).toBeNull();
    expect(parseProgressImport(JSON.stringify(createDefaultState())).project).toBeNull();
  });

  it('carries the Fachgespräch self-ratings, even without checklists or points (since 2.14)', () => {
    const only = { checked: {}, points: {}, ratings: { 'fg-wahl': 'partly' } };
    const file = buildProgressExport(createDefaultState(), { project: only });
    expect(file.project).toEqual(only);
    expect(parseProgressImport(JSON.stringify(file)).project).toEqual(only);
  });

  it('drops invalid project entries but keeps the valid ones', () => {
    const file = buildProgressExport(createDefaultState());
    file.project = { checked: { 'a-echt': true, hack: true }, points: { ap1: 500, wiso: 70 } };
    expect(parseProgressImport(JSON.stringify(file)).project).toEqual({ checked: { 'a-echt': true }, points: { wiso: 70 } });
  });
});

describe('readiness history in the backup (2.12)', () => {
  it('is exported and imported again', () => {
    const state = { ...createDefaultState(), readinessHistory: [{ week: '2026-11-16', parts: { wiso: { percent: 70, grade: 3 } } }] };
    const res = parseProgressImport(JSON.stringify(buildProgressExport(state, { now: new Date('2026-11-23T10:00:00Z') })));
    expect(res.ok).toBe(true);
    expect(res.state.readinessHistory).toEqual(state.readinessHistory);
  });
});

describe('mergeProgress: two devices become one (since 2.23)', () => {
  const base = (patch = {}) => ({ ...createDefaultState(), ...patch });
  const answer = (attempts, correct, lastAt, extra = {}) => ({ attempts, correct, lastAt, lastCorrect: correct === attempts, ...extra });
  const today = '2026-12-05';

  it('keeps the newer entry per question, adds unknown ones and never sums attempts', () => {
    const local = base({ answers: {
      a: answer(3, 2, '2026-12-01T10:00:00.000Z'),
      b: answer(5, 5, '2026-12-04T10:00:00.000Z'),
      onlyLocal: answer(1, 1, '2026-11-01T10:00:00.000Z'),
    } });
    const incoming = base({ answers: {
      a: answer(4, 2, '2026-12-03T10:00:00.000Z', { retry: { step: 0, due: '2026-12-04' } }),
      b: answer(2, 1, '2026-12-02T10:00:00.000Z'),
      onlyOther: answer(2, 0, '2026-11-20T10:00:00.000Z'),
    } });
    const { state, stats } = mergeProgress(local, incoming, today);
    expect(state.answers.a).toEqual(incoming.answers.a);
    expect(state.answers.b).toEqual(local.answers.b);
    expect(Object.keys(state.answers).sort()).toEqual(['a', 'b', 'onlyLocal', 'onlyOther']);
    expect(stats).toMatchObject({ answersAdded: 1, answersUpdated: 1 });
  });

  it('same time stamp: more attempts win; entries without a time stamp lose against dated ones', () => {
    const t = '2026-12-01T10:00:00.000Z';
    const { state } = mergeProgress(
      base({ answers: { a: answer(2, 1, t), b: answer(9, 9, null) } }),
      base({ answers: { a: answer(3, 1, t), b: answer(1, 0, t) } }), today);
    expect(state.answers.a.attempts).toBe(3);
    expect(state.answers.b.attempts).toBe(1);
  });

  it('keeps the card with the later review (next due minus the interval of its box)', () => {
    // c1: local box 5 due 12-10 = reviewed 11-26; incoming box 1 due 12-05 = reviewed 12-04 (forgotten later).
    const local = base({ cards: { c1: { box: 5, nextDue: '2026-12-10' }, c2: { box: 2, nextDue: '2026-12-06' }, c3: { box: 3, nextDue: '2026-12-08' } } });
    const incoming = base({ cards: { c1: { box: 1, nextDue: '2026-12-05' }, c2: { box: 4, nextDue: '2026-12-08' }, c4: { box: 1, nextDue: '2026-12-02' } } });
    const { state, stats } = mergeProgress(local, incoming, today);
    expect(state.cards.c1).toEqual({ box: 1, nextDue: '2026-12-05' });
    expect(state.cards.c2).toEqual({ box: 2, nextDue: '2026-12-06' }); // local reviewed 12-04, incoming 12-01
    expect(state.cards.c3).toEqual(local.cards.c3);
    expect(state.cards.c4).toEqual(incoming.cards.c4);
    expect(stats).toMatchObject({ cardsAdded: 1, cardsUpdated: 1 });
  });

  it('joins the exams without duplicates, sorted by date', () => {
    const e1 = { date: '2026-11-01T09:00:00.000Z', exam: 'AP1', points: 60, max: 100, percent: 60, grade: 4 };
    const e2 = { date: '2026-11-20T09:00:00.000Z', exam: 'AP1', points: 80, max: 100, percent: 80, grade: 3 };
    const e3 = { date: '2026-11-10T09:00:00.000Z', exam: 'AP2', part: 'ga1', points: 70, max: 100, percent: 70, grade: 3 };
    const { state, stats } = mergeProgress(base({ exams: [e1, e2] }), base({ exams: [e1, e3] }), today);
    expect(state.exams).toEqual([e1, e3, e2]);
    expect(stats.examsAdded).toBe(1);
  });

  it('takes the higher count per day and rebuilds the streak from the joined days', () => {
    const local = base({ daily: { '2026-12-01': 5, '2026-12-03': 4, '2026-12-05': 2 }, streak: { current: 1, lastDay: '2026-12-05' } });
    const incoming = base({ daily: { '2026-12-02': 7, '2026-12-03': 9, '2026-12-04': 1, '2026-01-01': 3 }, streak: { current: 3, lastDay: '2026-12-04' } });
    const { state } = mergeProgress(local, incoming, today);
    expect(state.daily).toEqual({ '2026-12-01': 5, '2026-12-02': 7, '2026-12-03': 9, '2026-12-04': 1, '2026-12-05': 2 });
    expect(state.streak).toEqual({ current: 5, lastDay: '2026-12-05' });
  });

  it('never shortens a streak that is longer than the stored days show', () => {
    const local = base({ daily: { '2026-12-05': 1 }, streak: { current: 120, lastDay: '2026-12-05' } });
    const { state } = mergeProgress(local, base({ streak: { current: 2, lastDay: '2026-11-01' } }), today);
    expect(state.streak).toEqual({ current: 120, lastDay: '2026-12-05' });
    expect(mergeProgress(base(), base(), today).state.streak).toEqual({ current: 0, lastDay: null });
  });

  it('continues a long streak of one device with the day learned on the other one', () => {
    // `daily` only covers 90 days, the stored streak is longer: 120 days until yesterday + today.
    const daily = Object.fromEntries(Array.from({ length: 90 }, (_, i) => [addDays('2026-12-04', -i), 3]));
    const phone = base({ daily, streak: { current: 120, lastDay: '2026-12-04' } });
    const pc = base({ daily: { '2026-12-05': 1 }, streak: { current: 1, lastDay: '2026-12-05' } });
    expect(mergeProgress(phone, pc, '2026-12-05').state.streak).toEqual({ current: 121, lastDay: '2026-12-05' });
    expect(mergeProgress(pc, phone, '2026-12-05').state.streak).toEqual({ current: 121, lastDay: '2026-12-05' });
    // A day without learning in between still ends the streak.
    const gap = base({ daily: { '2026-12-03': 1 }, streak: { current: 120, lastDay: '2026-12-03' } });
    expect(mergeProgress(gap, pc, '2026-12-05').state.streak).toEqual({ current: 1, lastDay: '2026-12-05' });
  });

  it('days after today (wrong clock on the other device) cost neither the daily counts nor the streak', () => {
    const local = base({ daily: { '2026-12-04': 5, '2026-12-05': 7 }, streak: { current: 40, lastDay: '2026-12-05' } });
    const incoming = base({ daily: { '2031-01-01': 3 }, streak: { current: 1, lastDay: '2031-01-01' } });
    const { state } = mergeProgress(local, incoming, today);
    expect(state.daily).toEqual(local.daily);
    expect(state.streak).toEqual(local.streak);
  });

  it('ids that are also names of object methods are ordinary ids', () => {
    const incoming = base({ answers: { constructor: answer(1, 1, '2026-12-01T10:00:00.000Z') }, cards: { constructor: { box: 1, nextDue: '2026-12-01' } } });
    expect(mergeProgress(base(), incoming, today).stats).toMatchObject({ answersAdded: 1, cardsAdded: 1 });
  });

  it('keeps the settings of this device and fills only what is missing', () => {
    const local = base();
    local.settings = { ...local.settings, theme: 'dark', dailyGoal: 30, job: 'fisi', jobConfirmed: true, onboarded: true };
    const incoming = base();
    incoming.settings = { ...incoming.settings, theme: 'light', dailyGoal: 10, job: 'kits', jobConfirmed: true, onboarded: true, examTarget: { exam: 'AP2', day: '2027-04-27' } };
    const merged = mergeProgress(local, incoming, today).state.settings;
    expect(merged).toMatchObject({ theme: 'dark', dailyGoal: 30, job: 'fisi', jobConfirmed: true, examTarget: { exam: 'AP2', day: '2027-04-27' } });
    // A device without a confirmed job takes the job of the backup.
    expect(mergeProgress(base(), incoming, today).state.settings).toMatchObject({ job: 'kits', jobConfirmed: true });
  });

  it('joins the weekly readiness history (this device wins for the same week)', () => {
    const week = (w, percent) => ({ week: w, parts: { ap1: { percent, grade: 4 } } });
    const { state } = mergeProgress(
      base({ readinessHistory: [week('2026-11-23', 55), week('2026-11-30', 60)] }),
      base({ readinessHistory: [week('2026-11-16', 40), week('2026-11-30', 50)] }), today);
    expect(state.readinessHistory.map((e) => [e.week, e.parts.ap1.percent])).toEqual([['2026-11-16', 40], ['2026-11-23', 55], ['2026-11-30', 60]]);
    expect(mergeProgress(base(), base(), today).state.readinessHistory).toBeUndefined();
  });

  it('does not change its inputs, is idempotent and survives broken data', () => {
    const local = base({ answers: { a: answer(1, 1, '2026-12-01T10:00:00.000Z') }, cards: { c: { box: 2, nextDue: '2026-12-06' } }, daily: { '2026-12-04': 1 }, streak: { current: 1, lastDay: '2026-12-04' } });
    const incoming = base({ answers: { b: answer(2, 1, '2026-12-02T10:00:00.000Z') }, cards: { d: { box: 1, nextDue: '2026-12-03' } } });
    const before = JSON.stringify([local, incoming]);
    const once = mergeProgress(local, incoming, today);
    expect(JSON.stringify([local, incoming])).toBe(before);
    const twice = mergeProgress(once.state, incoming, today);
    expect(twice.state).toEqual(once.state);
    expect(twice.stats).toEqual({ answersAdded: 0, answersUpdated: 0, cardsAdded: 0, cardsUpdated: 0, examsAdded: 0 });
    expect(mergeProgress(local, null, today).state.answers).toEqual(local.answers);
    expect(mergeProgress(local, { answers: 'kaputt', cards: [1], exams: 'x', daily: null }, today).state.cards).toEqual(local.cards);
    expect(mergeProgress(undefined, incoming, today).state.answers).toEqual(incoming.answers);
  });
});

describe('hasLocalData', () => {
  it('sees training days and project data, not only answers', () => {
    const empty = createDefaultState();
    expect(hasLocalData(empty)).toBe(false);
    expect(hasLocalData(empty, { checked: {}, points: {} })).toBe(false);
    expect(hasLocalData({ ...empty, daily: { '2026-12-28': 12 } })).toBe(true);
    expect(hasLocalData(empty, { checked: {}, points: { ap1: 77 } })).toBe(true);
    expect(hasLocalData(recordAnswer(empty, 'net-0001', true))).toBe(true);
  });
});

describe('mergeProject (since 2.23)', () => {
  it('joins checklists, points and ratings; values of this device win', () => {
    const local = { checked: { 'a-echt': true }, points: { ap1: 72 }, ratings: { 'fg-wahl': 'yes' } };
    const incoming = { checked: { 'p-zeit': true }, points: { ap1: 50, wiso: 80 }, ratings: { 'fg-wahl': 'no' } };
    expect(mergeProject(local, incoming)).toEqual({
      checked: { 'a-echt': true, 'p-zeit': true }, points: { ap1: 72, wiso: 80 }, ratings: { 'fg-wahl': 'yes' },
    });
    expect(mergeProject(null, incoming)).toEqual(incoming);
    expect(mergeProject({ checked: {}, points: {} }, null)).toEqual({ checked: {}, points: {} });
  });
});

describe('mergeSummaryText (since 2.23)', () => {
  const zero = { answersAdded: 0, answersUpdated: 0, cardsAdded: 0, cardsUpdated: 0, examsAdded: 0 };
  it('names what comes in, with singular and plural', () => {
    expect(mergeSummaryText({ ...zero, answersAdded: 2, answersUpdated: 1, cardsUpdated: 1, examsAdded: 1 }))
      .toBe('Zusammenführen bringt 3 Fragen-Statistiken, 1 Karteikarte und 1 Prüfung neu oder mit neuerem Stand auf dieses Gerät; alles andere bleibt, wie es hier ist.');
    expect(mergeSummaryText({ ...zero, cardsAdded: 4 })).toContain('bringt 4 Karteikarten neu');
  });
  it('says so if nothing new comes in', () => {
    expect(mergeSummaryText(zero)).toContain('kommt nichts Neues dazu');
  });
});

describe('Werkstatt data in the backup (since 2.24)', () => {
  const at = '2026-12-01T10:00:00.000Z';
  const labs = {
    v: 1,
    solved: { 'netz-b1': { count: 2, help: 1, last: at } },
    runs: { 'netz-b2': { lab: 'netzwerk', seed: 7, log: [{ type: 'x' }], help: 0, done: false, demo: false, at } },
  };
  const state = recordAnswer(createDefaultState(), 'net-0001', true, now);
  const roundTrip = (options) => parseProgressImport(JSON.stringify(buildProgressExport(state, { now, ...options })));

  it('is exported and imported unchanged', () => {
    expect(roundTrip({ labs }).labs).toEqual(labs);
  });
  it('is left out if there is nothing, and missing in older backups', () => {
    expect('labs' in buildProgressExport(state, { now, labs: { v: 1, solved: {}, runs: {} } })).toBe(false);
    const res = roundTrip({});
    expect(res.ok).toBe(true);
    expect(res.labs).toBeNull();
  });
  it('broken lab data never blocks the import of the progress', () => {
    for (const bad of [null, 5, 'x', [], { solved: 3, runs: [] }, { solved: { 'netz-b1': { count: -1 } }, runs: { a: null } }]) {
      const file = { ...buildProgressExport(state, { now }), labs: bad };
      const res = parseProgressImport(JSON.stringify(file));
      expect(res.ok).toBe(true);
      expect(res.state.answers).toEqual(state.answers);
      expect(res.labs === null || (Object.keys(res.labs.solved).length === 0 && Object.keys(res.labs.runs).length === 0)).toBe(true);
    }
  });
  it('counts as data of this device and appears in the summary', () => {
    expect(hasLocalData(createDefaultState(), null, labs)).toBe(true);
    expect(hasLocalData(createDefaultState(), null, { v: 1, solved: {}, runs: {} })).toBe(false);
    expect(mergeSummaryText({ answers: 0, cards: 0, exams: 0, labs: 1 })).toContain('1 Werkstatt-Auftrag');
  });
});
