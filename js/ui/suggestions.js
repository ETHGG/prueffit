// "Heute üben" card (CLAUDE.md 6.2), shared by the start page and the statistics.

import { topicStats, practiceSuggestions, planFocus, mistakeIds, dailyPlan, dailyProgress, dueRetryIds } from '../stats.js';
import { dueCounts, reviewedToday, todayInBerlin } from '../leitner.js';
import { filterQuestions } from '../questions.js';
import { h, formatPercent, trafficDot, plural } from './dom.js';

export function suggestionsCard(ctx) {
  const { topics, questions } = ctx.catalog;
  const job = ctx.progress.settings.job;
  const available = new Set(filterQuestions(questions, { job }).map((q) => q.topic));
  const list = practiceSuggestions(topicStats(topics, questions, ctx.progress.answers), { available });
  if (!list.length) return null;
  const noteByTopic = new Map((ctx.catalog.notes ?? []).map((n) => [n.topic, n.id]));
  const allNew = list.every((t) => t.reason === 'new');
  return h('section', { class: 'card', 'aria-labelledby': 'practice-today' },
    h('h2', { id: 'practice-today', text: 'Heute üben' }),
    h('p', { class: 'muted small' }, allNew
      ? 'Noch keine Themen mit genug Versuchen – fang mit diesen an:'
      : 'Deine schwächsten Themen (ab 5 Versuchen):'),
    h('ul', { class: 'suggestions' },
      list.map((t) => {
        const note = noteByTopic.get(t.id);
        return h('li', { class: 'suggestion' },
          trafficDot(t.light),
          h('span', { class: 'grow suggestion-text' },
            h('span', { class: 'stat-name', text: t.name }),
            h('span', { class: 'muted small' },
              `${t.area} · ${t.reason === 'weak' ? `${formatPercent(t.rate)} bei ${t.attempts} Versuchen` : 'neu'}`,
              note ? [' · ', h('a', { href: `#/lernzettel/${encodeURIComponent(note)}`, 'aria-label': `Lernzettel zu ${t.name}` }, 'Lernzettel')] : null)),
          h('a', { class: 'button', href: `#/quiz?thema=${encodeURIComponent(t.id)}`, 'aria-label': `${t.name} üben` }, 'Üben'));
      })));
}

/** Button "N Fehler wiederholen" (quiz mode "Meine Fehler"), or null when there are none. */
export function mistakesButton(ctx, { secondary = false } = {}) {
  const pool = filterQuestions(ctx.catalog.questions, { job: ctx.progress.settings.job });
  const n = mistakeIds(pool, ctx.progress.answers).length;
  if (!n) return null;
  return h('a', { class: `button${secondary ? ' secondary' : ''} mistakes-button`, href: '#/quiz?fehler=1' },
    `${n} ${n === 1 ? 'Fehler' : 'Fehler'} wiederholen`);
}

/** „Dein Plan für heute“: concrete steps that fill the daily goal (2.1). */
export function dailyPlanCard(ctx) {
  const { topics, questions, flashcards = [] } = ctx.catalog;
  const today = todayInBerlin();
  const goal = dailyProgress(ctx.progress.daily, today, ctx.progress.settings.dailyGoal);
  const cardCounts = dueCounts(flashcards, ctx.progress.cards, today);
  const openTasks = questions.filter((q) => q.type === 'text');
  const answeredToday = ({ id }) => {
    const at = new Date(ctx.progress.answers[id]?.lastAt ?? NaN);
    return !Number.isNaN(at.getTime()) && todayInBerlin(at) === today;
  };
  const perTopic = (list) => {
    const counts = new Map();
    for (const q of list) counts.set(q.topic, (counts.get(q.topic) ?? 0) + 1);
    return counts;
  };
  // Topic and new questions belong to the next exam, like the countdown above (all exams without a date or once everything was right).
  const target = ctx.progress.settings.examTarget;
  const isOpen = (q) => !(ctx.progress.answers[q.id]?.correct > 0);
  const exam = target && target.day >= today && questions.some((q) => q.exam.includes(target.exam) && isOpen(q)) ? target.exam : null;
  const pool = exam ? questions.filter((q) => q.exam.includes(exam)) : questions;
  const examParam = exam ? `&pruefung=${exam}` : '';
  const available = perTopic(pool);
  const focus = planFocus(topicStats(topics, questions, ctx.progress.answers).filter((t) => available.has(t.id)),
    { answeredToday: perTopic(pool.filter(answeredToday)), available });
  const steps = dailyPlan({
    goal: goal.goal,
    done: goal.done,
    cardsDone: reviewedToday(flashcards, ctx.progress.cards, today),
    // Since 2.22.19 (issue #23): reviews and new cards separately, like the home tile.
    dueCards: cardCounts.reviews,
    newCards: cardCounts.fresh,
    // Since 2.6: the plan repeats the questions due today (wrong answers after 1, 3, 7 days).
    mistakes: dueRetryIds(questions, ctx.progress.answers, todayInBerlin()).length,
    focus,
    openQuestions: pool.filter(isOpen).length,
    // One a day: none is offered once one was written today.
    openTasks: openTasks.some(answeredToday) ? 0 : openTasks.filter((q) => !ctx.progress.answers[q.id]?.lastCorrect).length,
  });
  const item = (step) => {
    switch (step.kind) {
      case 'cards': return [`${step.count} fällige ${step.count === 1 ? 'Karteikarte' : 'Karteikarten'} wiederholen`, '#/karten?stapel=alle'];
      case 'newCards': return [`${step.count} neue ${step.count === 1 ? 'Karteikarte' : 'Karteikarten'} lernen`, '#/karten?stapel=alle'];
      case 'mistakes': return [`${step.count} fällige ${step.count === 1 ? 'Frage' : 'Fragen'} wiederholen`, '#/quiz?faellig=1'];
      case 'topic': return [`${plural(step.count, 'Frage', 'Fragen')} zu „${step.topic.name}“ ${step.topic.reason === 'weak' ? '(eines deiner schwächsten Themen)' : '(noch nicht geübt)'}`, `#/quiz?thema=${encodeURIComponent(step.topic.id)}${examParam}`];
      case 'open': return ['1 offene Aufgabe wie in der Prüfung schreiben und bewerten', '#/quiz?offen=1'];
      case 'new': return [`${plural(step.count, 'neue Frage', 'neue Fragen')} üben`, `#/quiz?neu=1${examParam}`];
      default: return null;
    }
  };
  const planned = plural(steps.reduce((n, s) => n + s.count, 0), 'Aufgabe', 'Aufgaben');
  return h('section', { class: 'card day-plan', 'aria-labelledby': 'day-plan-title' },
    h('h2', { id: 'day-plan-title', text: 'Dein Plan für heute' }),
    steps[0].kind === 'done'
      ? h('p', { class: 'muted' }, 'Tagesziel geschafft – alles Weitere ist ein Bonus. 🎉')
      : h('ol', { class: 'plan-list' }, steps.map((step) => {
        const [text, href] = item(step);
        return h('li', {}, h('a', { href, text }));
      })),
    steps[0].kind === 'done' ? null : h('p', { class: 'muted small' }, goal.done
      ? `Zusammen ${planned}, passend zu deinen Prüfungen. Heute schon erledigt: ${goal.done} von ${goal.goal}.`
      : `Zusammen ${planned} (dein Tagesziel), passend zu deinen Prüfungen.`));
}
