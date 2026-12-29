import { test, expect } from 'playwright/test';
import { gotoApp } from './helpers.js';

test('diag', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await gotoApp(page, './#/werkstatt/netzwerk/netz-b2?seed=5');
  await page.locator('.netzwerk-bar label', { hasText: 'Einstellen' }).click();
  await page.locator('[data-node="pc2"]').click();
  const panel = page.locator('#netzwerk-panel');
  await panel.locator('.segmented label', { hasText: 'Feste Adresse' }).first().click();
  await panel.getByLabel('IP-Adresse', { exact: true }).fill('192.168.1.300');
  await panel.getByLabel('Subnetzmaske').fill('/24');
  await panel.getByLabel('Standardgateway').fill('');
  await panel.getByLabel('DNS-Server').fill('');
  await page.evaluate(() => {
    window.diag = [];
    const s = () => {
      const f = document.querySelector('.netzwerk-field-note.is-error')?.closest('.lab-field')?.getBoundingClientRect();
      const b = document.querySelector('header').getBoundingClientRect();
      return { t: Math.round(performance.now()), y: Math.round(scrollY), top: f && Math.round(f.top), bottom: f && Math.round(f.bottom), head: Math.round(b.bottom), ih: innerHeight };
    };
    const c = getComputedStyle(document.documentElement);
    window.diag.push({ pt: c.scrollPaddingTop, pb: c.scrollPaddingBottom, calm: matchMedia('(prefers-reduced-motion: reduce)').matches, ...s() });
    for (const name of ['scrollBy', 'scrollTo']) { const o = window[name].bind(window); window[name] = (...a) => { window.diag.push({ call: name, a: JSON.stringify(a), ...s() }); return o(...a); }; }
    const f = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function focus(...a) { window.diag.push({ call: 'focus', id: this.id, ...s() }); f.apply(this, a); window.diag.push({ call: 'focused', ...s() }); };
    window.addEventListener('scroll', () => window.diag.push({ ev: 'scroll', ...s() }));
    window.snap = s;
  });
  await panel.getByRole('button', { name: 'Übernehmen' }).click();
  const reason = page.locator('.netzwerk-field-note.is-error');
  await expect(reason).toBeInViewport({ ratio: 1 });
  for (let i = 0; i < 4; i += 1) {
    console.log('DIAG boxes', JSON.stringify([await page.locator('header').first().boundingBox(), await page.locator('.lab-field', { has: reason }).boundingBox(), await reason.boundingBox(), await page.evaluate(() => window.snap())]));
    await page.waitForTimeout(500);
  }
  for (const x of await page.evaluate(() => [...window.diag, { end: 1, ...window.snap() }])) console.log('DIAG', JSON.stringify(x));
  await page.evaluate(() => { const f = document.querySelector('.netzwerk-field-note.is-error').closest('.lab-field'); window.scrollBy({ top: f.getBoundingClientRect().top - 100, behavior: 'auto' }); });
  await page.waitForTimeout(500);
  console.log('DIAG auto', JSON.stringify(await page.evaluate(() => window.snap())));
});
