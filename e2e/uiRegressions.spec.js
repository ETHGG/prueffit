import { test, expect } from 'playwright/test';
import { watchProblems, gotoApp, openQuizWith, answerCurrent, expectNoHorizontalOverflow } from './helpers.js';

// Regressions found in the review of the whole user interface (js/ui/). Every test failed before the fix.

/** Changes the stored progress of the test user (FISI) and reloads. */
async function seedProgress(page, patch) {
  await gotoApp(page);
  await page.evaluate((p) => {
    const state = JSON.parse(localStorage.getItem('prueffit.v1'));
    localStorage.setItem('prueffit.v1', JSON.stringify({ ...state, ...p, settings: { ...state.settings, onboarded: true, ...(p.settings ?? {}) } }));
  }, patch);
  await page.reload();
  await expect(page.locator('html[data-ready="1"]')).toBeAttached();
}

/** Today as the app counts it (Europe/Berlin). */
const today = (page) => page.evaluate(async () => (await import('./js/leitner.js')).todayInBerlin());

const h1 = (page) => page.getByRole('heading', { level: 1 });

async function startAp2(page) {
  await gotoApp(page, './#/pruefung');
  await page.locator('input[name="exam"][value="AP2"]').check({ force: true });
  await page.getByRole('button', { name: 'AP2 starten' }).click();
  await expect(h1(page)).toHaveText(/^Frage 1 von/);
}

test('exam: time runs out while "Abgeben?" is open – the next part is not handed in unseen', async ({ page }) => {
  await startAp2(page);
  await page.evaluate(() => {
    const exam = JSON.parse(localStorage.getItem('prueffit.exam'));
    exam.parts[0].startedAt = new Date(Date.now() - 90 * 60_000 + 6000).toISOString();
    localStorage.setItem('prueffit.exam', JSON.stringify(exam));
  });
  await page.reload();
  await page.getByRole('button', { name: /abgeben$/ }).last().click();
  await expect(page.locator('#confirm-dialog')).toBeVisible();
  await expect(h1(page)).toHaveText(/ abgegeben$/, { timeout: 15_000 });
  await expect(page.locator('#confirm-dialog')).toBeHidden();
  const parts = await page.evaluate(() => JSON.parse(localStorage.getItem('prueffit.exam')).parts);
  expect(parts[0].timeUp).toBe(true);
  expect(parts[1].submittedAt).toBeNull();
});

test('leaving a view closes its open confirm dialog and picture viewer', async ({ page }) => {
  await gotoApp(page, './#/statistik');
  await openQuizWith(page, ['net-0001', 'net-0002']);
  await answerCurrent(page);
  await page.getByRole('button', { name: 'Quiz abbrechen' }).click();
  await expect(page.locator('#confirm-dialog')).toBeVisible();
  await page.evaluate(() => { location.hash = '#/statistik'; });
  await expect(h1(page)).toHaveText('Statistik');
  await expect(page.locator('#confirm-dialog')).toBeHidden();
  await page.goto('./#/quiz');
  await expect(h1(page)).toHaveText('Frage 1 von 2'); // not aborted

  const note = await page.evaluate(async () => (await (await fetch('data/notes/netzwerke.json')).json()).find((n) => n.content.includes('![')).id);
  await page.goto('./#/lernzettel');
  await page.goto(`./#/lernzettel/${note}`);
  await page.locator('.note-figure a').first().click();
  await expect(page.locator('dialog.image-viewer')).toBeVisible();
  await page.goBack();
  await expect(h1(page)).toHaveText('Lernzettel');
  await expect(page.locator('dialog.image-viewer')).toHaveCount(0);
});

