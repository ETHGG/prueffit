import { test, expect } from 'playwright/test';
import { watchProblems, gotoApp, openQuizWith } from './helpers.js';

// Data loss and crashes at the edges: several tabs, full storage, broken links.

const heading = (page) => page.getByRole('heading', { level: 1 });
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('prueffit.v1')));

/** Fills localStorage to the last character. */
const fillStorage = (page) => page.evaluate(() => {
  for (let size = 1 << 20, i = 0; size >= 1;) {
    try { localStorage.setItem(`fill${i}`, 'x'.repeat(size)); i += 1; } catch { size = Math.floor(size / 2); }
  }
});

const seed = (page, patch) => page.evaluate((p) => {
  localStorage.setItem('prueffit.v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('prueffit.v1')), ...p }));
}, patch);

const ANSWERS = { answers: { 'net-0001': { attempts: 3, correct: 3, lastAt: '2026-12-01T00:00:00Z' } } };

test('a second tab does not overwrite the progress of the first one', async ({ page, context }) => {
  await gotoApp(page, './#/einstellungen');
  const other = await context.newPage();
  await gotoApp(other, './#/karten');
  await other.getByRole('button', { name: /^Lernen starten/ }).click();
  await other.getByRole('button', { name: 'Umdrehen' }).click();
  await other.getByRole('button', { name: 'Gewusst', exact: true }).click();
  expect(Object.keys((await stored(other)).cards)).toHaveLength(1);

  await page.locator('#settings-goal-select').selectOption('50');
  const state = await stored(page);
  expect(state.settings.dailyGoal).toBe(50);
  expect(Object.keys(state.cards)).toHaveLength(1);
});

test('full storage: the saved progress is still shown, a failed save is reported', async ({ page }) => {
  await gotoApp(page);
  await seed(page, ANSWERS);
  await fillStorage(page);
  await page.goto('./#/einstellungen');
  await page.reload();
  await expect(heading(page)).toHaveText('Einstellungen');
  await expect(page.getByText('Gespeicherte Fragen-Statistiken: 1')).toBeVisible();
  await page.locator('#settings-goal-select').selectOption('100');
  await expect(page.locator('.toast.error')).toContainText('konnte nicht gespeichert werden');
});

test('full storage: neither import nor reset destroys progress without the promised backup', async ({ page }) => {
  await gotoApp(page);
  await seed(page, ANSWERS);
  await fillStorage(page);
  await page.goto('./#/einstellungen');
  await page.reload();
  await page.getByRole('button', { name: 'Fortschritt zurücksetzen' }).click();
  await page.locator('#confirm-ok').click();
  await expect(page.locator('.toast.error')).toContainText('konnte nicht gesichert werden');
  await expect(page.getByText('Fortschritt wurde zurückgesetzt.')).toHaveCount(0);
  expect((await stored(page)).answers).toEqual(ANSWERS.answers);

  await page.locator('input[type="file"][aria-label="Fortschritt importieren"]').setInputFiles({
    name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ schemaVersion: 6, answers: {} })),
  });
  await page.locator('#confirm-alt').click();
  await expect(page.getByText('es wurde nichts geändert')).toBeVisible();
  expect((await stored(page)).answers).toEqual(ANSWERS.answers);
});

test('import that cannot be saved says so', async ({ page }) => {
  await gotoApp(page, './#/einstellungen');
  // Only the progress itself does not fit any more (the small backup still does).
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function setItem(k, v) {
      if (k === 'prueffit.v1') throw new DOMException('full', 'QuotaExceededError');
      set.call(this, k, v);
    };
  });
  await page.locator('input[type="file"][aria-label="Fortschritt importieren"]').setInputFiles({
    name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ schemaVersion: 6, ...ANSWERS })),
  });
  await page.locator('#confirm-ok').click();
  await expect(page.locator('.toast.error')).toContainText('konnte nicht gespeichert werden');
});

