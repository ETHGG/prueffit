// Exam simulation (CLAUDE.md 6.3): AP1 (90 min) or AP2 (2 × 90 min + WiSo 60 min, parts per
// apprenticeship), feedback only at the end, IHK grade per part. The running exam lives in localStorage, so the timer keeps running while the app is closed.

import { EXAMS, JOBS, ALL_JOBS } from '../config.js';
import { questionFigure } from './figure.js';
import { questionText, inline } from './questionText.js';
import { filterQuestions, issueUrl, seedFromText, createSeededRandom } from '../questions.js';
import {
  examParts, previewExam, createExam, startPart, remainingMs, isTimeUp, setResponse,
  submitPart, tick, evaluateExam, restoreExam, isExamQuestion, pendingAssessment, assessResponse,
  examMistakeIds, roundPercent,
} from '../exam.js';
import { rubricPoints } from '../grading.js';
import { recordExamResult } from '../storage.js';
import { createUi, renderInput, formatResponse, correctAnswerText, isEmptyResponse, optionReviewBlock } from './questionInputs.js';
import { scenarioBox } from './scenario.js';
import { fold } from './fold.js';
import { printableParts, printSheetUrl, newSeed } from '../examPrint.js';
import { h, formatNumber, DIFFICULTY_LABELS, append, focusHeading, keepFocus, cancelDialog } from './dom.js';

const EXAM_KEY = 'prueffit.exam';
let chosenExam = 'AP1';
let chosenScope = 'alle'; // 'alle' or the id of a single AP2 part
let pos = 0;              // question index within the running part
const uiState = new Map(); // question id -> UI state (shuffled lists)
let printPart = null;     // part chosen for printing (since 2.11)
let printSeed = newSeed(); // same seed for task and solution sheet

function loadExam(ctx) {
  try {
    const raw = ctx.localStore?.getItem(EXAM_KEY);
    if (!raw) return null;
    // Kept even if it cannot be restored: a question file may only have failed to load this time.
    return restoreExam(JSON.parse(raw), ctx.allQuestions);
  } catch {
    ctx.localStore?.removeItem(EXAM_KEY);
    return null;
  }
}

/** Another tab may have changed the answers: rebuild the question state (seeded, so options keep their order). */
function dropQuestionUi() {
  for (const key of uiState.keys()) if (!key.startsWith('assess:')) uiState.delete(key);
}

function saveExam(ctx, exam) {
  try {
    if (exam) ctx.localStore?.setItem(EXAM_KEY, JSON.stringify(exam));
    else ctx.localStore?.removeItem(EXAM_KEY);
  } catch {
    // Storage full or unavailable: the exam still runs in memory.
  }
}

