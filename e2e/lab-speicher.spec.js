import { test, expect } from 'playwright/test';
import { watchProblems, gotoApp, expectNoHorizontalOverflow, useJob } from './helpers.js';

const bench = (page, key) => page.locator(`#lab-bench [data-key="${key}"]`);
const open = async (page, task) => {
  await gotoApp(page, `./#/werkstatt/speicher/${task}?seed=5`);
  await expect(page.locator('#lab-bench > *').first()).toBeVisible();
};
const insert = async (page, disk, bay) => {
  await bench(page, `disk-${disk}`).click();
  await bench(page, `bay-${bay}`).click();
};

test('Bau-Auftrag: RAID 1 bauen, Neuladen mitten im Auftrag', async ({ page }) => {
  const problems = watchProblems(page);
  await open(page, 'sp-raid-start');
  await insert(page, 'p1', 0);
  await expect(bench(page, 'create')).toBeDisabled();
  await page.reload();
  await expect(bench(page, 'bay-0')).toHaveAttribute('aria-label', /Platte mit/);
  await insert(page, 'p2', 1);
  await page.locator('label:has(#speicher-level-1)').click();
  await bench(page, 'create').click();
  await expect(page.locator('#lab-debrief-title')).toContainText('Gelöst');
  await expect(page.locator('#lab-goals li:not(.is-ok)')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

test('Störung: falsche Platte gezogen, neu starten, dann richtig tauschen und Rebuild laufen lassen', async ({ page }) => {
  const problems = watchProblems(page);
  await open(page, 'sp-fix-platte');
  const healthy = page.locator('#lab-bench .speicher-bay.is-ok').first();
  const broken = page.locator('#lab-bench .speicher-bay.is-bad');
  await expect(broken).toHaveCount(1);
  await healthy.click();
  await bench(page, 'pull').click();
  await expect(page.locator('#lab-bench .speicher-chassis')).toHaveClass(/is-lost/);
  await expect(page.locator('#lab-status li[data-status="lost"]')).toBeVisible();

  await page.click('#lab-restart');
  await expect(page.locator('#lab-bench .speicher-chassis')).not.toHaveClass(/is-lost/);
  const bay = await broken.getAttribute('data-key');
  await broken.click();
  await bench(page, 'pull').click();
  await page.locator('#lab-bench .speicher-chip:not(.is-bad)').first().click();
  await bench(page, bay).click();
  await expectNoHorizontalOverflow(page);
  await expect(bench(page, 'tick')).toContainText('Rebuild');
  await expect(bench(page, 'play')).toContainText('Rebuild');
  await bench(page, 'play').click();
  await expect(page.locator('#lab-debrief-title')).toContainText('Gelöst', { timeout: 15000 });
  await expect(page.locator('#lab-bench .speicher-bay.is-ok')).toHaveCount(await page.locator('#lab-bench .speicher-bay:not(.is-empty)').count());
  expect(problems).toEqual([]);
});

/** Lowest contrast between border and card over all matching elements. */
const borderContrast = (page, selector) => page.locator(selector).evaluateAll((els) => {
  const lum = (color) => color.match(/[\d.]+/g).slice(0, 3).map((v) => v / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  return Math.min(...els.map((el) => {
    const [a, b] = [getComputedStyle(el).borderTopColor, getComputedStyle(el.closest('.card')).backgroundColor].map(lum).sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
  }));
});

test('Ränder der Bedienelemente sind gut zu sehen (mindestens 3 : 1)', async ({ page }) => {
  await open(page, 'sp-raid-start');
  expect(await borderContrast(page, '#lab-bench .speicher-bay')).toBeGreaterThanOrEqual(3);
  expect(await borderContrast(page, '#lab-bench .speicher-chip')).toBeGreaterThanOrEqual(3);
  await open(page, 'sp-frei-backup');
  expect(await borderContrast(page, '#lab-bench .speicher-cell')).toBeGreaterThanOrEqual(3);
  expect(await borderContrast(page, '#lab-bench .speicher-target')).toBeGreaterThanOrEqual(3);
  await bench(page, 'start').click();
  await bench(page, 'tick').click();
  await bench(page, 'tick').click();
  expect(await borderContrast(page, '#lab-bench .speicher-set > button')).toBeGreaterThanOrEqual(3);
});

test('Laufen lassen hält bei Rückgängig an', async ({ page }) => {
  await open(page, 'sp-frei-backup');
  await bench(page, 'start').click();
  await bench(page, 'play').click();
  await expect(bench(page, 'play')).toContainText('Anhalten');
  await page.click('#lab-undo');
  await expect(bench(page, 'play')).toContainText('Laufen lassen');
});

test('Laufen lassen: a slow press on „Anhalten“ is not lost, by mouse and by keyboard', async ({ page }) => {
  await open(page, 'sp-frei-backup');
  await bench(page, 'start').click();
  await bench(page, 'play').click();
  await bench(page, 'play').click({ delay: 1200 }); // longer than one tick
  await expect(bench(page, 'play')).toContainText('Laufen lassen');
  await bench(page, 'play').click();
  await expect(bench(page, 'play')).toContainText('Anhalten');
  await bench(page, 'play').press('Space', { delay: 1200 });
  await expect(bench(page, 'play')).toContainText('Laufen lassen');
});

test('Ransomware: verschlüsselte Kopie geht nicht, die getrennte schon (auch für FIAE)', async ({ page }) => {
  const problems = watchProblems(page);
  await gotoApp(page, './#/start');
  await useJob(page, 'fiae');
  await open(page, 'sp-fix-ransom');
  await expect(bench(page, 'step-isolate')).toBeVisible();
  await bench(page, 'set-b1').click();
  await bench(page, 'restore-nas').click();
  await expect(page.locator('#lab-bench .speicher-setpanel .speicher-note')).toBeVisible();
  await bench(page, 'step-isolate').click();
  await bench(page, 'step-clean').click();
  await bench(page, 'restore-nas').click();
  await expect(page.locator('#lab-status li[data-status="msg-crypt"]')).toBeVisible();
  const other = page.locator('#lab-bench .speicher-setpanel [data-key^="restore-"]:not([data-key="restore-nas"])').first();
  await other.click();
  await expect(page.locator('#lab-bench .speicher-set.is-stand')).toHaveCount(1);
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

test('Erster Auftrag: Hinweise passen zum leeren Server, jedes Level ist kurz erklärt, ein Fehlversuch hinterlässt nichts', async ({ page }) => {
  await open(page, 'sp-raid-start');
  await expect(page.locator('#lab-bench')).toContainText('Der Server ist noch leer.');
  await insert(page, 'p1', 0);
  await insert(page, 'p2', 1);
  await expect(page.locator('#lab-bench')).toContainText('Tippe eine Platte an, um sie zu prüfen.');
  const text = page.locator('#lab-bench .speicher-leveltext');
  for (const level of [10, 6, 5, 1, 0]) {
    await page.locator(`label:has(#speicher-level-${level})`).click();
    await expect(text).toHaveText(new RegExp(`^RAID ${level} .{20,}`));
  }
  await bench(page, 'create').click();
  await bench(page, 'destroy').click();
  await expect(page.locator('#lab-status')).not.toContainText('Daten sind weg');
  await page.locator('label:has(#speicher-level-1)').click();
  await bench(page, 'create').click();
  await expect(page.locator('#lab-debrief-title')).toContainText('Gelöst');
  await bench(page, 'bay-0').click();
  await bench(page, 'fail').click();
  await expect(page.locator('#lab-status li[data-status="degraded"]')).toBeVisible();
  await expect(page.locator('#lab-status')).not.toContainText('leer');
});

test('Was sich beim Antippen öffnet, liegt ganz über der Tab-Leiste', async ({ page }) => {
  const above = async (locator) => {
    const [box, bar] = [await locator.boundingBox(), await page.locator('.tabbar').boundingBox()];
    expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
  };
  await open(page, 'sp-fix-ransom');
  const last = page.locator('#lab-bench [data-key^="set-"]').last();
  await last.scrollIntoViewIfNeeded();
  await last.click();
  await above(page.locator('#lab-bench [data-key^="restore-"]').last());
  await open(page, 'sp-fix-platte');
  await page.locator('#lab-bench .speicher-bay.is-bad').click();
  await above(bench(page, 'pull'));
});

test('the answer to a restore is in view, also when another backup closes above it', async ({ page }) => {
  for (const [width, height] of [[390, 664], [320, 568], [844, 340]]) {
    await page.setViewportSize({ width, height });
    await open(page, 'sp-fix-ransom');
    if (await page.locator('#lab-undo').isEnabled()) await page.click('#lab-restart');
    await bench(page, 'step-isolate').click();
    await bench(page, 'step-clean').click();
    const sets = page.locator('#lab-bench [data-key^="set-"]');
    const usb = page.locator('#lab-bench [data-key="restore-usb"]');
    await sets.nth(0).click();
    await usb.click();
    await sets.nth(1).evaluate((x) => window.scrollBy(0, x.getBoundingClientRect().top - window.innerHeight * 0.3));
    await sets.nth(1).click();
    await usb.click();
    await expect(sets.nth(1)).toContainText('◀ Stand');
    const [box, bar, tabs] = [await sets.nth(1).boundingBox(), await page.locator('header').first().boundingBox(), await page.locator('.tabbar').boundingBox()];
    expect(box.y, `${width}`).toBeGreaterThanOrEqual(bar.y + bar.height);
    expect(box.y + box.height, `${width}`).toBeLessThanOrEqual(tabs.y);
  }
});

test('Platten: Schrift mindestens 12 px, nichts ragt heraus', async ({ page }) => {
  for (const task of ['sp-fix-spiegel', 'sp-raid-zwei']) {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      await gotoApp(page, `./#/werkstatt/speicher/${task}?seed=${seed}`);
      await expect(page.locator('#lab-bench .speicher-bay').first()).toBeVisible();
      if (task === 'sp-raid-zwei') for (const [i, id] of (await page.locator('#lab-bench .speicher-chip').evaluateAll((x) => x.map((e) => e.dataset.key.slice(5)))).entries()) await insert(page, id, i);
      const bad = await page.locator('#lab-bench .speicher-bay').evaluateAll((bays) => bays.flatMap((bay) => [bay, ...bay.querySelectorAll('*')])
        .filter((x) => x.scrollWidth > x.clientWidth + 1 && x.clientWidth > 0 || parseFloat(getComputedStyle(x).fontSize) < 12).map((x) => `${x.className} ${x.textContent}`));
      expect(bad, `${task} ${seed}`).toEqual([]);
    }
  }
});

test('Große Schrift (130 %): keine Platte ragt heraus, kein Wort der Kacheln bricht mitten durch', async ({ page }) => {
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const task of ['sp-raid-platz', 'sp-raid-zwei', 'sp-raid-reserve', 'sp-fix-smart', 'sp-fix-totalausfall']) {
      for (const seed of [1, 2, 3, 4]) {
        await gotoApp(page, `./#/werkstatt/speicher/${task}?seed=${seed}`);
        await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
        await expect(page.locator('#lab-bench .speicher-bay').first()).toBeVisible();
        if (task.startsWith('sp-raid')) for (const [i, id] of (await page.locator('#lab-bench .speicher-chip').evaluateAll((x) => x.map((e) => e.dataset.key.slice(5)))).entries()) await insert(page, id, i);
        const bad = await page.locator('#lab-bench').evaluate((el) => {
          const wide = [...el.querySelectorAll('.speicher-bay, .speicher-bay *, .speicher-tile, .speicher-tile *')].filter((x) => x.scrollWidth > x.clientWidth + 1 && x.clientWidth > 0).map((x) => `${x.className} ${x.textContent}`);
          const split = [...el.querySelectorAll('.speicher-tile *')].flatMap((x) => [...x.textContent.matchAll(/\S+/g)].filter((m) => {
            const range = document.createRange();
            range.setStart(x.firstChild, m.index);
            range.setEnd(x.firstChild, m.index + m[0].length);
            return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1;
          }).map((m) => m[0]));
          return [...wide, ...split];
        });
        expect(bad, `${width} px, ${task} ${seed}`).toEqual([]);
      }
    }
  }
});

test('full log: the plan does not claim that nothing was to change', async ({ page }) => {
  await gotoApp(page);
  await page.evaluate(() => {
    const log = Array.from({ length: 1000 }, (_, i) => ({ type: 'target', id: 'band', on: i % 2 === 0 }));
    localStorage.setItem('prueffit.labs', JSON.stringify({ v: 1, solved: {}, runs: { 'sp-frei-backup': { lab: 'speicher', seed: 7, log, help: 0, done: false, demo: false, at: new Date().toISOString() } } }));
  });
  await page.goto('./#/werkstatt/speicher/sp-frei-backup');
  for (const key of ['cell-0', 'all-0']) {
    await page.locator(`[data-key="${key}"]`).click();
    await expect(page.locator('.toast').last()).toContainText('So viele Schritte');
    await page.waitForTimeout(100);
    await expect(page.locator('.toast', { hasText: 'schon' })).toHaveCount(0);
  }
});

test('a failed restore is reported only at the backup that was tried', async ({ page }) => {
  await gotoApp(page, './#/werkstatt/speicher/sp-fix-datei?seed=5');
  const sets = page.locator('#lab-bench [data-key^="set-"]');
  await sets.last().click();
  await page.locator('#lab-bench [data-key^="file-"]').first().click();
  await expect(page.locator('.speicher-setpanel .speicher-note')).toContainText('ist die Datei nicht');
  await sets.first().click();
  await expect(page.locator('.speicher-setpanel')).toContainText('alten Fassung dabei');
  await expect(page.locator('.speicher-setpanel .speicher-note')).toHaveCount(0);
});

test('whole server reset because of one file: what everybody lost is in sight', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await gotoApp(page, './#/werkstatt/speicher/sp-fix-datei?seed=8');
  await page.locator('.speicher-set', { hasText: 'So 22:00' }).locator('> button').first().click();
  const reset = page.getByRole('button', { name: 'Ganzen Server zurücksetzen (NAS)' });
  await reset.evaluate((x) => window.scrollBy(0, x.closest('.speicher-set').getBoundingClientRect().top - 70));
  await reset.click();
  const loss = page.getByText(/^Datenverlust für alle: 130 Stunden/);
  await expect.poll(async () => {
    const [bar, box] = [await page.locator('header').first().boundingBox(), await loss.boundingBox()];
    return box.y >= bar.y + bar.height && box.y + box.height <= 604;
  }).toBe(true);
});

test('disks from the shelf: hint, message and rebuild button above come into view', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 340 });
  /** Between header and tab bar. */
  const inSight = (target) => expect.poll(async () => {
    const [bar, tabs, box] = [await page.locator('header').first().boundingBox(), await page.locator('.tabbar, nav').last().boundingBox(), await target.boundingBox()];
    return box.y >= bar.y + bar.height && box.y + box.height <= tabs.y;
  }).toBe(true);
  const tapAtTop = async (key) => {
    await bench(page, key).evaluate((x) => window.scrollBy(0, x.getBoundingClientRect().top - 60));
    await bench(page, key).click();
  };
  const small = await (async () => {
    await gotoApp(page, './#/werkstatt/speicher/sp-fix-reserve?seed=4');
    for (const bay of ['bay-3', 'bay-1']) { await bench(page, bay).click(); await bench(page, 'pull').click(); }
    return page.locator('#lab-bench .speicher-chip:not(.is-bad)').first().getAttribute('data-key');
  })();
  await bench(page, 'bay-1').click();
  await inSight(page.locator('#lab-bench .speicher-bayhint'));
  await tapAtTop(small);
  await expect(page.locator('#lab-bench .speicher-note')).toContainText('Der Rebuild startet nicht');
  await inSight(page.locator('#lab-bench .speicher-note'));

  await gotoApp(page, './#/werkstatt/speicher/sp-fix-platte?seed=3');
  await bench(page, 'bay-0').click();
  await bench(page, 'pull').click();
  await tapAtTop(await page.locator('#lab-bench .speicher-chip:not(.is-bad)').first().getAttribute('data-key'));
  await inSight(page.locator('#lab-bench .speicher-bayhint'));
  await bench(page, 'bay-0').click();
  await inSight(bench(page, 'tick'));
});