test('quiz: keys do not answer the question behind the open picture viewer', async ({ page }) => {
  await gotoApp(page);
  const id = await page.evaluate(async () => (await (await fetch('data/questions/netzwerke.json')).json())
    .find((q) => q.image && q.type === 'single' && (!q.jobs || q.jobs.includes('fisi'))).id);
  await openQuizWith(page, [id, 'net-0001']);
  await page.locator('.figure-zoom').click();
  await page.keyboard.press('1');
  await expect(page.locator('.option input:checked')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('1'); // still works without the viewer
  await expect(page.locator('.option input:checked')).toHaveCount(1);
});

test('quiz: a finished round does not block "Üben" links, the summary shows the own free text', async ({ page }) => {
  await gotoApp(page);
  const text = await page.evaluate(async () => (await (await fetch('data/questions/netzwerke.json')).json())
    .find((q) => q.type === 'text' && (!q.jobs || q.jobs.includes('fisi'))).id);
  await openQuizWith(page, [text]);
  await answerCurrent(page);
  await page.getByRole('button', { name: 'Zur Auswertung' }).click();
  await expect(h1(page)).toHaveText('Auswertung');
  await page.locator('details.review > summary').click();
  await expect(page.locator('details.review')).toContainText('Deine Antwort: Testantwort');

  await page.getByRole('link', { name: 'Zur Statistik' }).click();
  await page.locator('.suggestion .button').first().click();
  await expect(page.locator('.toast').first()).toContainText('ist ausgewählt');
  await expect(h1(page)).toHaveText('Quiz');
});

test('quiz: a collapsed situation stays collapsed when an order item is moved', async ({ page }) => {
  await openQuizWith(page, ['pm-0220']);
  const box = page.locator('.scenario-box');
  await box.locator('summary').click();
  await expect(box).not.toHaveAttribute('open');
  await page.locator('.order-item').first().getByRole('button', { name: /nach unten/ }).click();
  await expect(box).not.toHaveAttribute('open');
});

test('focus stays on the control or moves to the heading, never to <body>', async ({ page }) => {
  await startAp2(page);
  await expect(h1(page)).toBeFocused();
  await page.getByRole('button', { name: /abgeben$/ }).last().click();
  await page.locator('#confirm-ok').click();
  await expect(h1(page)).toHaveText(/ abgegeben$/);
  await expect(h1(page)).toBeFocused();
  await page.getByRole('button', { name: /starten$/ }).click();
  await expect(h1(page)).toHaveText(/^Frage 1 von/);
  await expect(h1(page)).toBeFocused();
  await page.evaluate(() => localStorage.removeItem('prueffit.exam'));

  await page.goto('./#/start');
  await page.goto('./#/pruefung');
  await page.locator('input[name="exam"]:checked').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('input[name="exam"][value="AP1"]')).toBeFocused();

  await page.goto('./#/einstellungen');
  await page.locator('input[name="settings-exam"][value="AP1"]').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('input[name="settings-exam"][value="AP2"]')).toBeFocused();

  await page.goto('./#/start');
  await page.locator('input[name="welcome-exam"][value="AP1"]').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('input[name="welcome-exam"][value="AP2"]')).toBeFocused();

  await page.goto('./#/karten');
  await page.getByRole('button', { name: /^Lernen starten/ }).click();
  await expect(h1(page)).toHaveText(/^Karte 1 von/);
  await expect(h1(page)).toBeFocused();

  await openQuizWith(page, ['net-0001', 'net-0002']);
  await answerCurrent(page);
  await page.locator('#next-button').click();
  await expect(h1(page)).toHaveText('Frage 2 von 2');
  await expect(h1(page)).toBeFocused();
});

test('grade calculator: no "null" in the result, an invalid value is never calculated with its prefix', async ({ page }) => {
  const problems = watchProblems(page);
  await gotoApp(page, './#/projekt');
  await page.locator('details[data-fold="final"] > summary').click();
  for (const id of ['ap1', 'project', 'ga1', 'ga2', 'wiso']) await page.fill(`#final-${id}`, '60');
  const result = page.locator('.final-result');
  await expect(result).toContainText('Bestanden – Gesamtergebnis 60 Punkte');
  await expect(result).not.toContainText('null');

  await page.fill('#final-project', '');
  await page.locator('#final-project').pressSequentially('150');
  await expect(page.locator('#final-project')).toHaveAttribute('aria-invalid', 'true');
  await expect(result).toContainText('Noch offen: Projekt');
  expect(problems).toEqual([]);
});

test('settings: progress with only flashcards can be reset', async ({ page }) => {
  await seedProgress(page, { cards: { 'fc-0001': { box: 2, nextDue: '2026-12-30' } } });
  await page.goto('./#/einstellungen');
  await page.getByRole('button', { name: 'Fortschritt zurücksetzen' }).click();
  await page.locator('#confirm-ok').click();
  await expect(page.getByText('Fortschritt wurde zurückgesetzt.')).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('prueffit.v1')).cards)).toEqual({});
  await expect(page.getByRole('button', { name: 'Fortschritt zurücksetzen' })).toBeDisabled();
});

