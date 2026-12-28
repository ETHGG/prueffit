// Learning over several days: the daily plan step by step, exams and weeks that end while the app is closed.
import { test, expect } from 'playwright/test';
import { gotoApp, answerCurrent, finishAssessment, jobScope } from './helpers.js';

const progress = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('prueffit.v1')));

/** Stored progress of a learner who has answered the welcome question; `answers`: ids → right or wrong. */
async function seed(page, { day, answers = {}, settings = {} }) {
  await gotoApp(page);
  await page.evaluate(({ day, answers, settings }) => {
    const due = `${day.slice(0, 8)}${String(Number(day.slice(8)) + 1).padStart(2, '0')}`;
    const entries = Object.entries(answers).map(([id, ok]) => [id, {
      attempts: 1, correct: ok ? 1 : 0, lastAt: `${day}T10:00:00.000Z`, lastCorrect: ok, ...(ok ? {} : { retry: { step: 0, due } }),
    }]);
    localStorage.setItem('prueffit.v1', JSON.stringify({
      schemaVersion: 6, answers: Object.fromEntries(entries), daily: { [day]: entries.length || 1 }, streak: { current: 1, lastDay: day },
      settings: { job: 'fisi', jobConfirmed: true, onboarded: true, ...settings },
    }));
  }, { day, answers, settings });
}

async function openOn(page, time, route = './#/start') {
  await page.goto('about:blank');
  await page.clock.setSystemTime(new Date(time));
  await gotoApp(page, route);
}

const topicQuestions = (page, n) => page.evaluate(async (count) => {
  const list = await (await fetch('./data/questions/netzwerke.json')).json();
  return list.filter((q) => q.topic === 'netzwerke.subnetting' && q.exam.includes('AP1')).slice(0, count).map((q) => q.id);
}, n);

test.beforeEach(async ({ page }) => { await page.clock.install({ time: new Date('2027-01-11T17:00:00+01:00') }); });

test('Tagesplan bleibt nicht beim sicher beherrschten Thema stehen, „neue Fragen“ öffnet alle Fragen', async ({ page }) => {
  await gotoApp(page);
  const ids = await topicQuestions(page, 10);
  await seed(page, { day: '2027-01-11', answers: Object.fromEntries(ids.map((id) => [id, true])), settings: { dailyGoal: 100 } });
  await openOn(page, '2027-01-11T18:00:00+01:00');
  const topicStep = page.locator('.day-plan a[href*="thema="]');
  await expect(topicStep).toHaveCount(1);
  await expect(topicStep).not.toHaveAttribute('href', /netzwerke\.subnetting/);

  // The step before selected one topic; its summary must not be in the way either.
  await topicStep.click();
  await page.locator('input[name="size"][value="5"]').evaluate((el) => el.click()); // may lie under the sticky start button
  await page.getByRole('button', { name: 'Quiz starten' }).click();
  for (let i = 0; i < 5; i++) {
    await answerCurrent(page);
    await page.locator('#next-button').click();
  }
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Auswertung');
  await page.evaluate(() => { location.hash = '#/start'; });
  await page.locator('.day-plan').getByRole('link', { name: /neue Fragen üben/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Quiz');
  await expect(page.locator('.more-summary')).toContainText(/^Alle \d+ Themen ausgewählt/);
});

test('Prüfung läuft bei geschlossener App ab: Antworten zählen für den Prüfungstag, nicht für heute', async ({ page }) => {
  await seed(page, { day: '2027-01-10', settings: { dailyGoal: 5 } });
  await openOn(page, '2027-01-11T20:30:00+01:00', './#/pruefung');
  await page.getByRole('button', { name: 'AP1 starten' }).click();
  await page.evaluate(() => {
    // Answer the first six closed questions directly in the stored exam.
    const exam = JSON.parse(localStorage.getItem('prueffit.exam'));
    return Promise.all(['netzwerke', 'hardware', 'sicherheit', 'wirtschaft', 'projekt', 'programmierung', 'recht'].map((a) => fetch(`./data/questions/${a}.json`).then((r) => r.json()))).then((files) => {
      const single = new Set(files.flat().filter((q) => q.type === 'single').map((q) => q.id));
      for (const id of exam.parts[0].ids.filter((x) => single.has(x)).slice(0, 6)) exam.responses[id] = 0;
      localStorage.setItem('prueffit.exam', JSON.stringify(exam));
    });
  });
  const answered = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('prueffit.exam')).responses).length);
  expect(answered).toBeGreaterThan(0);
  await openOn(page, '2027-01-12T07:00:00+01:00', './#/pruefung');
  await finishAssessment(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ergebnis AP1');
  const p = await progress(page);
  expect(p.daily).toEqual({ '2027-01-10': 1, '2027-01-11': answered });
  expect(p.streak).toEqual({ current: 2, lastDay: '2027-01-11' });
  await page.evaluate(() => { location.hash = '#/start'; });
  await expect(page.locator('.goal-count')).toHaveText('0 / 5');
  await expect(page.locator('.streak-count')).toHaveText('2');
});

