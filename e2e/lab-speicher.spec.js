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