test('without storage a reset keeps the settings (the job is chosen only once)', async ({ page }) => {
  await page.addInitScript((answers) => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } });
    window.testAnswers = answers;
  }, ANSWERS);
  await page.goto('./');
  await page.getByText('FISI', { exact: true }).click();
  await page.getByRole('button', { name: 'Beruf festlegen' }).click();
  await page.locator('#confirm-ok').click();
  await expect(page).toHaveTitle('Start – PrüfFit');
  await page.goto('./#/einstellungen');
  await page.locator('input[type="file"][aria-label="Fortschritt importieren"]').setInputFiles({
    name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ schemaVersion: 6, ...ANSWERS })),
  });
  await page.locator('#confirm-ok').click();
  await page.getByRole('button', { name: 'Fortschritt zurücksetzen' }).click();
  await page.locator('#confirm-ok').click();
  await expect(page.getByText('Gespeicherte Fragen-Statistiken: 0')).toBeVisible();
  await expect(page.locator('#settings-job')).toContainText('FISI');
});

test('broken hash addresses open the start page', async ({ page }) => {
  const problems = watchProblems(page);
  for (const hash of ['constructor', '__proto__', 'lernzettel/%', '%E0%A4%A']) {
    await page.goto('about:blank');
    await gotoApp(page, `./#/${hash}`);
    await expect(page, hash).toHaveTitle('Start – PrüfFit');
    await expect(heading(page), hash).toBeVisible();
  }
  expect(problems).toEqual([]);
});

