// Shared engine of the Werkstatt (since 2.24). Pure functions, no DOM access.
//
// A lab (js/labs/<id>.js) exports `lab` with four pure functions; states and actions are plain JSON:
//   create(task, seed) → { state, vars, solution }   start state of a variant, values for {placeholders},
//                                                     actions that solve it (also the proof that it is solvable)
//   apply(state, action) → state                      new state; an unknown or impossible action returns `state` itself
//   status(state, task, vars) → [{ id, kind, text, why }]   what is happening now, kind 'bad' | 'warn' | 'ok'
//   goals(state, task, vars) → [{ id, text, ok }]     solved when all are ok; [] in free mode
// An action may carry `merge`: directly repeated actions with the same `merge` value replace each other
// (slider, number field), so such an action must set a value, not change it relatively.

import { MAX_LOG, MAX_SEED } from './store.js';

/** Replaces {name} by vars.name; unknown names stay visible (a test reports them). */
export function fillText(text, vars = {}) {
  return String(text ?? '').replace(/\{([a-zA-Z][a-zA-Z0-9]*)\}/g, (all, name) => (Object.hasOwn(vars, name) ? String(vars[name]) : all));
}

export const randomSeed = (random = Math.random) => 1 + Math.floor(random() * (MAX_SEED - 1));

export function newRun(labId, seed, now = new Date()) {
  return { lab: labId, seed, log: [], help: 0, done: false, demo: false, at: now.toISOString() };
}

/** One action; an action that throws (broken stored data) counts as impossible. */
export function safeApply(lab, state, action) {
  try { return lab.apply(state, action); } catch { return state; }
}

/** State after all actions of the run. */
export function replay(lab, task, run) {
  const start = lab.create(task, run.seed);
  return { ...start, start: start.state, state: run.log.reduce((s, a) => safeApply(lab, s, a), start.state) };
}

/** Appends an action to the log, or null if the log is full. */
export function appendAction(log, action) {
  const last = log.at(-1);
  if (action.merge !== undefined && last?.type === action.type && last.merge === action.merge) return [...log.slice(0, -1), action];
  return log.length >= MAX_LOG ? null : [...log, action];
}

export const isSolved = (goals) => goals.length > 0 && goals.every((g) => g.ok);

/**
 * Status entries for the display. While a fault is searched, the causes of the faults that were there
 * from the start stay hidden; what the learner breaks is always explained.
 */
export function visibleStatus(lab, task, { start, state, vars }, revealed) {
  const rank = { bad: 0, warn: 1, ok: 2 }; // problems first
  const list = [...lab.status(state, task, vars)].sort((a, b) => rank[a.kind] - rank[b.kind]);
  if (task.mode !== 'reparieren' || revealed) return list;
  const given = new Set(lab.status(start, task, vars).filter((s) => s.kind !== 'ok').map((s) => s.id));
  return list.map((s) => (given.has(s.id) ? { ...s, why: null } : s));
}

/** Tasks (and free scenes) of a content file that belong to the learner's topics. */
export function tasksForTopics(content, topicIds) {
  const set = topicIds instanceof Set ? topicIds : new Set(topicIds);
  return content.tasks.filter((t) => set.has(t.topic));
}

/** Next suggestion: newest unfinished run, then the first unsolved task (with `topic` first), else null. */
export function suggestTask(tasks, labs, topic = null) {
  const list = tasks.filter((t) => t.mode !== 'frei');
  const running = list.filter((t) => labs.runs[t.id]?.log.length && !labs.runs[t.id].done)
    .sort((a, b) => Date.parse(labs.runs[b.id].at) - Date.parse(labs.runs[a.id].at))[0];
  if (running) return running;
  const open = list.filter((t) => !labs.solved[t.id]);
  return open.find((t) => t.topic === topic) ?? open[0] ?? null;
}