test('day plan: the sum matches the listed steps, singular for one question', async ({ page }) => {
  await gotoApp(page);
  // Goal 20, 8 done: 10 new cards, 1 open task and one question are left.
  await seedProgress(page, { daily: { [await today(page)]: 8 } });
  const plan = page.locator('.day-plan');
  await expect(plan.locator('li').nth(2)).toContainText('1 Frage zu');
  await expect(plan).toContainText('Zusammen 12 Aufgaben, passend zu deinen Prüfungen. Heute schon erledigt: 8 von 20.');
});

test('day plan: finished cards and the written open task are not offered again', async ({ page }) => {
  await gotoApp(page);
  const day = await today(page);
  const ids = await page.evaluate(async () => (await (await fetch('./data/flashcards/netzwerke.json')).json()).slice(0, 10).map((c) => c.id));
  const tomorrow = new Date(Date.parse(day) + 864e5).toISOString().slice(0, 10);
  const cards = Object.fromEntries(ids.map((id) => [id, { box: 1, nextDue: tomorrow }]));
  await seedProgress(page, { daily: { [day]: 10 }, cards });
  const plan = page.locator('.day-plan li');
  await expect(plan.first()).toContainText('1 offene Aufgabe');
  await expect(plan.filter({ hasText: 'Karteikarte' })).toHaveCount(0);

  const openId = await page.evaluate(async () => (await (await fetch('./data/questions/netzwerke.json')).json()).find((q) => q.type === 'text' && !q.jobs).id);
  await seedProgress(page, {
    daily: { [day]: 11 }, cards, answers: { [openId]: { attempts: 1, correct: 0, lastAt: new Date().toISOString(), lastCorrect: false, retry: { step: 0, due: tomorrow } } },
  });
  await expect(plan.first()).toContainText('9 Fragen zu');
  await expect(plan.filter({ hasText: 'offene Aufgabe' })).toHaveCount(0);
});

test('statistics: singular for one attempt and one exam', async ({ page }) => {
  await gotoApp(page);
  await seedProgress(page, {
    answers: { 'net-0001': { attempts: 1, correct: 1, lastAt: '2026-12-01T10:00:00.000Z', lastCorrect: true } },
    exams: [{ date: '2026-12-01T10:00:00.000Z', exam: 'AP1', points: 71, max: 100, percent: 71, grade: 3 }],
  });
  await page.goto('./#/statistik');
  await expect(page.locator('.kpi-label')).toHaveText(['Trefferquote', 'Versuch', 'davon richtig', 'Prüfung']);
});

test('statistics: an exam result has the same percent in the chart as in the list of exams', async ({ page }) => {
  await gotoApp(page);
  await seedProgress(page, { exams: [{ date: '2026-12-01T10:00:00.000Z', exam: 'AP1', points: 57.5, max: 100, percent: 58, grade: 4 }] });
  await page.goto('./#/pruefung');
  await expect(page.locator('.stat-rate')).toHaveText('58 %');
  await page.goto('./#/statistik');
  const canvas = page.locator('canvas[aria-label^="Prüfungsergebnisse"]');
  await expect(canvas).toHaveAttribute('aria-label', /AP1 58 %, Note 4/);
  await expect.poll(() => canvas.evaluate((el) => window.Chart?.getChart(el)?.data.datasets[0].data)).toEqual([58]);
});

test('PDF list at the PC promises only the downloaded file offline (downloads bypass the service worker)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'the iPhone shows the share sheet hint');
  await gotoApp(page, './#/lernzettel');
  const hint = page.locator('.pdf-list + p');
  await expect(hint).toContainText('geladene Datei');
  await expect(hint).not.toContainText('offline verfügbar');
});

test('search results: the excerpt keeps its distance to the line below', async ({ page }) => {
  await gotoApp(page, './#/suche?q=raid');
  const gap = await page.locator('.search-list > li').first().evaluate((li) => li.getBoundingClientRect().bottom - li.lastElementChild.getBoundingClientRect().bottom);
  expect(gap).toBeGreaterThanOrEqual(9);
});

