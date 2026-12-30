// Lab "Systemhaus" in the browser (since 2.24). The solution of a variant comes from the simulation and is
// played with the real controls, so the test does not depend on fixed numbers.
import { test, expect } from 'playwright/test';
import { readFileSync } from 'node:fs';
import { gotoApp, watchProblems, expectNoHorizontalOverflow, useJob } from './helpers.js';
import { lab } from '../js/labs/systemhaus.js';
import { createSeededRandom } from '../js/questions.js';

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

test('130 % text on the smallest screen: papers fit without automatic hyphenation too', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openTask(page, 'sys-b2');
  await page.addStyleTag({ content: 'html { font-size: 130% !important; } * { -webkit-hyphens: manual !important; hyphens: manual !important; }' });
  await expectNoHorizontalOverflow(page);
});

test('large text without hyphenation: the table of points scrolls in its own box', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openTask(page, 'sys-r9', 120);
  await page.addStyleTag({ content: 'html { font-size: 130% !important; } * { -webkit-hyphens: manual !important; hyphens: manual !important; }' });
  const rows = await page.locator('[id^="sys-row-"]').evaluateAll((all) => all.map((e) => e.id.slice(8)));
  expect(rows.length).toBeGreaterThan(2);
  for (const id of rows) {
    await openRow(page, id);
    await expectNoHorizontalOverflow(page);
  }
});

test('130 % text on the smallest screen: names stay in their column', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openTask(page, 'sys-r9');
  await page.addStyleTag({ content: 'html { font-size: 130% !important; }' });
  const wide = await page.locator('.systemhaus-figure').evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent));
  expect(wide).toEqual([]);
  await expectNoHorizontalOverflow(page);
  // Words stay inside their buttons.
  for (const [id, row] of [['sys-b2', null], ['sys-r12', 'be']]) {
    await openTask(page, id);
    if (row) await openRow(page, row);
    await page.addStyleTag({ content: 'html { font-size: 130% !important; }' });
    const cut = await page.locator('.systemhaus .segmented span').evaluateAll((all) => all.filter((e) => {
      const text = document.createRange();
      text.selectNodeContents(e);
      return text.getBoundingClientRect().width > e.clientWidth;
    }).map((e) => e.textContent));
    expect(cut, id).toEqual([]);
    await expectNoHorizontalOverflow(page);
  }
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

test('handing in by keyboard: the focus goes to the answer, not to the top of the page', async ({ page }) => {
  test.setTimeout(180_000);
  const reply = page.locator('.systemhaus-reply');
  for (const [id, seed] of [['sys-b1', 5], ['sys-r3', 5], ['sys-r12', 5], ['sys-b3', 5], ['sys-r10', 7]]) {
    await openTask(page, id, seed);
    await expect(page.getByRole('heading', { name: tasks.find((t) => t.id === id).title, exact: true })).toBeVisible();
    await page.locator('#sys-send').focus();
    await page.keyboard.press('Enter');
    await expect(reply, id).toHaveClass(/is-schlecht/);
    await expect(reply, id).toBeFocused();
  }
  // The same with the button of a single offer; the next Tab stays in the bar.
  await openRow(page, 'o1');
  const order = page.locator('#sys-order-1');
  if (await order.isDisabled()) await openRow(page, 'o2');
  const pressed = page.locator(await order.isDisabled() ? '#sys-order-2' : '#sys-order-1');
  await pressed.focus();
  const before = (await pressed.boundingBox()).y;
  await page.keyboard.press('Enter');
  await expect(reply).toBeFocused();
  // The page does not jump (a longer answer above is balanced by the browser).
  expect(Math.abs((await pressed.boundingBox()).y - before)).toBeLessThan(3);
  await page.keyboard.press('Tab');
  await expect(page.locator('#sys-papers-button')).toBeFocused();
});

