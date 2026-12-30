import { test, expect } from 'playwright/test';
import { readFileSync } from 'node:fs';
import { watchProblems as watchAll, gotoApp, useJob, openQuizWith, expectNoHorizontalOverflow } from './helpers.js';

// Frame of the Werkstatt (since 2.24): routes, saving, undo, help, explanation, backup. The lab itself is a tiny
// stand-in here (a number has to reach a target), so these tests do not depend on the tasks of the real labs.
test.use({ serviceWorkers: 'block' });

/** Console problems without the notice that this file blocks the service worker (else the stand-ins would not be used). */
function watchProblems(page) {
  const problems = watchAll(page);
  return { list: () => problems.filter((p) => !p.includes('Service Worker registration blocked by Playwright')) };
}

/** The start page shows the full set of cards only after the welcome questions. */
async function skipWelcome(page) {
  await gotoApp(page);
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('prueffit.v1'));
    state.settings.onboarded = true;
    localStorage.setItem('prueffit.v1', JSON.stringify(state));
  });
  await page.reload();
  await expect(page.locator('html[data-ready="1"]')).toBeAttached();
}

const STUB_LAB = `
export const lab = {
  create: (task, seed) => ({ state: { n: 0 }, vars: { ziel: 2 + (seed % 3), seed }, solution: Array.from({ length: 2 + (seed % 3) }, () => ({ type: 'plus' })) }),
  apply: (state, a) => (a.type === 'plus' ? { n: state.n + 1 } : a.type === 'set' && a.n !== state.n ? { n: a.n } : a.type === 'break' && state.n !== -9 ? { n: -9 } : state),
  status: (state, task, vars) => (state.n === vars.ziel ? [{ id: 'ok', kind: 'ok', text: 'Alles läuft.' }]
    : [{ id: state.n === -9 ? 'broken' : 'start', kind: 'bad', text: state.n === -9 ? 'Es raucht.' : state.n > 4 ? 'Zu viel: ' + state.n : 'Es fehlt etwas.', why: state.n === -9 ? 'Weil du es kaputt gemacht hast.' : 'Weil die Zahl zu klein ist.' }]),
  goals: (state, task, vars) => (task.mode === 'frei' ? [] : [{ id: 'g', text: 'Zahl ' + vars.ziel + ' erreicht', ok: state.n === vars.ziel }]),
};`;
const STUB_VIEW = `
export function mount(el, api) {
  const out = document.createElement('p'); out.id = 'stub-n';
  const b = (id, type, more) => { const x = document.createElement('button'); x.type = 'button'; x.className = 'button'; x.id = id; x.textContent = type; x.onclick = () => api.act({ type, ...more }); return x; };
  el.append(out, b('stub-plus', 'plus'), b('stub-break', 'break'), b('stub-two', 'set', { n: 2, merge: 'n' }), b('stub-zero', 'set', { n: 0, merge: 'n' }));
  const update = () => { out.textContent = String(api.state.n); };
  update();
  return { update };
}`;
const text = (t) => ({ problem: `${t} Problem`, why: `${t} Grund`, exam: `${t} Prüfung` });
const order = (id, mode, level) => ({
  id, mode, level, topic: 'netzwerke.subnetting', title: `Titel ${id}`, brief: 'Erreiche **{ziel}** (Variante {seed}).',
  hints: ['Denk an {ziel}.', 'Drücke plus.', 'Drücke plus, bis {ziel} dasteht.'], debrief: text(id),
});
const CONTENT = {
  lab: 'netzwerk',
  simplifications: ['Alles ist vereinfacht.'],
  tasks: [order('stub-b1', 'bauen', 1), order('stub-r1', 'reparieren', 2),
    { ...order('stub-fidv', 'bauen', 2), topic: 'vernetzung.diagnose' },
    { id: 'stub-f1', mode: 'frei', topic: 'netzwerke.subnetting', title: 'Titel frei', brief: 'Probier alles aus.' }],
};

test.beforeEach(async ({ page }) => {
  await page.route('**/js/labs/netzwerk.js', (r) => r.fulfill({ contentType: 'text/javascript', body: STUB_LAB }));
  await page.route('**/js/ui/labs/netzwerkView.js', (r) => r.fulfill({ contentType: 'text/javascript', body: STUB_VIEW }));
  await page.route('**/css/lab-netzwerk.css', (r) => r.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('**/data/labs/netzwerk.json', (r) => r.fulfill({ json: CONTENT }));
});

const TASK = './#/werkstatt/netzwerk/stub-b1?seed=3'; // seed 3 → target 2
const stored = (page, key = 'prueffit.labs') => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);
const title = (page) => page.getByRole('heading', { level: 1 });