test('search results are at least 44 px high tap targets, long units leave room for the number', async ({ page }) => {
  await gotoApp(page, './#/suche?q=netz');
  await expect(page.locator('.search-title').first()).toBeVisible();
  await gotoApp(page, './#/suche?q=raid');
  await expect(page.locator('#search-status')).not.toHaveText(/(^|\D)1 (Fragen|Formeln|Abkürzungen)/);
  const heights = await page.locator('.search-title').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);

  await openQuizWith(page, ['prog-0261']);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '130%';
    document.body.style.fontSize = '1rem';
  });
  expect((await page.locator('#answer-input').boundingBox()).width).toBeGreaterThanOrEqual(120);
  await expectNoHorizontalOverflow(page);
});

test('double tap on "Antwort prüfen" does not trigger what appears under the finger', async ({ page }) => {
  await openQuizWith(page, ['net-0001', 'net-0002']);
  await page.locator('.option').first().click();
  const check = page.getByRole('button', { name: 'Antwort prüfen' });
  await check.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const box = await check.boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.click(x, y);
  await expect(page.locator('#next-button')).toBeVisible();
  // Put a link exactly where the finger still is, independent of the length of the explanation.
  await page.evaluate(([left, top]) => {
    const link = document.querySelector('.feedback a');
    Object.assign(link.style, { position: 'fixed', left: `${left - 40}px`, top: `${top - 20}px`, width: '80px', height: '40px' });
  }, [x, y]);
  await page.mouse.click(x, y);
  await expect(page).toHaveURL(/#\/quiz$/);
  await page.evaluate(() => document.querySelector('.feedback a').removeAttribute('style'));
  await page.locator('#next-button').click();
  await expect(page.locator('h1')).toHaveText('Frage 2 von 2');
});

test('oral practice keeps the focus when revealing and stopping', async ({ page }) => {
  await gotoApp(page, '#/projekt');
  await page.getByRole('button', { name: 'Zufällige Frage starten' }).click();
  await page.getByRole('button', { name: /Stichpunkte aufdecken/ }).click();
  await expect(page.locator('#fg-hint')).toBeFocused();
  await page.getByRole('button', { name: 'Üben beenden' }).click();
  await expect(page.getByRole('button', { name: 'Zufällige Frage starten' })).toBeFocused();
});

test('large text at 320 px does not squeeze columns to a few letters', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 667 });
  const large = () => page.addStyleTag({ content: 'html { font-size: 130% }' });
  const minWidth = (selector) => page.locator(selector).evaluateAll((els) => Math.min(...els.map((el) => el.getBoundingClientRect().width)));
  await openQuizWith(page, ['net-0001']);
  await large();
  await page.locator('.option').first().click();
  await page.getByRole('button', { name: 'Antwort prüfen' }).click();
  expect(await minWidth('.option .grow')).toBeGreaterThan(110);
  await page.evaluate(() => { window.location.hash = '#/lernzettel'; });
  await expect(page.locator('.pdf-label').first()).toBeAttached();
  await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
  expect(await minWidth('.pdf-list .pdf-label')).toBeGreaterThan(110);
  await page.evaluate(() => { window.location.hash = '#/lernzettel/abkuerzungen'; });
  await expect(page.locator('.gloss-expl').first()).toBeVisible();
  expect(await minWidth('.gloss-expl')).toBeGreaterThan(110);
});

test('exam overview announces a question as answered right after answering', async ({ page }) => {
  await gotoApp(page, './#/pruefung');
  await expect(page.locator('.exam-parts')).toHaveText(/90 Minuten · etwa \d+ Fragen/);
  await page.getByRole('button', { name: 'AP1 starten' }).click();
  while (!(await page.locator('.option').count())) await page.getByRole('button', { name: 'Weiter →' }).click();
  await page.locator('.option').first().click();
  await expect(page.locator('.exam-nav-btn[aria-current="step"]')).toHaveAttribute('aria-label', /, beantwortet$/);
});

test('a note search of spaces shows the list of notes, not search results', async ({ page }) => {
  await gotoApp(page, './#/lernzettel');
  const count = page.locator('#notes-count');
  const all = await count.textContent();
  await page.getByRole('searchbox').fill('  ');
  await expect(count).toHaveText(all);
});

