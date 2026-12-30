// View "Werkstatt" (#/werkstatt, since 2.24): overview, one lab (#/werkstatt/<lab>) and one task
// (#/werkstatt/<lab>/<task>, optional ?seed=<n> for a fixed variant). The frame around every lab lives here:
// order, goals, undo, restart, help, explanation, saving. The lab itself is drawn by js/ui/labs/<lab>View.js:
//   mount(el, api) → { update(), destroy?() }
//   api: state (always the current one), act(action) → boolean, task, vars, mode, isDone, isDemo (done by the shown solution), announce() (the result again), say(text), toast(text)

import { h, append, focusHeading, plural } from '../dom.js';
import { fold } from '../fold.js';
import { renderNoteContent } from '../notesView.js';
import { inPlace } from './kit.js';
import { recordPractice } from '../../storage.js';
import { LAB_ROUTE, labById, labText, labsForTopics, labForTopic } from '../../labs/registry.js';
import { LABS_KEY, MAX_SEED, isOpen, readLabs, writeLabs, withRun, withSolved } from '../../labs/store.js';
import {
  fillText, newRun, randomSeed, replay, step, isSolved, visibleStatus, tasksForTopics, suggestTask,
} from '../../labs/engine.js';

export const MODE_LABELS = { bauen: 'Bauen', reparieren: 'Reparieren', frei: 'Freies Basteln' };
const LEVEL_LABELS = { 1: 'ganz einfach', 2: 'mittel', 3: 'Prüfungsniveau' };
const HELP_LABELS = ['ohne Hilfe', 'mit Denkanstoß', 'mit Hinweis', 'mit Lösung'];
const HINT_TITLES = ['Denkanstoß', 'Hinweis', 'Lösung'];
const HINT_BUTTONS = ['Denkanstoß zeigen', 'Konkreten Hinweis zeigen', 'Lösung zeigen'];
const STATUS_MARKS = { bad: ['✗', 'Problem'], warn: ['!', 'Achtung'], ok: ['✓', 'In Ordnung'] };

// ---- stored state ----

/** Reads, changes and stores in one step, so another tab's solved tasks are not overwritten. */
const updateLabs = (ctx, fn) => writeLabs(ctx.localStore, fn(readLabs(ctx.localStore)));

// ---- loading (only when a lab is opened) ----

const contents = new Map();
async function loadContent(id) {
  if (!contents.has(id)) {
    const res = await fetch(`./data/labs/${id}.json`, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`data/labs/${id}.json: ${res.status}`);
    contents.set(id, await res.json());
  }
  return contents.get(id);
}

const styles = new Map(); // promises: a lab opened a second time waits for a file still on its way
function loadCss(id) {
  const href = `./css/lab-${id}.css`;
  if (!styles.has(id)) {
    styles.set(id, new Promise((resolve, reject) => {
      const link = h('link', { rel: 'stylesheet', href, onLoad: resolve, onError: () => { link.remove(); styles.delete(id); reject(new Error(href)); } });
      document.head.append(link);
    }));
  }
  return styles.get(id);
}

async function loadLab(id) {
  const [content, logic, view] = await Promise.all([loadContent(id), import(`../../labs/${id}.js`), import(`./${id}View.js`), loadCss(id)]);
  return { content, lab: logic.lab, mount: view.mount };
}

function loadError() {
  return h('section', { class: 'card', id: 'lab-error', role: 'alert' },
    h('h2', { text: 'Das Labor konnte nicht geladen werden' }),
    h('p', {}, 'Vermutlich fehlt gerade die Verbindung oder es gibt eine neue Version. Dein Stand bleibt gespeichert.'),
    h('button', { type: 'button', class: 'button', onClick: () => location.reload() }, 'Neu laden'));
}

// ---- links from other views ----

const topicIdsOf = (ctx) => new Set(ctx.catalog.topics.map((t) => t.id));