test('start page → Werkstatt → lab → task → solved, counts for the day but not as an answer', async ({ page }) => {
  const problems = watchProblems(page);
  await skipWelcome(page);
  await page.locator('.labs-home').getByRole('link', { name: 'Werkstatt öffnen' }).click();
  await expect(title(page)).toHaveText('Werkstatt');
  await expect(page.locator('.tabbar [aria-current="page"], [data-route="start"][aria-current="page"]').first()).toBeAttached();
  await expectNoHorizontalOverflow(page);
  await page.locator('a.button[href="#/werkstatt/netzwerk"]').click();
  await expect(title(page)).toHaveText('Netzwerk-Labor');
  await expect(page.locator('[data-task="stub-fidv"]')).toHaveCount(0); // topic of another job
  await page.goto(TASK);
  await expect(page.locator('.lab-brief')).toHaveText('Erreiche 2 (Variante 3).');
  await page.locator('#stub-plus').click();
  await page.reload(); // in the middle of the task
  await expect(page.locator('#stub-n')).toHaveText('1');
  await page.locator('#stub-plus').click();
  await expect(page.locator('#lab-debrief-title')).toHaveText(/^Gelöst/);
  await expect(page.locator('#lab-debrief')).toContainText('stub-b1 Grund');
  await expect(page.locator('#lab-debrief a[href^="#/lernzettel/"]')).toBeVisible();
  await expect(page.locator('#lab-debrief a[href="#/quiz?thema=netzwerke.subnetting"]')).toBeVisible();
  await expectNoHorizontalOverflow(page);

  const progress = await stored(page, 'prueffit.v1');
  expect(progress.answers ?? {}).toEqual({});
  expect(Object.values(progress.daily)).toEqual([1]);
  expect(progress.streak.current).toBe(1);
  await page.locator('#stub-plus').click(); // playing on after the solution counts nothing more
  expect(Object.values((await stored(page, 'prueffit.v1')).daily)).toEqual([1]);
  await page.locator('#lab-restart').click(); // the same values again: a new try, but not counted twice
  await expect(page.locator('#lab-debrief')).toBeEmpty();
  await page.locator('#stub-plus').click();
  await page.locator('#stub-plus').click();
  await expect(page.locator('#lab-debrief-title')).toBeVisible();
  expect(Object.values((await stored(page, 'prueffit.v1')).daily)).toEqual([1]);
  expect((await stored(page)).solved['stub-b1']).toMatchObject({ count: 1, help: 0 });

  await page.goto('./#/werkstatt/netzwerk');
  await expect(page.locator('[data-task="stub-b1"]')).toContainText('gelöst');
  await expect(page.locator('.lab-count')).toHaveText('1 von 2 Aufträgen gelöst');
  await expect(page.locator('#lab-next')).toContainText('Titel stub-r1');
  expect(problems.list()).toEqual([]);
});

test('repair: the cause stays hidden until it is solved, own damage is explained at once; undo and restart', async ({ page }) => {
  const problems = watchProblems(page);
  await gotoApp(page, './#/werkstatt/netzwerk/stub-r1?seed=3');
  const status = page.locator('#lab-status');
  await expect(status).toContainText('Es fehlt etwas.');
  await expect(status).not.toContainText('Warum?');
  await page.locator('#stub-break').click();
  await expect(status).toContainText('Es raucht.');
  await expect(status).toContainText('Weil du es kaputt gemacht hast.');
  await page.locator('#lab-undo').click();
  await expect(page.locator('#stub-n')).toHaveText('0');
  await expect(page.locator('#lab-undo')).toBeDisabled();
  await page.locator('#stub-plus').click();
  await page.locator('#stub-break').click();
  await page.locator('#lab-restart').click();
  await expect(page.locator('#stub-n')).toHaveText('0');
  await page.locator('.toast').getByRole('button', { name: 'Rückgängig' }).click();
  await expect(page.locator('#stub-n')).toHaveText('-9');
  expect(problems.list()).toEqual([]);
});

test('help in three steps, best level is stored, the demonstration does not count as solved', async ({ page }) => {
  await gotoApp(page, TASK);
  for (let i = 0; i < 3; i += 1) await page.locator('#lab-hint-next').click();
  await expect(page.locator('.lab-hint')).toHaveCount(3);
  await expect(page.locator('#lab-hint-next')).toHaveCount(0);
  await expect(page.locator('.lab-hint ~ p')).toContainText('„Neu starten“');
  await page.reload();
  await expect(page.locator('.lab-hint')).toHaveCount(3); // help is not free after a reload
  await page.locator('#lab-demo').click();
  await expect(page.locator('#lab-debrief-title')).toHaveText('So sieht die Lösung aus');
  await expect(page.locator('#stub-n')).toBeInViewport(); // the solution itself is shown first
  await page.locator('.toast').getByRole('button', { name: 'Auflösung' }).click();
  await expect(page.locator('#lab-debrief-title')).toBeFocused();
  expect((await stored(page)).solved).toEqual({});
  expect(Object.keys((await stored(page, 'prueffit.v1'))?.daily ?? {})).toEqual([]);
  await page.locator('#lab-restart').click(); // same values, now by hand: counts, with the help that was used
  await expect(page.locator('#lab-debrief')).toBeEmpty();
  await page.locator('#stub-plus').click();
  await page.locator('#stub-plus').click();
  await expect(page.locator('#lab-debrief-title')).toHaveText('Gelöst, mit Lösung!');
  expect((await stored(page)).solved['stub-b1']).toMatchObject({ count: 1, help: 3 });
  await page.locator('#lab-again').click();
  await expect(page.locator('#stub-n')).toHaveText('0');
  await expect(page.locator('.lab-hint')).toHaveCount(0);
});

test('free mode has no goals; opening without doing anything leaves nothing behind', async ({ page }) => {
  await gotoApp(page, './#/werkstatt/netzwerk/stub-f1');
  await expect(page.locator('#lab-goals')).toHaveCount(0);
  await expect(page.locator('#lab-help')).toBeEmpty();
  await page.goto('./#/werkstatt/netzwerk');
  await expect(title(page)).toHaveText('Netzwerk-Labor');
  expect((await stored(page)).runs).toEqual({});
});