test('no praise for an unfinished task, and bar and sheet show the same amounts', async ({ page }) => {
  test.setTimeout(180_000);
  const pairs = { 'Geplanter Gewinn': 'Gewinn', 'Angebot (netto)': 'Listenverkaufspreis (netto)', Ergebnis: 'Ergebnis im Monat', Gewinnschwelle: 'Gewinnschwelle' };
  for (const id of ['sys-b1', 'sys-r1', 'sys-r2', 'sys-r3', 'sys-r4', 'sys-r7', 'sys-r8', 'sys-r12', 'sys-r13', 'sys-r14', 'sys-r15']) {
    await openTask(page, id);
    await expect(page.getByRole('heading', { name: tasks.find((t) => t.id === id).title, exact: true })).toBeVisible();
    for (const figure of await page.locator('.systemhaus-figure').all()) {
      // The first task has no discounts, its sheet ends with the Barverkaufspreis.
      const label = await figure.locator('.systemhaus-figure-label').textContent();
      const row = id === 'sys-b1' && label === 'Angebot (netto)' ? 'Barverkaufspreis' : pairs[label];
      const line = page.locator('.systemhaus-row').filter({ has: page.getByText(row, { exact: true }) });
      await expect(line.locator('.systemhaus-value')).toHaveText(await figure.locator('strong').textContent());
    }
    await page.click('#sys-send');
    await expect(page.locator('.systemhaus-reply'), id).toHaveClass(/is-schlecht/);
    await expect(page.locator('.systemhaus-reply'), id).toContainText('✗ Chefin');
  }
  // Weights of 120 %: whoever wins, the customer is not satisfied.
  await openTask(page, 'sys-b3');
  await openRow(page, 'c1');
  await type(page, 'w1', 45);
  await page.click('#sys-send');
  await expect(page.locator('.systemhaus-reply')).toHaveClass(/is-schlecht/);
  await expect(page.locator('.systemhaus-reply')).not.toContainText('Gute Wahl');
});

test('a row opened again shows the present state, not the one it was closed with', async ({ page }) => {
  test.setTimeout(180_000);
  // Formula: another row changes the base.
  await openTask(page, 'sys-r7');
  const formula = page.locator('#sys-panel-hk .systemhaus-formula');
  await openRow(page, 'hk');
  await openRow(page, 'list');
  await type(page, 'list', 500);
  await openRow(page, 'hk');
  await expect(formula).toContainText(await page.locator('#sys-row-hk .systemhaus-value').textContent());
  // Field and slider: undo while the row is closed.
  await page.click('#lab-undo');
  await openRow(page, 'list');
  await expect(page.locator('#sys-list')).toHaveValue('1790');
  await expect(page.locator('#sys-list-range')).toHaveValue('1790');
  // Way of calculating: undo while the row is closed, then the same tap works again.
  await openRow(page, 'krabatt');
  await choose(page, 'sys-how-krabatt', 'vom');
  await page.click('#sys-row-krabatt');
  await page.click('#lab-undo');
  await openRow(page, 'krabatt');
  await expect(page.locator('#sys-how-krabatt-im')).toBeChecked();
  await choose(page, 'sys-how-krabatt', 'vom');
  await expect(page.locator('#sys-panel-krabatt .systemhaus-formula')).toContainText('× 10');
  // Utility value: another weight.
  await openTask(page, 'sys-b3');
  await openRow(page, 'o0');
  await openRow(page, 'c0');
  await type(page, 'w0', 77);
  await openRow(page, 'o0');
  await expect(page.locator('#sys-panel-o0')).toContainText('× 77');
  // Break-even: price and costs change the quotient.
  await openTask(page, 'sys-r14');
  await openRow(page, 'be');
  await openRow(page, 'k2');
  await type(page, 'k2', 100);
  await openRow(page, 'be');
  await expect(page.locator('#sys-panel-be')).toContainText(await page.locator('.systemhaus-row').filter({ has: page.getByText('Fixkosten', { exact: true }) }).locator('.systemhaus-value').first().textContent());
});

/**
 * Everything on screen, with every row opened once: texts, values and what is checked. Read and clicked in one go
 * inside the page, because hundreds of single clicks take minutes in WebKit.
 */
const screen = (page) => page.locator('.systemhaus').evaluate((el) => [...el.querySelectorAll('button.systemhaus-line')].map(({ id }) => {
  const row = el.querySelector(`#${id}`);
  if (row.getAttribute('aria-expanded') === 'false') row.click();
  return [
    [...el.querySelectorAll('.systemhaus-scene, .systemhaus-suppliers, .systemhaus-mix, .systemhaus-line, .systemhaus-chart, .systemhaus-supplier, #sys-capacity, .systemhaus-bar')].map((x) => x.textContent),
    [...el.querySelectorAll('.systemhaus-panel:not([hidden])')].map((x) => [x.textContent, [...x.querySelectorAll('input, select')].map((i) => `${i.id}=${i.type === 'radio' ? i.checked : i.value}`)]),
  ];
}));

