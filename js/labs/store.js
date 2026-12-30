// Stored state of the Werkstatt (since 2.24), key `prueffit.labs`, separate from the progress:
//   { v: 1,
//     solved: { <task>: { count, help, last, seeds? } },    help = best (lowest) help level, 0 = none … 3 = solution
//     runs:   { <task>: { lab, topic?, seed, log, help, done, demo, counted?, at } } }
// `seeds` in `solved` = { <seed>: time in ms } of the last solved runs: an older open copy on another device is finished, too.
// A run is stored as seed + list of actions; the state is computed again from them (engine.js).
// Pure functions, no DOM access. Broken parts are dropped, never thrown.

export const LABS_KEY = 'prueffit.labs';
export const LABS_BACKUP_KEY = 'prueffit.backup.labs';
export const MAX_LOG = 1000;
/** More runs than there are tasks, so an unfinished one is never pushed out. */
export const MAX_RUNS = 200;
// shortcut: beyond this size the oldest runs go (finished and empty ones first); over 11 full logs, no real use gets there
const MAX_RUNS_CHARS = 1_000_000;
const MAX_ACTION_CHARS = 1000;
const MAX_SOLVED = 1000;
// shortcut: older values than these may count again, no real use gets there; raise it if someone notices
export const MAX_SEEDS = 50;
export const MAX_SEED = 2 ** 31 - 1;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isId = (v) => typeof v === 'string' && /^[a-z][a-z0-9-]{1,40}$/.test(v);
const isHelp = (v) => Number.isInteger(v) && v >= 0 && v <= 3;
const MAX_TIME = 2 ** 52; // beyond any date; above 2 ** 53 one more would be the same number
const isTime = (v) => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));
const isAction = (a) => isPlainObject(a) && typeof a.type === 'string' && JSON.stringify(a).length <= MAX_ACTION_CHARS;

const isTopic = (v) => typeof v === 'string' && /^[a-z0-9.-]{1,60}$/.test(v);
/** Work in progress: at least one step, not finished. */
export const isOpen = (r) => Array.isArray(r.log) && r.log.length > 0 && r.done !== true;

export const emptyLabs = () => ({ v: 1, solved: {}, runs: {} });

/** Joins lists of solved values; the later time wins, only the newest stay. */
const latestSeeds = (...lists) => {
  const all = lists.flatMap((l) => Object.entries(isPlainObject(l) ? l : {})).filter(([k, t]) => /^[1-9]\d{0,9}$/.test(k) && Number.isFinite(t) && t < MAX_TIME);
  const seeds = Object.entries(Object.fromEntries(all.sort(([, s], [, t]) => s - t))).sort(([, s], [, t]) => t - s).slice(0, MAX_SEEDS);
  return seeds.length ? { seeds: Object.fromEntries(seeds) } : {};
};

/** Well-formed copy of `raw` (parsed JSON). */
export function normalizeLabs(raw) {
  const out = emptyLabs();
  if (!isPlainObject(raw)) return out;
  if (isPlainObject(raw.solved)) {
    for (const [id, e] of Object.entries(raw.solved).slice(0, MAX_SOLVED)) {
      if (!isId(id) || !isPlainObject(e) || !Number.isInteger(e.count) || e.count < 1 || !isHelp(e.help)) continue;
      out.solved[id] = { count: e.count, help: e.help, last: isTime(e.last) ? e.last : null, ...latestSeeds(e.seeds) };
    }
  }
  if (isPlainObject(raw.runs)) {
    const runs = Object.entries(raw.runs)
      .filter(([id, r]) => isId(id) && isPlainObject(r) && isId(r.lab) && Number.isInteger(r.seed) && r.seed >= 1 && r.seed <= MAX_SEED && isTime(r.at))
      .sort(([, a], [, b]) => isOpen(b) - isOpen(a) || Date.parse(b.at) - Date.parse(a.at))
      .slice(0, MAX_RUNS);
    let size = 0;
    for (const [id, r] of runs) {
      const run = {
        lab: r.lab,
        ...(isTopic(r.topic) ? { topic: r.topic } : {}),
        seed: r.seed,
        log: Array.isArray(r.log) ? r.log.slice(0, MAX_LOG).filter(isAction) : [],
        help: isHelp(r.help) ? r.help : 0,
        done: r.done === true,
        demo: r.demo === true,
        ...(r.counted === true ? { counted: true } : {}),
        at: r.at,
      };
      size += JSON.stringify(run.log).length;
      if (size > MAX_RUNS_CHARS) break;
      out.runs[id] = run;
    }
  }
  return out;
}

/** Reads the stored text; broken data → empty. */
export function parseLabs(text) {
  try { return normalizeLabs(JSON.parse(text ?? 'null')); } catch { return emptyLabs(); }
}

// ---- access to the storage; every part of the app reads and writes through these ----

let unsaved = null; // latest text while the storage is blocked or full; valid until the app is closed
let base = null; // what was stored at that time

const storedText = (store) => { try { return store?.getItem(LABS_KEY) ?? null; } catch { return null; } };