test('unknown lab, unknown task and a file that does not load give a clear message', async ({ page }) => {
  await gotoApp(page, './#/werkstatt/quatsch');
  await expect(title(page)).toHaveText('Labor nicht gefunden');
  await page.goto('./#/werkstatt/netzwerk/__proto__');
  await expect(title(page)).toHaveText('Auftrag nicht gefunden');
  await page.route('**/data/labs/speicher.json', (r) => r.abort());
  await page.goto('./#/werkstatt/speicher');
  await expect(page.locator('#lab-error')).toBeVisible();
});

test('broken data in prueffit.labs never stops the app', async ({ page }) => {
  await skipWelcome(page);
  for (const bad of ['{kaputt', 'null', '[]', '{"solved":5,"runs":{"stub-b1":{"lab":"netzwerk","seed":3,"log":[null,{"type":7},{"type":"__proto__"},{"type":"plus"}],"at":"2026-12-01T10:00:00Z"}}}']) {
    await page.goto('./#/start');
    await expect(page.locator('.labs-home')).toBeVisible();
    await page.evaluate((v) => localStorage.setItem('prueffit.labs', v), bad);
    await page.reload();
    await expect(page.locator('.labs-home')).toBeVisible();
    await page.goto('./#/werkstatt/netzwerk/stub-b1');
    await expect(page.locator('#stub-n')).toHaveText(bad.startsWith('{"') ? '1' : '0');
  }
});

test('links from study notes and after a wrong answer; every job sees the Werkstatt', async ({ page }) => {
  await gotoApp(page, './#/lernzettel?thema=netzwerke.subnetting');
  await expect(page.locator('.lab-link a')).toHaveAttribute('href', '#/werkstatt/netzwerk?thema=netzwerke.subnetting');
  await openQuizWith(page, ['net-0001']);
  const wrong = await page.evaluate(async () => {
    const list = await (await fetch('./data/questions/netzwerke.json')).json();
    const q = list.find((x) => x.id === 'net-0001');
    return q.options[q.options.findIndex((_, i) => i !== q.answer)];
  });
  await page.locator('.option', { hasText: wrong }).first().click();
  await page.getByRole('button', { name: 'Antwort prüfen' }).click();
  await expect(page.locator('.lab-link a')).toBeVisible();
  for (const job of ['fiae', 'fidpa', 'fidv', 'itse', 'kits', 'kdm']) {
    await useJob(page, job);
    await page.goto('./#/werkstatt');
    await expect(page.locator('a.button[href="#/werkstatt/netzwerk"]')).toBeVisible();
    // Only jobs with the topic RAID are promised RAID tasks.
    await expect(page.locator('.lab-card', { hasText: 'Speicher- und Backup-Labor' }).locator('> p').first()).toHaveText(['itse', 'kits'].includes(job) ? /^RAID/ : /^Sicherungen/);
  }
  await page.goto('./#/werkstatt/netzwerk/stub-fidv');
  await expect(title(page)).toHaveText('Auftrag nicht gefunden');
});

