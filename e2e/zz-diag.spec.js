import { test, expect } from 'playwright/test';
import { gotoApp } from './helpers.js';

for (const mode of ['plain', 'layout', 'args', 'instant']) {
  test(`diag ${mode}`, async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await gotoApp(page, './#/werkstatt/netzwerk/netz-b2?seed=5');
    await expect(page.locator('.netzwerk-table')).toBeVisible();
    await page.evaluate((m) => {
      window.diag = [];
      if (m === 'layout') { const f = HTMLElement.prototype.focus; HTMLElement.prototype.focus = function focus(...a) { this.getBoundingClientRect(); f.apply(this, a); }; }
      if (m === 'args') { const o = window.scrollBy.bind(window); window.scrollBy = (a) => { window.diag.push([a.top, a.behavior]); o(a); }; }
      if (m === 'instant') { const o = window.scrollBy.bind(window); window.scrollBy = (a) => o({ ...a, behavior: 'auto' }); }
    }, mode);
    await page.locator('.netzwerk-bar label', { hasText: 'Einstellen' }).click();
    await page.locator('[data-node="pc2"]').click();
    if (await page.locator('.netzwerk-panel').getByText('Konsole', { exact: true }).count()) await page.locator('.netzwerk-panel .segmented label', { hasText: 'Adresse' }).first().click();
    await page.locator('.netzwerk-panel .segmented label', { hasText: 'Feste Adresse' }).first().click();
    const panel = page.locator('#netzwerk-panel');
    await panel.getByLabel('IP-Adresse', { exact: true }).fill('192.168.1.300');
    await panel.getByLabel('Subnetzmaske').fill('/24');
    await panel.getByLabel('Standardgateway').fill('');
    await panel.getByLabel('DNS-Server').fill('');
    await panel.getByRole('button', { name: 'Übernehmen' }).click();
    const reason = page.locator('.netzwerk-field-note.is-error');
    await expect(reason).toBeInViewport({ ratio: 1 });
    for (let i = 0; i < 4; i += 1) {
      const [bar, field] = [await page.locator('header').first().boundingBox(), await page.locator('.lab-field', { has: reason }).boundingBox()];
      console.log('DIAG', mode, JSON.stringify([bar, field, await page.evaluate(() => [Math.round(window.scrollY), document.activeElement.id, window.diag])]));
      await page.waitForTimeout(600);
    }
  });
}