test('Verlauf der Prüfungsreife: Antworten vom Sonntagabend zählen noch zur alten Woche', async ({ page }) => {
  await gotoApp(page);
  const { questionIds } = await jobScope(page);
  await seed(page, { day: '2027-01-17', answers: Object.fromEntries(questionIds.map((id) => [id, true])) });
  // The app was last opened before learning, so the week has an older value.
  await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('prueffit.v1'));
    p.readinessHistory = [{ week: '2027-01-11', parts: { ap1: { percent: 10, grade: 6 } } }];
    localStorage.setItem('prueffit.v1', JSON.stringify(p));
  });
  await openOn(page, '2027-01-18T08:00:00+01:00');
  const { readinessHistory } = await progress(page);
  expect(readinessHistory.map((w) => [w.week, w.parts.ap1.percent])).toEqual([['2027-01-11', 100], ['2027-01-18', 100]]);
});

test('Quiz-Auswahl über Nacht offen: „Fällig“ zeigt beim Zurückkehren den neuen Tag, eine laufende Frage bleibt', async ({ page }) => {
  await gotoApp(page);
  const ids = await topicQuestions(page, 3);
  await seed(page, { day: '2027-01-11', answers: Object.fromEntries(ids.map((id) => [id, false])) });
  await openOn(page, '2027-01-11T22:00:00+01:00', './#/quiz');
  const back = async (time) => {
    await page.clock.setSystemTime(new Date(time));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  };
  await expect(page.locator('.quiz-modes')).toContainText('Fällig (0)');
  await back('2027-01-12T08:00:00+01:00');
  await expect(page.locator('.quiz-modes')).toContainText('Fällig (3)');
  await page.getByRole('button', { name: 'Quiz starten' }).click();
  await page.evaluate(() => { document.querySelector('.question-text').dataset.kept = '1'; });
  await back('2027-01-13T08:00:00+01:00');
  await expect(page.locator('.question-text[data-kept]')).toHaveCount(1);
});

test('Tagesplan: „Karteikarten“ öffnet alle Fachkarten, auch nach einer Runde Abkürzungen', async ({ page }) => {
  await seed(page, { day: '2027-01-10' });
  await openOn(page, '2027-01-11T18:00:00+01:00', './#/karten');
  await page.selectOption('#card-area', 'abkuerzungen');
  await page.getByRole('button', { name: /Lernen starten/ }).click();
  await page.getByRole('button', { name: 'Umdrehen' }).click();
  await page.getByRole('button', { name: 'Gewusst', exact: true }).click();
  const planLink = page.locator('.day-plan').getByRole('link', { name: /neue Karteikarten lernen/ });
  // A running round is kept.
  await page.evaluate(() => { location.hash = '#/start'; });
  await planLink.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Karte 2 von/);
  await page.getByRole('button', { name: 'Beenden' }).click();
  await page.evaluate(() => { location.hash = '#/start'; });
  await planLink.click();
  await expect(page.locator('#card-area')).toHaveValue('alle');
});

test('Tagesplan: Steht die AP2 an, kommen Thema und neue Fragen aus der AP2', async ({ page }) => {
  await gotoApp(page);
  const { questionIds } = await jobScope(page);
  const answers = await page.evaluate(async (ids) => {
    // All AP1 questions wrong: without the exam filter the weakest topic would come from the AP1.
    const names = ['netzwerke', 'hardware', 'sicherheit', 'wirtschaft', 'projekt', 'programmierung', 'recht', 'wiso'];
    const all = (await Promise.all(names.map((n) => fetch(`./data/questions/${n}.json`).then((r) => r.json())))).flat().filter((q) => ids.includes(q.id));
    return Object.fromEntries(all.filter((q) => q.exam.includes('AP1')).map((q) => [q.id, false]));
  }, questionIds);
  await seed(page, { day: '2027-01-10', answers, settings: { dailyGoal: 100, examTarget: { exam: 'AP2', day: '2027-04-28' } } });
  await openOn(page, '2027-01-11T18:00:00+01:00');
  const plan = page.locator('.day-plan');
  await expect(plan.locator('a[href*="thema="]')).toHaveAttribute('href', /&pruefung=AP2$/);
  await plan.locator('a[href*="thema="]').click();
  await expect(page.locator('input[name="exam"][value="AP2"]')).toBeChecked();
  await expect(page.getByRole('button', { name: 'Quiz starten' })).toBeEnabled();
  await page.evaluate(() => { location.hash = '#/start'; });
  await plan.getByRole('link', { name: /neue Fragen üben/ }).click();
  await expect(page.locator('input[name="exam"][value="AP2"]')).toBeChecked();
});
