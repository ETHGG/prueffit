// Import/export of progress and custom questions as JSON files (Roadmap 0.4).
// Pure functions, no DOM access. Imported data always goes through the same
// migration/normalisation (progress) or validation (questions) as built-in data.

import { SCHEMA_VERSION, STORAGE_KEY } from './config.js';
import { loadState, normalizeState } from './storage.js';
import { validateQuestion, validateFlashcard } from './questions.js';
import { todayInBerlin, addDays, BOX_INTERVALS } from './leitner.js';
import { pruneDaily } from './stats.js';
import { parseProjectState } from './projectGuide.js';

export const EXPORT_FORMAT = 'prueffit-export';
export const EXPORT_VERSION = 1;
export const CUSTOM_KEY = 'prueffit.custom';
export const CUSTOM_VERSION = 1;
const MAX_CUSTOM_ITEMS = 2000;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function wrap(kind, data, { now = new Date(), appVersion = null } = {}) {
  return { format: EXPORT_FORMAT, version: EXPORT_VERSION, kind, appVersion, exportedAt: now.toISOString(), data };
}

function parseJson(text) {
  try {
    const value = JSON.parse(text);
    JSON.stringify(value); // extremely nested data can be parsed, but not written again (stack overflow)
    return { value };
  } catch {
    return { error: 'Die Datei enthält kein gültiges JSON.' };
  }
}

/** File name like prueffit-fortschritt-2026-11-17.json (date in Europe/Berlin). */
export function exportFileName(kind, now = new Date()) {
  return `prueffit-${kind}-${todayInBerlin(now)}.json`;
}

// ---------------------------------------------------------------- progress

/**
 * Progress export. Since 2.6 it can carry the project data (checklists, grade calculator) next to the
 * progress (`project`, outside `data`, so the progress schema stays unchanged).
 */
export function buildProgressExport(state, { project = null, ...options } = {}) {
  const out = wrap('fortschritt', state, options);
  if (project && ['checked', 'points', 'ratings'].some((k) => Object.keys(project[k] ?? {}).length)) {
    out.project = parseProjectState(JSON.stringify(project));
  }
  return out;
}

/**
 * Reads an exported progress file (or a bare progress object).
 * Older schema versions are migrated, unknown/invalid parts are dropped.
 * The optional project data (since 2.6) is checked like stored data; `project` is null if absent.
 * @returns {{ ok: boolean, state: object|null, project: object|null, errors: string[] }}
 */
export function parseProgressImport(text) {
  const fail = (msg) => ({ ok: false, state: null, project: null, errors: [msg] });
  const { value, error } = parseJson(text);
  if (error) return fail(error);
  if (!isPlainObject(value)) return fail('Die Datei ist kein PrüfFit-Fortschritt.');

  let data = value;
  let project = null;
  if ('format' in value) {
    if (value.format !== EXPORT_FORMAT) return fail('Die Datei stammt nicht aus PrüfFit.');
    if (value.kind !== 'fortschritt') return fail('Die Datei enthält keinen Fortschritt (sondern z. B. eigene Fragen).');
    data = value.data;
    if (isPlainObject(value.project)) project = parseProjectState(JSON.stringify(value.project));
  }
  if (!isPlainObject(data) || !Number.isInteger(data.schemaVersion)) return fail('Die Datei enthält keinen gültigen Fortschritt.');
  if (data.schemaVersion > SCHEMA_VERSION) {
    return fail('Der Fortschritt stammt aus einer neueren PrüfFit-Version. Bitte zuerst die App aktualisieren.');
  }

  // Reuse the regular start-up path: migrations + normalisation.
  const memory = new Map([[STORAGE_KEY, JSON.stringify(data)]]);
  const backend = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v), removeItem: (k) => memory.delete(k) };
  const { state, status } = loadState(backend);
  if (status === 'corrupt' || status === 'migration-failed') return fail('Der Fortschritt konnte nicht übernommen werden.');
  return { ok: true, state, project, errors: [] };
}

// ---------------------------------------------------------------- merge (since 2.23)

/** Day of the last review of a card: its due day minus the interval of its box (CLAUDE.md 6.1). */
const lastReviewDay = (card) => addDays(card.nextDue, -BOX_INTERVALS[card.box]);

/** True if the incoming answer entry is the newer one (later `lastAt`; same time: more attempts). */
function isNewerAnswer(incoming, local) {
  const a = incoming.lastAt ?? '';
  const b = local.lastAt ?? '';
  if (a !== b) return a > b;
  return incoming.attempts > local.attempts;
}

/**
 * Streak of the joined days, counted back from the last day. A stored streak that ends within this run
 * continues it with its full length (`daily` only covers 90 days), so it never gets shorter.
 */