test('the skip link moves the focus to the content and stays on the page', async ({ page }) => {
  await gotoApp(page, './#/statistik');
  await page.locator('.skip-link').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#view')).toBeFocused();
  await expect(heading(page)).toHaveText('Statistik');
  expect(page.url()).toMatch(/#\/statistik$/);
});

test('an ordering task open in two tabs shows the order of the other tab', async ({ page, context }) => {
  await gotoApp(page);
  await page.evaluate(async () => {
    const { loadCatalog } = await import('./js/questions.js');
    const { createExam } = await import('./js/exam.js');
    const q = (await loadCatalog((url) => fetch(url))).questions.find((x) => x.type === 'order' && x.exam.includes('AP1'));
    localStorage.setItem('prueffit.exam', JSON.stringify(createExam({ exam: 'AP1', job: 'fisi', pool: [q] })));
  });
  await gotoApp(page, './#/pruefung');
  const other = await context.newPage();
  await gotoApp(other, './#/pruefung');
  const items = (p) => p.locator('.order-item .grow').allTextContents();
  const before = await items(page);
  expect(await items(other)).toEqual(before);
  await other.locator('[data-dir="down"]').first().click();
  const moved = await items(other);
  expect(moved).not.toEqual(before);
  await expect.poll(() => items(page)).toEqual(moved);
});

test('merging a transfer keeps what another tab saved while the preview was open', async ({ page, context }) => {
  await gotoApp(page);
  await seed(page, ANSWERS);
  await page.reload();
  const hash = await page.evaluate(async () => {
    const { encodeTransferCode, transferLink } = await import('./js/transferLink.js');
    const { buildProgressExport } = await import('./js/transfer.js');
    const state = { schemaVersion: 6, answers: { 'net-0002': { attempts: 1, correct: 1, lastAt: '2026-12-01T00:00:00Z' } }, cards: {}, settings: { job: 'fisi', jobConfirmed: true } };
    return new URL(transferLink(location.href, await encodeTransferCode(buildProgressExport(state, { appVersion: 'test' })))).hash;
  });
  const preview = await context.newPage();
  await gotoApp(preview, `./${hash}`);
  await expect(preview.locator('#transfer-merge')).toBeVisible();

  await gotoApp(page, './#/karten');
  await page.getByRole('button', { name: /^Lernen starten/ }).click();
  await page.getByRole('button', { name: 'Umdrehen' }).click();
  await page.getByRole('button', { name: 'Gewusst', exact: true }).click();
  await preview.locator('#transfer-merge').click();
  await expect(heading(preview)).not.toHaveText('Fortschritt übernehmen');
  const state = await stored(preview);
  expect(Object.keys(state.answers).sort()).toEqual(['net-0001', 'net-0002']);
  expect(Object.keys(state.cards)).toHaveLength(1);
});

test('merging a file keeps what another tab saved while the dialog was open', async ({ page, context }) => {
  await gotoApp(page, './#/einstellungen');
  await seed(page, ANSWERS);
  await page.reload();
  const file = await page.evaluate(async () => {
    const { buildProgressExport } = await import('./js/transfer.js');
    return JSON.stringify(buildProgressExport({ schemaVersion: 6, answers: { 'net-0002': { attempts: 1, correct: 1, lastAt: '2026-12-01T00:00:00Z' } }, cards: {}, settings: { job: 'fisi', jobConfirmed: true } }, { appVersion: 'test' }));
  });
  await page.locator('input[type="file"][aria-label="Fortschritt importieren"]').setInputFiles({ name: 'f.json', mimeType: 'application/json', buffer: Buffer.from(file) });
  await expect(page.locator('#confirm-ok')).toBeVisible();

  const other = await context.newPage();
  await gotoApp(other, './#/karten');
  await other.getByRole('button', { name: /^Lernen starten/ }).click();
  await other.getByRole('button', { name: 'Umdrehen' }).click();
  await other.getByRole('button', { name: 'Gewusst', exact: true }).click();
  await page.locator('#confirm-ok').click();
  await expect(page.getByText('Gespeicherte Fragen-Statistiken: 2')).toBeVisible();
  expect(Object.keys((await stored(page)).cards)).toHaveLength(1);
});

test.describe('a question file fails to load', () => {
  test.use({ serviceWorkers: 'block' });

  test('the running exam and quiz are back after the next start', async ({ page }) => {
    await gotoApp(page, './#/pruefung');
    await page.getByRole('button', { name: 'AP1 starten' }).click();
    await gotoApp(page, './#/quiz');
    await page.getByRole('button', { name: /^Quiz starten/ }).click();
    await expect(heading(page)).toHaveText(/^Frage 1 von/);

    await page.route('**/questions/*.json', (r) => r.abort());
    await page.reload();
    await expect(page.locator('html[data-ready="1"]')).toBeAttached();
    await page.goto('./#/pruefung');
    await expect(heading(page)).toHaveText('Prüfungssimulation');

    await page.unroute('**/questions/*.json');
    await page.reload();
    await expect(heading(page)).toHaveText(/^Frage 1 von/);
    await page.goto('./#/quiz');
    await expect(heading(page)).toHaveText(/^Frage 1 von/);
  });
});

test.describe('a single question file fails to load', () => {
  test.use({ serviceWorkers: 'block' });

  test('opening the quiz does not delete the running round', async ({ page }) => {
    await openQuizWith(page, ['net-0001', 'net-0002']);
    await page.route('**/questions/netzwerke.json', (r) => r.abort());
    await page.reload();
    await expect(heading(page)).toHaveText('Quiz');
    await page.unroute('**/questions/netzwerke.json');
    await page.reload();
    await expect(heading(page)).toHaveText(/^Frage 1 von 2/);

    // Ending the round still removes it for good.
    await page.getByRole('button', { name: 'Quiz abbrechen' }).click();
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('prueffit.quizSession'))).toBeNull();
  });

  test('the print view says so instead of printing a different simulation', async ({ page }) => {
    await page.route('**/questions/hardware.json', (r) => r.abort());
    await page.goto('./print.html?sim=AP2&teil=ga1&beruf=fisi&seed=123456&blatt=aufgaben');
    await expect(page.locator('body[data-ready="error"]')).toContainText('Nicht alle Inhalte konnten geladen werden');
  });
});

test('the app left open overnight shows the numbers of the new day', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-28T21:00:00+01:00'));
  await gotoApp(page);
  await seed(page, { daily: { '2026-12-28': 7 }, settings: { job: 'fisi', jobConfirmed: true, onboarded: true, examTarget: { exam: 'AP1', day: '2027-02-24' } } });
  await page.reload();
  await expect(page.locator('.goal-count')).toHaveText('7 / 20');
  await expect(page.locator('.countdown-days')).toHaveText('58');
  await page.clock.setFixedTime(new Date('2026-12-29T08:00:00+01:00'));
  await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await expect(page.locator('.goal-count')).toHaveText('0 / 20');
  await expect(page.locator('.countdown-days')).toHaveText('57');
});