test('code marks are rendered, not shown, in question, options, explanation and summary', async ({ page }) => {
  await openQuizWith(page, ['hw-0131']);
  await expect(page.locator('h2.question-text code')).toHaveText('sudo apt update');
  await page.locator('.option').first().click();
  await page.getByRole('button', { name: 'Antwort prüfen' }).click();
  await expect(page.locator('.feedback code').first()).toBeVisible();
  await expect(page.locator('main')).not.toContainText('`');
  await page.locator('#next-button').click();
  await expect(h1(page)).toHaveText('Auswertung');
  await expect(page.locator('main')).not.toContainText('`');
});

test('code marks are rendered on the printed solution sheet', async ({ page }) => {
  await page.route('**/data/questions/*.json', async (route) => {
    const response = await route.fetch();
    const list = await response.json();
    await route.fulfill({ response, json: list.map((q) => ({ ...q, explanation: 'Der Befehl `ls -l` zeigt es.' })) });
  });
  await page.goto('./print.html?sim=AP1&teil=ap1&beruf=fisi&seed=7&blatt=loesung');
  await expect(page.locator('.explanation code').first()).toHaveText('ls -l');
  await expect(page.locator('#print')).not.toContainText('`');
});

test('solutions keep their decimals', async ({ page }) => {
  await openQuizWith(page, ['sec-0087']);
  for (const cell of await page.locator('input[data-row]').all()) await cell.fill('5');
  await page.getByRole('button', { name: 'Antwort prüfen' }).click();
  await expect(page.locator('.fill-table')).toContainText('richtig: 0,997002');
});

test('an exam open in two tabs is counted once and stays in step', async ({ page, context }) => {
  await gotoApp(page, './#/pruefung');
  await page.getByRole('button', { name: 'AP1 starten' }).click();
  const other = await context.newPage();
  await gotoApp(other, './#/pruefung');
  await expect(h1(other)).toHaveText(/^Frage 1 von/);
  await page.getByRole('button', { name: /abgeben/i }).first().click();
  await page.locator('#confirm-ok').click();
  await expect(h1(page)).not.toHaveText(/^Frage/);
  await expect(h1(other)).toHaveText(await h1(page).textContent());
  const exams = () => page.evaluate(() => JSON.parse(localStorage.getItem('prueffit.v1')).exams.length);
  expect(await exams()).toBe(1);
  await page.getByRole('button', { name: 'Neue Prüfung' }).click();
  await expect(other.getByRole('button', { name: 'AP1 starten' })).toBeVisible();
  expect(await exams()).toBe(1);
});

test.describe('double tap on a touch screen', () => {
  test.use({ hasTouch: true });

  const middle = async (locator) => {
    await locator.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const box = await locator.boundingBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  };

  test('"Antwort prüfen" does not skip the feedback', async ({ page }) => {
    await openQuizWith(page, ['net-0001', 'net-0002']);
    await page.locator('.option').first().click();
    // The next button appears exactly under the finger, independent of the length of the explanation.
    await page.addStyleTag({ content: 'form button[type="submit"], #next-button { position: fixed; left: 40px; top: 300px; width: 240px; min-width: 0; max-width: 240px; height: 50px; z-index: 9; }' });
    const [x, y] = await middle(page.getByRole('button', { name: 'Antwort prüfen' }));
    await page.touchscreen.tap(x, y);
    await page.touchscreen.tap(x, y);
    await expect(page.locator('.feedback')).toBeVisible();
    await expect(h1(page)).toHaveText('Frage 1 von 2');
    // A later tap works as usual.
    await page.waitForTimeout(450);
    await page.touchscreen.tap(x, y);
    await expect(h1(page)).toHaveText('Frage 2 von 2');
  });

  test('"Umdrehen" does not rate the card unseen', async ({ page }) => {
    await gotoApp(page, './#/karten');
    await page.getByRole('button', { name: /^Lernen starten/ }).click();
    await page.addStyleTag({ content: '.flashcard ~ .button, .flashcard ~ div .button:last-child { position: fixed; left: 40px; top: 300px; width: 240px; min-width: 0; max-width: 240px; height: 50px; z-index: 9; }' });
    const [x, y] = await middle(page.getByRole('button', { name: 'Umdrehen' }));
    await page.touchscreen.tap(x, y);
    await page.touchscreen.tap(x, y);
    await expect(page.locator('#card-back')).toBeVisible();
    await expect(h1(page)).toHaveText(/^Karte 1 von/);
    expect(await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('prueffit.v1')).cards ?? {}).length)).toBe(0);
  });
});