function mergeStreak(local, incoming, daily, today) {
  const stored = [local, incoming].filter((s) => s.lastDay && s.lastDay <= today);
  const lastDay = stored.map((s) => s.lastDay).sort().at(-1) ?? null;
  if (!lastDay) return { current: 0, lastDay: null };
  let current = 0;
  for (let run = 0, day = lastDay; ; run += 1, day = addDays(day, -1)) {
    const ending = stored.filter((s) => s.lastDay === day);
    if (!ending.length && !(daily[day] > 0)) return { current, lastDay };
    current = Math.max(current, run + 1, ...ending.map((s) => run + s.current));
  }
}

/**
 * Joins the progress of this device (`local`) with an imported one (`incoming`) instead of replacing it.
 * Both devices usually share a history, so nothing is added up (that would count the shared part twice):
 * per question and per card the newer entry wins, exams are joined without duplicates, per day the
 * higher count is kept. Settings stay those of this device; only missing ones (job, exam target) are filled.
 * Pure function; both inputs go through the regular normalisation first.
 * @returns {{ state: object, stats: { answersAdded: number, answersUpdated: number, cardsAdded: number, cardsUpdated: number, examsAdded: number } }}
 */
export function mergeProgress(local, incoming, today = todayInBerlin()) {
  const a = normalizeState(local);
  const b = normalizeState(incoming);
  const stats = { answersAdded: 0, answersUpdated: 0, cardsAdded: 0, cardsUpdated: 0, examsAdded: 0 };

  const answers = { ...a.answers };
  for (const [id, entry] of Object.entries(b.answers)) {
    if (!Object.hasOwn(answers, id)) stats.answersAdded += 1;
    else if (isNewerAnswer(entry, answers[id])) stats.answersUpdated += 1;
    else continue;
    answers[id] = entry;
  }

  const cards = { ...a.cards };
  for (const [id, entry] of Object.entries(b.cards)) {
    if (!Object.hasOwn(cards, id)) stats.cardsAdded += 1;
    else if (lastReviewDay(entry) > lastReviewDay(cards[id])) stats.cardsUpdated += 1;
    else continue;
    cards[id] = entry;
  }

  const seen = new Set(a.exams.map((e) => JSON.stringify(e)));
  const added = b.exams.filter((e) => !seen.has(JSON.stringify(e)));
  stats.examsAdded = added.length;
  const exams = [...a.exams, ...added]
    .map((exam, index) => ({ exam, index }))
    .sort((x, y) => String(x.exam.date ?? '').localeCompare(String(y.exam.date ?? '')) || x.index - y.index)
    .map(({ exam }) => exam);

  const daily = { ...a.daily };
  for (const [day, count] of Object.entries(b.daily)) daily[day] = Math.max(daily[day] ?? 0, count);
  // Days after today (wrong clock on one device) must not push the real days out of the 90 days.
  const keptDaily = pruneDaily(daily, today);

  const weeks = new Map([...(b.readinessHistory ?? []), ...(a.readinessHistory ?? [])].map((e) => [e.week, e]));

  const settings = { ...a.settings };
  if (!a.settings.jobConfirmed && b.settings.job) {
    settings.job = b.settings.job;
    settings.jobConfirmed = b.settings.jobConfirmed;
  }
  settings.onboarded = a.settings.onboarded || b.settings.onboarded;
  settings.examTarget = a.settings.examTarget ?? b.settings.examTarget;

  const state = normalizeState({
    answers, cards, exams, daily: keptDaily,
    streak: mergeStreak(a.streak, b.streak, keptDaily, today),
    readinessHistory: [...weeks.values()],
    settings,
  });
  return { state, stats };
}

/** Joins the project data (checklists, grade calculator, Fachgespräch ratings); values of this device win. */
export function mergeProject(local, incoming) {
  const a = parseProjectState(JSON.stringify(local ?? null));
  const b = parseProjectState(JSON.stringify(incoming ?? null));
  const out = { checked: { ...b.checked, ...a.checked }, points: { ...b.points, ...a.points } };
  const ratings = { ...b.ratings, ...a.ratings };
  return Object.keys(ratings).length ? { ...out, ratings } : out;
}