function formatClock(ms) {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const dateFormat = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Berlin' });

export function render(root, ctx) {
  const { questions, topics } = ctx.catalog;
  const { allQuestions } = ctx;
  const byId = new Map(allQuestions.map((q) => [q.id, q]));
  const topicById = new Map(topics.map((t) => [t.id, t]));

  /** Heading of a task (since 2.5): the scenario title, or the two topics with the most points. */
  function taskTitle(part, task) {
    if (task.scenario) {
      const sc = (ctx.catalog.scenarios ?? []).find((s) => s.id === part.scenario);
      return sc ? `Handlungssituation: ${sc.title}` : 'Handlungssituation';
    }
    const pointsByTopic = new Map();
    for (const id of task.ids) {
      const q = byId.get(id);
      if (q) pointsByTopic.set(q.topic, (pointsByTopic.get(q.topic) ?? 0) + q.points);
    }
    const names = [...pointsByTopic].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([t]) => topicById.get(t)?.name ?? t);
    return `Schwerpunkt: ${names.join(', ')}${pointsByTopic.size > 2 ? ' u. a.' : ''}`;
  }
  const taskPoints = (task) => task.ids.reduce((s, id) => s + (byId.get(id)?.points ?? 0), 0);
  let exam = loadExam(ctx);
  dropQuestionUi();
  const navLabel = (i, id) => `Frage ${i + 1}${Object.hasOwn(exam.responses, id) ? ', beantwortet' : ''}`;
  let timerEl = null;

  const update = (next) => {
    exam = next;
    // The same exam open in a second tab may have recorded its result already.
    if (exam?.finished && !exam.recorded) {
      const stored = loadExam(ctx);
      if (stored?.recorded && stored.parts[0].startedAt === exam.parts[0].startedAt) exam = stored;
    }
    // Record the result exactly once, at the moment the exam is finished.
    // Open tasks are assessed by the learner first (rubric), then the result is recorded.
    if (exam?.finished && !exam.recorded && !pendingAssessment(exam, allQuestions).length) {
      const ev = evaluateExam(exam, allQuestions);
      ctx.updateProgress((p) => recordExamResult(p, ev));
      exam = { ...exam, recorded: true };
    }
    saveExam(ctx, exam);
  };

  /** Applies an automatic hand-in if the time ran out (also after the app was closed). */
  const checkTime = () => {
    if (!exam || exam.finished) return false;
    const before = exam;
    const after = tick(exam);
    if (after === before) return false;
    cancelDialog(); // "Abgeben?" would otherwise hand in the next, not yet started part
    update(after);
    pos = 0;
    ctx.toast(`Zeit abgelaufen: ${before.parts[before.part].title} wurde automatisch abgegeben.`, { duration: 6000 });
    return true;
  };

  const draw = ({ keepScroll = false } = {}) => {
    const y = window.scrollY;
    root.replaceChildren();
    timerEl = null;
    checkTime();
    if (!exam) drawStart();
    else if (exam.finished && pendingAssessment(exam, allQuestions).length) drawAssessment();
    else if (exam.finished) drawResult();
    else if (!exam.parts[exam.part].startedAt) drawBetweenParts();
    else drawRunning();
    window.scrollTo(0, keepScroll ? y : 0);
  };

  /** Redraws the start page after changing an option there. */
  const redrawStart = () => keepFocus(root, () => draw({ keepScroll: true }));

  // ------------------------------------------------------------ start
  /**
   * UI state of one exam question. Since 2.22 drawn with a seed from the exam start and the question
   * id, so shuffled options keep their order after a reload and in the review.
   */
  function examUi(q) {
    if (!uiState.has(q.id)) {
      const seed = seedFromText(`${exam?.parts?.[0]?.startedAt ?? ''}|${exam?.exam ?? ''}|${q.id}`);
      uiState.set(q.id, createUi(q, exam?.responses?.[q.id], { random: createSeededRandom(seed) }));
    }
    return uiState.get(q.id);
  }

  function drawStart() {
    const job = ctx.progress.settings.job ?? ALL_JOBS; // always set since 2.0 (job setup)
    const jobInfo = JOBS.find((j) => j.id === job);
    const pool = filterQuestions(questions, { job }).filter(isExamQuestion);
    const blueprint = examParts(chosenExam, job);
    if (chosenExam === 'AP1' || !blueprint.some((p) => p.id === chosenScope)) chosenScope = 'alle';
    const partIds = chosenScope === 'alle' ? undefined : [chosenScope];
    const scenarios = ctx.catalog.scenarios ?? [];
    const preview = previewExam({ exam: chosenExam, job, partIds, pool, scenarios });
    // Parts are filled up to a number of points, so only WiSo has a fixed number of questions.
    const about = (p) => (p.id === 'wiso' ? '' : 'etwa ');
    const total = preview.reduce((s, p) => s + p.questions, 0);
    const history = [...ctx.progress.exams].reverse().slice(0, 10);
    const jobShort = (id) => JOBS.find((j) => j.id === id)?.short;

    append(root, 
      h('h1', { text: 'Prüfungssimulation' }),
      h('a', { class: 'card nav-card', href: '#/projekt' },
        h('span', { class: 'grow' },
          h('strong', { text: 'Projektarbeit & Fachgespräch' }),
          h('span', { class: 'muted small block', text: '50 % der Gesamtnote: Checklisten, Fragen fürs Fachgespräch, Gesamtnote berechnen' })),
        h('span', { 'aria-hidden': 'true', text: '→' })),
      h('section', { class: 'card' },
        h('fieldset', {},
          h('legend', { text: 'Prüfung' }),
          h('div', { class: 'segmented' },
            EXAMS.map((e) => h('label', {},
              h('input', { type: 'radio', name: 'exam', value: e, checked: chosenExam === e, onChange: () => { chosenExam = e; redrawStart(); } }),
              h('span', { text: e }))))),
        chosenExam === 'AP2'
          ? h('label', { class: 'field' },
            h('span', { text: 'Umfang' }),
            h('select', {
              id: 'exam-scope',
              onChange: (e) => { chosenScope = e.target.value; redrawStart(); },
            },
            h('option', { value: 'alle', selected: chosenScope === 'alle', text: 'Komplette Prüfung (alle Teile)' }),
            blueprint.map((p) => h('option', { value: p.id, selected: chosenScope === p.id, text: `Nur ${p.title}` }))))
          : null,
        h('ol', { class: 'exam-parts', 'aria-label': 'Prüfungsteile' },
          preview.map((p) => h('li', {},
            h('strong', { text: p.title }),
            h('span', { class: 'muted small', text: ` · ${p.minutes} Minuten · ${about(p)}${p.questions} Fragen` })))),
        // Since 2.7: start button first, the rules are folded below it.
        h('button', {
          type: 'button', class: 'button block', disabled: total === 0,
          onClick: () => {
            update(createExam({ exam: chosenExam, job, partIds, pool, scenarios }));
            pos = 0;
            uiState.clear();
            draw();
            focusHeading(root);
          },
        }, `${chosenExam} starten`),
        fold('exam', 'rules', {
          class: 'exam-rules',
          summary: h('span', { class: 'fold-title', text: 'So läuft die Simulation ab' }),
        },
          h('ul', { class: 'facts' },
            h('li', {}, chosenExam === 'AP1'
              ? 'Wie in der echten AP1: ein Teil mit 90 Minuten und Fragen im Umfang von etwa 100 Punkten.'
              : 'Aufbau wie in der echten AP2: zwei Prüfungsbereiche mit je 90 Minuten und Wirtschafts- und Sozialkunde mit 60 Minuten (bis zu 30 Fragen). Jeden weiteren Teil startest du, wenn du bereit bist.'),
            chosenExam === 'AP2' && scenarios.length
              ? h('li', {}, 'Jeder Prüfungsbereich beginnt wie in der echten Prüfung mit einer Handlungssituation (Ausgangslage eines Betriebs) und mehreren Teilaufgaben dazu.')
              : null,
            h('li', {}, 'Rückmeldung und Note gibt es erst nach der Abgabe – wie in der echten Prüfung, bei der AP2 auch für jeden Teil einzeln.'),
            h('li', {}, 'Die Zeit läuft weiter, auch wenn du die App schließt. Bei Zeitablauf wird automatisch abgegeben.'),
            h('li', {}, 'Die schriftlichen Teile sind wie in der echten Prüfung in bis zu vier Aufgaben gegliedert; im AP2-Bereich ist Aufgabe 1 die Handlungssituation. Im Ergebnis siehst du die Punkte je Aufgabe.'),
            h('li', {}, 'Offene Aufgaben (Freitext) beantwortest du in Stichpunkten. Nach der Abgabe bewertest du sie selbst mit dem Bewertungsraster – so wie die Prüfer mit dem Lösungshinweis.'),
            h('li', {}, `Beruf: ${jobInfo ? jobInfo.name : 'alle IT-Berufe'} · ${preview.map(about).find(Boolean) ?? ''}${total} Fragen aus ${chosenExam === 'AP1' ? 'der AP1' : 'deinen AP2-Prüfungsbereichen'}.`)))),
      printCard(job),
      history.length
        ? h('section', { class: 'card', 'aria-labelledby': 'exam-history' },
          h('h2', { id: 'exam-history', text: 'Bisherige Ergebnisse' }),
          h('ul', { class: 'stat-list' },
            history.map((r) => h('li', { class: 'stat-item' },
              h('span', { class: `grade-badge grade-${r.grade}`, text: String(r.grade) }),
              h('span', { class: 'stat-name', text: `${r.exam}${jobShort(r.job) ? ` ${jobShort(r.job)}` : ''} · ${r.date ? dateFormat.format(new Date(r.date)) : ''}` }),
              h('span', { class: 'stat-rate', text: `${r.percent ?? roundPercent(r.points, r.max)} %` }),
              h('span', { class: 'stat-detail', text: `${formatNumber(r.points)} von ${formatNumber(r.max)} Punkten · Note ${r.grade}`
                + (Array.isArray(r.parts) ? ` · ${r.parts.map((p) => `${p.title}: ${p.grade}`).join(' · ')}` : '') })))))
        : null,
    );
  }

  /** Since 2.11: the simulation as a printable task sheet with a separate solution sheet. */
  function printCard(job) {
    if (!JOBS.some((j) => j.id === job)) return null;
    const parts = printableParts(chosenExam, job);
    if (!parts.some((p) => p.id === printPart)) printPart = chosenScope !== 'alle' && parts.some((p) => p.id === chosenScope) ? chosenScope : parts[0].id;
    const url = (sheet) => printSheetUrl({ exam: chosenExam, job, partId: printPart, seed: printSeed, sheet });
    return fold('exam', 'print', {
      class: 'card exam-print-card',
      summary: h('span', { class: 'fold-title', text: 'Zum Ausdrucken (Aufgaben- und Lösungsblatt)' }),
    },
      h('p', { class: 'muted small', text: 'Die Simulation als Heft wie in der IHK-Prüfung: Deckblatt mit Zeit und Punkten, Aufgaben mit Kästchen, Linien und Platz für Skizzen. Das Lösungsblatt mit derselben Simulations-Nr. enthält Lösungen, Musterlösungen und Bewertungsraster. Drucken oder als PDF sichern (iPhone: Teilen → Drucken).' }),
      parts.length > 1
        ? h('label', { class: 'field' },
          h('span', { text: 'Teil' }),
          h('select', {
            id: 'print-part',
            onChange: (e) => { printPart = e.target.value; redrawStart(); },
          }, parts.map((p) => h('option', { value: p.id, selected: printPart === p.id, text: `${p.title} (${p.minutes} Min.)` }))))
        : null,
      h('p', { class: 'small', id: 'print-seed', text: `Simulations-Nr. ${printSeed}` }),
      h('div', { class: 'button-row' },
        h('a', { class: 'button', href: url('aufgaben'), target: '_blank', rel: 'noopener', id: 'print-tasks' }, 'Aufgabenblatt'),
        h('a', { class: 'button secondary', href: url('loesung'), target: '_blank', rel: 'noopener', id: 'print-solution' }, 'Lösungsblatt')),
      h('button', {
        type: 'button', class: 'link-button', id: 'print-redraw',
        onClick: () => { printSeed = newSeed(); redrawStart(); ctx.toast(`Neue Aufgaben: Simulations-Nr. ${printSeed}`); },
      }, 'Andere Aufgaben ziehen'));
  }

  // ------------------------------------------------------------ running
  function drawRunning() {
    const part = exam.parts[exam.part];
    const ids = part.ids;
    pos = Math.min(Math.max(0, pos), ids.length - 1);
    const q = byId.get(ids[pos]);
    const ui = examUi(q);
    const topic = topicById.get(q.topic);
    const answeredCount = ids.filter((id) => Object.hasOwn(exam.responses, id)).length;
    const label = exam.exam === 'AP1' ? 'AP1' : part.title;
    const scenario = part.scenario ? (ctx.catalog.scenarios ?? []).find((s) => s.id === part.scenario) : null;
    const currentTaskIndex = part.tasks ? part.tasks.findIndex((t) => t.ids.includes(q.id)) : -1;
    const currentTask = currentTaskIndex >= 0 ? part.tasks[currentTaskIndex] : null;

    const store = (response) => {
      update(setResponse(exam, q.id, isEmptyResponse(q, response) ? undefined : response));
      const cell = root.querySelector(`[data-nav="${pos}"]`);
      cell?.classList.toggle('is-answered', Object.hasOwn(exam.responses, q.id));
      cell?.setAttribute('aria-label', navLabel(pos, q.id));
      const counter = root.querySelector('#answered-count');
      if (counter) counter.textContent = `${ids.filter((id) => Object.hasOwn(exam.responses, id)).length} von ${ids.length} beantwortet`;
    };
    const form = h('form', { novalidate: true, onSubmit: (e) => e.preventDefault() });
    // Every change is stored immediately (onChange), so navigating never "answers" an
    // untouched question (e.g. the shuffled start order of an order question).
    const go = (to) => {
      pos = to;
      draw();
      root.querySelector('.question-text')?.focus({ preventScroll: true });
    };
    const handIn = async () => {
      const open = ids.filter((id) => !Object.hasOwn(exam.responses, id)).length;
      const ok = await ctx.confirm({
        title: `${label} abgeben?`,
        text: open ? `${open} ${open === 1 ? 'Frage ist' : 'Fragen sind'} noch unbeantwortet. Danach kannst du nichts mehr ändern.` : 'Danach kannst du nichts mehr ändern.',
        okLabel: 'Abgeben',
        cancelLabel: 'Weiter bearbeiten',
      });
      if (!ok) return;
      update(submitPart(exam));
      pos = 0;
      draw();
      focusHeading(root);
    };
    const abort = async () => {
      const ok = await ctx.confirm({
        title: 'Prüfung abbrechen?',
        text: 'Die Prüfung wird verworfen und nicht gewertet.',
        okLabel: 'Prüfung verwerfen',
        cancelLabel: 'Weiter bearbeiten',
      });
      if (!ok) return;
      update(null);
      draw();
      focusHeading(root);
    };

    if (q.type === 'text') {
      // Open task: free text only; the marking scheme is shown after the hand-in.
      const area = h('textarea', {
        id: 'exam-text', rows: 6, placeholder: 'Stichpunkte genügen',
        onInput: (e) => store(e.target.value.trim() ? { text: e.target.value } : undefined),
      });
      area.value = exam.responses[q.id]?.text ?? '';
      form.append(h('label', { for: 'exam-text', class: 'field-label', text: 'Deine Antwort' }), area);
    } else {
      form.append(renderInput(q, { response: exam.responses[q.id], locked: false, reveal: false, ui, redraw: draw, onChange: store }));
    }

    timerEl = h('span', { class: 'exam-timer', role: 'timer', 'aria-label': 'Restzeit', text: formatClock(remainingMs(exam)) });
    append(root, 
      h('div', { class: 'exam-bar' },
        h('div', { class: 'grow' },
          h('div', { class: 'exam-title', text: exam.exam === 'AP1' ? 'AP1' : `${exam.exam} · ${part.title}` }),
          h('div', { class: 'small muted', id: 'answered-count', text: `${answeredCount} von ${ids.length} beantwortet` })),
        timerEl),
      currentTask
        ? h('p', { class: 'exam-task', id: 'exam-task' },
          h('strong', { text: `Aufgabe ${currentTaskIndex + 1} von ${part.tasks.length}` }),
          ` · ${taskTitle(part, currentTask)} · ${formatNumber(taskPoints(currentTask))} Punkte`)
        : null,
      h('h1', { tabindex: '-1', class: 'exam-question-no', text: `Frage ${pos + 1} von ${ids.length}` }),
      scenario && scenario.questions.includes(q.id)
        ? scenarioBox(scenario, { step: scenario.questions.indexOf(q.id) + 1, open: scenario.questions.indexOf(q.id) === 0, ui })
        : null,
      h('article', { class: 'card' },
        h('div', { class: 'question-meta' },
          h('span', { class: 'tag', text: `${topic?.area ?? ''} · ${topic?.name ?? q.topic}` }),
          h('span', { class: 'tag', text: DIFFICULTY_LABELS[q.difficulty] }),
          h('span', { class: 'tag', text: `${formatNumber(q.points)} ${q.points === 1 ? 'Punkt' : 'Punkte'}` })),
        questionText(q.question, 'h2', { class: 'question-text', tabindex: '-1' }),
        questionFigure(q),
        form,
        h('div', { class: 'button-row' },
          h('button', { type: 'button', class: 'button secondary', disabled: pos === 0, onClick: () => go(pos - 1) }, '← Zurück'),
          pos < ids.length - 1
            ? h('button', { type: 'button', class: 'button', onClick: () => go(pos + 1) }, 'Weiter →')
            : h('button', { type: 'button', class: 'button', onClick: handIn }, `${label} abgeben`))),
      h('nav', { class: 'card', 'aria-label': 'Fragenübersicht' },
        h('h2', { class: 'small-heading', text: 'Übersicht' }),
        (part.tasks ?? [{ ids }]).map((task, t) => {
          const offset = (part.tasks ?? []).slice(0, t).reduce((n, x) => n + x.ids.length, 0);
          return [
            part.tasks ? h('h3', { class: 'exam-nav-task', text: `Aufgabe ${t + 1}` }) : null,
            h('ol', { class: 'exam-nav', start: offset + 1 },
              task.ids.map((id, k) => {
                const i = offset + k;
                return h('li', {},
                  h('button', {
                    type: 'button',
                    class: `exam-nav-btn${Object.hasOwn(exam.responses, id) ? ' is-answered' : ''}${i === pos ? ' is-current' : ''}`,
                    'data-nav': i,
                    'aria-current': i === pos ? 'step' : null,
                    'aria-label': navLabel(i, id),
                    onClick: () => go(i),
                  }, String(i + 1)));
              })),
          ];
        }),
        h('div', { class: 'button-row spaced' },
          h('button', { type: 'button', class: 'button', onClick: handIn }, `${label} abgeben`),
          h('button', { type: 'button', class: 'link-button', onClick: abort }, 'Prüfung abbrechen'))),
    );
  }

  // ------------------------------------------------------------ between AP2 parts
  function drawBetweenParts() {
    const prev = exam.parts[exam.part - 1];
    const next = exam.parts[exam.part];
    append(root, 
      h('h1', { tabindex: '-1', text: `${prev.title} abgegeben` }),
      h('section', { class: 'card' },
        prev.timeUp ? h('p', { class: 'form-error', text: 'Die Zeit war abgelaufen; der Teil wurde automatisch abgegeben.' }) : null,
        h('p', {}, `Als Nächstes: ${next.title} mit ${next.ids.length} Fragen und ${next.minutes} Minuten. Die Zeit startet erst, wenn du auf „Starten“ tippst – mach ruhig vorher eine Pause.`),
        h('button', {
          type: 'button', class: 'button block',
          onClick: () => { update(startPart(exam)); pos = 0; draw(); focusHeading(root); },
        }, `${next.title} starten`)),
    );
  }

  // ------------------------------------------------------------ assessment of open tasks
  function drawAssessment() {
    const ids = pendingAssessment(exam, allQuestions);
    const ticked = new Map(ids.map((id) => [id, uiState.get(`assess:${id}`) ?? []]));
    const finish = () => {
      let next = exam;
      for (const id of ids) next = assessResponse(next, id, ticked.get(id));
      uiState.clear();
      update(next);
      draw();
      focusHeading(root);
    };
    append(root,
      h('h1', { tabindex: '-1', text: 'Offene Aufgaben bewerten' }),
      h('p', { class: 'muted' }, `Vergleiche ${ids.length === 1 ? 'deine Antwort' : `deine ${ids.length} Antworten`} mit der Musterlösung und hake ab, was du genannt hast. Sei streng – in der Prüfung zählt nur, was dasteht. Danach siehst du deine Note.`),
      ids.map((id, n) => {
        const q = byId.get(id);
        const rubric = q.answer.rubric;
        const total = rubric.reduce((sum, r) => sum + r.points, 0);
        const done = ticked.get(id);
        const sumEl = h('p', { class: 'rubric-sum', 'aria-live': 'polite' });
        const updateSum = () => { sumEl.textContent = `${formatNumber(rubricPoints(q, done))} von ${formatNumber(total)} Punkten`; };
        updateSum();
        return h('article', { class: 'card assessment' },
          h('h2', { class: 'small-heading', text: `Aufgabe ${n + 1} von ${ids.length}` }),
          questionText(q.question, 'p', { class: 'question-text' }),
          h('p', {}, h('strong', { text: 'Deine Antwort: ' })),
          h('p', { class: 'own-answer', text: exam.responses[id].text }),
          h('section', { class: 'sample' },
            h('h3', { text: 'Musterlösung' }),
            h('p', {}, inline(q.answer.sample))),
          h('fieldset', { class: 'rubric' },
            h('legend', { text: 'Was enthält deine Antwort? (Bewertungsraster)' }),
            h('div', { class: 'check-list' },
              rubric.map((r, i) => h('label', { class: 'check' },
                h('input', {
                  type: 'checkbox', checked: done.includes(i),
                  onChange: (e) => {
                    const next = e.target.checked ? [...new Set([...done, i])].sort((a, b) => a - b) : done.filter((x) => x !== i);
                    done.length = 0; done.push(...next);
                    uiState.set(`assess:${id}`, [...next]);
                    updateSum();
                  },
                }),
                h('span', { class: 'grow' }, inline(r.criterion)),
                h('span', { class: 'count-badge', text: `${formatNumber(r.points)} P.` })))),
            sumEl));
      }),
      h('button', { type: 'button', class: 'button block', onClick: finish }, 'Bewertung abschließen und Note anzeigen'),
    );
  }

  // ------------------------------------------------------------ result
  function drawResult() {
    const ev = evaluateExam(exam, allQuestions);
    if (!exam.recorded) update(exam);
    const passed = ev.grade <= 4;
    append(root, 
      h('h1', { tabindex: '-1', text: `Ergebnis ${exam.exam}${exam.parts.length === 1 && exam.exam === 'AP2' ? ` · ${exam.parts[0].title}` : ''}` }),
      h('section', { class: 'card center' },
        h('div', { class: `grade-big grade-${ev.grade}`, 'aria-label': `Note ${ev.grade}` }, String(ev.grade)),
        h('p', { class: 'grade-label', text: ev.label }),
        h('p', {}, `${formatNumber(ev.points)} von ${formatNumber(ev.max)} Punkten · ${ev.percent} %`),
        exam.parts.length > 1
          ? h('ul', { class: 'stat-list part-results', 'aria-label': 'Ergebnis pro Prüfungsteil' },
            exam.parts.map((p, i) => h('li', { class: 'stat-item' },
              h('span', { class: `grade-badge grade-${ev.parts[i].grade}`, text: String(ev.parts[i].grade) }),
              h('span', { class: 'stat-name', text: p.title }),
              h('span', { class: 'stat-rate', text: `${ev.parts[i].percent} %` }),
              h('span', { class: 'stat-detail', text: `${formatNumber(ev.parts[i].points)} von ${formatNumber(ev.parts[i].max)} Punkten · Note ${ev.parts[i].grade}` }))))
          : null,
        ev.parts.some((p) => p.tasks)
          ? h('div', { class: 'task-results' },
            ev.parts.map((p, i) => (p.tasks
              ? h('div', {},
                exam.parts.length > 1 ? h('h3', { class: 'small-heading', text: p.title }) : null,
                h('ul', { class: 'stat-list', 'aria-label': `Punkte pro Aufgabe${exam.parts.length > 1 ? ` – ${p.title}` : ''}` },
                  p.tasks.map((t, k) => h('li', { class: 'stat-item' },
                    h('span', { class: 'stat-name', text: `Aufgabe ${k + 1}: ${taskTitle(exam.parts[i], t)}` }),
                    h('span', { class: 'stat-detail', text: `${formatNumber(t.points)} von ${formatNumber(t.max)} Punkten` })))))
              : null)))
          : null,
        exam.parts.some((p) => p.timeUp) ? h('p', { class: 'muted small', text: 'Mindestens ein Teil wurde wegen Zeitablaufs automatisch abgegeben.' }) : null,
        h('p', { class: 'muted small' }, passed
          ? (exam.parts.length > 1 ? 'Insgesamt mindestens „ausreichend“. In der echten AP2 wird jeder Bereich einzeln benotet – achte auf schwache Teile.' : 'Mit dieser Leistung wäre der Teil bestanden (mindestens „ausreichend“).')
          : 'Unter 50 % – hier lohnt sich gezieltes Üben. Schau in die Statistik unter „Heute üben“.')),
      examMistakeIds(ev).length
        ? h('a', { class: 'button block exam-mistakes', href: `#/quiz?fragen=${examMistakeIds(ev).map(encodeURIComponent).join(',')}` },
          `Fehler dieser Prüfung üben (${examMistakeIds(ev).length})`)
        : null,
      h('div', { class: 'button-row' },
        h('button', { type: 'button', class: 'button', onClick: () => { update(null); draw(); focusHeading(root); } }, 'Neue Prüfung'),
        h('a', { class: 'button secondary', href: '#/statistik' }, 'Zur Statistik')),
      h('section', { class: 'card spaced', 'aria-labelledby': 'exam-review' },
        h('h2', { id: 'exam-review', text: 'Auswertung pro Frage' }),
        h('ul', { class: 'result-list' },
          ev.results.map((r, i) => {
            const q = byId.get(r.questionId);
            const kind = r.correct ? 'ok' : r.points > 0 ? 'partial' : 'bad';
            const icon = { ok: '✓', partial: '◐', bad: '✗' }[kind];
            const label = { ok: 'richtig', partial: 'teilweise richtig', bad: r.answered ? 'falsch' : 'nicht beantwortet' }[kind];
            return h('li', {},
              h('span', { class: `result-icon ${kind}`, role: 'img', 'aria-label': label, text: icon }),
              h('details', { class: 'grow review' },
                h('summary', {},
                  h('span', {}, `${i + 1}. `, inline(q.question.split('\n')[0])),
                  h('span', { class: 'muted small review-points', text: ` ${formatNumber(r.points)}/${formatNumber(r.maxPoints)} P.` })),
                q.question.includes('\n') ? questionText(q.question, 'p', { class: 'question-text small' }, 'small') : null,
                h('p', {}, h('strong', { text: 'Deine Antwort: ' }), q.type === 'text' ? h('span', { class: 'own-text', text: formatResponse(q, r.response) }) : inline(formatResponse(q, r.response))),
                q.type === 'text'
                  ? [
                    h('p', {}, h('strong', { text: 'Musterlösung: ' }), inline(q.answer.sample)),
                    h('ul', { class: 'keywords rubric-review', 'aria-label': 'Bewertungsraster' },
                      q.answer.rubric.map((c, k) => {
                        const met = (r.response?.criteria ?? []).includes(k);
                        return h('li', { class: met ? 'hit' : 'miss' },
                          h('span', { 'aria-hidden': 'true', text: met ? '✓ ' : '○ ' }),
                          inline(c.criterion), ` (${formatNumber(c.points)} P.)`,
                          h('span', { class: 'visually-hidden', text: met ? ' (erfüllt)' : ' (nicht erfüllt)' }));
                      })),
                  ]
                  : !r.correct ? h('p', {}, h('strong', { text: 'Richtige Antwort: ' }), inline(correctAnswerText(q))) : null,
                h('p', {}, h('strong', { text: 'Erklärung: ' }), inline(q.explanation)),
                optionReviewBlock(q, r.response, { ui: examUi(q) }),
                h('p', { class: 'report' }, h('a', { href: issueUrl(q), target: '_blank', rel: 'noopener' }, 'Fehler in dieser Frage melden'))));
          }))),
    );
  }

  draw();

  // Live timer; also re-checks when the app comes back to the foreground.
  const onTick = () => {
    if (!exam || exam.finished) return;
    if (isTimeUp(exam)) {
      draw();
      focusHeading(root);
      return;
    }
    if (timerEl) {
      const ms = remainingMs(exam);
      timerEl.textContent = formatClock(ms);
      timerEl.classList.toggle('is-low', ms <= 5 * 60_000);
    }
  };
  const interval = setInterval(onTick, 1000);
  const onVisible = () => { if (document.visibilityState === 'visible') onTick(); };
  document.addEventListener('visibilitychange', onVisible);
  // The exam went on, ended or was removed in another tab: show that state instead of overwriting it.
  const onStorage = (e) => {
    if (e.key !== EXAM_KEY && e.key !== null) return;
    cancelDialog();
    const part = exam?.part;
    exam = loadExam(ctx);
    dropQuestionUi();
    if (exam?.part !== part) pos = 0;
    draw({ keepScroll: true });
  };
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener('storage', onStorage);
    cancelDialog();
    clearInterval(interval);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