test('backup: exported, merged and replaced by file and link; old backups leave the Werkstatt alone; reset', async ({ page }) => {
  const problems = watchProblems(page);
  await gotoApp(page, TASK);
  await page.locator('#stub-plus').click();
  await page.goto('./#/einstellungen');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Fortschritt exportieren' }).click()]);
  const file = JSON.parse(readFileSync(await download.path(), 'utf8'));
  expect(file.labs.runs['stub-b1'].log).toEqual([{ type: 'plus' }]);

  const importFile = async (content, button) => {
    await page.locator('input[type="file"]').first().setInputFiles({ name: 's.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(content)) });
    await page.locator('#confirm-dialog').getByRole('button', { name: button, exact: true }).click();
    await expect(page.locator('.toast').first()).toBeVisible();
  };
  const old = structuredClone(file);
  delete old.labs;
  await page.locator('input[type="file"]').first().setInputFiles({ name: 's.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(old)) });
  await expect(page.locator('#confirm-dialog')).toContainText('die Werkstatt bleibt');
  await page.locator('#confirm-dialog').getByRole('button', { name: 'Abbrechen' }).click();
  await importFile(old, 'Zusammenführen');
  expect((await stored(page)).runs['stub-b1'].log).toHaveLength(1);

  file.labs.solved['stub-r1'] = { count: 2, help: 1, last: '2026-12-01T10:00:00.000Z' };
  file.labs.runs = {};
  await importFile(file, 'Zusammenführen');
  await expect.poll(async () => (await stored(page)).solved['stub-r1']?.count).toBe(2);
  let labs = await stored(page);
  expect(Object.keys(labs.runs)).toEqual(['stub-b1']);

  const link = await page.evaluate(async (f) => {
    const { encodeTransferCode, transferLink } = await import('./js/transferLink.js');
    return transferLink(location.href, await encodeTransferCode(f));
  }, file);
  await page.goto(link);
  await expect(page.locator('#transfer-summary')).toContainText('Werkstatt: 1 gelöster Auftrag');
  await page.getByRole('button', { name: 'Ersetzen' }).click();
  await expect(page).toHaveURL(/#\/start$/);
  labs = await stored(page);
  expect(Object.keys(labs.runs)).toEqual([]);
  expect(Object.keys(labs.solved)).toEqual(['stub-r1']);
  expect(await stored(page, 'prueffit.backup.labs')).not.toBeNull();

  await page.goto('./#/einstellungen');
  await page.getByRole('button', { name: /zurücksetzen/i }).first().click();
  await page.locator('#confirm-dialog').getByRole('button', { name: /zurücksetzen|löschen/i }).first().click();
  await expect.poll(() => stored(page)).toBeNull();
  expect(problems.list()).toEqual([]);
});

test('the undo of a restart goes away with the next step', async ({ page }) => {
  await gotoApp(page, TASK);
  await page.locator('#stub-plus').click();
  await page.locator('#lab-restart').click();
  await expect(page.locator('.toast button')).toHaveText('Rückgängig');
  await page.locator('#stub-plus').click();
  await expect(page.locator('.toast')).toHaveCount(0);
});

test('undo after the solution was shown: the hint to the explanation goes away with it', async ({ page }) => {
  await gotoApp(page, TASK);
  for (let i = 0; i < 3; i += 1) await page.locator('#lab-hint-next').click();
  // Double tap: „Neu starten“ may be below the finger now.
  await page.locator('#lab-demo').evaluate((b) => { b.click(); document.querySelector('#lab-restart').click(); });
  await expect(page.locator('#lab-debrief-title')).toBeVisible();
  await expect(page.locator('.toast')).toHaveText(/So sieht die Lösung aus/);
  while (await page.locator('#lab-undo').isEnabled()) await page.locator('#lab-undo').click();
  await expect(page.locator('#lab-debrief')).toBeEmpty();
  expect(await page.locator('.toast').count()).toBe(0); // now, not after its time is over
});

test('everything is reset in another tab: the open task starts again and writes nothing old back', async ({ page }) => {
  await gotoApp(page, TASK);
  await page.locator('#stub-plus').click();
  await page.evaluate(() => {
    localStorage.removeItem('prueffit.labs');
    dispatchEvent(new StorageEvent('storage', { key: 'prueffit.labs', newValue: null }));
  });
  await expect(page.locator('#stub-n')).toHaveText('0');
  await page.locator('#stub-plus').click();
  expect((await stored(page)).runs['stub-b1'].log).toHaveLength(1);
});

test('the same values solved on another device and merged in another tab count once', async ({ page }) => {
  await gotoApp(page, TASK);
  await page.locator('#stub-plus').click();
  await page.evaluate(() => { // what the other tab stores when it merges the backup of the other device
    const { seed } = JSON.parse(localStorage.getItem('prueffit.labs')).runs['stub-b1'];
    const labs = JSON.stringify({ v: 1, solved: { 'stub-b1': { count: 1, help: 0, last: new Date().toISOString(), seeds: { [seed]: Date.now() } } }, runs: {} });
    localStorage.setItem('prueffit.labs', labs);
    dispatchEvent(new StorageEvent('storage', { key: 'prueffit.labs', newValue: labs }));
  });
  await page.locator('#stub-plus').click();
  await expect(page.locator('#lab-debrief-title')).toBeVisible();
  expect((await stored(page)).solved['stub-b1'].count).toBe(1);
  expect((await stored(page, 'prueffit.v1'))?.daily ?? {}).toEqual({});
});

for (const [back, how] of [['lab-restart', 'restart'], ['lab-undo', 'one step back'], ['stub-zero', 'set back by hand']]) {
  test(`solved, then replaced by a backup in another tab: solving it again counts (${how})`, async ({ page }) => {
    await gotoApp(page, TASK);
    await page.locator('#stub-plus').click();
    await page.locator('#stub-plus').click();
    await expect(page.locator('#lab-debrief-title')).toBeVisible();
    await page.evaluate(() => {
      const labs = JSON.stringify({ v: 1, solved: {}, runs: {} });
      localStorage.setItem('prueffit.labs', labs);
      localStorage.removeItem('prueffit.v1');
      dispatchEvent(new StorageEvent('storage', { key: 'prueffit.labs', newValue: labs }));
    });
    // By keyboard: the notice „Auftrag gelöst!“ is just sliding in over the lower part of the page.
    await page.locator(`#${back}`).press('Enter');
    await expect(page.locator('#lab-debrief-title')).toHaveCount(0);
    if (back !== 'lab-undo') await page.locator('#stub-plus').click();
    await page.locator('#stub-plus').click();
    await expect(page.locator('#lab-debrief-title')).toBeVisible();
    expect((await stored(page)).solved['stub-b1'].count).toBe(1);
  });
}

test('solved, replaced in another tab, one step on and back: solved again with its result', async ({ page }) => {
  await gotoApp(page, TASK);
  await page.locator('#stub-plus').click();
  await page.locator('#stub-plus').click();
  await page.evaluate(() => {
    const labs = JSON.stringify({ v: 1, solved: {}, runs: {} });
    localStorage.setItem('prueffit.labs', labs);
    dispatchEvent(new StorageEvent('storage', { key: 'prueffit.labs', newValue: labs }));
  });
  await page.locator('#stub-plus').click();
  await page.locator('#lab-undo').click();
  await expect(page.locator('#stub-n')).toHaveText('2');
  await expect(page.locator('#lab-debrief-title')).toBeVisible();
  expect((await stored(page)).solved['stub-b1'].count).toBe(1);
  await page.reload();
  await expect(page.locator('#stub-n')).toHaveText('2');
  await expect(page.locator('#lab-debrief-title')).toBeVisible();
});

test('solved without room, started again and taken back in the toast: counts once there is room', async ({ page }) => {
  await page.addInitScript(() => {
    const { setItem } = Storage.prototype;
    Storage.prototype.setItem = function limited(k, v) {
      if (k === window.fullKey) throw new DOMException('full', 'QuotaExceededError');
      setItem.call(this, k, v);
    };
  });
  await gotoApp(page, TASK);
  await page.locator('#stub-plus').click();
  await page.evaluate(() => { window.fullKey = 'prueffit.v1'; });
  await page.locator('#stub-plus').click();
  await expect(page.locator('.toast', { hasText: 'zählt dieser Auftrag nicht' })).toBeVisible();
  await page.evaluate(() => { window.fullKey = null; });
  await page.locator('#lab-restart').click();
  await page.locator('.toast').getByRole('button', { name: 'Rückgängig' }).click();
  await expect(page.locator('#lab-debrief-title')).toBeVisible();
  expect((await stored(page)).solved['stub-b1'].count).toBe(1);
  expect(Object.values((await stored(page, 'prueffit.v1')).daily)).toEqual([1]);
});

test('help opened between „Neu starten“ and „Rückgängig“ does not change the result that comes back', async ({ page }) => {
  await gotoApp(page, TASK);
  await page.locator('#stub-plus').click();
  await page.locator('#stub-plus').click();
  await expect(page.locator('#lab-debrief-title')).toHaveText('Gelöst, ohne Hilfe!');
  await page.locator('#lab-restart').click();
  await page.locator('#lab-hint-next').click();
  await page.locator('.toast').getByRole('button', { name: 'Rückgängig' }).click();
  await expect(page.locator('#lab-debrief-title')).toHaveText('Gelöst, ohne Hilfe!');
});

for (const full of ['prueffit.labs', 'prueffit.v1']) {
  test(`no room for ${full} at the solution: result and daily count are stored together or not at all`, async ({ page }) => {
    await page.addInitScript(() => {
      const { setItem } = Storage.prototype;
      Storage.prototype.setItem = function limited(k, v) {
        if (k === window.fullKey) throw new DOMException('full', 'QuotaExceededError');
        setItem.call(this, k, v);
      };
    });
    await gotoApp(page, TASK);
    const counted = async () => [(await stored(page)).solved['stub-b1']?.count ?? 0, Object.values((await stored(page, 'prueffit.v1'))?.daily ?? {})[0] ?? 0];
    await page.locator('#stub-plus').click();
    await page.evaluate((k) => { window.fullKey = k; }, full);
    await page.locator('#stub-plus').click();
    await expect(page.locator('#lab-debrief-title')).toBeVisible();
    await expect(page.locator('.toast', { hasText: 'zählt dieser Auftrag nicht' })).toBeVisible();
    expect(await counted()).toEqual([0, 0]);
    // Leaving (to make room, say) keeps the steps that were stored before.
    await page.evaluate(() => { window.location.hash = '#/start'; });
    await expect(page.locator('#lab-debrief-title')).toHaveCount(0);
    await page.evaluate((hash) => { window.location.hash = hash; }, TASK.slice(TASK.indexOf('#')));
    await expect(page.locator('#stub-n')).toHaveText('1');
    await page.locator('#stub-plus').click();
    await expect(page.locator('#lab-debrief-title')).toBeVisible();
    expect(await counted()).toEqual([0, 0]);
    await page.evaluate(() => { window.fullKey = null; });
    if (full === 'prueffit.v1') { // back on the solution it counts now, also after playing on and a reload
      await page.locator('#stub-break').click();
      await page.reload();
      await page.locator('#lab-undo').click();
      await expect(page.locator('#lab-debrief-title')).toBeVisible();
      expect(await counted()).toEqual([1, 1]);
    } else {
      await page.locator('#lab-restart').click();
      await page.locator('#stub-plus').click();
    }
    await page.locator('#stub-plus').click();
    await expect(page.locator('#lab-debrief-title')).toBeVisible();
    expect(await counted()).toEqual([1, 1]);
    await page.reload();
    await expect(page.locator('#lab-debrief-title')).toBeVisible();
    expect(await counted()).toEqual([1, 1]);
  });
}

test('help opened after solving does not change the result; setting the value back by hand starts over', async ({ page }) => {
  await gotoApp(page, TASK);
  await page.locator('#stub-plus').click();
  await page.locator('#stub-plus').click();
  for (let i = 0; i < 3; i += 1) await page.locator('#lab-hint-next').click();
  await expect(page.locator('.lab-hint')).toHaveCount(3);
  await page.reload();
  await expect(page.locator('#lab-debrief-title')).toHaveText('Gelöst, ohne Hilfe!');
  await page.locator('.lab-links a').first().click();
  await expect(page).toHaveURL(/#\/(lernzettel|quiz)/);
  await page.goBack();
  await expect(page.locator('#lab-debrief-title')).toHaveText('Gelöst, ohne Hilfe!');
  await page.locator('#lab-restart').click();

  await page.locator('#stub-two').click();
  await expect(page.locator('#lab-debrief-title')).toBeVisible();
  await page.locator('#stub-zero').click();
  await expect(page.locator('#lab-debrief-title')).toHaveCount(0);
  await expect(page.locator('#lab-restart')).toBeDisabled();
});

test('no room at the solution, then played on by hand: solving it again counts once', async ({ page }) => {
  await page.addInitScript(() => {
    const { setItem } = Storage.prototype;
    Storage.prototype.setItem = function limited(k, v) {
      if (window.full) throw new DOMException('full', 'QuotaExceededError');
      setItem.call(this, k, v);
    };
  });
  await gotoApp(page, TASK);
  await page.locator('#stub-plus').click();
  await page.evaluate(() => { window.full = true; });
  await page.locator('#stub-two').click();
  await expect(page.locator('#lab-debrief-title')).toBeVisible();
  await page.evaluate(() => { window.full = false; });
  await page.locator('#stub-break').click();
  await expect(page.locator('#lab-debrief-title')).toHaveCount(0);
  for (let i = 0; i < 2; i += 1) { // the second time it is entered already
    await page.locator('#stub-two').click();
    await expect(page.locator('#lab-debrief-title')).toBeVisible();
    expect((await stored(page)).solved['stub-b1'].count).toBe(1);
    expect(Object.values((await stored(page, 'prueffit.v1')).daily)).toEqual([1]);
    await page.locator('#stub-break').click();
    await expect(page.locator('#lab-debrief-title')).toBeVisible();
  }
});

test('storage gets full at the last step: the solved run is never kept as an unsolved one', async ({ page }) => {
  await gotoApp(page, TASK);
  await page.locator('#stub-plus').click();
  await page.evaluate(() => {
    let left = 1;
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function setItem(k, v) { if (left-- > 0) set.call(this, k, v); else throw new DOMException('full', 'QuotaExceededError'); };
  });
  await page.locator('#stub-plus').click();
  await expect(page.locator('#lab-debrief-title')).toHaveText(/^Gelöst/);
  expect((await stored(page)).solved['stub-b1'].count).toBe(1);
  await page.reload();
  await expect(page.locator('#stub-n')).toHaveText('2');
  await expect(page.locator('#lab-debrief-title')).toHaveText(/^Gelöst/);
});

test('full storage, solved by an undo: only the solving step is missing afterwards, not all of them', async ({ page }) => {
  await gotoApp(page, TASK);
  await page.locator('#stub-plus').click();
  await page.evaluate(() => {
    const labs = JSON.parse(localStorage.getItem('prueffit.labs'));
    labs.runs['stub-b1'].log = [{ type: 'plus' }, { type: 'plus' }, { type: 'plus' }];
    localStorage.setItem('prueffit.labs', JSON.stringify(labs));
  });
  await page.reload();
  await expect(page.locator('#stub-n')).toHaveText('3');
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function setItem(k, v) { if (v.length > (this.getItem(k) ?? '').length) throw new DOMException('full', 'QuotaExceededError'); set.call(this, k, v); };
  });
  await page.locator('#lab-undo').click();
  await expect(page.locator('#lab-debrief-title')).toBeVisible();
  await expect(page.locator('.toast', { hasText: 'zählt dieser Auftrag nicht' })).toBeVisible();
  await page.reload();
  await expect(page.locator('#stub-n')).toHaveText('1');
  await expect(page.locator('#lab-debrief-title')).toHaveCount(0);
  await page.locator('#stub-plus').click();
  await expect(page.locator('#lab-debrief-title')).toHaveText(/^Gelöst/);
  expect((await stored(page)).solved['stub-b1'].count).toBe(1);
});

test('a link with other values never replaces a task in progress', async ({ page }) => {
  await gotoApp(page, TASK);
  await page.locator('#stub-plus').click();
  await page.goto('./#/werkstatt/netzwerk/stub-b1?seed=4');
  await expect(page.locator('.toast')).toContainText('schon angefangen');
  await expect(page.locator('.lab-brief')).toContainText('Variante 3');
  await expect(page.locator('#stub-n')).toHaveText('1');
});

test('start page offers to go on only with tasks of the own job', async ({ page }) => {
  await skipWelcome(page);
  await page.goto(TASK);
  await page.locator('#stub-plus').click();
  await page.goto('./#/start');
  await expect(page.locator('.labs-home a[href="#/werkstatt/netzwerk/stub-b1"]')).toBeVisible();
  await page.evaluate(() => {
    const labs = JSON.parse(localStorage.getItem('prueffit.labs'));
    labs.runs['stub-fidv'] = { ...labs.runs['stub-b1'], topic: 'vernetzung.diagnose', at: new Date(Date.now() + 1000).toISOString() };
    localStorage.setItem('prueffit.labs', JSON.stringify(labs));
  });
  await page.reload();
  await expect(page.locator('.labs-home a[href="#/werkstatt/netzwerk/stub-b1"]')).toBeVisible();
});

test('blocked storage: solved tasks stay until the app is closed, are exported and can be reset', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } }));
  await gotoApp(page);
  await page.locator('input[value="kits"]').check();
  await page.getByRole('button', { name: 'Beruf festlegen' }).click();
  await page.locator('#confirm-dialog').getByRole('button', { name: 'Festlegen' }).click();
  await expect(page.locator('.tabbar')).toBeVisible();
  await page.goto(TASK);
  await page.locator('#stub-plus').click();
  await page.locator('#stub-plus').click();
  await expect(page.locator('#lab-debrief-title')).toHaveText(/^Gelöst/);
  await page.goto('./#/werkstatt/netzwerk');
  await expect(page.locator('[data-task="stub-b1"]')).toContainText('gelöst');
  await page.goto(TASK); // the same variant once more: it counts only once, as with storage
  await page.locator('#stub-plus').click();
  await page.locator('#stub-plus').click();
  await expect(page.locator('#lab-debrief-title')).toHaveText(/^Gelöst/);
  await page.goto('./#/einstellungen');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Fortschritt exportieren' }).click()]);
  const { labs, data } = JSON.parse(readFileSync(await download.path(), 'utf8'));
  expect(labs.solved['stub-b1'].count).toBe(1);
  expect(Object.values(data.daily)).toEqual([1]);
  await page.getByRole('button', { name: /zurücksetzen/i }).first().click();
  await page.locator('#confirm-dialog').getByRole('button', { name: /zurücksetzen|löschen/i }).first().click();
  await expect(page.locator('.toast', { hasText: 'zurückgesetzt' })).toBeVisible();
  await page.goto('./#/werkstatt/netzwerk');
  await expect(page.locator('.lab-count')).toHaveText('0 von 2 Aufträgen gelöst');
});

