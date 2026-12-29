// Stored state of the Werkstatt (since 2.24), key `prueffit.labs`, separate from the progress:
//   { v: 1,
//     solved: { <task>: { count, help, last } },            help = best (lowest) help level, 0 = none … 3 = solution
//     runs:   { <task>: { lab, seed, log, help, done, demo, at } } }
// A run is stored as seed + list of actions; the state is computed again from them (engine.js).
// Pure functions, no DOM access. Broken parts are dropped, never thrown.

export const LABS_KEY = 'prueffit.labs';
export const LABS_BACKUP_KEY = 'prueffit.backup.labs';
export const MAX_LOG = 1000;
/** Newest runs that are kept. */
export const MAX_RUNS = 12;
const MAX_ACTION_CHARS = 1000;
const MAX_SOLVED = 1000;
export const MAX_SEED = 2 ** 31 - 1;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isId = (v) => typeof v === 'string' && /^[a-z][a-z0-9-]{1,40}$/.test(v);
const isHelp = (v) => Number.isInteger(v) && v >= 0 && v <= 3;
const isTime = (v) => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));
const isAction = (a) => isPlainObject(a) && typeof a.type === 'string' && JSON.stringify(a).length <= MAX_ACTION_CHARS;

export const emptyLabs = () => ({ v: 1, solved: {}, runs: {} });

/** Well-formed copy of `raw` (parsed JSON). */
export function normalizeLabs(raw) {
  const out = emptyLabs();
  if (!isPlainObject(raw)) return out;
  if (isPlainObject(raw.solved)) {
    for (const [id, e] of Object.entries(raw.solved).slice(0, MAX_SOLVED)) {
      if (!isId(id) || !isPlainObject(e) || !Number.isInteger(e.count) || e.count < 1 || !isHelp(e.help)) continue;
      out.solved[id] = { count: e.count, help: e.help, last: isTime(e.last) ? e.last : null };
    }
  }
  if (isPlainObject(raw.runs)) {
    const runs = Object.entries(raw.runs)
      .filter(([id, r]) => isId(id) && isPlainObject(r) && isId(r.lab) && Number.isInteger(r.seed) && r.seed >= 1 && r.seed <= MAX_SEED && isTime(r.at))
      .sort(([, a], [, b]) => Date.parse(b.at) - Date.parse(a.at))
      .slice(0, MAX_RUNS);
    for (const [id, r] of runs) {
      out.runs[id] = {
        lab: r.lab,
        seed: r.seed,
        log: Array.isArray(r.log) ? r.log.slice(0, MAX_LOG).filter(isAction) : [],
        help: isHelp(r.help) ? r.help : 0,
        done: r.done === true,
        demo: r.demo === true,
        at: r.at,
      };
    }
  }
  return out;
}

/** Reads the stored text; broken data → empty. */
export function parseLabs(text) {
  try { return normalizeLabs(JSON.parse(text ?? 'null')); } catch { return emptyLabs(); }
}

/** Copies the stored text before it is replaced or deleted. False if there is no room for the copy. */
export function backupLabs(store) {
  try {
    const raw = store?.getItem(LABS_KEY);
    if (raw) store.setItem(LABS_BACKUP_KEY, raw);
    return true;
  } catch {
    return false;
  }
}

export function hasLabsData(labs) {
  return Object.keys(labs?.solved ?? {}).length > 0 || Object.keys(labs?.runs ?? {}).length > 0;
}

/** Stores (or with null removes) the run of a task. */
export function withRun(labs, taskId, run) {
  const runs = { ...labs.runs };
  if (run) runs[taskId] = run;
  else delete runs[taskId];
  return normalizeLabs({ ...labs, runs });
}

/** Records a solved task; the lowest help level so far is kept. */
export function withSolved(labs, taskId, help, now = new Date()) {
  const old = labs.solved[taskId];
  return {
    ...labs,
    solved: { ...labs.solved, [taskId]: { count: (old?.count ?? 0) + 1, help: Math.min(old?.help ?? 3, help), last: now.toISOString() } },
  };
}

/**
 * Joins two devices without adding up a shared history: best help level, higher count, later run.
 * @returns {{ labs: object, added: number }} `added` = solved tasks and runs this device did not have
 */
export function mergeLabs(local, incoming) {
  const a = normalizeLabs(local);
  const b = normalizeLabs(incoming);
  let added = 0;
  const solved = { ...a.solved };
  for (const [id, e] of Object.entries(b.solved)) {
    const mine = solved[id];
    if (!mine) { solved[id] = e; added += 1; continue; }
    solved[id] = {
      count: Math.max(mine.count, e.count),
      help: Math.min(mine.help, e.help),
      last: Date.parse(e.last ?? '') > Date.parse(mine.last ?? '') || !mine.last ? e.last : mine.last,
    };
  }
  const runs = { ...a.runs };
  for (const [id, r] of Object.entries(b.runs)) {
    if (runs[id] && Date.parse(runs[id].at) >= Date.parse(r.at)) continue;
    runs[id] = r;
    added += 1;
  }
  return { labs: normalizeLabs({ solved, runs }), added };
}
