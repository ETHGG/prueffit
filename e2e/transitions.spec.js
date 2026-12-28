// Links between the views lead to what their text promises, whatever was open or selected before.
import { test, expect } from 'playwright/test';
import { gotoApp } from './helpers.js';

const go = (page, hash) => page.evaluate((h) => { location.hash = h; }, hash);

/** Learner with one due card and one wrong answer due today; `patch` overrides parts of the progress. */
async function seed(page, patch = {}) {
  await gotoApp(page);
  await page.evaluate(async (extra) => {
    const { todayInBerlin } = await import('./js/leitner.js');
    const today = todayInBerlin();
    const [cards, questions] = await Promise.all(['flashcards', 'questions'].map((d) => fetch(`./data/${d}/netzwerke.json`).then((r) => r.json())));
    localStorage.setItem('prueffit.v1', JSON.stringify({
      schemaVersion: 6,
      answers: { [questions.find((q) => q.type === 'single' && q.exam.includes('AP1')).id]: { attempts: 1, correct: 0, lastAt: '2026-01-05T10:00:00.000Z', lastCorrect: false, retry: { step: 0, due: '2026-01-06' } } },
      cards: { [cards.find((c) => c.topic === 'netzwerke.subnetting').id]: { box: 2, nextDue: '2026-01-06' } },
      daily: { [today]: 1 }, streak: { current: 1, lastDay: today },
      settings: { job: 'fisi', jobConfirmed: true, onboarded: true },
      ...extra,
    }));
  }, patch);
  await page.reload();
  await expect(page.locator('html[data-ready="1"]')).toBeAttached();
}

test('Tagesplan und Startseite öffnen die fälligen Karten, auch wenn vorher ein anderer Stapel gewählt war', async ({ page }) => {
  await seed(page);
  for (const link of ['.day-plan a[href*="#/karten"]', '.kpi-cards']) {
    await go(page, '#/karten');
    await page.selectOption('#card-area', 'abkuerzungen');
    await expect(page.locator('#cards-due')).toContainText('Heute fällig: 0');
    await go(page, '#/start');
    await page.locator(link).first().click();
    await expect(page.locator('#cards-due')).toContainText('Heute fällig: 1 ');
  }
});

test('Karten-Link beendet keinen laufenden Durchgang eines anderen Stapels, sagt es aber', async ({ page }) => {
  await seed(page);
  await go(page, '#/karten');
  await page.selectOption('#card-area', 'abkuerzungen');
  await page.getByRole('button', { name: /Lernen starten/ }).click();
  await go(page, '#/start');
  await page.locator('.kpi-cards').click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Karte 1 von/);
  await expect(page.locator('.toast')).toContainText('Es läuft noch ein Durchgang');
});

test('Lernzettel: „N Karteikarten“ öffnet genau die Karten des Themas', async ({ page }) => {
  await seed(page);
  await go(page, '#/lernzettel?thema=netzwerke.subnetting');
  const link = page.locator('.button-row').getByRole('link', { name: /Karteikarten$/ });
  const n = parseInt(await link.textContent(), 10);
  await link.click();
  await expect(page.locator('#card-area option:checked')).toHaveText(new RegExp(`^Thema: .*\\(${n}\\)$`));
  await expect(page.locator('#cards-due')).toHaveText(`Heute fällig: 1 · ${n - 1} neu`);
});

test('„Quiz starten“ endet nicht in der leeren Auswahl „Fällig“, wenn dort alles erledigt ist', async ({ page }) => {
  await seed(page);
  await page.locator('.day-plan').getByRole('link', { name: /fällige Frage/ }).click();
  await expect(page.locator('[name="mode"][value="faellig"]')).toBeChecked();
  await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('prueffit.v1'));
    p.answers = {};
    localStorage.setItem('prueffit.v1', JSON.stringify(p));
    window.dispatchEvent(new StorageEvent('storage', { key: 'prueffit.v1' }));
  });
  await go(page, '#/start');
  await page.getByRole('link', { name: 'Quiz starten' }).click();
  await expect(page.locator('[name="mode"][value="alle"]')).toBeChecked();
  await expect(page.getByRole('button', { name: 'Quiz starten' })).toBeEnabled();
});

test('Nach der letzten fälligen Frage führt „Neues Quiz“ zu einer startbaren Auswahl', async ({ page }) => {
  await seed(page);
  await page.locator('.day-plan').getByRole('link', { name: /fällige Frage/ }).click();
  await page.getByRole('button', { name: 'Quiz starten' }).click();
  await page.locator('.option').first().click();
  await page.getByRole('button', { name: 'Antwort prüfen' }).click();
  await page.locator('#next-button').click();
  await page.getByRole('button', { name: 'Neues Quiz' }).click();
  await expect(page.getByRole('button', { name: 'Quiz starten' })).toBeEnabled();
});

test('„N Fragen“ beim Nachschlagen öffnet alle Fragen, nicht das zuletzt geübte Thema', async ({ page }) => {
  await seed(page);
  await go(page, '#/quiz?thema=netzwerke.subnetting');
  await expect(page.locator('.more-summary')).toContainText(/^1 von/);
  await go(page, '#/start');
  await page.getByRole('link', { name: /^[\d.]+ Fragen$/ }).click();
  await expect(page.locator('.more-summary')).toContainText(/^Alle \d+ Themen/);
});

test('Import: Gerät mit Rechentraining und Projektdaten wird nicht als leer behandelt', async ({ page }) => {
  await seed(page, { answers: {}, cards: {} });
  await page.evaluate(() => localStorage.setItem('prueffit.project', JSON.stringify({ checked: {}, points: { project: 88 } })));
  await go(page, '#/einstellungen');
  const backup = {
    format: 'prueffit-export', version: 1, kind: 'fortschritt', project: { checked: {}, points: { ap1: 77 } },
    data: { schemaVersion: 6, answers: { 'net-0001': { attempts: 1, correct: 1, lastAt: '2026-01-05T10:00:00.000Z', lastCorrect: true } }, settings: { job: 'fisi', jobConfirmed: true } },
  };
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  await page.getByRole('button', { name: 'Zusammenführen' }).click();
  await expect(page.locator('.toast')).toContainText('zusammengeführt');
  const [progress, project] = await page.evaluate(() => ['prueffit.v1', 'prueffit.project'].map((k) => JSON.parse(localStorage.getItem(k))));
  expect(Object.keys(progress.daily)).toHaveLength(1);
  expect(progress.streak.current).toBe(1);
  expect(project.points).toEqual({ ap1: 77, project: 88 });
});