test('a number outside the limits is explained in words, not by colour alone', async ({ page }) => {
  await gotoApp(page, './#/werkstatt/systemhaus/sys-b1?seed=5');
  await page.locator('#sys-row-gewinn').click();
  const field = page.locator('#sys-gewinn');
  await field.fill('abc');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveAccessibleDescription(/Erlaubt: Zahlen von 0 bis 50\. Es gilt weiter 0\./);
  await field.press('Tab');
  await expect(field).toHaveValue('0');
  await expect(page.locator('#sys-gewinn-note')).toBeVisible(); // still readable after leaving the field
  await field.fill('7');
  await expect(page.locator('#sys-gewinn-note')).toBeHidden();
  await expect(page.locator('#sys-row-gewinn')).toContainText('7');
});

test('the same message with another text is announced again', async ({ page }) => {
  await gotoApp(page, TASK);
  for (const n of [5, 6]) {
    while (await page.locator('#stub-n').textContent() !== String(n)) await page.locator('#stub-plus').click();
    await expect(page.locator('p[aria-live="polite"].visually-hidden')).toHaveText(`Zu viel: ${n}`);
  }
});

test('free building marked as solved in the storage still opens', async ({ page }) => {
  const problems = watchProblems(page);
  await page.addInitScript(() => localStorage.setItem('prueffit.labs', JSON.stringify({ runs: Object.fromEntries([['systemhaus', 'sys-f1'], ['netzwerk', 'stub-f1'], ['speicher', 'sp-frei-raid'], ['projekt', 'pr-f1']]
    .map(([lab, id]) => [id, { lab, seed: 5, log: [], help: 0, done: true, demo: true, at: '2026-12-30T00:00:00Z' }])) })));
  for (const route of ['systemhaus/sys-f1', 'netzwerk/stub-f1', 'speicher/sp-frei-raid', 'projekt/pr-f1']) {
    await gotoApp(page, `./#/werkstatt/${route}`);
    await expect(page.locator('#lab-bench')).toBeVisible();
    await expect(page.locator('#lab-restart')).toBeVisible();
  }
  expect(problems.list()).toEqual([]);
});