test('project checklist open in two tabs: no tick of the other tab is lost', async ({ page, context }) => {
  await gotoApp(page, './#/projekt');
  const other = await context.newPage();
  await gotoApp(other, './#/projekt');
  const tick = (p, n) => p.locator('[data-item]').nth(n).evaluate((el) => el.click());
  await tick(page, 0);
  await expect(other.locator('[data-item]').nth(0)).toBeChecked();
  await tick(other, 1);
  await expect(page.locator('[data-item]').nth(1)).toBeChecked();
  expect(await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('prueffit.project')).checked).length)).toBe(2);
});

test('singular: "1 weiteres" topic in the week plan, "1 Frage" for a topic in the quiz setup', async ({ page }) => {
  await seedProgress(page, {});
  const day = await today(page);
  // The number of topics in the first week depends on the date; look for a plan with three.
  let text = '';
  for (let weeks = 6; weeks <= 30 && !/ und 1 /.test(text); weeks += 3) {
    const target = new Date(Date.parse(`${day}T12:00:00Z`) + weeks * 7 * 864e5).toISOString().slice(0, 10);
    await seedProgress(page, { settings: { job: 'fisi', jobConfirmed: true, examTarget: { exam: 'AP2', day: target } } });
    text = await page.locator('.week-plan .fold-meta').textContent();
  }
  expect(text).toMatch(/ und 1 weiteres$/);

  await gotoApp(page, './#/quiz?offen=1');
  const badges = await page.locator('.count-badge').allTextContents();
  expect(badges.filter((t) => /^1 /.test(t)).length).toBeGreaterThan(0);
  expect(badges.filter((t) => t === '1 Fragen')).toEqual([]);
});

test('tap areas: links in the topic list are at least 44 px high; job setup button sits at the bottom edge', async ({ page, browser }) => {
  await gotoApp(page, './#/statistik');
  await page.getByRole('button', { name: 'Alle öffnen' }).click();
  const heights = await page.locator('.stat-detail a').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
  expect(heights.length).toBeGreaterThan(10);
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);

  const url = page.url().split('#')[0];
  const fresh = await browser.newContext({ viewport: { width: 375, height: 667 }, storageState: { cookies: [], origins: [] } });
  const setup = await fresh.newPage();
  await setup.goto(url);
  await expect(setup.getByRole('button', { name: 'Beruf festlegen' })).toBeVisible();
  const bottom = await setup.locator('.sticky-actions').evaluate((el) => el.getBoundingClientRect().bottom);
  expect(Math.round(bottom)).toBe(667);
  await fresh.close();
});

test('large system font: the tiles on the home page do not cut off their labels', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await gotoApp(page);
  const columns = () => page.locator('.kpis-3').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
  expect(await columns()).toBe(3);
  await page.addStyleTag({ content: 'html { font-size: 200% }' });
  expect(await columns()).toBeLessThan(3);
  expect(await page.locator('.kpis-3 .kpi').evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth).length)).toBe(0);
});

test('exam review: the notes on each option stand below each other, not squeezed into columns', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await gotoApp(page, './#/pruefung');
  await page.getByRole('button', { name: 'AP1 starten' }).click();
  await page.getByRole('button', { name: 'AP1 abgeben' }).last().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Abgeben' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ergebnis AP1');
  const review = page.locator('details.review:has(.option-review)').first();
  await review.locator('summary').first().click();
  await review.locator('.option-review > summary').click();
  const entry = review.locator('.option-review-list > li').first();
  const [head, option] = await Promise.all(['.option-review-head', '.option-review-option'].map((s) => entry.locator(s).boundingBox()));
  expect(option.y).toBeGreaterThanOrEqual(head.y + head.height);
  expect(Math.round(option.x)).toBe(Math.round(head.x));
});

