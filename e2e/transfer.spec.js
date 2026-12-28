import { test, expect } from 'playwright/test';
import { readFileSync } from 'node:fs';
import { watchProblems, openQuizWith, answerCurrent } from './helpers.js';

const desktopOnly = (info) => test.skip(!info.project.name.startsWith('desktop'), 'File downloads are tested on desktop');

test('export and re-import progress (with backup and theme)', async ({ page }, info) => {
  desktopOnly(info);
  const problems = watchProblems(page);
  await openQuizWith(page, ['net-0010']);
  await answerCurrent(page);

  await page.goto('./#/einstellungen');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Fortschritt exportieren' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^prueffit-fortschritt-\d{4}-\d{2}-\d{2}\.json$/);
  const exported = JSON.parse(readFileSync(await download.path(), 'utf8'));
  expect(exported).toMatchObject({ format: 'prueffit-export', kind: 'fortschritt' });
  expect(exported.data.answers['net-0010'].attempts).toBe(1);

  // Import an older file (schema 1, dark theme): it is migrated and replaces the progress.
  const old = { format: 'prueffit-export', version: 1, kind: 'fortschritt', data: {
    schemaVersion: 1, answers: { 'net-0001': { attempts: 7, correct: 7 } }, settings: { theme: 'dark', dailyGoal: 30 } } };
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'alt.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(old)) });
  await expect(page.locator('#confirm-text')).toContainText('1 Fragen-Statistik,');
  // This device has progress: the dialog offers to join both (since 2.23); here the old behaviour, replacing.
  await expect(page.getByRole('button', { name: 'Zusammenführen', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Ersetzen', exact: true }).click();
  await expect(page.locator('.toast').first()).toContainText('Fortschritt importiert');
  const stored = await page.evaluate(() => ({
    now: JSON.parse(localStorage.getItem('prueffit.v1')),
    backup: JSON.parse(localStorage.getItem('prueffit.backup.import')),
  }));
  expect(stored.now.answers).toEqual({ 'net-0001': { attempts: 7, correct: 7, lastAt: null } });
  // The imported settings apply, but never change the fixed job (2.0).
  expect(stored.now.settings).toMatchObject({ theme: 'dark', dailyGoal: 30, job: 'fisi', jobConfirmed: true });
  expect(stored.backup.answers['net-0010'].attempts).toBe(1);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  // A broken file changes nothing.
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('kaputt') });
  await expect(page.locator('.toast.error').first()).toContainText('kein gültiges JSON');
  expect(problems).toEqual([]);
});

test('import, use, export and delete custom questions', async ({ page }, info) => {
  desktopOnly(info);
  const custom = {
    questions: [
      { id: 'my-0001', exam: ['AP1'], topic: 'netzwerke.subnetting', difficulty: 1, type: 'single', question: 'Eigene Testfrage?', options: ['Ja', 'Nein'], answer: 0, points: 1, explanation: 'Weil ja.' },
      { id: 'my-0002', exam: ['AP1'], topic: 'netzwerke.subnetting', difficulty: 1, type: 'number', question: 'Wie viel ist 6 × 7?', answer: { value: 42 }, points: 1, explanation: '6 × 7 = 42.' },
      { id: 'net-0001', exam: ['AP1'], topic: 'netzwerke.subnetting', difficulty: 1, type: 'single', question: 'Kollision', options: ['a', 'b'], answer: 0, points: 1, explanation: 'x' },
    ],
    flashcards: [{ id: 'my-fc-1', topic: 'netzwerke.subnetting', front: 'Eigene Karte', back: 'Rückseite' }],
  };
  await page.goto('./#/quiz');
  const before = Number((await page.getByText(/passende Fragen/).textContent()).match(/^[\d.]+/)[0].replace('.', ''));

  await page.goto('./#/einstellungen');
  await page.locator('input[type="file"]').nth(1).setInputFiles({ name: 'meine.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(custom)) });
  await expect(page.locator('.toast').first()).toContainText('2 Fragen und 1 Karte importiert, 1 übersprungen');
  await expect(page.locator('#custom-report')).toContainText('net-0001');
  await expect(page.getByText('2 eigene Fragen und 1 eigene Karteikarte.')).toBeVisible();

  await page.reload();
  await page.goto('./#/quiz');
  await expect(page.getByText(new RegExp(`^${(before + 2).toLocaleString('de-DE')} passende Fragen`))).toBeVisible();
  await openQuizWith(page, ['my-0002']);
  await page.fill('#answer-input', '42');
  await page.getByRole('button', { name: 'Antwort prüfen' }).click();
  await expect(page.locator('#feedback-title')).toHaveText('Richtig!');

  await page.goto('./#/einstellungen');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Eigene Fragen exportieren' }).click()]);
  const exported = JSON.parse(readFileSync(await download.path(), 'utf8'));
  expect(exported.data.questions.map((q) => q.id)).toEqual(['my-0001', 'my-0002']);

  await page.getByRole('button', { name: 'Eigene Fragen löschen' }).click();
  await page.getByRole('button', { name: 'Löschen', exact: true }).click();
  await expect(page.getByText('0 eigene Fragen und 0 eigene Karteikarten.')).toBeVisible();
});

test('theme switch: dark, light and automatic, kept after reload', async ({ page }) => {
  await page.goto('./#/einstellungen');
  await page.locator('label', { hasText: /^Dunkel$/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bg).toBe('rgb(11, 20, 22)');
  await page.locator('label', { hasText: /^Hell$/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.locator('label', { hasText: /^System$/ }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /./);
});

test('daily goal and streak on the start page', async ({ page }) => {
  await page.goto('./#/einstellungen');
  await page.getByLabel('Aufgaben pro Tag').selectOption('5');
  await page.goto('./#/start');
  await expect(page.locator('.goal-count')).toHaveText('0 / 5');
  await expect(page.locator('.streak')).toContainText('0 Tage Lernserie');

  await openQuizWith(page, ['net-0010', 'net-0011', 'net-0004', 'net-0008', 'net-0001']);
  for (let i = 0; i < 5; i++) {
    await answerCurrent(page);
    if (i === 4) await expect(page.locator('.toast').filter({ hasText: 'Tagesziel erreicht' })).toBeVisible();
    await page.locator('#next-button').click();
  }
  await page.goto('./#/start');
  await expect(page.locator('.goal-count')).toHaveText('5 / 5');
  await expect(page.locator('.goal-text')).toHaveText('Tagesziel erreicht ✓');
  await expect(page.locator('.streak')).toContainText('1 Tag Lernserie');
});

test('the backup contains project checklists and grade calculator and restores them (since 2.6)', async ({ page }, info) => {
  desktopOnly(info);
  const problems = watchProblems(page);
  await page.goto('./#/projekt');
  await page.locator('details[data-fold="antrag"] summary').click();
  await page.locator('input[data-item="a-echt"]').check();
  await page.locator('details[data-fold="final"] summary').click(); // collapsed without points (2.15.3)
  await page.fill('#final-ap1', '72');

  await page.goto('./#/einstellungen');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Fortschritt exportieren' }).click()]);
  const exported = JSON.parse(readFileSync(await download.path(), 'utf8'));
  expect(exported.project).toEqual({ checked: { 'a-echt': true }, points: { ap1: 72 } });

  // Lost on this device, restored from the file.
  await page.evaluate(() => localStorage.removeItem('prueffit.project'));
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'sicherung.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exported)) });
  await page.getByRole('button', { name: 'Importieren', exact: true }).click();
  await expect(page.locator('.toast', { hasText: 'mit Projekt-Checklisten und Notenrechner' })).toBeVisible();
  await page.goto('./#/projekt');
  await expect(page.locator('input[data-item="a-echt"]')).toBeChecked();
  await expect(page.locator('#final-ap1')).toHaveValue('72');
  expect(problems).toEqual([]);
});

test('import joins the file with the progress of this device (since 2.23)', async ({ page }) => {
  const problems = watchProblems(page);
  await openQuizWith(page, ['net-0010']);
  await answerCurrent(page);
  await page.goto('./#/einstellungen');

  const other = { format: 'prueffit-export', version: 1, kind: 'fortschritt', data: {
    schemaVersion: 6,
    answers: {
      'net-0001': { attempts: 3, correct: 2, lastAt: '2026-11-20T10:00:00.000Z', lastCorrect: true },
      'net-0010': { attempts: 9, correct: 0, lastAt: '2020-01-01T10:00:00.000Z', lastCorrect: false },
    },
    cards: { 'fc-0001': { box: 3, nextDue: '2026-11-30' } },
    settings: { job: 'kits', jobConfirmed: true, theme: 'dark', dailyGoal: 77 },
  }, project: { checked: { 'a-echt': true }, points: {} } };
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'pc.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(other)) });
  await expect(page.locator('#confirm-text')).toContainText('Zusammenführen bringt 1 Fragen-Statistik und 1 Karteikarte neu');
  const actions = page.locator('#confirm-dialog .dialog-actions');
  expect(await actions.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true); // three buttons fit (iPhone SE)
  // Issue #29: no word break, main action first on narrow screens, all three in one row on wide ones.
  for (const name of ['Zusammenführen', 'Ersetzen', 'Abbrechen']) {
    const box = await page.locator('#confirm-dialog').getByRole('button', { name, exact: true }).boundingBox();
    expect(box.height).toBeLessThanOrEqual(48);
  }
  const boxes = await actions.locator('button:not([hidden])').evaluateAll((els) => els.map((el) => {
    const r = el.getBoundingClientRect();
    return { text: el.textContent, top: Math.round(r.top), width: Math.round(r.width) };
  }));
  const rowWidth = await actions.evaluate((el) => Math.round(el.getBoundingClientRect().width));
  if ((page.viewportSize()?.width ?? 1280) < 480) {
    expect(boxes.sort((a, b) => a.top - b.top).map((b) => b.text)).toEqual(['Zusammenführen', 'Ersetzen', 'Abbrechen']);
    for (const b of boxes) expect(Math.abs(b.width - rowWidth)).toBeLessThanOrEqual(1);
  } else {
    expect(new Set(boxes.map((b) => b.top)).size).toBe(1);
  }
  await page.getByRole('button', { name: 'Zusammenführen', exact: true }).click();
  await expect(page.locator('.toast', { hasText: 'zusammengeführt' })).toBeVisible();

  const stored = await page.evaluate(() => ({
    now: JSON.parse(localStorage.getItem('prueffit.v1')),
    backup: JSON.parse(localStorage.getItem('prueffit.backup.import')),
    project: JSON.parse(localStorage.getItem('prueffit.project')),
  }));
  expect(stored.now.answers['net-0001'].attempts).toBe(3); // new from the file
  expect(stored.now.answers['net-0010'].attempts).toBe(1); // newer on this device, kept
  expect(stored.now.cards['fc-0001']).toEqual({ box: 3, nextDue: '2026-11-30' });
  expect(stored.now.settings).toMatchObject({ job: 'fisi', jobConfirmed: true, theme: 'auto' }); // settings of this device stay
  expect(stored.now.settings.dailyGoal).not.toBe(77);
  expect(Object.keys(stored.backup.answers)).toEqual(['net-0010']);
  expect(stored.project.checked).toEqual({ 'a-echt': true });

  // The plain dialog is back to two buttons afterwards.
  await page.getByRole('button', { name: 'Fortschritt zurücksetzen' }).click();
  await expect(page.locator('#confirm-alt')).toBeHidden();
  await expect(page.locator('#confirm-ok')).toHaveClass(/danger/);
  await page.locator('#confirm-cancel').click();
  expect(problems).toEqual([]);
});
