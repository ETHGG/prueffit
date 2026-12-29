// Lab "Systemhaus" in the browser (since 2.24). The solution of a variant comes from the simulation and is
// played with the real controls, so the test does not depend on fixed numbers.
import { test, expect } from 'playwright/test';
import { readFileSync } from 'node:fs';
import { gotoApp, watchProblems, expectNoHorizontalOverflow, useJob } from './helpers.js';
import { lab } from '../js/labs/systemhaus.js';

const { tasks } = JSON.parse(readFileSync(new URL('../data/labs/systemhaus.json', import.meta.url), 'utf8'));
const SEED = 5;

async function openTask(page, id, seed = SEED) {
  await useJob(page, 'kits');
  await gotoApp(page, `./#/werkstatt/systemhaus/${id}?seed=${seed}`);
  await expect(page.locator('.systemhaus-bar')).toBeVisible();
}

async function openRow(page, id) {
  const row = page.locator(`#sys-row-${id}`);
  if (await row.getAttribute('aria-expanded') === 'false') await row.click();
  await expect(page.locator(`#sys-panel-${id}`)).toBeVisible();
}
/** Radio buttons lie invisibly over their label, a finger hits the text. */
const choose = (page, name, value) => page.locator(`label:has(#${name}-${value})`).click();

async function type(page, id, value) {
  await page.fill(`#sys-${id}`, String(value).replace('.', ','));
  await page.locator(`#sys-${id}`).press('Tab');
}

async function play(page, action, state) {
  switch (action.type) {
    case 'set': await openRow(page, action.field === 'vk' ? 'lvp' : action.field); await type(page, action.field, action.value); break;
    case 'weg': {
      await openRow(page, action.row);
      if (state.m[action.row].base !== action.base) await page.selectOption(`#sys-base-${action.row}`, action.base);
      await choose(page, `sys-how-${action.row}`, action.how);
      break;
    }
    case 'lieferant': await page.click(`#sys-supplier-${action.nr}`); break;
    case 'gewicht': await openRow(page, `c${action.nr}`); await type(page, `w${action.nr}`, action.value); break;
    case 'punkte': await openRow(page, `c${action.nr}`); await choose(page, `sys-less-${action.nr}`, action.less ? 'klein' : 'gross'); break;
    case 'raus': await openRow(page, `o${action.nr}`); await page.click(`#sys-out-${action.nr}`); break;
    case 'zuschlag': await openRow(page, `o${action.nr}`); await page.click(`#sys-order-${action.nr}`); break;
    case 'art': await openRow(page, `k${action.nr}`); await choose(page, `sys-kind-${action.nr}`, action.kind); break;
    case 'schwelle': await openRow(page, 'be'); await choose(page, 'sys-teiler', action.teiler); await choose(page, 'sys-runden', action.runden); break;
    case 'extra': await page.click(`#sys-extra-${action.nr}`); break;
    default: await page.click('#sys-send');
  }
}

async function solve(page, id) {
  const { state, solution } = lab.create(tasks.find((t) => t.id === id), SEED);
  await solution.reduce(async (before, action) => {
    const s = await before;
    await play(page, action, s);
    return lab.apply(s, action);
  }, Promise.resolve(state));
  await expect(page.locator('#lab-debrief-title')).toBeVisible();
}

test('first task: lose the order, start again, win it', async ({ page }) => {
  const problems = watchProblems(page);
  await openTask(page, 'sys-b1');
  await expectNoHorizontalOverflow(page);
  // Far too expensive: the customer leaves.
  await openRow(page, 'gewinn');
  await type(page, 'gewinn', 50);
  await page.click('#sys-send');
  await expect(page.locator('.systemhaus-bubble')).toContainText('Zu teuer!');
  await expect(page.locator('#lab-debrief-title')).toBeHidden();
  await page.click('#lab-restart');
  await expect(page.locator('.systemhaus-bubble')).not.toContainText('Zu teuer!');
  await expect(page.locator('#sys-row-gewinn')).toContainText('0\u00a0%');
  await solve(page, 'sys-b1');
  await expect(page.locator('.systemhaus-bubble')).toContainText('Abgemacht');
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

test('the answer stands in the bar, never covers the button and goes with the next change', async ({ page }) => {
  await openTask(page, 'sys-b1');
  const reply = page.locator('.systemhaus-reply');
  await expect(reply).toBeHidden();
  await openRow(page, 'gewinn');
  await type(page, 'gewinn', 1);
  await page.click('#sys-send');
  // Too little profit: the boss speaks, not the customer.
  await expect(reply).toContainText('Chefin: „Halt');
  await expect(page.locator('.systemhaus-who')).toHaveText('Deine Chefin');
  await expect(page.locator('.toast')).toHaveCount(0);
  await type(page, 'gewinn', 40);
  await expect(reply).toBeHidden();
  await expect(page.locator('.systemhaus-who')).not.toHaveText('Deine Chefin');
  await page.click('#sys-send');
  await expect(reply).toContainText('Zu teuer!');
  await expect(reply).not.toContainText('Halt');
  const free = await page.locator('#sys-send').evaluate((b) => {
    const { left, top, width, height } = b.getBoundingClientRect();
    return [0.1, 0.5, 0.9].every((x) => document.elementFromPoint(left + width * x, top + height / 2) === b);
  });
  expect(free).toBe(true);
});

test('landscape: an opened row lies between header and bar', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openTask(page, 'sys-r1');
  for (const id of ['bezug', 'list', 'hk']) {
    await openRow(page, id);
    const field = await page.locator(`#sys-${id}`).boundingBox();
    const bar = await page.locator('.systemhaus-bar').boundingBox();
    const header = await page.locator('.app-header').boundingBox();
    expect(field.y, id).toBeGreaterThanOrEqual(header.y + header.height);
    expect(field.y + field.height, id).toBeLessThanOrEqual(bar.y);
  }
  await expectNoHorizontalOverflow(page);
});

test('130 % text on the smallest screen: names stay in their column', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openTask(page, 'sys-r9');
  await page.addStyleTag({ content: 'html { font-size: 130% !important; }' });
  const wide = await page.locator('.systemhaus-figure').evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent));
  expect(wide).toEqual([]);
  await expectNoHorizontalOverflow(page);
});

