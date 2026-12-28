import { test, expect } from 'playwright/test';
import { watchProblems, gotoApp, openQuizWith, answerCurrent } from './helpers.js';

// Transfer via link / QR code (since 2.15): no server involved, the data travels in the URL hash.

/** Builds a transfer link in the page (same functions as the settings button). */
async function makeLink(page, state) {
  return page.evaluate(async (s) => {
    const { encodeTransferCode, transferLink } = await import('./js/transferLink.js');
    const { buildProgressExport } = await import('./js/transfer.js');
    return transferLink(location.href, await encodeTransferCode(buildProgressExport(s, { appVersion: 'test' })));
  }, state);
}

const kitsState = {
  schemaVersion: 6,
  answers: { 'net-0001': { attempts: 2, correct: 1, lastAt: '2026-11-20T10:00:00Z', lastCorrect: true } },
  cards: { 'fc-0001': { box: 3, nextDue: '2026-11-30' } },
  settings: { job: 'kits', jobConfirmed: true, theme: 'auto', dailyGoal: 20 },
};

test('settings: link and QR code for small progress, clear message for large progress', async ({ page }) => {
  const problems = watchProblems(page);
  await gotoApp(page, './#/einstellungen');
  await page.getByText('Per Link oder QR-Code übertragen').click();
  await expect(page.locator('#transfer-privacy')).toContainText('an keinen Server');
  await page.getByRole('button', { name: 'Link und QR-Code erstellen' }).click();
  await expect(page.getByRole('img', { name: 'QR-Code mit dem Übertragungs-Link' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Link teilen' })).toBeVisible();

  // Many answers with random timestamps do not fit into a QR code.
  await page.evaluate(() => {
    const answers = {};
    for (let i = 0; i < 800; i += 1) {
      answers[`q-${i}-${Math.random().toString(36).slice(2, 8)}`] = { attempts: 1 + (i % 4), correct: i % 3, lastAt: new Date(Date.now() - i * 7919000).toISOString(), lastCorrect: i % 2 === 0 };
    }
    localStorage.setItem('prueffit.v1', JSON.stringify({ schemaVersion: 6, answers, settings: { job: 'fisi', jobConfirmed: true } }));
  });
  await page.reload();
  await expect(page.locator('html[data-ready="1"]')).toBeAttached();
  await page.getByText('Per Link oder QR-Code übertragen').click();
  await page.getByRole('button', { name: 'Link und QR-Code erstellen' }).click();
  await expect(page.locator('#transfer-too-large')).toContainText('Zu groß für einen QR-Code');
  await expect(page.getByRole('img', { name: 'QR-Code mit dem Übertragungs-Link' })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('new device: preview, import takes over the job, back to the start page', async ({ browser, page }) => {
  await gotoApp(page);
  const link = await makeLink(page, kitsState);
  const fresh = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const other = await fresh.newPage();
  const problems = watchProblems(other);
  await other.goto(link);
  await expect(other.getByRole('heading', { level: 1 })).toHaveText('Fortschritt übernehmen');
  await expect(other.locator('#transfer-summary').getByText('1 Fragen-Statistik', { exact: true })).toBeVisible();
  await expect(other.locator('#transfer-summary').getByText('1 Karteikarte', { exact: true })).toBeVisible();
  await expect(other.locator('#transfer-summary')).toContainText('Beruf: KITS');
  await other.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(other).toHaveURL(/#\/start$/);
  const stored = await other.evaluate(() => JSON.parse(localStorage.getItem('prueffit.v1')));
  expect(stored.answers['net-0001'].attempts).toBe(2);
  expect(stored.settings).toMatchObject({ job: 'kits', jobConfirmed: true });
  expect(problems).toEqual([]);
  await fresh.close();
});

test('device with a confirmed job keeps it and shows a notice; broken links are reported', async ({ page }) => {
  const problems = watchProblems(page);
  await gotoApp(page);
  const link = await makeLink(page, kitsState);
  await page.goto(link);
  await expect(page.locator('#transfer-job-notice')).toContainText('FISI');
  await page.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(page).toHaveURL(/#\/start$/);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('prueffit.v1')));
  expect(stored.settings.job).toBe('fisi');
  expect(stored.answers['net-0001'].attempts).toBe(2);
  expect(await page.evaluate(() => localStorage.getItem('prueffit.backup.import'))).not.toBeNull();

  await page.goto(link.slice(0, -12));
  await expect(page.locator('#transfer-error')).toBeVisible();
  await page.getByRole('button', { name: 'Zur Startseite' }).click();
  await expect(page).toHaveURL(/#\/start$/);
  expect(problems).toEqual([]);
});

test('device with progress: the link can be joined with it or replace it (since 2.23)', async ({ page }) => {
  const problems = watchProblems(page);
  await openQuizWith(page, ['net-0010']);
  await answerCurrent(page);
  const link = await makeLink(page, kitsState);
  await page.goto(link);
  await expect(page.locator('#transfer-merge-info')).toContainText('Zusammenführen bringt 1 Fragen-Statistik und 1 Karteikarte neu');
  await expect(page.getByRole('button', { name: 'Ersetzen' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Zusammenführen' }).click();
  await expect(page).toHaveURL(/#\/start$/);
  let stored = await page.evaluate(() => JSON.parse(localStorage.getItem('prueffit.v1')));
  expect(Object.keys(stored.answers).sort()).toEqual(['net-0001', 'net-0010']);
  expect(stored.cards['fc-0001'].box).toBe(3);
  expect(stored.settings.job).toBe('fisi');

  // Opening the same link again brings nothing new; replacing drops the own progress.
  await page.goto(link);
  await expect(page.locator('#transfer-merge-info')).toContainText('kommt nichts Neues dazu');
  await page.getByRole('button', { name: 'Ersetzen' }).click();
  await expect(page).toHaveURL(/#\/start$/);
  stored = await page.evaluate(() => JSON.parse(localStorage.getItem('prueffit.v1')));
  expect(Object.keys(stored.answers)).toEqual(['net-0001']);
  expect(problems).toEqual([]);
});

const fisiState = {
  schemaVersion: 6,
  answers: { 'net-0001': { attempts: 2, correct: 1, lastAt: '2026-11-20T10:00:00Z', lastCorrect: true } },
  cards: {},
  settings: { job: 'fisi', jobConfirmed: true, theme: 'auto', dailyGoal: 20 },
};

test('same job: the preview shows no stray "null", with and without progress here (issue #28)', async ({ page }) => {
  const problems = watchProblems(page);
  await gotoApp(page);
  const link = await makeLink(page, fisiState);
  await page.goto(link);
  await expect(page.locator('#transfer-summary')).toBeVisible();
  await expect(page.locator('#transfer-job-notice')).toHaveCount(0);
  expect(await page.locator('#transfer-box').textContent()).not.toContain('null');

  await openQuizWith(page, ['net-0010']);
  await answerCurrent(page);
  await page.goto(link);
  await expect(page.locator('#transfer-merge-info')).toBeVisible();
  expect(await page.locator('#transfer-box').textContent()).not.toContain('null');
  expect(problems).toEqual([]);
});

test('"Zusammenführen" is the main action and never breaks inside the word (issue #29)', async ({ page }) => {
  const problems = watchProblems(page);
  await openQuizWith(page, ['net-0010']);
  await answerCurrent(page);
  const link = await makeLink(page, kitsState);
  await page.goto(link);
  const merge = page.locator('#transfer-merge');
  await expect(merge).toBeVisible();
  for (const id of ['#transfer-merge', '#transfer-confirm']) {
    const box = await page.locator(id).boundingBox();
    expect(box.height).toBeLessThanOrEqual(48);
  }
  // Main action first; on narrow screens all three buttons stack in full width.
  const ids = await page.locator('#transfer-box .button-row > button').evaluateAll((els) => els.map((el) => el.id || el.textContent));
  expect(ids[0]).toBe('transfer-merge');
  if ((page.viewportSize()?.width ?? 1280) < 480) {
    const widths = await page.locator('#transfer-box .button-row > button').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().width)));
    const row = await page.locator('#transfer-box .button-row').evaluate((el) => Math.round(el.getBoundingClientRect().width));
    for (const w of widths) expect(Math.abs(w - row)).toBeLessThanOrEqual(1);
  }
  expect(problems).toEqual([]);
});

test('no success message if the progress on this device cannot be backed up', async ({ page }) => {
  await gotoApp(page);
  await page.evaluate((s) => localStorage.setItem('prueffit.v1', JSON.stringify({ ...s, settings: { ...s.settings, job: 'fisi' } })), kitsState);
  await page.reload();
  const link = await makeLink(page, { ...kitsState, answers: {} });
  await page.goto(link);
  await expect(page.locator('#transfer-summary')).toBeVisible();
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
  });
  await page.getByRole('button', { name: 'Zusammenführen' }).click();
  await expect(page.locator('.toast.error')).toContainText('konnte nicht gesichert werden');
  await expect(page.getByText('Fortschritt zusammengeführt.')).toHaveCount(0);
  await expect(page).toHaveURL(/uebertragen/);
});

test('says so if the project data of the backup could not be saved', async ({ page }) => {
  await gotoApp(page);
  await page.evaluate((s) => localStorage.setItem('prueffit.v1', JSON.stringify({ ...s, settings: { ...s.settings, job: 'fisi' } })), kitsState);
  await page.reload();
  await expect(page.locator('html[data-ready="1"]')).toBeAttached();
  const link = await page.evaluate(async (s) => {
    const { encodeTransferCode, transferLink } = await import('./js/transferLink.js');
    const { buildProgressExport } = await import('./js/transfer.js');
    return transferLink(location.href, await encodeTransferCode(buildProgressExport(s, { appVersion: 'test', project: { points: { ap1: '70' } } })));
  }, kitsState);
  await page.goto(link);
  await expect(page.locator('#transfer-summary')).toContainText('Notenrechner');
  await page.evaluate(() => {
    const { setItem } = Storage.prototype;
    Storage.prototype.setItem = function limited(k, v) {
      if (k === 'prueffit.project') throw new DOMException('full', 'QuotaExceededError');
      setItem.call(this, k, v);
    };
  });
  await page.getByRole('button', { name: 'Zusammenführen' }).click();
  await expect(page.locator('.toast.error')).toContainText('Projekt-Checklisten und Notenrechner konnten nicht gespeichert werden');
});