test('a lab opened again while its style is still loading waits for it and tells of a failure', async ({ page }) => {
  let hold;
  const held = new Promise((r) => { hold = r; });
  await page.route('**/css/lab-projekt.css', async (r) => { await held; await r.abort(); });
  await gotoApp(page, './#/werkstatt/projekt/pr-b1');
  await expect(page.locator('link[href="./css/lab-projekt.css"]')).toBeAttached();
  await page.evaluate(() => { location.hash = '#/werkstatt'; });
  await expect(title(page)).toHaveText('Werkstatt');
  await page.evaluate(() => { location.hash = '#/werkstatt/projekt/pr-b1'; });
  await page.waitForTimeout(400);
  await expect(page.locator('#lab-bench')).toHaveCount(0);
  hold();
  await expect(page.locator('#lab-error')).toBeVisible();
});

test.describe('double tap', () => {
  test.use({ hasTouch: true });
  /** Taps twice at the same place, whatever lies there by then. */
  const tapTwice = async (page, target, pause = 120) => {
    await target.evaluate((x) => x.scrollIntoView({ block: 'center' })); // not behind the bar at the bottom
    const { x, y, width, height } = await target.boundingBox();
    const at = [x + width / 2, y + height / 2];
    await page.touchscreen.tap(...at);
    await page.waitForTimeout(pause);
    await page.touchscreen.tap(...at);
  };
  const logOf = async (page, id) => (await stored(page, 'prueffit.labs'))?.runs[id]?.log ?? [];

  test('the second tap does not press what has moved under the finger', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoApp(page, './#/werkstatt/systemhaus/sys-r1?seed=5');
    const rows = page.locator('[id^="sys-row-"]');
    await expect(rows.first()).toBeVisible();
    for (let i = 0; i < await rows.count(); i += 1) {
      await tapTwice(page, rows.nth(i));
      await page.waitForTimeout(450);
    }
    expect(await logOf(page, 'sys-r1')).toEqual([]); // no slider was moved

    await gotoApp(page, './#/werkstatt/projekt/pr-r1?seed=5');
    const chips = page.locator('.projekt-pred');
    await expect(page.locator('.projekt-box').first()).toBeVisible();
    for (const box of await page.locator('.projekt-box').all()) {
      await box.evaluate((x) => x.click());
      if (await chips.count() > 1) break;
    }
    await page.waitForTimeout(450);
    const before = await chips.count();
    await tapTwice(page, chips.first());
    expect(await chips.count()).toBe(before - 1);
    expect(await logOf(page, 'pr-r1')).toHaveLength(1);
  });

  test('a deliberate second tap on the same spot hits nothing that the page has moved there', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    const tapAt = async (target, height) => {
      await target.evaluate((x, y) => window.scrollBy({ top: x.getBoundingClientRect().top - y, behavior: 'instant' }), height);
      const { x, y, width, height: h } = await target.boundingBox();
      for (let i = 0; i < 2; i += 1) {
        await page.touchscreen.tap(x + width / 2, y + h / 2);
        await page.waitForTimeout(900);
      }
    };
    // Opening a group near the lower edge scrolls to its members.
    await gotoApp(page, './#/werkstatt/rechte/re-r1?seed=5');
    const groups = page.locator('#lab-bench [data-key^="group-"]');
    await expect(groups.first()).toBeVisible();
    for (let i = 0; i < await groups.count(); i += 1) {
      await tapAt(groups.nth(i), 430);
      expect(await logOf(page, 're-r1')).toEqual([]);
      if (await groups.nth(i).getAttribute('aria-expanded') === 'true') await groups.nth(i).click();
    }
    // What was open above closes: the tapped line stays, the second tap closes it again.
    for (const [task, prefix] of [['rechte/re-b5', 'group-'], ['firewall/fw-doppelt', 'rule-']]) {
      await gotoApp(page, `./#/werkstatt/${task}?seed=5`);
      const lines = page.locator(`#lab-bench [data-key^="${prefix}"]`);
      await lines.nth(0).click();
      await tapAt(lines.nth(1), 250);
      await expect(lines.nth(1)).toHaveAttribute('aria-expanded', 'false');
      expect(await logOf(page, task.split('/')[1])).toEqual([]);
    }
    // „Neu starten“ stays where it is although the lab above it changes its height.
    await gotoApp(page, './#/werkstatt/rechte/re-f1?seed=5');
    await groups.last().click();
    for (let i = 0; i < 4; i += 1) await page.locator('#lab-bench [data-key^="member-"]').nth(i).click();
    const restart = page.locator('#lab-restart');
    await restart.evaluate((x) => window.scrollBy({ top: x.getBoundingClientRect().top - 330, behavior: 'instant' }));
    const before = (await restart.boundingBox()).y;
    await restart.tap();
    expect(Math.abs((await restart.boundingBox()).y - before)).toBeLessThan(3);
    await expect(page.locator('.toast')).toContainText('Zurück auf Anfang');
  });

  test('on the way in and out: the second tap opens no task and changes no choice', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // The tap lands on whatever is there when the next page has been drawn: put a link right under the finger.
    const tapLinkTwice = async (link, next, tag = 'a') => {
      await link.scrollIntoViewIfNeeded();
      const { x, y, width, height } = await link.boundingBox();
      const at = [x + width / 2, y + height / 2];
      await page.evaluate(([left, top, name]) => {
        window.addEventListener('hashchange', () => {
          const a = document.createElement(name);
          a.textContent = 'Nachgerückt';
          a.addEventListener('click', () => { window.location.hash = '#/statistik'; });
          a.style.cssText = `position:fixed;z-index:99;left:${left - 60}px;top:${top - 25}px;width:120px;height:50px`;
          document.body.append(a);
          setTimeout(() => a.remove(), 700);
        }, { once: true });
      }, [...at, tag]);
      await page.touchscreen.tap(...at);
      await expect(page.getByText('Nachgerückt')).toBeVisible();
      await page.touchscreen.tap(...at);
      await page.waitForTimeout(100);
      await page.touchscreen.tap(...at); // nor a third one
      await expect(page.getByText('Nachgerückt')).toBeHidden();
      expect(await page.evaluate(() => window.location.hash)).toBe(next);
    };
    await skipWelcome(page);
    await tapLinkTwice(page.locator('.labs-home').getByRole('link', { name: 'Werkstatt öffnen' }), '#/werkstatt');
    await tapLinkTwice(page.locator('.tabbar a[href="#/quiz"]'), '#/quiz');
    await gotoApp(page, './#/werkstatt');
    await tapLinkTwice(page.locator('.tabbar a[href="#/quiz"]'), '#/quiz', 'div'); // Safari: beside a button counts as on it
  });

  test('a key or a swipe in between ends the double tap', async ({ page }) => {
    await gotoApp(page, './#/werkstatt/projekt/pr-r1?seed=5');
    await expect(page.locator('.projekt-box').first()).toBeVisible();
    for (const key of [null, 'Shift', 'swipe']) {
      await page.keyboard.press('Shift'); // forgets the taps of the round before
      // Each tap replaces the button under the finger by a new one.
      await page.evaluate(() => {
        window.taps = 0;
        const put = () => {
          document.querySelector('.under')?.remove();
          const b = document.createElement('button');
          b.className = 'under';
          b.textContent = `Knopf ${window.taps}`;
          b.style.cssText = 'position:fixed;z-index:99;left:100px;top:300px;width:120px;height:60px';
          b.addEventListener('click', () => { window.taps += 1; put(); });
          document.body.append(b);
        };
        put();
      });
      await page.touchscreen.tap(160, 330);
      await expect.poll(() => page.evaluate(() => window.taps)).toBe(1);
      if (key === 'swipe') await page.evaluate(() => { for (const type of ['pointerdown', 'pointercancel']) document.body.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerType: 'touch', clientX: 160, clientY: 500 })); });
      else if (key) await page.keyboard.press(key);
      await page.touchscreen.tap(160, 330);
      await page.waitForTimeout(450);
      expect(await page.evaluate(() => window.taps), String(key)).toBe(key ? 2 : 1);
    }
  });

  test('quick taps on the same button all count', async ({ page }) => {
    await gotoApp(page, './#/werkstatt/systemhaus/sys-b1?seed=5');
    await page.locator('#sys-row-gewinn').tap();
    await page.waitForTimeout(450);
    const field = page.locator('#sys-gewinn');
    const start = Number(await field.inputValue());
    await tapTwice(page, page.locator('.lab-field', { has: field }).getByRole('button').last(), 80);
    await expect(field).toHaveValue(String(start + 2));
  });
});
