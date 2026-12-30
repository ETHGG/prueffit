import { test, expect } from 'playwright/test';
import { watchProblems, gotoApp, expectNoHorizontalOverflow, expectInSight, toTop } from './helpers.js';

const bench = (page, key) => page.locator(`#lab-bench [data-key="${key}"]`);
const open = async (page, task, seed = 5) => {
  await gotoApp(page, `./#/werkstatt/firewall/${task}?seed=${seed}`);
  await expect(bench(page, 'send')).toBeVisible();
};
const addRule = async (page, { src, dst, svc, act = 'allow', side }) => {
  await bench(page, 'new').click();
  await page.selectOption('#firewall-src', src);
  await page.selectOption('#firewall-dst', dst);
  await page.selectOption('#firewall-svc', svc);
  if (side) await page.locator(`label:has(#firewall-side-${side})`).click();
  await page.locator(`label:has(#firewall-act-${act})`).click();
  await bench(page, 'save').click();
};
const rows = (page) => page.locator('#lab-bench .firewall-row:not(.is-end)');
const verdict = (page) => page.locator('#lab-bench .firewall-verdict');
const solved = (page) => expect(page.locator('#lab-debrief-title')).toContainText('Gelöst');

test('Bau-Auftrag: Paket bleibt hängen, zu weite Regel, dann richtig; Neuladen mittendrin', async ({ page }) => {
  const problems = watchProblems(page);
  await open(page, 'fw-website');
  await bench(page, 'send').click();
  await expect(verdict(page)).toContainText('kommt nicht an');
  await expect(page.locator('#lab-bench .firewall-row.is-end')).toHaveClass(/is-hit/);
  await addRule(page, { src: 'any', dst: 'web', svc: 'any' });
  await expect(page.locator('#lab-status li[data-status="leak-wan-dmz-own"]')).toContainText('Internet → Webserver');
  await expect(verdict(page)).toContainText('klappt'); // the shown packet follows the new rule
  await expect(page.locator('#lab-debrief-title')).toHaveCount(0);
  await page.reload();
  await expect(rows(page)).toHaveCount(1);
  await rows(page).first().getByRole('button').first().click();
  await bench(page, 'edit').click();
  await page.selectOption('#firewall-svc', 'https');
  await bench(page, 'save').click();
  await solved(page);
  await expect(page.locator('#lab-goals li:not(.is-ok)')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

test('Störung: Sperre steht oben; erst alles erlauben, neu starten, dann verschieben', async ({ page }) => {
  const problems = watchProblems(page);
  await open(page, 'fw-reihenfolge');
  const first = rows(page).first();
  await expect(first).toContainText('verweigern');
  await expect(page.locator('#lab-bench .firewall-idle')).toHaveCount(0); // would name the cause
  await addRule(page, { src: 'any', dst: 'any', svc: 'any' });
  const own = rows(page).last().getByRole('button').first();
  await expect(own).toBeFocused();
  await own.click();
  for (let i = 0; i < 5; i += 1) await bench(page, 'up').click();
  await expect(bench(page, 'up')).toBeDisabled();
  await expect(rows(page).first().getByRole('button').first()).toBeFocused(); // one more Enter does not move it back
  await expect(page.locator('#lab-status li.is-bad').first()).toContainText('Zu offen');
  await page.click('#lab-restart');
  await expect(rows(page)).toHaveCount(5);
  await rows(page).first().getByRole('button').first().click();
  for (let i = 0; i < 4 && await page.locator('#lab-debrief-title').count() === 0; i += 1) await bench(page, 'down').click();
  await solved(page);
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

test('Das Testpaket wandert Regel für Regel, danach die Antwort; Ändern hält es an', async ({ page }) => {
  const problems = watchProblems(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page, 'fw-frei-filter');
  await bench(page, 'host-net').click(); // take both choices back
  await bench(page, 'host-web').click();
  await expect(bench(page, 'send')).toBeDisabled();
  await bench(page, 'host-pc').click();
  await bench(page, 'host-net').click();
  await bench(page, 'send').click();
  await expect(rows(page).nth(0)).toHaveClass(/is-here/);
  await expect(rows(page).nth(2)).toHaveClass(/is-hit/, { timeout: 10000 });
  await expect(page.locator('#lab-bench .firewall-result')).toContainText('die Antwort unterwegs', { timeout: 10000 });
  await expect(verdict(page)).toContainText('Antwort kommt nicht zurück', { timeout: 15000 });
  await addRule(page, { src: 'net', dst: 'lan', svc: 'https', side: 'rep' });
  await expect(verdict(page)).toContainText('klappt');
  await page.click('#lab-undo');
  await expect(verdict(page)).toContainText('Antwort kommt nicht zurück');
  await page.locator('label:has(#firewall-tracking-yes)').click();
  await expect(verdict(page)).toContainText('klappt');
  await expect(page.locator('#lab-bench .firewall-idle')).toContainText('von selbst zurück');
  expect(problems).toEqual([]);
});

for (const [dir, from, to, offset, gap] of [['down', 0, 4, 150, 200], ['down', 0, 4, 430, 500], ['up', 4, 0, 150, 200], ['up', 4, 0, 430, 500]]) {
  test(`Verschieben: der Knopf bleibt unter dem Finger, vier Tipps sind vier Plätze (${dir}, ${gap} ms)`, async ({ page, hasTouch }) => {
    test.skip(!hasTouch, 'taps need a touch screen');
    await open(page, 'fw-reihenfolge');
    const text = await rows(page).nth(from).locator('.firewall-what').textContent();
    await rows(page).nth(from).getByRole('button').first().click();
    await bench(page, dir).evaluate((el, y) => window.scrollBy(0, el.getBoundingClientRect().top - y), offset);
    const box = await bench(page, dir).boundingBox();
    for (let i = 0; i < 4; i += 1) {
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(gap);
    }
    await expect(rows(page).nth(to).locator('.firewall-what')).toHaveText(text);
    await expect(rows(page)).toHaveCount(5);
  });
}

test('Eine angefangene neue Regel übersteht andere Schritte und ist nach dem Anlegen weg', async ({ page }) => {
  await open(page, 'fw-dmz', 1);
  await addRule(page, { src: 'any', dst: 'dmz', svc: 'https' });
  await bench(page, 'new').click();
  await page.selectOption('#firewall-dst', 'web');
  await rows(page).first().getByRole('button').first().click();
  await bench(page, 'toggle').click();
  await expect(page.locator('#firewall-dst')).toHaveValue('web');
  await bench(page, 'send').click();
  await expect(page.locator('#lab-bench .firewall-result')).toContainText('zählen noch nicht', { timeout: 15000 });
  await expect(page.locator('#firewall-dst')).toHaveValue('web');
  await bench(page, 'save').click();
  await expect(page.locator('#lab-bench .firewall-result')).not.toContainText('zählen noch nicht');
  await expect(rows(page)).toHaveCount(3);
  await expect(page.locator('#firewall-dst')).toHaveCount(0);
  await expect(bench(page, 'new')).toBeVisible();
});

test('Paketfilter: der Weg nennt Anfragen und Antworten; eine Antwort-Regel bleibt eine, wenn man nichts ändert', async ({ page }) => {
  await open(page, 'fw-paketfilter', 1);
  await addRule(page, { src: 'lan', dst: 'net', svc: 'https' });
  await addRule(page, { src: 'net', dst: 'lan', svc: 'https' }); // the usual mistake: meant for the answers
  for (const host of ['net', 'web', 'pc', 'net']) await bench(page, `host-${host}`).click();
  await bench(page, 'send').click();
  await expect(verdict(page)).toContainText('Antwort kommt nicht zurück', { timeout: 15000 });
  await expect(page.locator('main [aria-live]', { hasText: 'Antwort kommt nicht zurück.' })).toHaveCount(1); // said the same way
  await expect(rows(page).filter({ hasText: 'Internet → LAN' }).locator('.firewall-trace')).toHaveText('– gilt nur für Anfragen (Zielport)');
  await open(page, 'fw-frei-filter', 1);
  await page.locator('label:has(#firewall-tracking-yes)').click();
  const rule = rows(page).filter({ hasText: 'Quellport' }).first();
  const before = await rule.locator('.firewall-rule').innerText();
  await rule.getByRole('button').first().click();
  await bench(page, 'edit').click();
  await expect(page.locator('#firewall-side-rep')).toBeChecked();
  await bench(page, 'save').click();
  await expect(rows(page).filter({ hasText: 'Quellport' }).first().locator('.firewall-rule')).toHaveText(before.replace(/\s+/g, ' ').trim(), { useInnerText: true });
});

test('Löschen bis zur leeren Liste behält den Fokus, die Obergrenze sagt Bescheid', async ({ page }) => {
  test.slow(); // twelve rules by hand take almost a minute in WebKit in the CI
  await open(page, 'fw-frei-filter');
  for (let i = 0; i < 3; i += 1) {
    await rows(page).first().getByRole('button').first().click();
    await bench(page, 'delete').click();
  }
  await expect(rows(page)).toHaveCount(0);
  await expect(bench(page, 'new')).toBeFocused();
  for (let i = 0; i < 12; i += 1) await addRule(page, { src: 'any', dst: 'web', svc: 'https' });
  await expect(bench(page, 'new')).toHaveCount(0);
  await expect(page.locator('#lab-bench')).toContainText('Mehr als 12 Regeln');
  await expect(page.locator('#lab-bench .firewall-row .firewall-idle')).toHaveCount(11);
  // Full again by an undo while a new rule is being made: said, and nothing entered is lost.
  await rows(page).last().getByRole('button').first().click();
  await bench(page, 'delete').click();
  await bench(page, 'new').click();
  await page.selectOption('#firewall-dst', 'web');
  await page.click('#lab-undo');
  await bench(page, 'save').click();
  await expect(page.locator('.toast')).toContainText('Mehr als 12 Regeln');
  await expect(page.locator('#firewall-dst')).toHaveValue('web');
  await bench(page, 'cancel').click();
  await expect(page.locator('#firewall-rules-title')).toBeFocused(); // there is no „+ Neue Regel“ now
  await expectInSight(page, page.locator('#firewall-rules-title'));
});

test('Große Schrift: nichts läuft über, Tippflächen sind groß genug', async ({ page }) => {
  await open(page, 'fw-dmz');
  await page.addStyleTag({ content: 'html { font-size: 130%; } body { font-size: 1.3rem; }' });
  await rows(page).first().getByRole('button').first().click();
  await expectNoHorizontalOverflow(page);
  const wide = await page.locator('#lab-bench *').evaluateAll((els) => els.filter((x) => x.scrollWidth > x.clientWidth + 1 && x.clientWidth > 0 && getComputedStyle(x).display !== 'inline' && !x.closest('.visually-hidden, select')).map((x) => `${x.className} ${x.textContent.slice(0, 30)}`));
  expect(wide).toEqual([]);
  const small = await page.locator('#lab-bench button, #lab-bench select').evaluateAll((els) => els.filter((x) => x.getBoundingClientRect().height < 44).map((x) => x.dataset.key ?? x.id));
  expect(small).toEqual([]);
});

test('Nach „Abbrechen“ steht die Regel wieder im Bild', async ({ page }) => {
  await open(page, 'fw-doppelt');
  const rule = rows(page).nth(2).getByRole('button').first();
  await rule.click();
  await bench(page, 'edit').click();
  // „Abbrechen“ is tapped just below the header, the rule itself is far above it.
  await toTop(bench(page, 'cancel'));
  await bench(page, 'cancel').click();
  await expect(rule).toBeFocused();
  await expectInSight(page, rule);
});

test('Ein Entwurf für Antworten übersteht andere Schritte auch mit „alle Dienste“', async ({ page }) => {
  await open(page, 'fw-paketfilter');
  await bench(page, 'new').click();
  await page.selectOption('#firewall-src', 'lan');
  await page.locator('label:has(#firewall-side-rep)').click();
  await page.selectOption('#firewall-svc', 'any');
  await rows(page).first().getByRole('button').first().click();
  await bench(page, 'toggle').click();
  await expect(page.locator('#firewall-src')).toHaveValue('lan');
  await page.click('#lab-undo');
  await expect(page.locator('#firewall-src')).toHaveValue('lan');
});

test('Nach „Löschen“ und „Neue Regel“ steht das Ergebnis im Bild', async ({ page }) => {
  await open(page, 'fw-doppelt');
  await rows(page).last().getByRole('button').first().click();
  await toTop(bench(page, 'new'));
  await bench(page, 'new').click();
  await expectInSight(page, page.locator('.firewall-editor h3'));
  await bench(page, 'cancel').click();
  await rows(page).last().getByRole('button').first().click();
  await toTop(bench(page, 'delete'));
  await bench(page, 'delete').click();
  await expect(rows(page).last().getByRole('button').first()).toBeFocused();
  await expectInSight(page, rows(page).last());
});

test('Ausschalten, Rückgängig und Aufklappen: der zweite Tipp auf dieselbe Stelle trifft nichts anderes', async ({ page, hasTouch }) => {
  test.skip(!hasTouch, 'taps need a touch screen');
  const twice = async (target, times = 2) => {
    const box = await target.boundingBox();
    for (let i = 0; i < times; i += 1) {
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(500);
    }
  };
  await open(page, 'fw-frei-dmz', 3);
  await bench(page, 'send').click();
  await expect(verdict(page)).toBeVisible({ timeout: 15000 });
  const count = await rows(page).count();
  await rows(page).first().getByRole('button').first().click();
  await twice(bench(page, 'toggle'));
  await expect(rows(page)).toHaveCount(count);
  await expect(bench(page, 'toggle')).toHaveText('Ausschalten');
  // Undo three times: the list above the button grows again.
  await open(page, 'fw-reihenfolge', 3);
  const all = await rows(page).count();
  for (let i = 0; i < 3; i += 1) {
    await rows(page).first().getByRole('button').first().click();
    await bench(page, 'delete').click();
  }
  await page.locator('#lab-undo').evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().bottom - innerHeight + 100));
  await twice(page.locator('#lab-undo'), 3);
  await expect(rows(page)).toHaveCount(all);
  await expect(page.locator('#lab-undo')).toBeDisabled();
  await expect(page.locator('.firewall-editor')).toHaveCount(0);
  // Opened right above the tab bar.
  const head = rows(page).nth(1).getByRole('button').first();
  const tabs = await page.locator('.tabbar').boundingBox();
  await head.evaluate((el, y) => window.scrollBy(0, el.getBoundingClientRect().bottom - y), tabs.y - 4);
  await twice(head);
  await expect(rows(page)).toHaveCount(all);
});