test('after any steps the screen shows the same as freshly built from the state', async ({ page }) => {
  test.setTimeout(180_000);
  const rnd = createSeededRandom(4);
  for (const id of ['sys-r7', 'sys-f1', 'sys-b10', 'sys-b7', 'sys-r11', 'sys-r13', 'sys-f3']) {
    await openTask(page, id);
    await expect(page.getByRole('heading', { name: tasks.find((t) => t.id === id).title, exact: true })).toBeVisible();
    await screen(page); // builds every panel, so that old ones can be found
    let clicked = 0;
    for (let i = 0; i < 25; i += 1) {
      // Opens a row and clicks on whatever the lab offers, or takes the last step back.
      clicked += await page.evaluate(([undoNow, a, b]) => {
        const undo = document.querySelector('#lab-undo');
        if (undoNow && !undo.disabled) { undo.click(); return 1; }
        const draw = (selector, x) => { const all = [...document.querySelectorAll(selector)]; return all[Math.floor(x * all.length)]; };
        const row = draw('button.systemhaus-line', a);
        if (row.getAttribute('aria-expanded') === 'false') row.click();
        const control = draw('.systemhaus-panel:not([hidden]) :is(.lab-step, input[type=radio]:not(:checked), .button:enabled), .systemhaus-supplier, input[name=sys-dir]:not(:checked)', b);
        control?.click();
        return control ? 1 : 0;
      }, [i % 5 === 4, rnd(), rnd()]);
    }
    expect(clicked, id).toBeGreaterThan(10); // some rows only show something, a click there does nothing
    const now = await screen(page);
    await page.reload();
    await expect(page.locator('.systemhaus-bar')).toBeVisible();
    expect(now, id).toEqual(await screen(page));
  }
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

test('changing the direction and back leaves a right sheet right', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = watchProblems(page);
  const t = tasks.find((x) => x.id === 'sys-b2');
  await openTask(page, t.id, 16);
  const { state, solution } = lab.create(t, 16);
  for (const a of solution.filter((x) => x.type !== 'abgeben')) await play(page, a, state);
  const rows = () => page.locator('.systemhaus-rows .systemhaus-value').allTextContents();
  const before = await rows();
  expect(before[0]).toBe('1.610,00\u00a0€');
  for (const dir of ['rueck', 'vor', 'diff', 'vor']) {
    await choose(page, 'sys-dir', dir);
    await expect(page.locator(`#sys-dir-${dir}`)).toBeChecked();
    await expect(page.locator('.lab-status')).not.toContainText('Unterlagen');
    if (dir === 'vor') expect(await rows()).toEqual(before);
  }
  await choose(page, 'sys-dir', 'rueck');
  await page.click('#sys-send');
  await expect(page.locator('.systemhaus-reply')).toHaveClass(/is-gut/);
  expect(problems).toEqual([]);
});

test('backwards without a profit is not solved, with the profit it is', async ({ page }) => {
  await openTask(page, 'sys-b10', 5);
  const { state, solution } = lab.create(tasks.find((t) => t.id === 'sys-b10'), 5);
  await play(page, solution[0], state);
  await choose(page, 'sys-dir', 'rueck');
  await openRow(page, 'lvp');
  await type(page, 'vk', 3030);
  await page.click('#sys-send');
  await expect(page.locator('.systemhaus-reply')).toHaveClass(/is-schlecht/);
  await expect(page.locator('.systemhaus-reply')).toContainText('Gewinn');
  await openRow(page, 'gewinn');
  await type(page, 'gewinn', 8);
  await page.click('#sys-send');
  await expect(page.locator('.systemhaus-reply')).toHaveClass(/is-gut/);
});

test('free plan: the message explains itself without papers', async ({ page }) => {
  await openTask(page, 'sys-f3', 5);
  await openRow(page, 'k3');
  await choose(page, 'sys-kind-3', 'var');
  await expect(page.locator('.lab-status')).toContainText('In Wirklichkeit (Miete: fix)');
  await expect(page.locator('.lab-status')).not.toContainText('Unterlagen');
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
  await openTask(page, 'sys-r4', 5); // the rounded shares add up to 101 %
  await expect(page.getByText('Anteile am Listenverkaufspreis, gerundet:')).toBeVisible();
  await openTask(page, 'sys-b4', 1);
  await openRow(page, 'preis');
  await type(page, 'preis', 95);
  await expect(page.locator('.systemhaus-chart svg')).toHaveAttribute('aria-label', /weder Gewinn noch Verlust/);
  await openTask(page, 'sys-b10', 73);
  await expect(page.locator('.systemhaus-suppliers')).toContainText(/Lieferzeit: 1 Tag(?!e)/);
  await openTask(page, 'sys-r12', 1);
  await openRow(page, 'be');
  await expect(page.locator('#sys-panel-be')).toContainText('≈ 86,43');
});

test('a weight takes whole numbers only and does not rewrite the input while typing', async ({ page }) => {
  await openTask(page, 'sys-b3', 5);
  await page.locator('.systemhaus-body button[aria-expanded="false"]').first().click();
  const weight = page.locator('input.lab-number[id^="sys-w"]').first();
  await weight.fill('');
  await weight.pressSequentially('12,53');
  await expect(weight).toHaveValue('12,53');
  await expect(page.locator('.lab-field-note').filter({ hasText: 'ganze Zahlen' })).toContainText('Es gilt weiter 12');
  await weight.blur();
  await expect(weight).toHaveValue('12');
});

test('scrolling the page with the finger on a slider changes nothing, a tap and a sideways drag do', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-se-chromium', 'real touches need Chromium with a touch screen');
  await openTask(page, 'sys-f1', 5);
  await openRow(page, 'gewinn');
  const slider = page.locator('#sys-gewinn-range');
  const value = page.locator('#sys-gewinn');
  const before = await value.inputValue();
  const cdp = await page.context().newCDPSession(page);
  const swipe = async (dx, dy, steps, part = 0.7) => {
    await slider.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const r = await slider.boundingBox();
    const [x, y] = [r.x + r.width * part, r.y + r.height / 2];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= steps; i += 1) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * i, y: y + dy * i }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await swipe(0, -11, 20);
  await expect(value).toHaveValue(before);
  await expect(page.locator('#lab-undo')).toBeDisabled();
  await swipe(0, 0, 0);
  await expect(value).not.toHaveValue(before);
  const tapped = await value.inputValue();
  await swipe(-8, 0, 12);
  await expect(value).not.toHaveValue(tapped);
  await expect(value).not.toHaveValue(before);

  // A tap on the knob moves nothing, so a typed value between two steps of the slider stays.
  await value.fill('12,37');
  await value.blur();
  const part = await slider.evaluate((el) => {
    const share = (el.value - el.min) / (el.max - el.min);
    return share + (0.5 - share) * (24 / el.getBoundingClientRect().width);
  });
  await swipe(0, 0, 0, part);
  await expect(value).toHaveValue('12,37');

  // A drag the system breaks off is taken back, in the focused field as well.
  await value.focus();
  const r = await slider.boundingBox();
  const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchCancel' ? [] : [{ x: r.x + r.width * x, y: r.y + r.height / 2 }] });
  await touch('touchStart', 0.4);
  for (const x of [0.5, 0.6, 0.7]) await touch('touchMove', x);
  await expect(value).not.toHaveValue('12,37');
  await touch('touchCancel');
  await expect(value).toHaveValue('12,37');

  // Two fingers: whichever is lifted first, the slider and the field show the same value.
  for (const left of [0, 1]) {
    await value.fill('5');
    await value.blur();
    const at = (x, id) => ({ x: r.x + r.width * x, y: r.y + r.height / 2, id });
    const points = [at(0.6, 0), at(0.8, 1)];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [points[0]] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [points[left]] });
    if (left === 1) await expect(value).toHaveValue('5'); // the first finger still rests on it
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(value).not.toHaveValue('5');
    await expect(value).toHaveValue((await slider.inputValue()).replace('.', ','));
  }

  // The mouse joins a resting finger at the same place: both show the same value.
  await value.fill('5');
  await value.blur();
  const [x, y] = [r.x + r.width * 0.6, r.y + r.height / 2];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.up();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(value).not.toHaveValue('5');
  await expect(value).toHaveValue((await slider.inputValue()).replace('.', ','));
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