test('singular: result of a round with one question, one point in the grade calculator', async ({ page }) => {
  await openQuizWith(page, ['net-0001']);
  await answerCurrent(page);
  await page.getByRole('button', { name: 'Zur Auswertung' }).click();
  await expect(page.locator('.card.center')).toContainText(/von 1 Frage vollständig richtig/);

  await gotoApp(page, './#/projekt');
  await page.locator('summary', { hasText: 'Gesamtnote berechnen' }).click();
  for (const id of ['ap1', 'project', 'ga1', 'ga2', 'wiso']) await page.fill(`#final-${id}`, '1');
  await expect(page.locator('.final-verdict')).toContainText('Gesamtergebnis 1 Punkt, Note 6');
  await expect(page.locator('.final-result')).not.toContainText('1 Punkte');
});

test('link buttons: a label on two lines is centred like in other buttons', async ({ page }) => {
  await gotoApp(page);
  await expect(page.getByRole('link', { name: 'Prüfung simulieren' })).toHaveCSS('text-align', 'center');
});

test('320 px with a large system font: statistics and formulas do not scroll sideways', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const route of ['./#/statistik', './#/formeln']) {
    await gotoApp(page, route);
    await page.addStyleTag({ content: 'html { font-size: 200% }' });
    await page.locator('main details').evaluateAll((els) => els.forEach((el) => { el.open = true; }));
    const wide = await page.evaluate(() => [...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.table-scroll, canvas'))
      .map((e) => `${e.tagName}.${e.className} ${Math.round(e.getBoundingClientRect().right)} ${e.textContent.slice(0, 40)}`).slice(0, 15));
    expect(wide, route).toEqual([]);
  }
});

/** Words (3+ letters) in the elements that are split over two lines although no hyphen is shown. */
const brokenWords = (page, selector) => page.locator(selector).evaluateAll((els) => els.flatMap((el) => {
  const out = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (getComputedStyle(node.parentElement).hyphens === 'auto') continue; // broken with a hyphen
    for (const m of node.textContent.matchAll(/[\p{L}\d]{3,}/gu)) {
      const range = document.createRange();
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      if (new Set([...range.getClientRects()].filter((r) => r.width > 1).map((r) => Math.round(r.top))).size > 1) out.push(m[0]);
    }
  }
  return out;
}));

const largeFont = (page) => page.addStyleTag({ content: 'html { font-size: 200% }' });

test('375 px: buttons do not break inside a word and stacked buttons keep a gap', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  for (const route of ['./#/quiz', './#/pruefung']) {
    await gotoApp(page, route);
    await page.locator('main details').evaluateAll((els) => els.forEach((el) => { el.open = true; }));
    expect(await brokenWords(page, 'main .button'), route).toEqual([]);
  }
  await gotoApp(page, './#/projekt');
  await page.getByRole('button', { name: 'Zufällige Frage starten' }).click();
  const [done, other] = await Promise.all(['Fertig – Stichpunkte aufdecken', 'Andere Frage'].map((name) => page.getByRole('button', { name }).boundingBox()));
  expect(other.y - (done.y + done.height)).toBeGreaterThanOrEqual(8);
  await page.getByRole('button', { name: 'Fertig – Stichpunkte aufdecken' }).click();
  expect(await brokenWords(page, '.practice .button')).toEqual([]);
});

test('375 px with a large system font: texts are not squeezed into narrow columns', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await seedProgress(page, {
    answers: Object.fromEntries(['net-0001', 'net-0002', 'net-0003'].map((id) => [id, { attempts: 5, correct: 1, lastAt: '2026-11-17T10:00:00Z', lastCorrect: false }])),
    streak: { current: 365, lastDay: await gotoApp(page).then(() => today(page)) },
  });
  const minWidth = (selector) => page.locator(selector).evaluateAll((els) => Math.min(...els.map((el) => el.getBoundingClientRect().width)));
  for (const [route, selector, px] of [
    ['./#/start', '.readiness-head .stat-name', 150],
    ['./#/start', '.today-meta .streak', 150],
    ['./#/statistik', '.suggestion-text', 150],
    ['./#/karten', '.boxes .box', 70],
    ['./#/lernzettel/abkuerzungen', '.gloss-expl', 150],
    ['./#/lernzettel/abkuerzungen', '.pdf-link.inline .pdf-label', 100],
    ['./#/quiz', '.quiz-images .grow', 120],
    ['./#/suche', '.search-row input', 180],
  ]) {
    await gotoApp(page, route);
    await largeFont(page);
    expect(await minWidth(selector), `${route} ${selector}`).toBeGreaterThan(px);
  }
  await gotoApp(page, './#/start');
  await largeFont(page);
  expect(await brokenWords(page, 'main .button, .today-meta .streak')).toEqual([]);
});