test('Laufen lassen: a slow press on „Rückgängig“ outside the bench is not lost', async ({ page }) => {
  await gotoApp(page, './#/werkstatt/speicher/sp-frei-backup?seed=5');
  await page.locator('#lab-bench [data-key^="all-"]').first().click(); // every step then adds a row above the button
  await bench(page, 'start').click();
  for (let i = 0; i < 3; i += 1) await bench(page, 'tick').click();
  await bench(page, 'play').click();
  const steps = () => page.evaluate(() => JSON.parse(localStorage.getItem('prueffit.labs')).runs['sp-frei-backup'].log.length);
  // A finger does not wait until the button stands still, as click() does. On a slow machine a new row may push the
  // button away between measuring and pressing: then the press hit something else and is tried again.
  await expect(async () => {
    const { x, y } = await page.locator('#lab-undo').evaluate((b) => { b.scrollIntoView({ block: 'center', behavior: 'instant' }); return b.getBoundingClientRect(); });
    await page.mouse.move(x + 20, y + 20);
    await page.mouse.down();
    const hit = await page.evaluate(([px, py]) => Boolean(document.elementFromPoint(px, py)?.closest('#lab-undo')), [x + 20, y + 20]);
    if (!hit) { await page.mouse.move(2, 2); await page.mouse.up(); }
    expect(hit).toBe(true);
  }).toPass();
  const before = await steps(); // nothing runs on while the finger is down
  await page.waitForTimeout(1300);
  await page.mouse.up();
  await expect(bench(page, 'play')).toContainText('Laufen lassen');
  expect(await steps()).toBe(before - 1);
});