test.describe('iPhone share sheet', () => {
  test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1' });

  test('closing it without saving does not count as a backup', async ({ page }) => {
    await page.addInitScript(() => {
      navigator.canShare = () => true;
      navigator.share = async () => {
        if (window.closeSheet) throw new DOMException('closed', 'AbortError');
      };
    });
    await gotoApp(page, './#/einstellungen');
    await page.evaluate(() => { window.closeSheet = true; });
    await page.getByRole('button', { name: 'Fortschritt exportieren' }).click();
    await page.waitForTimeout(200);
    await expect(page.locator('#last-backup')).toHaveText('Noch keine Sicherung.');
    await page.evaluate(() => { window.closeSheet = false; });
    await page.getByRole('button', { name: 'Fortschritt exportieren' }).click();
    await expect(page.locator('#last-backup')).toContainText('Letzte Sicherung');

    // Reminder on the start page: stays until the file is really saved.
    const answers = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`net-${String(i + 1).padStart(4, '0')}`, { attempts: 1, correct: 1, lastAt: '2026-12-01T00:00:00Z' }]));
    await seed(page, { answers, settings: { job: 'fisi', jobConfirmed: true, onboarded: true } });
    await page.goto('./#/start');
    await page.reload();
    await page.evaluate(() => { window.closeSheet = true; });
    await page.getByRole('button', { name: 'Jetzt sichern' }).click();
    await page.waitForTimeout(200);
    await expect(page.locator('.backup-card')).toBeVisible();
    await expect(page.getByText('Fortschritt gesichert.')).toHaveCount(0);
    await page.evaluate(() => { window.closeSheet = false; });
    await page.getByRole('button', { name: 'Jetzt sichern' }).click();
    await expect(page.locator('.backup-card')).toHaveCount(0);
  });

  test('"Sicherung teilen": closing the second sheet after a failed first one does not count either', async ({ page }) => {
    await page.addInitScript(() => {
      window.outcomes = ['NotAllowedError', 'AbortError'];
      navigator.canShare = () => true;
      navigator.share = async () => {
        const name = window.outcomes.shift();
        if (name) throw new DOMException('share', name);
      };
    });
    await gotoApp(page, './#/einstellungen');
    await page.getByRole('button', { name: 'Sicherung teilen' }).click();
    await expect.poll(() => page.evaluate(() => window.outcomes.length)).toBe(0);
    await page.waitForTimeout(200);
    await expect(page.locator('#last-backup')).toHaveText('Noch keine Sicherung.');
    await expect(page.locator('.toast')).toHaveCount(0);
    await page.getByRole('button', { name: 'Sicherung teilen' }).click();
    await expect(page.locator('#last-backup')).toContainText('Letzte Sicherung');
  });
});

// Questions moved to another exam in an update (2.23.5: pm-0113 is AP2 only and no longer part of FISI).
test('a running exam and quiz survive an update that takes a question out of the job', async ({ page }) => {
  await gotoApp(page, './#/pruefung');
  await page.getByRole('button', { name: 'AP1 starten' }).click();
  await page.evaluate(() => {
    const exam = JSON.parse(localStorage.getItem('prueffit.exam'));
    const [part] = exam.parts;
    const old = part.ids[0];
    part.ids[0] = 'pm-0113';
    for (const t of part.tasks) t.ids = t.ids.map((id) => (id === old ? 'pm-0113' : id));
    localStorage.setItem('prueffit.exam', JSON.stringify(exam));
  });
  await page.reload();
  await expect(heading(page)).toHaveText(/^Frage 1 von/);
  await page.getByRole('button', { name: 'AP1 abgeben' }).first().click();
  await page.locator('#confirm-ok').click();
  await expect(page.locator('.result-list > li').first()).toContainText('WIP-Limit');

  await openQuizWith(page, ['pm-0113', 'net-0001']);
  await expect(page.locator('.question-text')).toContainText('WIP-Limit');
});

test('a program file that cannot be loaded: message with „Neu laden“ instead of loading forever', async ({ page }) => {
  await page.route('**/js/glossary.js', (route) => route.abort());
  await page.goto('./#/start');
  await expect(page.locator('#load-failed')).toContainText('konnte nicht vollständig geladen werden');
  await expect(page.getByText('PrüfFit wird geladen')).toBeHidden();
  await page.unroute('**/js/glossary.js');
  await page.getByRole('button', { name: 'Neu laden' }).click();
  await expect(page.locator('html[data-ready="1"]')).toBeAttached();
  await expect(page.locator('#load-failed')).toHaveCount(0);
});