test('large numbers have the same format in the quiz setup, the search and the settings', async ({ page }) => {
  await gotoApp(page, './#/quiz');
  await expect(page.locator('main')).toContainText(/\d\.\d{3} passende Fragen/);
  await gotoApp(page, './#/suche?q=a');
  await expect(page.locator('#search-status')).toContainText(/\d\.\d{3} Fragen$/);
  await expect(page.locator('.search-jump')).toContainText(/Fragen \(\d\.\d{3}\)/);
  await expect(page.locator('#search-questions')).toHaveText(/\d\.\d{3}$/);
  await gotoApp(page, './#/einstellungen');
  await expect(page.locator('main')).toContainText(/· \d\.\d{3} Fragen in/);
});

test('import of own questions: an unreadable file does not claim that an entry was skipped', async ({ page }) => {
  await gotoApp(page, './#/einstellungen');
  await page.locator('input[type="file"]').last().setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{ kaputt') });
  await expect(page.locator('.toast')).toContainText('kein gültiges JSON');
  await expect(page.locator('#custom-report')).not.toContainText('übersprungen');
});

test('table question: amounts have cents if only the row label names €', async ({ page }) => {
  await openQuizWith(page, ['hw-0229']);
  for (const cell of await page.locator('input[data-row]').all()) await cell.fill('1');
  await page.getByRole('button', { name: 'Antwort prüfen' }).click();
  await expect(page.locator('.mark')).toContainText(['6.132', '1.962,24', '2.452,8', '784,90', '1.177,34', '3,57']);
  await expect(page.locator('.feedback')).toContainText('(€/Jahr): 784,90');
  await expect(page.locator('.feedback')).toContainText('(kWh/Jahr): 2.452,8 ');
});

test('table question: the solution uses the singular for 1', async ({ page }) => {
  await gotoApp(page);
  const id = await page.evaluate(async () => {
    const { taskFromId } = await import('./js/generator.js');
    return Array.from({ length: 500 }, (_, i) => `gen-netzplan-${i + 1}`)
      .find((x) => { const q = taskFromId(x); return q?.type === 'table' && q.answer.unit === 'Tage' && q.answer.rows.some((r) => r.value === 1); });
  });
  await openQuizWith(page, [id]);
  for (const cell of await page.locator('input[data-row]').all()) await cell.fill('99');
  await page.getByRole('button', { name: 'Antwort prüfen' }).click();
  await expect(page.locator('.feedback')).toContainText(/: 1 Tag( ·|Erklärung)/);
});

test('320 px: long words in lists of notes and key points are hyphenated instead of cut before the last letters', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 667 });
  /** Number of letters of the word on its last line. */
  const lastLine = (word) => page.locator('main li').evaluateAll((els, w) => {
    for (const el of els) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const at = walker.currentNode.textContent.indexOf(w);
        if (at < 0) continue;
        const tops = [...w].map((_, i) => {
          const range = document.createRange();
          range.setStart(walker.currentNode, at + i);
          range.setEnd(walker.currentNode, at + i + 1);
          return [...range.getClientRects()].at(-1)?.top;
        });
        if (tops[0] === undefined) continue; // inside a closed fold
        return tops.filter((t) => t === tops.at(-1)).length;
      }
    }
    return 0;
  }, word);
  await gotoApp(page, './#/lernzettel/note-barrierefreiheit');
  expect(await lastLine('Barrierefreiheitsstärkungsgesetz')).toBeGreaterThanOrEqual(4);
  await gotoApp(page, './#/projekt');
  await page.locator('main details').evaluateAll((els) => els.forEach((el) => { el.open = true; }));
  expect(await lastLine('Auftragsverarbeitungsvertrag')).toBeGreaterThanOrEqual(4);
});