test('a refused number is no longer marked once the slider sets a valid one', async ({ page }, info) => {
  test.skip(!info.project.use.hasTouch, 'a mouse takes the focus from the field');
  await openTask(page, 'sys-f1');
  await openRow(page, 'hk');
  const input = page.locator('#sys-hk');
  const range = page.locator('#sys-hk-range');
  await input.fill('9999999');
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await range.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const r = await range.boundingBox();
  await page.touchscreen.tap(r.x + r.width * 0.7, r.y + r.height / 2);
  await expect(input).toHaveAttribute('aria-invalid', 'false');
  await expect(input).not.toHaveValue('9999999');
  await expect(page.locator('#sys-hk-note')).toHaveText('');
});

test('handing in: the live region names the reached goal, the focus reads the answer', async ({ page }) => {
  await gotoApp(page, './#/werkstatt/systemhaus/sys-b1?seed=5');
  await page.evaluate(async () => {
    const { lab } = await import('./js/labs/systemhaus.js');
    const { tasks } = await (await fetch('./data/labs/systemhaus.json')).json();
    const { solution } = lab.create(tasks.find((t) => t.id === 'sys-b1'), 5);
    localStorage.setItem('prueffit.labs', JSON.stringify({ v: 1, solved: {}, runs: { 'sys-b1': { lab: 'systemhaus', seed: 5, log: solution.slice(0, -1), help: 0, done: false, demo: false, at: new Date().toISOString() } } }));
  });
  await page.reload();
  await page.getByRole('button', { name: 'Angebot abgeben' }).click();
  await expect(page.locator('p[aria-live="polite"].visually-hidden')).toContainText('Ziel erreicht: Angebot abgegeben');
});

