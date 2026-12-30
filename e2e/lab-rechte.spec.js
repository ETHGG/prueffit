import { test, expect } from 'playwright/test';
import { watchProblems, gotoApp, expectNoHorizontalOverflow, useJob, expectInSight, toTop } from './helpers.js';

const bench = (page, key) => page.locator(`#lab-bench [data-key="${key}"]`);
const byText = (page, prefix, text) => page.locator(`#lab-bench [data-key^="${prefix}"]`, { hasText: text }).first();
const level = (page, kind, value) => page.locator(`#lab-bench label:has(#rechte-${kind}-${value})`).click();
const open = async (page, task) => {
  await gotoApp(page, `./#/werkstatt/rechte/${task}?seed=5`);
  await expect(page.locator('#lab-bench > *').first()).toBeVisible();
};

test('Bau-Auftrag: der Azubi darf lesen, aber nicht löschen; Neuladen mittendrin', async ({ page }) => {
  const problems = watchProblems(page);
  await open(page, 're-b1');
  await bench(page, 'add').click();
  await byText(page, 'pick-', /-Lesen$/).click();
  await level(page, 'allow', 'aendern'); // too much
  await expect(page.locator('#lab-status')).toContainText('soll das aber nicht');
  await page.reload();
  await expect(page.locator('#lab-bench [data-key^="entry-"]')).toHaveCount(2);
  await byText(page, 'entry-', '-Lesen').click();
  await level(page, 'allow', 'lesen');
  await expect(page.locator('#lab-debrief-title')).toContainText('Gelöst');
  await byText(page, 'person-', 'Ausbildung').click();
  await bench(page, 'try-r').click();
  await expect(page.locator('.rechte-result')).toHaveAttribute('data-ok', 'ja');
  await bench(page, 'try-d').click();
  await expect(page.locator('.rechte-result')).toContainText('Zugriff verweigert');
  await expectInSight(page, page.locator('.rechte-result'));
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

test('Störung: ausgesperrt durch Verweigern, die Ursache wird erst nach der Lösung genannt', async ({ page }) => {
  const problems = watchProblems(page);
  await open(page, 're-r5');
  const broken = page.locator('#lab-bench .rechte-tree button', { hasText: 'falsch' });
  await expect(broken).toHaveCount(1);
  await broken.click();
  const person = page.locator('#lab-bench .rechte-person', { hasText: '✗ Soll' });
  const name = await person.locator('strong').textContent();
  await person.click();
  await bench(page, 'try-r').click();
  await expect(page.locator('.rechte-result')).toContainText('NTFS: Ein Eintrag verweigert es.');
  await expect(page.locator('.rechte-result')).not.toContainText('Gesperrt');
  await byText(page, 'group-', 'G-Azubis').click();
  await page.locator('.rechte-members .rechte-chip', { hasText: name }).click();
  await expect(page.locator('#lab-debrief-title')).toContainText('Gelöst');
  await expect(page.locator('.rechte-result')).toHaveAttribute('data-ok', 'ja');
  await expect(page.locator('.rechte-result')).toContainText('Zulassen „Ändern“');
  await expectInSight(page, page.locator('.rechte-effect'));
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

test('Kaputt machen, rückgängig, neu starten (auch als KDM)', async ({ page }) => {
  const problems = watchProblems(page);
  await gotoApp(page, './#/start');
  await useJob(page, 'kdm');
  await open(page, 're-f1');
  await bench(page, 'at-share').click();
  await bench(page, 'entry-jeder').click();
  await page.locator('#rechte-allow-nichts').press('Space'); // by keyboard: Safari never focuses a tapped radio button
  await expect(page.locator('#lab-status')).toContainText('niemand');
  await expect(page.locator('.rechte-effect')).toContainText('jetzt kein Zugriff');
  await expect(page.locator('#rechte-allow-nichts')).toBeFocused();
  await page.locator('label:has(#rechte-way-server)').click();
  await expect(page.locator('.rechte-marks .is-yes').first()).toBeVisible(); // the share does not count here
  await page.locator('label:has(#rechte-way-netz)').click();
  await expect(page.locator('.rechte-marks .is-yes')).toHaveCount(0);
  await page.click('#lab-undo');
  await expect(page.locator('.rechte-effect')).toHaveCount(0);
  await expect(page.locator('#rechte-allow-voll')).toBeChecked();
  await level(page, 'deny', 'lesen');
  await page.click('#lab-restart');
  await expect(page.locator('#rechte-deny-nichts')).toBeChecked();
  await expect(page.locator('#lab-restart')).toBeDisabled();
  expect(problems).toEqual([]);
});

test('Der Ordner gilt nur als richtig, wenn er es auch direkt am Server ist', async ({ page }) => {
  await open(page, 're-r7');
  await expect(page.locator('#rechte-way-netz')).toBeChecked();
  await expect(bench(page, 'at-f0')).toContainText('falsch');
});

test('Ein geleerter Eintrag bleibt beim Ändern an seinem Platz', async ({ page }) => {
  await open(page, 're-r3');
  await bench(page, 'at-f1').click();
  const entries = page.locator('#lab-bench .rechte-list [data-key^="entry-"]');
  const names = await entries.locator('strong').allTextContents();
  await entries.first().click();
  for (const value of ['nichts', 'lesen']) {
    await level(page, 'allow', value);
    await expect(page.locator(`#rechte-allow-${value}`)).toBeChecked();
    expect(await entries.locator('strong').allTextContents()).toEqual(names);
  }
});

test('Beim neuen Eintrag bleibt der Name im Bild', async ({ page }) => {
  await open(page, 're-b4');
  await bench(page, 'at-f1').click();
  await bench(page, 'add').click();
  const pick = page.locator('#lab-bench [data-key^="pick-"]').first();
  const key = (await pick.getAttribute('data-key')).replace('pick-', 'entry-');
  // The tapped name stands right below the header.
  await toTop(pick);
  await pick.click();
  await expectInSight(page, bench(page, key));
});

test('Von einer Gruppe zur nächsten: ihr Name bleibt sichtbar, auch wenn darüber eine zuklappt', async ({ page }) => {
  await open(page, 're-b5');
  const heads = page.locator('#lab-bench [data-key^="group-"]');
  for (let i = 0; i < await heads.count(); i += 1) {
    await heads.nth(i).evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 250));
    await heads.nth(i).click();
    await expect(heads.nth(i)).toHaveAttribute('aria-expanded', 'true');
    await expectInSight(page, heads.nth(i));
  }
});

test('Vererbung unterbrechen und wieder einschalten, nur mit der Tastatur', async ({ page }) => {
  await open(page, 're-f2');
  await bench(page, 'at-f1').press('Enter');
  await bench(page, 'heal').press('Enter');
  await expect(bench(page, 'break')).toBeFocused();
  await expect(page.locator('.rechte-inherited')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await bench(page, 'cut-copy').press('Enter');
  await expect(bench(page, 'add')).toBeFocused(); // a second Enter must not switch it on again
  await expect(page.locator('.rechte-inherited')).toHaveCount(0);
  await expect(page.locator('#lab-bench [data-key^="entry-"]')).toHaveCount(3);
});

test('320 px und große Schrift: nichts ragt heraus, Tippflächen mindestens 44 px', async ({ page }) => {
  for (const [width, font] of [[320, '100%'], [320, '130%'], [390, '130%']]) {
    await page.setViewportSize({ width, height: 700 });
    await open(page, 're-b5');
    await page.evaluate((f) => { document.documentElement.style.fontSize = f; }, font);
    for (const key of ['at-f1', 'person-p1', 'try-w', 'group-d7', 'add']) if (await bench(page, key).getAttribute('aria-expanded') !== 'true') await bench(page, key).click();
    const bad = await page.locator('#lab-bench').evaluate((el) => [
      ...[...el.querySelectorAll('*')].filter((x) => x.clientWidth > 0 && x.scrollWidth > x.clientWidth + 1 && !x.classList.contains('visually-hidden')).map((x) => `breit: ${x.className} ${x.textContent}`),
      ...[...el.querySelectorAll('button, .segmented label')].filter((x) => x.getBoundingClientRect().height < 44).map((x) => `klein: ${x.textContent}`),
      ...(document.documentElement.scrollWidth > window.innerWidth ? ['Seite zu breit'] : [])]);
    expect(bad, `${width} ${font}`).toEqual([]);
  }
});

test('Umschalter und Auswahl bleiben im Bild, auch wenn darüber etwas zuklappt', async ({ page }) => {
  await open(page, 're-r3');
  await bench(page, 'at-share').click();
  await byText(page, 'entry-', 'Jeder').click();
  await level(page, 'allow', 'aendern');
  const way = page.locator('#lab-bench label:has(#rechte-way-server)');
  await toTop(way);
  const before = (await way.boundingBox()).y;
  await way.click();
  await expect(page.locator('#rechte-way-server')).toBeChecked();
  expect(Math.abs((await way.boundingBox()).y - before)).toBeLessThan(3);
  await open(page, 're-b5');
  await byText(page, 'entry-', 'DL-Daten-Lesen').click();
  await toTop(bench(page, 'add'));
  await bench(page, 'add').click();
  await expectInSight(page, page.locator('.rechte-picker > p'));
});

test('Der Ordnerbaum sagt nicht „passt“, solange neue Personen im Team nicht hineinkommen', async ({ page }) => {
  await open(page, 're-b2');
  for (const [name, rights] of [['Lea Winter', 'aendern'], ['Finn Krause', 'aendern'], ['Ada Kern', 'lesen'], ['Cem Aydin', 'lesen']]) {
    await bench(page, 'add').click();
    await byText(page, 'pick-', name).click();
    await level(page, 'allow', rights);
  }
  await expect(page.locator('#lab-status li')).toHaveCount(3); // two teams, and „not AGDLP“
  await expect(bench(page, 'at-f0')).toContainText('2 falsch');
});

test('Rückgängig bleibt auch am Ende der Seite unter dem Finger', async ({ page, hasTouch }) => {
  test.skip(!hasTouch, 'taps need a touch screen');
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, 're-f1');
  await page.locator('#lab-bench [data-key^="group-"]').last().click();
  const members = page.locator('#lab-bench [data-key^="member-"]');
  for (let i = 0; i < 4; i += 1) await members.nth(i).click();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const box = await page.locator('#lab-undo').boundingBox();
  for (let i = 0; i < 4; i += 1) {
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(500);
  }
  await expect(page.locator('#lab-undo')).toBeDisabled();
});

test('Ein offenes „Ausprobieren“ wird beim Wechsel zum Server neu angesagt', async ({ page }) => {
  await open(page, 're-r7');
  await byText(page, 'person-', 'Ada Kern').click();
  await bench(page, 'try-d').click();
  const live = page.locator('#view [aria-live="polite"].visually-hidden').first();
  await expect(live).toContainText('Zugriff verweigert');
  await page.locator('label:has(#rechte-way-server)').click();
  await expect(live).toContainText('Die Datei ist weg');
});
