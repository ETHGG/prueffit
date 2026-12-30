import { test, expect } from 'playwright/test';
import { gotoApp } from './helpers.js';

test.use({ hasTouch: true });
test('diag', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoApp(page, './#/werkstatt/systemhaus/sys-r1?seed=5');
  await page.evaluate(() => {
    window.ev = [];
    for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'mousedown', 'mouseup', 'click']) {
      for (const phase of ['w', 'd']) (phase === 'w' ? window : document.body).addEventListener(type, (e) => window.ev.push(`${phase}:${type}:${e.pointerType ?? ''}:${e.isPrimary ?? ''}:${Math.round(e.timeStamp)}:${(e.target.id || e.target.className || e.target.tagName)}`), true);
    }
  });
  const rows = page.locator('[id^="sys-row-"]');
  await rows.first().waitFor();
  for (let i = 0; i < await rows.count(); i += 1) {
    await rows.nth(i).scrollIntoViewIfNeeded();
    const b = await rows.nth(i).boundingBox();
    const at = [b.x + b.width / 2, b.y + b.height / 2];
    const under = () => page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e.id || e.className || e.tagName; }, at);
    const u1 = await under();
    await page.touchscreen.tap(...at);
    await page.waitForTimeout(120);
    const u2 = await under();
    await page.touchscreen.tap(...at);
    await page.waitForTimeout(450);
    console.log('DIAG', i, JSON.stringify({ at, u1, u2, bar: await page.locator('.systemhaus-bar').boundingBox(), log: await page.evaluate(() => JSON.parse(localStorage['prueffit.labs'] ?? '{}').runs?.['sys-r1']?.log ?? []) }));
    console.log('EV', JSON.stringify(await page.evaluate(() => window.ev.splice(0))));
  }
});