test('a backup that does not fit: the reason comes into view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await gotoApp(page, './#/werkstatt/speicher/sp-fix-totalausfall?seed=5');
  await bench(page, 'destroy').click();
  const bad = page.locator('#lab-bench .speicher-bay.is-bad');
  while (await bad.count()) { await bad.first().click(); await bench(page, 'pull').click(); }
  await page.locator('label:has(#speicher-level-1)').click();
  await bench(page, 'create').click();
  await bench(page, 'restore').click();
  const note = page.locator('#lab-bench .speicher-copynote');
  await expect(note).toContainText('Die Sicherung passt nicht');
  await expect.poll(async () => { const box = await note.boundingBox(); return box.y > 60 && box.y + box.height <= 604; }).toBe(true);
});

test('every step after an incident: its message comes into view, also above the button', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await gotoApp(page, './#/werkstatt/speicher/sp-fix-ransom?seed=5');
  const step = bench(page, 'step-clean');
  await step.evaluate((x) => window.scrollBy(0, x.getBoundingClientRect().top - 60));
  await step.click();
  const note = page.locator('#lab-bench .speicher-note').first();
  await expect(note).toContainText('Schadsoftware wieder da');
  const bar = await page.locator('header').first().boundingBox();
  await expect.poll(async () => (await note.boundingBox()).y).toBeGreaterThanOrEqual(bar.y + bar.height);
});