test('slider and comma input recalculate the whole sheet', async ({ page }) => {
  await openTask(page, 'sys-f1');
  await openRow(page, 'kskonto');
  const before = await page.locator('.systemhaus-figures').textContent();
  await type(page, 'kskonto', 4.5);
  await expect(page.locator('#sys-row-kskonto')).toContainText('4,5\u00a0%');
  await expect(page.locator('.systemhaus-figures')).not.toHaveText(before);
  const slider = page.locator('#sys-kskonto-range');
  await slider.focus();
  await slider.press('ArrowRight');
  await expect(page.locator('#sys-row-kskonto')).toContainText('5\u00a0%');
  await expect(slider).toBeFocused();
  // Backwards the list price becomes the result.
  await choose(page, 'sys-dir', 'rueck');
  await expect(page.locator('.systemhaus-figures')).toContainText('Höchster Einkaufspreis');
  await expect(page.locator('#sys-row-list')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});

test('no impossible price: 100 % im Hundert is not possible, a price below zero is refused', async ({ page }) => {
  await openTask(page, 'sys-f1');
  await openRow(page, 'hk');
  await page.locator('#sys-panel-hk summary').click();
  await choose(page, 'sys-how-hk', 'im');
  await type(page, 'hk', 100);
  await expect(page.locator('#lab-main, main').first()).not.toContainText('NaN');
  await expect(page.locator('#sys-hk')).not.toHaveValue('100');
  await openRow(page, 'rabatt');
  await page.locator('#sys-panel-rabatt summary').click();
  await choose(page, 'sys-how-rabatt', 'im');
  await type(page, 'rabatt', 50);
  await openRow(page, 'skonto');
  await type(page, 'skonto', 10);
  await page.locator('#sys-panel-skonto summary').click();
  await page.selectOption('#sys-base-skonto', 'list');
  await openRow(page, 'bezug');
  await type(page, 'bezug', 0);
  await page.click('#sys-send');
  await expect(page.locator('.systemhaus-reply')).toContainText('Ein Preis unter 0');
  await expectNoHorizontalOverflow(page);
});

test('repair a wrong calculation, state survives a reload', async ({ page }) => {
  const problems = watchProblems(page);
  await openTask(page, 'sys-r2');
  await openRow(page, 'hk');
  await type(page, 'hk', 99);
  await expect(page.locator('#sys-row-hk')).toContainText('99\u00a0%');
  await page.reload();
  await expect(page.locator('#sys-row-hk')).toContainText('99\u00a0%');
  await page.click('#lab-undo');
  await expect(page.locator('#sys-row-hk')).not.toContainText('99\u00a0%');
  // The papers can be fetched down to the sheet and put back.
  await page.click('#sys-papers-button');
  await expect(page.locator('.systemhaus-bar #sys-papers')).toBeVisible();
  await page.click('#sys-papers-button');
  await expect(page.locator('.systemhaus-paperslot #sys-papers')).toBeVisible();
  await solve(page, 'sys-r2');
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

test('utility analysis and break-even', async ({ page }) => {
  const problems = watchProblems(page);
  await openTask(page, 'sys-b3');
  await solve(page, 'sys-b3');
  await expectNoHorizontalOverflow(page);
  await openTask(page, 'sys-b8');
  await expect(page.locator('.systemhaus-chart svg')).toHaveAttribute('aria-label', /Gewinnschwelle/);
  await expect(page.locator('.systemhaus-figures .is-minus')).toBeVisible();
  await solve(page, 'sys-b8');
  await expect(page.locator('.systemhaus-figures .is-minus')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

test('numbers on screen: one day, rounded quotient', async ({ page }) => {
  await openTask(page, 'sys-b10', 73);
  await expect(page.locator('.systemhaus-suppliers')).toContainText(/Lieferzeit: 1 Tag(?!e)/);
  await openTask(page, 'sys-r12', 1);
  await openRow(page, 'be');
  await expect(page.locator('#sys-panel-be')).toContainText('86,43');
});

test('every task can be solved with the controls on screen', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-se-chromium', 'the smallest screen is enough');
  test.setTimeout(180_000);
  const problems = watchProblems(page);
  for (const t of tasks.filter((x) => x.mode !== 'frei')) {
    await test.step(t.id, async () => {
      await openTask(page, t.id);
      await solve(page, t.id);
      await expectNoHorizontalOverflow(page);
    });
  }
  expect(problems).toEqual([]);
});