test('a refusal is read out once: by the focus, not by the live region as well', async ({ page }) => {
  await gotoApp(page, './#/werkstatt/systemhaus/sys-b5?seed=5');
  await page.locator('#sys-send').click();
  await expect(page.locator('.systemhaus-reply')).toContainText('✗');
  await expect(page.locator('.systemhaus-reply')).toBeFocused();
  await expect(page.locator('p[aria-live="polite"].visually-hidden')).toHaveText('');
});

test('free scene: a yes is read out once, the live region only adds the account', async ({ page }) => {
  await gotoApp(page, './#/werkstatt/systemhaus/sys-f1?seed=5');
  await page.locator('#sys-send').click();
  await expect(page.locator('.systemhaus-reply')).toContainText('Abgemacht');
  await expect(page.locator('.systemhaus-reply')).toBeFocused();
  await expect(page.locator('p[aria-live="polite"].visually-hidden')).toHaveText(/^Kontostand: [\d.]+,\d\d\s€$/);
});

test('papers and a refusal make room for the field that is opened, only where it would be covered', async ({ page }) => {
  for (const [height, label] of [[664, 'Unterlagen'], [844, 'Einklappen']]) {
    await page.setViewportSize({ width: 390, height });
    await gotoApp(page, `./?h=${height}#/werkstatt/systemhaus/sys-b3?seed=103`);
    if (await page.locator('#sys-send').isEnabled()) await page.locator('#sys-send').click();
    await expect(page.locator('.systemhaus-reply')).toContainText('✗');
    await page.locator('#sys-papers-button').click();
    await expect(page.locator('#sys-papers-button')).toHaveText('Einklappen');
    await page.getByRole('button', { name: /Speicherplatz/ }).evaluate((x) => { x.scrollIntoView({ block: 'start' }); x.click(); });
    await expect(page.locator('#sys-papers-button')).toHaveText(label);
    const field = await page.locator('.systemhaus-row.is-open .systemhaus-panel :is(input, select, button)').first().boundingBox();
    const bar = await page.locator('.systemhaus-bar').boundingBox();
    expect(field.y + field.height).toBeLessThanOrEqual(bar.y + 1);
  }
});