/** Link "In der Werkstatt ausprobieren" for a topic, or null without a matching lab. */
export function labLink(ctx, topic) {
  const lab = labForTopic(topic);
  if (!lab || !topicIdsOf(ctx).has(topic)) return null;
  return h('p', { class: 'lab-link' }, h('span', { 'aria-hidden': 'true', text: '🔧' }),
    h('a', { href: `#/${LAB_ROUTE}/${lab.id}?thema=${encodeURIComponent(topic)}` }, `In der Werkstatt ausprobieren: ${lab.title}`));
}

/** Start-page card. */
export function labsHomeCard(ctx) {
  const topics = topicIdsOf(ctx);
  const labs = labsForTopics(topics);
  if (!labs.length) return null;
  const stored = readLabs(ctx.localStore);
  const solved = Object.keys(stored.solved).length;
  const [runId, run] = Object.entries(stored.runs).filter(([, r]) => isOpen(r) && topics.has(r.topic) && labs.some((l) => l.id === r.lab && l.topics.includes(r.topic)))
    .sort(([, a], [, b]) => Date.parse(b.at) - Date.parse(a.at))[0] ?? [];
  return h('section', { class: 'card labs-home', 'aria-labelledby': 'home-labs' },
    h('h2', { id: 'home-labs', text: 'Werkstatt' }),
    h('p', {}, 'Selbst bauen, kaputt machen, reparieren: ', labs.map((l) => l.short).join(', '), '.',
      solved ? ` Schon gelöst: ${plural(solved, 'Auftrag', 'Aufträge')}.` : ''),
    h('div', { class: 'button-row' },
      h('a', { class: 'button', href: `#/${LAB_ROUTE}` }, 'Werkstatt öffnen'),
      run ? h('a', { class: 'button secondary', href: `#/${LAB_ROUTE}/${run.lab}/${runId}` }, `Weiter im ${labById(run.lab).title}`) : null));
}

// ---- routing ----

function parseHash() {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [, labId = null, taskId = null] = path.split('/').map((p) => p || null);
  return { labId, taskId, params: new URLSearchParams(query) };
}

const backLink = (href, text) => h('p', { class: 'back-link' }, h('a', { class: 'heading-link', href }, `‹ ${text}`));

export function render(root, ctx) {
  const { labId, taskId, params } = parseHash();
  const labs = labsForTopics(topicIdsOf(ctx));
  const entry = labs.find((l) => l.id === labId);
  if (!labId) return renderOverview(root, ctx, labs);
  if (!entry) {
    append(root, backLink(`#/${LAB_ROUTE}`, 'Werkstatt'), h('h1', { text: 'Labor nicht gefunden' }),
      h('p', { class: 'card' }, 'Dieses Labor gibt es nicht oder es gehört nicht zu deinem Beruf.'));
    return null;
  }
  return taskId ? renderTask(root, ctx, entry, taskId, params) : renderLab(root, ctx, entry, params);
}

const visibleTasks = (ctx, content) => tasksForTopics(content, topicIdsOf(ctx));
const taskHref = (labId, task) => `#/${LAB_ROUTE}/${labId}/${task.id}`;