test('Laufen lassen goes on after a context menu', async ({ page }) => {
  await gotoApp(page, './#/werkstatt/speicher/sp-frei-backup?seed=5');
  await bench(page, 'start').click();
  await bench(page, 'play').click();
  const steps = () => page.evaluate(() => JSON.parse(localStorage.getItem('prueffit.labs')).runs['sp-frei-backup'].log.length);
  const before = await steps();
  await page.evaluate(() => { // long press on a touch screen or Ctrl and click: the menu opens, the release never comes
    dispatchEvent(new PointerEvent('pointerdown', { button: 0 }));
    dispatchEvent(new MouseEvent('contextmenu'));
  });
  await expect.poll(steps).toBeGreaterThan(before);
});

test('the advice for an empty bay or a disk of the store can always be followed', async ({ page }) => {
  await gotoApp(page, './#/werkstatt/speicher/sp-fix-spiegel?seed=5');
  const hint = page.locator('#lab-bench .speicher-bayhint');
  await page.locator('#lab-bench .speicher-chip').first().click();
  await expect(hint).toContainText('Alle Schächte sind belegt. Zieh zuerst eine Platte heraus.');
  await gotoApp(page, './#/werkstatt/speicher/sp-raid-start?seed=5');
  const chips = page.locator('#lab-bench .speicher-chip');
  await expect(page.locator('#lab-bench .speicher-bay.is-empty').first()).toBeVisible(); // count() does not wait for the lab
  for (let bay = 0; await chips.count(); bay += 1) { await chips.first().click(); await bench(page, `bay-${bay}`).click(); }
  await page.locator('#lab-bench .speicher-bay.is-empty').first().click();
  await expect(hint).toContainText('Im Lager liegt keine Platte mehr.');
});