/** Solved tasks only ever get more. Less than before: another tab has reset or replaced everything. */
function discardedElsewhere(text, stored) {
  if (base === null || base === text) return false;
  return text === null || Object.entries(parseLabs(base).solved).some(([id, old]) => {
    const { count = 0, seeds = {} } = stored.solved[id] ?? {};
    return count < old.count || (Object.keys(seeds).length < MAX_SEEDS && Object.keys(old.seeds ?? {}).some((seed) => !(seed in seeds)));
  });
}

export function readLabs(store) {
  const text = storedText(store);
  const stored = parseLabs(text);
  if (unsaved !== null && discardedElsewhere(text, stored)) dropUnsaved();
  // Joined, not replaced: another tab may have stored more in the meantime.
  return unsaved === null ? stored : mergeLabs(stored, parseLabs(unsaved)).labs;
}

/** False if it could only be kept in memory. */
export function writeLabs(store, labs) {
  const text = JSON.stringify(labs);
  try {
    if (!store) throw new Error('storage blocked');
    store.setItem(LABS_KEY, text);
    unsaved = null;
    return true;
  } catch {
    unsaved = text;
    base = storedText(store);
    return false;
  }
}

/** After a reset in another tab: what this tab could not store is gone, too. */
export function dropUnsaved() { unsaved = null; }

export function clearLabs(store) {
  dropUnsaved();
  // Only the removal of something stored reaches the other tabs, and they may hold what found no room.
  try { if (store?.getItem(LABS_KEY) === null) store.setItem(LABS_KEY, 'null'); } catch { /* full */ }
  try { store?.removeItem(LABS_KEY); } catch { /* storage blocked: nothing was stored either */ }
}

/**
 * Import with „Ersetzen“: once the new state is safely stored, it is removed and stored again. The removal tells the
 * other tabs, as after a reset, to forget what they could not store.
 */
export function replaceLabs(store, labs) {
  if (!writeLabs(store, labs)) return false;
  clearLabs(store);
  return writeLabs(store, labs);
}

/** 0 = no progress, 1 = steps only (or broken text: that may still be worth a copy), 2 = something solved. */
function worth(text) {
  try {
    const { solved, runs } = JSON.parse(text);
    return Object.keys(solved).length ? 2 : Object.values(runs).some((r) => r.log.length) ? 1 : 0;
  } catch {
    return 1;
  }
}

/** Copies the current state before it is replaced or deleted. False if there is no room for the copy. */
export function backupLabs(store) {
  try {
    const raw = unsaved === null ? store?.getItem(LABS_KEY) : JSON.stringify(readLabs(store)); // with what another tab has stored
    // Nothing solved: an earlier copy with solved tasks is worth more, e.g. the one of a reset just before.
    const copy = store?.getItem(LABS_BACKUP_KEY);
    if (copy && (worth(raw) === 0 || worth(raw) < worth(copy))) return true;
    if (raw) store?.setItem(LABS_BACKUP_KEY, raw);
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
export function withSolved(labs, taskId, help, now = new Date(), seed = undefined) {
  const old = labs.solved[taskId];
  // Later than all others, even if the clock was ahead once: the list keeps only the latest, and this one must stay.
  const time = Math.max(now.getTime(), ...Object.values(old?.seeds ?? {}).map((t) => Math.min(t + 1, MAX_TIME - 1)));
  return {
    ...labs,
    solved: { ...labs.solved, [taskId]: { count: (old?.count ?? 0) + 1, help: Math.min(old?.help ?? 3, help), last: now.toISOString(), ...latestSeeds(old?.seeds, seed ? { [seed]: time } : null) } },
  };
}

/**
 * Joins two devices without adding up a shared history: best help level, higher count, later run
 * (a run in progress always wins over an empty or finished one).
 * @returns {{ labs: object, added: number }} `added` = solved tasks and runs that are new or better on this device
 */
export function mergeLabs(local, incoming) {
  const a = normalizeLabs(local);
  const b = normalizeLabs(incoming);
  const solved = { ...a.solved };
  for (const [id, e] of Object.entries(b.solved)) {
    const mine = solved[id];
    if (!mine) { solved[id] = e; continue; }
    const { last } = Date.parse(e.last ?? '') > Date.parse(mine.last ?? '') || !mine.last ? e : mine;
    solved[id] = { count: Math.max(mine.count, e.count), help: Math.min(mine.help, e.help), last, ...latestSeeds(mine.seeds, e.seeds) };
  }
  // An open copy of a run that was solved later on the other side would count twice.
  const isStale = (id, r) => isOpen(r) && !r.counted && [a, b].some(({ solved: { [id]: e } }) => e?.seeds?.[r.seed] >= Date.parse(r.at));
  const runs = Object.fromEntries(Object.entries(a.runs).filter(([id, r]) => !isStale(id, r)));
  for (const [id, r] of Object.entries(b.runs)) {
    if (isStale(id, r)) continue;
    const mine = runs[id];
    if (mine && (isOpen(mine) - isOpen(r) || Date.parse(mine.at) - Date.parse(r.at)) >= 0) continue;
    runs[id] = r;
  }
  const labs = normalizeLabs({ solved, runs });
  const added = Object.entries(labs.solved).filter(([id, e]) => e.count !== a.solved[id]?.count || e.help !== a.solved[id].help).length
    + Object.entries(labs.runs).filter(([id, r]) => r.at !== a.runs[id]?.at || r.seed !== a.runs[id]?.seed).length;
  return { labs, added };
}