function progressBar(done, total, label) {
  return [
    h('p', { class: 'small lab-count', text: `${done} von ${total} Aufträgen gelöst` }),
    h('div', { class: 'progress', role: 'progressbar', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': done },
      h('div', { style: `width:${total ? Math.round((done / total) * 100) : 0}%` })),
  ];
}

function renderOverview(root, ctx, labs) {
  let active = true;
  const stored = readLabs(ctx.localStore);
  append(root,
    h('h1', { text: 'Werkstatt' }),
    h('p', { class: 'muted' }, 'Hier baust du Systeme selbst zusammen, machst sie kaputt und reparierst sie wieder. Alles wird wirklich durchgerechnet, mehrere Lösungen sind möglich, und Fehlversuche kosten nichts.'),
    labs.length ? null : h('p', { class: 'card' }, 'Für deinen Beruf gibt es noch kein Labor.'),
    labs.map((entry) => {
      const extra = h('div', { class: 'lab-card-extra' });
      loadContent(entry.id).then((content) => {
        if (!active) return;
        const tasks = visibleTasks(ctx, content).filter((t) => t.mode !== 'frei');
        const next = suggestTask(tasks, stored);
        append(extra, progressBar(tasks.filter((t) => stored.solved[t.id]).length, tasks.length, `Fortschritt ${entry.title}`),
          next ? h('p', { class: 'small lab-next' }, 'Nächster Vorschlag: ', h('a', { href: taskHref(entry.id, next) }, next.title)) : h('p', { class: 'small', text: 'Alles gelöst. Neue Varianten gibt es trotzdem jederzeit.' }));
      }).catch(() => { /* the lab page itself reports the problem */ });
      return h('section', { class: 'card lab-card', 'aria-labelledby': `lab-${entry.id}` },
        h('h2', { id: `lab-${entry.id}` }, h('span', { 'aria-hidden': 'true', text: `${entry.icon} ` }), entry.title),
        h('p', { text: labText(entry, topicIdsOf(ctx)) }),
        extra,
        h('a', { class: 'button block', href: `#/${LAB_ROUTE}/${entry.id}` }, 'Labor öffnen'));
    }));
  return () => { active = false; };
}

function renderLab(root, ctx, entry, params) {
  let active = true;
  const body = h('div', {}, h('p', { class: 'loading', text: 'Labor wird geladen …' }));
  append(root, backLink(`#/${LAB_ROUTE}`, 'Werkstatt'), h('h1', { text: entry.title }), h('p', { class: 'muted', text: labText(entry, topicIdsOf(ctx)) }), body);
  document.title = `${entry.title} – PrüfFit`;
  loadContent(entry.id).then((content) => {
    if (!active) return;
    const stored = readLabs(ctx.localStore);
    const topic = params.get('thema');
    const all = visibleTasks(ctx, content);
    const orders = all.filter((t) => t.mode !== 'frei');
    const next = suggestTask(orders, stored, topic);
    const state = (t) => {
      const run = stored.runs[t.id];
      const solved = stored.solved[t.id];
      return [
        solved ? h('span', { class: 'tag lab-solved', text: `✓ gelöst, ${HELP_LABELS[solved.help]}` }) : null,
        run && isOpen(run) ? h('span', { class: 'tag lab-running', text: '▶ angefangen' }) : null,
        !solved && !(run && isOpen(run)) && t.mode !== 'frei' ? h('span', { class: 'tag', text: 'offen' }) : null,
      ];
    };
    const list = (mode) => {
      const tasks = all.filter((t) => t.mode === mode);
      if (!tasks.length) return null;
      return h('section', { class: 'card', 'aria-labelledby': `lab-mode-${mode}` },
        h('h2', { id: `lab-mode-${mode}`, text: MODE_LABELS[mode] }),
        h('ul', { class: 'lab-tasks' }, tasks.map((t) => h('li', {},
          h('a', { class: 'lab-task', href: taskHref(entry.id, t), 'data-task': t.id },
            h('span', { class: 'lab-task-title', text: t.title }),
            h('span', { class: 'question-meta' }, t.level ? h('span', { class: 'tag', text: `Stufe ${t.level}: ${LEVEL_LABELS[t.level]}` }) : null, state(t)))))));
    };
    body.replaceChildren();
    append(body,
      h('section', { class: 'card', 'aria-label': 'Fortschritt' },
        progressBar(orders.filter((t) => stored.solved[t.id]).length, orders.length, 'Gelöste Aufträge'),
        next
          ? h('a', { class: 'button block spaced', id: 'lab-next', href: taskHref(entry.id, next) },
            `${stored.runs[next.id]?.log.length && !stored.runs[next.id].done ? 'Weitermachen' : 'Nächster Auftrag'}: ${next.title}`)
          : h('p', { class: 'spaced', text: 'Alle Aufträge gelöst. Jeder Auftrag kommt mit neuen Werten wieder.' })),
      list('bauen'), list('reparieren'), list('frei'),
      simplifications(ctx, content));
  }).catch(() => { if (active) body.replaceChildren(loadError()); });
  return () => { active = false; };
}

function simplifications(ctx, content) {
  const topics = topicIdsOf(ctx);
  // Some points only concern tasks of one topic: { topic, text }.
  const points = (content.simplifications ?? []).filter((x) => !x.topic || topics.has(x.topic)).map((x) => x.text ?? x);
  return points.length
    ? fold('labs', `simple-${content.lab}`, { summary: [h('span', { class: 'fold-title', text: 'Was hier vereinfacht ist' })] },
      h('ul', {}, points.map((t) => h('li', { text: t }))))
    : null;
}

// ---- one task ----

function renderTask(root, ctx, entry, taskId, params) {
  let stop = null;
  let active = true;
  const h1 = h('h1', { text: entry.title });
  const body = h('div', { class: 'lab-work' }, h('p', { class: 'loading', text: 'Labor wird geladen …' }));
  append(root, backLink(`#/${LAB_ROUTE}/${entry.id}`, entry.title), h1, body);

  loadLab(entry.id).then((loaded) => {
    if (!active) return;
    const task = visibleTasks(ctx, loaded.content).find((t) => t.id === taskId);
    if (!task) {
      h1.textContent = 'Auftrag nicht gefunden';
      body.replaceChildren(h('p', { class: 'card' }, 'Diesen Auftrag gibt es nicht oder er gehört nicht zu deinem Beruf.'));
      return;
    }
    h1.textContent = task.title;
    document.title = `${task.title} – PrüfFit`;
    const seed = Number(params.get('seed'));
    stop = runTask(body, ctx, { entry, task, ...loaded }, Number.isInteger(seed) && seed >= 1 && seed <= MAX_SEED ? seed : null);
    if (document.activeElement === document.body) focusHeading(root);
  }).catch((err) => {
    console.warn('PrüfFit: Labor nicht geladen', err);
    if (active) body.replaceChildren(loadError());
  });
  return () => { active = false; stop?.(); };
}

function runTask(body, ctx, { entry, task, content, lab, mount }, wantedSeed) {
  const free = task.mode === 'frei';
  let run;
  let model; // { start, state, vars, solution }
  let view = null;
  let knownBad = new Set();
  let knownGoals = new Set();
  let knownOk = new Set();
  let saveFailed = false;
  let closeToast = null; // its button belongs to this page

  const save = (extra = (labs) => labs) => {
    run = { ...run, at: new Date().toISOString() };
    if (updateLabs(ctx, (labs) => extra(withRun(labs, task.id, run)))) return true;
    if (!saveFailed) ctx.toast('Dein Stand kann gerade nicht gespeichert werden (Speicher voll oder gesperrt).', { type: 'error' });
    saveFailed = true;
    return false;
  };

  const goalsEl = h('ul', { class: 'lab-goals', id: 'lab-goals' });
  const statusEl = h('ul', { class: 'lab-status', id: 'lab-status' });
  const benchEl = h('div', { class: 'lab-bench', id: 'lab-bench' });
  const helpEl = h('div', { id: 'lab-help' });
  const debriefEl = h('div', { id: 'lab-debrief' });
  const briefEl = h('div', { class: 'lab-brief' });
  const live = h('p', { class: 'visually-hidden', 'aria-live': 'polite' });
  const undoButton = h('button', { type: 'button', class: 'button secondary', id: 'lab-undo', onClick: () => inPlace(() => undoButton, undo) }, '↶ Rückgängig');
  const restartButton = h('button', { type: 'button', class: 'button secondary', id: 'lab-restart', onClick: () => inPlace(() => restartButton, restart) }, 'Neu starten');
  const text = (md) => renderNoteContent(fillText(md, model.vars));

  // ---- drawing ----
  const mark = (kind) => [h('span', { class: `lab-mark lab-${kind}`, 'aria-hidden': 'true', text: STATUS_MARKS[kind][0] }), h('span', { class: 'visually-hidden', text: `${STATUS_MARKS[kind][1]}: ` })];

  function drawState() {
    const goals = free ? [] : lab.goals(model.state, task, model.vars);
    goalsEl.replaceChildren(...goals.map((g) => h('li', { class: g.ok ? 'is-ok' : '' },
      h('span', { class: `lab-mark ${g.ok ? 'lab-ok' : 'lab-open'}`, 'aria-hidden': 'true', text: g.ok ? '✓' : '–' }),
      h('span', { class: 'visually-hidden', text: g.ok ? 'Erreicht: ' : 'Offen: ' }), h('span', { text: g.text }))));
    const status = visibleStatus(lab, task, model, run.done);
    statusEl.replaceChildren(...status.map((x) => h('li', { class: `is-${x.kind}`, 'data-status': x.id },
      mark(x.kind), h('div', {}, h('p', { class: 'lab-status-text', text: x.text }), x.why ? h('p', { class: 'small', text: `Warum? ${x.why}` }) : null))));
    if (!status.length) statusEl.append(h('li', { class: 'muted' }, run.log.length ? 'Gerade gibt es keine Meldung.' : 'Noch passiert nichts. Verstelle etwas im Labor.'));
    undoButton.disabled = !run.log.length;
    restartButton.disabled = !run.log.length;

    // Screen readers hear only what is new: problems and goals, else the good news. An old sentence never stays.
    const bad = new Set(status.filter((x) => x.kind !== 'ok').map((x) => x.id + x.text)); // the same message may name another cause now
    const reached = new Set(goals.filter((g) => g.ok).map((g) => g.id));
    const news = [
      ...status.filter((x) => bad.has(x.id + x.text) && !knownBad.has(x.id + x.text)).map((x) => x.text),
      ...goals.filter((g) => g.ok && !knownGoals.has(g.id)).map((g) => `Ziel erreicht: ${g.text}`),
    ];
    const fine = status.filter((x) => x.kind === 'ok').map((x) => x.text);
    live.textContent = (news.length ? news : fine.filter((x) => !knownOk.has(x))).join(' ');
    knownBad = bad;
    knownGoals = reached;
    knownOk = new Set(fine);
    return goals;
  }

  let readAfter = 0; // help opened after solving; it does not change the result
  function drawHelp() {
    helpEl.replaceChildren();
    if (free) return;
    const shown = run.done ? Math.max(run.help, readAfter) : run.help;
    append(helpEl, h('section', { class: 'card', 'aria-labelledby': 'lab-help-title' },
      h('h2', { id: 'lab-help-title', text: 'Hilfe' }),
      shown ? null : h('p', { class: 'muted small', text: 'Drei Stufen: erst ein Denkanstoß, dann ein Hinweis, dann die Lösung.' }),
      task.hints.slice(0, shown).map((hint, i) => h('div', { class: 'lab-hint', 'data-hint': i + 1, tabindex: '-1' }, h('h3', { text: HINT_TITLES[i] }), text(hint))),
      // The last hint starts from the beginning of the task: it cannot know what was changed on the way.
      shown === 3 && !run.done ? h('p', { class: 'muted small', text: 'Klappt es damit noch nicht, steht vielleicht noch etwas aus einem früheren Versuch im Weg. Tippe dann auf „Neu starten“ und geh diesen Weg noch einmal.' }) : null,
      h('div', { class: 'button-row' },
        shown < 3 ? h('button', {
          type: 'button', class: 'button secondary', id: 'lab-hint-next',
          onClick: () => {
            if (run.done) readAfter = shown + 1;
            else {
              run = { ...run, help: shown + 1 };
              save();
            }
            drawHelp();
            helpEl.querySelector(`[data-hint="${shown + 1}"]`)?.focus();
          },
        }, HINT_BUTTONS[shown]) : null,
        shown === 3 && !run.done ? h('button', { type: 'button', class: 'button secondary', id: 'lab-demo', onClick: () => demo() }, 'Lösung vorführen') : null)));
  }

  let keepResult = false;
  function drawDebrief() {
    debriefEl.replaceChildren();
    if (!run.done) return;
    const note = (ctx.catalog.notes ?? []).find((n) => n.topic === task.topic);
    const questions = ctx.catalog.questions.filter((q) => q.topic === task.topic).length;
    append(debriefEl, h('section', { class: 'card lab-debrief', 'aria-labelledby': 'lab-debrief-title' },
      h('h2', { id: 'lab-debrief-title', tabindex: '-1', text: run.demo ? 'So sieht die Lösung aus' : `Gelöst, ${HELP_LABELS[run.help]}!` }),
      h('h3', { text: 'Was war das Problem?' }), text(task.debrief.problem),
      h('h3', { text: 'Warum hilft die Lösung?' }), text(task.debrief.why),
      h('h3', { text: 'So fragt es die IHK-Prüfung' }), text(task.debrief.exam),
      h('ul', { class: 'plain-list lab-links', onClick: (e) => { keepResult = Boolean(e.target.closest('a')) && !(e.ctrlKey || e.metaKey || e.shiftKey); } }, // still there on the way back
        note ? h('li', {}, h('a', { href: `#/lernzettel/${encodeURIComponent(note.id)}` }, `Lernzettel: ${note.title}`)) : null,
        questions ? h('li', {}, h('a', { href: `#/quiz?thema=${encodeURIComponent(task.topic)}` }, `${plural(questions, 'Quizfrage', 'Quizfragen')} zum Thema üben`)) : null),
      h('div', { class: 'button-row' },
        h('button', { type: 'button', class: 'button', id: 'lab-again', onClick: () => start(randomSeed()) }, run.demo ? 'Jetzt selbst (neue Werte)' : 'Noch einmal mit neuen Werten'),
        nextTaskLink())));
  }

  function nextTaskLink() {
    const next = suggestTask(visibleTasks(ctx, content).filter((t) => t.id !== task.id), readLabs(ctx.localStore));
    return next ? h('a', { class: 'button secondary', href: taskHref(entry.id, next) }, `Weiter: ${next.title}`)
      : h('a', { class: 'button secondary', href: `#/${LAB_ROUTE}/${entry.id}` }, 'Zur Auftragsliste');
  }

  // ---- actions ----
  const refresh = () => {
    const goals = drawState();
    view.update();
    return goals;
  };

  // Whether this variant is entered as solved. It is not (or no longer) if the storage was full or another tab replaced
  // everything: then the run is open again, and solving it counts, whichever way the learner gets there.
  const isEntered = () => Boolean(readLabs(ctx.localStore).solved[task.id]?.seeds?.[run.seed]);

  function finish(demoed) {
    // The same values count once, also after a restart or if they were solved on another device or in another tab.
    const before = readLabs(ctx.localStore);
    const counts = !demoed && !isEntered();
    run = { ...run, done: true, demo: demoed, counted: demoed ? undefined : true };
    const saved = save((labs) => (counts ? withSolved(labs, task.id, run.help, new Date(), run.seed) : labs));
    // Counts for the daily goal and the streak only; never stored under `answers`. Result and count are stored together
    // or not at all: with only one of them the task would count again or never. Without any storage both stay in memory.
    if (counts && ctx.localStore && !(saved && ctx.updateProgress((p) => recordPractice(p), { orNothing: true }))) {
      run = { ...run, counted: undefined };
      writeLabs(ctx.localStore, before);
      ctx.toast('Der Speicher ist voll, deshalb zählt dieser Auftrag nicht. Löse ihn noch einmal, wenn wieder Platz ist.', { type: 'error', duration: 6000 });
    } else if (counts && !ctx.localStore) ctx.updateProgress((p) => recordPractice(p));
    refresh(); // causes may be shown now
    drawHelp();
    drawDebrief();
    if (demoed) { // first the solution itself, the text on request
      benchEl.scrollIntoView({ block: 'start' });
      benchEl.focus({ preventScroll: true });
    }
    announce();
  }

  /** The result with the way to the explanation; again if the learner asks the lab for a check afterwards. */
  function announce() {
    const field = document.activeElement;
    if (field?.matches('input:not([type="range"], [type="radio"], [type="checkbox"])')) benchEl.focus({ preventScroll: true }); // the keyboard of the phone would cover the result
    const show = () => {
      const title = debriefEl.querySelector('#lab-debrief-title');
      title?.scrollIntoView({ block: 'start' });
      title?.focus({ preventScroll: true });
    };
    closeToast?.();
    closeToast = ctx.toast(run.demo ? 'So sieht die Lösung aus.' : 'Auftrag gelöst!', { duration: 6000, action: { label: 'Auflösung', onClick: show } });
  }

  /** true: something changed, false: no effect, null: the log is full (already said here). */
  function act(action) {
    const next = step(lab, task, run, model, action);
    if (!next) return false;
    if (!next.log) {
      closeToast?.();
      closeToast = ctx.toast('So viele Schritte kann die Werkstatt nicht speichern. Bitte neu starten.', { type: 'error' });
      return null;
    }
    if (!next.log.length) { setLog([]); return true; } // set back by hand: same as undo
    closeToast?.(); // „Rückgängig“ of a restart no longer fits after a new step
    model = next.model;
    run = { ...run, log: next.log };
    // Solved: stored once together with the result, so a full storage never keeps a solved run as unsolved.
    const reopened = run.done && !run.demo && !isEntered();
    if (reopened) run = { ...run, done: false, counted: undefined };
    if (!run.done && isSolved(lab.goals(model.state, task, model.vars))) finish(false);
    else { save(); refresh(); }
    if (reopened && !run.done) { drawHelp(); drawDebrief(); }
    return true;
  }

  function setRun(next) {
    const doneBefore = run.done;
    useRun(next);
    save();
    refresh();
    if (run.done === doneBefore) return;
    closeToast?.(); // „Auflösung“ would lead nowhere
    drawHelp();
    drawDebrief();
  }
  // Back at the start: the causes are hidden again and it can be solved (again), also after the demonstration.
  function setLog(log) {
    const recorded = run.demo || isEntered();
    setRun({ ...run, log, ...(log.length && recorded ? {} : { done: false, demo: false }), ...(recorded ? {} : { counted: undefined }) });
  }

  function undo() {
    if (run.log.length) {
      live.textContent = '';
      setLog(run.log.slice(0, -1));
      live.textContent = `Letzter Schritt zurückgenommen. ${live.textContent}`.trim();
      if (!run.done && !free && run.log.length && isSolved(lab.goals(model.state, task, model.vars))) finish(false); // one of several solved steps
    }
    if (undoButton.disabled) benchEl.focus({ preventScroll: true }); // a disabled button loses the focus
  }

  function restart() {
    const old = run;
    setLog([]);
    benchEl.focus({ preventScroll: true });
    closeToast?.();
    closeToast = ctx.toast('Zurück auf Anfang.', { duration: 6000, action: { label: 'Rückgängig', onClick: () => {
      if (!benchEl.isConnected) return;
      if (run.seed === old.seed && !run.log.length) {
        const missed = old.done && !old.demo && !isEntered(); // solved while the storage was full: counts now
        setRun({ ...old, help: old.done ? old.help : run.help, ...(missed ? { done: false, counted: undefined } : {}) });
        if (missed) finish(false);
      }
      benchEl.focus({ preventScroll: true }); // the button in the toast is gone
    } } });
  }

  function demo() {
    setLog(model.solution);
    finish(true);
    // The page has moved: the second tap of a double tap must not hit „Neu starten“.
    restartButton.disabled = true;
    setTimeout(() => { restartButton.disabled = !run.log.length; }, 400);
  }

  function open() {
    closeToast?.(); // the state it speaks of may be gone
    view?.destroy?.();
    knownBad = new Set();
    knownGoals = new Set();
    knownOk = new Set();
    body.style.minHeight = ''; // left behind by inPlace()
    benchEl.replaceChildren();
    briefEl.replaceChildren(...text(task.brief));
    view = mount(benchEl, {
      get state() { return model.state; },
      get isDone() { return run.done; },
      get isDemo() { return run.demo; },
      announce,
      act, task, vars: model.vars, mode: task.mode,
      say: (t, more = false) => { live.textContent = more ? `${t} ${live.textContent}`.trim() : t; }, // more: with the news of the last action
      toast: (t) => { closeToast?.(); closeToast = ctx.toast(t); }, // never two answers at once
    });
    drawState();
    live.textContent = '';
    drawHelp();
    drawDebrief();
  }

  function start(seed) {
    closeToast?.();
    if (location.hash.includes('?')) history.replaceState(null, '', `#/${LAB_ROUTE}/${entry.id}/${task.id}`);
    readAfter = 0;
    useRun(fresh(seed));
    save();
    open();
    window.scrollTo(0, 0);
    briefEl.focus({ preventScroll: true });
  }

  // ---- start ----
  const fresh = (seed) => ({ ...newRun(entry.id, seed), topic: task.topic });
  // Free building is never solved, whatever a damaged storage or backup says.
  const useRun = (next) => { run = free && (next.done || next.demo) ? { ...next, done: false, demo: false } : next; model = replay(lab, task, run); };
  {
    const stored = readLabs(ctx.localStore).runs[task.id];
    const other = stored && wantedSeed !== null && stored.seed !== wantedSeed; // a link with other values
    useRun(stored?.lab === entry.id && (!other || isOpen(stored)) ? stored : fresh(wantedSeed ?? randomSeed()));
    if (other && run === stored) ctx.toast('Diesen Auftrag hast du schon angefangen, deshalb geht es mit deinen Werten weiter.');
    // Open, but the stored steps solve it already (changed by an update, or the storage was too full for the result): back to before that.
    while (!run.done && !free && run.log.length && isSolved(lab.goals(model.state, task, model.vars))) useRun({ ...run, log: run.log.slice(0, -1) });
    if (run !== stored) save(); // a reload before the first step keeps the same values
  }

  briefEl.setAttribute('tabindex', '-1');
  benchEl.setAttribute('tabindex', '-1');
  benchEl.setAttribute('role', 'group');
  benchEl.setAttribute('aria-label', 'Labor');
  body.replaceChildren();
  append(body,
    h('p', { class: 'question-meta' }, h('span', { class: 'tag', text: MODE_LABELS[task.mode] }), task.level ? h('span', { class: 'tag', text: `Stufe ${task.level}: ${LEVEL_LABELS[task.level]}` }) : null),
    h('section', { class: 'card', 'aria-label': free ? 'Ideen' : 'Auftrag' }, briefEl,
      free ? null : [h('h2', { class: 'small-heading', text: 'Geschafft, wenn' }), goalsEl]),
    benchEl,
    h('div', { class: 'button-row lab-tools' }, undoButton, restartButton),
    h('section', { class: 'card', 'aria-labelledby': 'lab-status-title' },
      h('h2', { id: 'lab-status-title', text: task.mode === 'reparieren' ? 'Was die Leute melden' : 'Was gerade passiert' }), statusEl),
    live, helpEl, debriefEl, simplifications(ctx, content));
  open();

  // The same task was changed in another tab: show that state instead of overwriting it.
  const onStorage = (e) => {
    if (e.key !== LABS_KEY && e.key !== null) return;
    if (e.key === null || e.newValue === null) { useRun(fresh(run.seed)); open(); return; } // everything was reset there
    const other = readLabs(ctx.localStore).runs[task.id];
    if (!other || other.at === run.at) return;
    useRun(other);
    open();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener('storage', onStorage);
    closeToast?.();
    view?.destroy?.();
    // A finished task starts with new values next time; a reload keeps the explanation.
    // Solved without room for it: the stored run is still the open one before the last step, and it stays.
    const over = !keepResult && run.done && (run.demo || readLabs(ctx.localStore).runs[task.id]?.done);
    if (over || (!run.log.length && !run.help)) updateLabs(ctx, (labs) => withRun(labs, task.id, null));
  };
}