/** Sentence for the preview and the toast: what a merge brings to this device. */
export function mergeSummaryText(stats) {
  const n = (count, one, many) => `${count} ${count === 1 ? one : many}`;
  const parts = [];
  const answers = stats.answersAdded + stats.answersUpdated;
  const cards = stats.cardsAdded + stats.cardsUpdated;
  if (answers) parts.push(n(answers, 'Fragen-Statistik', 'Fragen-Statistiken'));
  if (cards) parts.push(n(cards, 'Karteikarte', 'Karteikarten'));
  if (stats.examsAdded) parts.push(n(stats.examsAdded, 'Prüfung', 'Prüfungen'));
  if (!parts.length) return 'Dieses Gerät ist schon auf dem neueren Stand – beim Zusammenführen kommt nichts Neues dazu.';
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} und ${parts.at(-1)}` : parts[0];
  return `Zusammenführen bringt ${list} neu oder mit neuerem Stand auf dieses Gerät; alles andere bleibt, wie es hier ist.`;
}

// ---------------------------------------------------------------- custom questions

export function buildCustomExport(custom, options) {
  return wrap('fragen', { questions: custom.questions ?? [], flashcards: custom.flashcards ?? [] }, options);
}

/** Validates questions/cards; skips invalid ones, clashes with built-in ids and duplicates. */
function validateItems(questions, flashcards, { topicIds, builtin }) {
  const errors = [];
  const okQuestions = [];
  const okCards = [];
  const seen = new Set();
  questions.forEach((item, i) => {
    const label = isPlainObject(item) && typeof item.id === 'string' ? item.id : `Frage #${i + 1}`;
    const problems = validateQuestion(item, topicIds);
    if (!problems.length && builtin.questionIds.has(item.id)) problems.push('ID ist bereits durch eine mitgelieferte Frage belegt');
    if (!problems.length && seen.has(item.id)) problems.push('ID kommt doppelt vor');
    if (problems.length) {
      errors.push(`${label}: ${problems.join('; ')}`);
      return;
    }
    seen.add(item.id);
    okQuestions.push(item);
  });
  flashcards.forEach((item, i) => {
    const label = isPlainObject(item) && typeof item.id === 'string' ? item.id : `Karte #${i + 1}`;
    const problems = validateFlashcard(item, topicIds);
    if (!problems.length && builtin.cardIds.has(item.id)) problems.push('ID ist bereits durch eine mitgelieferte Karte belegt');
    if (!problems.length && seen.has(item.id)) problems.push('ID kommt doppelt vor');
    if (problems.length) {
      errors.push(`${label}: ${problems.join('; ')}`);
      return;
    }
    seen.add(item.id);
    okCards.push(item);
  });
  return { questions: okQuestions, flashcards: okCards, errors };
}

/**
 * Reads custom questions/flashcards. Accepted: PrüfFit export, a plain array of
 * questions, or { questions: [...], flashcards: [...] }.
 * @param {{ topicIds: Set<string>, builtin: { questionIds: Set<string>, cardIds: Set<string> } }} context
 */
export function parseCustomImport(text, context) {
  const fail = (msg) => ({ ok: false, fileError: true, questions: [], flashcards: [], errors: [msg] });
  const { value, error } = parseJson(text);
  if (error) return fail(error);

  let data = value;
  if (isPlainObject(value) && 'format' in value) {
    if (value.format !== EXPORT_FORMAT || value.kind !== 'fragen') return fail('Die Datei enthält keine eigenen Fragen.');
    data = value.data;
  }
  const questions = Array.isArray(data) ? data : isPlainObject(data) && Array.isArray(data.questions) ? data.questions : [];
  const flashcards = isPlainObject(data) && Array.isArray(data.flashcards) ? data.flashcards : [];
  if (!questions.length && !flashcards.length) return fail('Keine Fragen oder Karteikarten gefunden.');
  if (questions.length + flashcards.length > MAX_CUSTOM_ITEMS) {
    return fail(`Eine Datei darf höchstens ${MAX_CUSTOM_ITEMS} Fragen und Karten enthalten.`);
  }
  const res = validateItems(questions, flashcards, context);
  return { ok: res.questions.length + res.flashcards.length > 0, ...res };
}

/** Adds incoming items; an item with an existing id replaces the old one. */
export function mergeCustom(existing, incoming) {
  const merge = (a = [], b = []) => {
    const byId = new Map(a.map((x) => [x.id, x]));
    for (const x of b) byId.set(x.id, x);
    return [...byId.values()];
  };
  return {
    v: CUSTOM_VERSION,
    questions: merge(existing?.questions, incoming?.questions),
    flashcards: merge(existing?.flashcards, incoming?.flashcards),
  };
}

/** Validates stored custom content again (topics or built-in ids may have changed). */
export function normalizeCustom(stored, context) {
  if (!isPlainObject(stored)) return { v: CUSTOM_VERSION, questions: [], flashcards: [] };
  const questions = Array.isArray(stored.questions) ? stored.questions : [];
  const flashcards = Array.isArray(stored.flashcards) ? stored.flashcards : [];
  const res = validateItems(questions, flashcards, context);
  return { v: CUSTOM_VERSION, questions: res.questions, flashcards: res.flashcards };
}