test('screen readers hear every half day of the week, never an old one', async ({ page }) => {
  await gotoApp(page, './#/werkstatt/speicher/sp-frei-backup?seed=4');
  const live = page.locator('p[aria-live="polite"].visually-hidden');
  await page.getByRole('button', { name: 'Woche starten' }).click();
  for (let i = 0; i < 3; i += 1) {
    await page.getByRole('button', { name: 'Halben Tag weiter' }).click();
    const now = (await page.locator('#lab-status .lab-status-text').allInnerTexts()).filter((x) => /\d\d:00:/.test(x));
    expect(now.length).toBeGreaterThan(0);
    await expect(live).toContainText(now[0]);
  }
});

test('screen readers hear that the server is off the network', async ({ page }) => {
  await gotoApp(page, './#/werkstatt/speicher/sp-fix-ransom?seed=12');
  await page.getByRole('button', { name: 'Vom Netz trennen' }).click();
  await expect(page.locator('p[aria-live="polite"].visually-hidden')).toContainText('Vom Netz getrennt.');
});

test('a disk that the rebuild takes at once is not announced as a spare', async ({ page }) => {
  await gotoApp(page, './#/werkstatt/speicher/sp-frei-raid?seed=5');
  await page.evaluate(() => {
    const put = (disk, bay) => ({ type: 'insert', disk, bay });
    const log = [...['p1', 'p2', 'p3'].map(put), { type: 'level', level: 5 }, { type: 'create' }, put('p4', 3)];
    localStorage.setItem('prueffit.labs', JSON.stringify({ v: 1, solved: {}, runs: { 'sp-frei-raid': { lab: 'speicher', seed: 5, log, help: 0, done: false, demo: false, at: new Date().toISOString() } } }));
  });
  await page.reload();
  const live = page.locator('p[aria-live="polite"].visually-hidden');
  const bay = (n) => page.locator('.speicher-bay').nth(n - 1).click();
  await bay(4);
  await page.getByRole('button', { name: 'Als Hot-Spare' }).click();
  await expect(live).toContainText('Die Platte ist jetzt Hot-Spare.');
  await page.getByRole('button', { name: 'Kein Hot-Spare mehr' }).click();
  await expect(live).toContainText('Die Platte ist kein Hot-Spare mehr.');
  await bay(1);
  await page.getByRole('button', { name: 'Defekt auslösen' }).click();
  await bay(4);
  await page.getByRole('button', { name: 'Als Hot-Spare' }).click();
  await expect(live).toContainText('Rebuild läuft');
  await expect(live).not.toContainText('Hot-Spare.');
});

test('after a defect the focus is on that bay, not where an earlier step was', async ({ page }) => {
  await open(page, 'sp-frei-raid');
  const bay = (i) => bench(page, `bay-${i}`);
  for (const [i, disk] of ['p1', 'p2', 'p3'].entries()) await insert(page, disk, i);
  await page.locator('label:has(#speicher-level-5)').click();
  await bench(page, 'create').focus();
  await page.keyboard.press('Enter');
  await insert(page, 'p4', 3);
  await bay(2).click();
  await page.getByRole('button', { name: 'Defekt auslösen' }).focus();
  await page.keyboard.press('Enter');
  await expect(bay(2)).toBeFocused();
  await bay(3).click();
  await page.getByRole('button', { name: 'Als Hot-Spare' }).focus(); // the rebuild takes it at once
  await page.keyboard.press('Enter');
  await expect(bay(3)).toBeFocused();
});
