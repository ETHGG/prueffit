// Project lab (Werkstatt, since 2.24): building, repairing, breaking and calculating through the real interface.
import { test, expect } from 'playwright/test';
import { gotoApp, watchProblems, expectNoHorizontalOverflow } from './helpers.js';

const box = (page, id) => page.locator(`[data-key="box-${id}"]`);
const goals = (page) => page.locator('#lab-goals > li');

async function open(page, task, seed = 11) {
  await gotoApp(page, `./#/werkstatt/projekt/${task}?seed=${seed}`);
  await expect(box(page, 'A')).toBeVisible();
}
const connect = async (page, a, b) => { await box(page, a).click(); await box(page, b).click(); };
const solution = (page, task, seed) => page.evaluate(async ([id, s]) => {
  const { lab } = await import('./js/labs/projekt.js');
  const { tasks } = await (await fetch('./data/labs/projekt.json')).json();
  return lab.create(tasks.find((t) => t.id === id), s).solution;
}, [task, seed]);

test('first order: connect by tapping, reload in between, solved', async ({ page }) => {
  const problems = watchProblems(page);
  await open(page, 'pr-b1');
  await page.locator('#projekt-tool-link').check();
  await connect(page, 'A', 'C');
  await expect(page.locator('[data-edge="A-C"]')).toBeAttached();
  await page.reload();
  await expect(page.locator('[data-edge="A-C"]')).toBeAttached();
  await page.locator('#projekt-tool-link').check();
  await connect(page, 'B', 'D');
  await expect(page.locator('#lab-debrief-title')).toHaveCount(0);
  await connect(page, 'C', 'D');
  await expect(page.locator('#lab-debrief-title')).toHaveText('Gelöst, ohne Hilfe!');
  await expect(goals(page).filter({ hasText: 'Erreicht' })).toHaveCount(3);
  // Critical path not only by color.
  await expect(box(page, 'D')).toHaveAttribute('aria-label', /kritisch, wartet auf (B und C|C und B)/);
  await expect(box(page, 'D')).toContainText('⚑');
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

test('repair a circle; breaking the plan further, undo and restart', async ({ page }) => {
  const problems = watchProblems(page);
  await open(page, 'pr-r1');
  const [fix] = await solution(page, 'pr-r1', 11);
  const status = page.locator('#lab-status');
  await expect(status.locator('[data-status="cycle"]')).toBeVisible();
  await expect(status).not.toContainText('Warum?');
  await expect(page.locator('.projekt-summary')).toContainText('Ende nie');
  // Neither the list of predecessors nor the calculation gives the circle away.
  for (const id of ['A', 'B', 'C', 'D', 'E']) {
    await box(page, id).click();
    await expect(page.locator('.projekt-head h3')).toContainText(`${id} ·`);
    await expect(page.locator('.projekt-detail')).not.toContainText('Kreis');
  }
  // Break something else on purpose: that is explained at once.
  await page.locator('[data-key="pred-D"]').click();
  await expect(status.locator('[data-status^="missing-D-E"], [data-status="loose-E"]')).toContainText('Warum?');
  await page.locator('#lab-restart').click();
  await expect(status.locator('li')).toHaveCount(1);
  await expect(page.locator(`[data-edge="${fix.from}-${fix.to}"]`)).toBeAttached();
  await box(page, fix.to).click();
  await page.locator(`[data-key="pred-${fix.from}"]`).click();
  await expect(page.locator('#lab-debrief-title')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

test('calculate by hand: wrong values are explained, right ones solve', async ({ page }) => {
  const problems = watchProblems(page);
  await open(page, 'pr-b3');
  await box(page, 'A').click();
  await page.locator('#projekt-faz').fill('1');
  await page.locator('#projekt-check').click();
  await expect(page.locator('.projekt-wrong')).toContainText('startet bei 0');
  await page.locator('#projekt-faz').fill('abc');
  await expect(page.locator('#projekt-faz')).toHaveClass(/is-invalid/);
  const steps = await solution(page, 'pr-b3', 11);
  // Enter moves to the next field and from the last field to the next box.
  await page.locator('#projekt-faz').focus();
  for (const id of ['A', 'B', 'C', 'D', 'E']) {
    await expect(page.locator('.projekt-head h3')).toContainText(`${id} ·`);
    for (const field of ['faz', 'fez']) {
      await expect(page.locator(`#projekt-${field}`)).toBeFocused();
      await page.locator(`#projekt-${field}`).fill(String(steps.find((x) => x.id === id && x.field === field).value));
      await page.keyboard.press('Enter');
    }
  }
  await expect(page.locator('#lab-debrief-title')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

test('rescue: a useless measure is explained, the right ones save the date', async ({ page }) => {
  const problems = watchProblems(page);
  await open(page, 'pr-b5');
  await box(page, 'C').click();
  await page.getByRole('button', { name: /^Mehr Leute.* erhöhen$/ }).click();
  await expect(page.locator('[data-status="useless-C"]')).toContainText('keinen Tag früher');
  await page.locator('#lab-undo').click();
  await expect(page.locator('#projekt-cut')).toHaveValue('0');
  for (const step of await solution(page, 'pr-b5', 11)) {
    await box(page, step.id).click();
    await page.locator('#projekt-cut').fill(String(step.value));
  }
  await expect(page.locator('#lab-debrief-title')).toBeVisible();
  await page.locator('#projekt-tool-gantt').check();
  await expect(page.locator('.projekt-row')).toHaveCount(6);
  await expect(page.locator('.projekt-deadline')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

test('free building with the keyboard only', async ({ page }) => {
  const problems = watchProblems(page);
  await open(page, 'pr-f1');
  await page.locator('#projekt-add').focus();
  await page.keyboard.press('Enter');
  // The dock must leave the new box visible.
  await expect.poll(async () => {
    const [a, b] = [await box(page, 'D').boundingBox(), await page.locator('.projekt-dock').boundingBox()];
    return a.y + a.height <= b.y && a.y > 0;
  }).toBe(true);
  await page.locator('#projekt-pred').selectOption('B');
  await expect(page.locator('[data-edge="B-D"]')).toBeAttached();
  await page.locator('#projekt-rename').fill('Abnahme');
  await page.keyboard.press('Enter');
  await expect(box(page, 'D')).toContainText('Abnahme');
  await page.locator('#projekt-tool-view').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#projekt-tool-link')).toBeChecked();
  await expect(page.locator('#projekt-tool-link')).toBeFocused();
  await box(page, 'D').focus();
  await page.keyboard.press('Enter');
  await box(page, 'A').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('[data-status="cycle"]')).toContainText('Kreis');
  await expect(box(page, 'A')).toBeFocused();
  /** A mishap is seen and said once. */
  const mishap = async () => {
    await page.locator('#projekt-panne').click();
    await expect(page.locator('.projekt-note')).toContainText('länger als geplant');
    expect((await page.locator('p[aria-live="polite"].visually-hidden').textContent()).match(/länger als geplant/g)).toHaveLength(1);
  };
  await mishap(); // with a circle there is no message about it
  await page.locator('#lab-undo').click();
  await page.locator('#lab-undo').click();
  await expect(page.locator('[data-status="cycle"]')).toHaveCount(0);
  await mishap();
  await expect(page.locator('[data-status^="late-"]')).toBeVisible();
  await page.locator('#projekt-calc').click();
  await expect(page.locator('.projekt-summary')).toContainText('0 von 24');
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

test('calculating and building: neither boxes nor labels show the answer', async ({ page }) => {
  const problems = watchProblems(page);
  await open(page, 'pr-b3');
  for (const id of ['A', 'B', 'C', 'D', 'E']) {
    await expect(box(page, id)).toHaveAttribute('aria-label', /Dauer/);
    await expect(box(page, id)).not.toHaveAttribute('aria-label', /FAZ|FEZ|SAZ|SEZ|uffer|kritisch/);
    await expect(box(page, id)).not.toContainText('⚑');
  }
  await expect(page.locator('#projekt-tool-gantt')).toHaveCount(0);
  await box(page, 'B').click();
  await page.locator('.projekt-fold:not(.projekt-legend) summary').click();
  await expect(page.locator('.projekt-rules')).toContainText('FEZ = FAZ + Dauer.');
  await expect(page.locator('.projekt-rules')).not.toContainText(/= \d/);
  await open(page, 'pr-b2');
  await expect(page.locator('#lab-status [data-status="dur-C"]')).not.toContainText(/\d/);
  expect(problems).toEqual([]);
});

test('the dock says that it continues below, until the end is reached', async ({ page }) => {
  await open(page, 'pr-f1');
  await box(page, 'B').click();
  const more = page.locator('.projekt-more');
  await expect(more).toBeVisible();
  await page.locator('.projekt-detail').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(more).toBeHidden();
  await expect(page.locator('#projekt-remove')).toBeInViewport({ ratio: 1 });
  await page.locator('#projekt-next').click();
  await expect(more).toBeVisible();
});

test('phone in landscape: dock beside the plan, between header and tab bar', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  for (const [task, id, seen] of [['pr-b4', 'A', '#projekt-check'], ['pr-b2', 'A', '.projekt-summary'], ['pr-b5', 'D', '.projekt-summary']]) {
    await open(page, task);
    await box(page, id).click();
    await expect(page.locator(seen)).toBeInViewport({ ratio: 1 });
    await expect.poll(() => page.evaluate(([sel, boxId]) => {
      const rect = (q) => document.querySelector(q).getBoundingClientRect();
      const [head, tabs, target, plan, dock] = [rect('.app-header'), rect('.tabbar'), rect(sel), rect(`[data-key="box-${boxId}"]`), rect('.projekt-dock')];
      const free = (r) => r.top >= head.bottom - 1 && r.bottom <= tabs.top + 1;
      return free(target) && free(plan) && dock.left >= plan.right;
    }, [seen, id])).toBe(true);
    await expectNoHorizontalOverflow(page);
  }
});

const focused = (page) => page.evaluate(() => { const a = document.activeElement; return a.id || a.dataset.key || a.tagName; });

test('keyboard: the focus stays in the lab when the used control disappears', async ({ page }) => {
  await open(page, 'pr-f1');
  await box(page, 'C').press('Enter');
  await page.locator('.projekt-pred').first().press('Enter');
  expect(await focused(page)).toBe('H3');
  await expect(page.locator('.projekt-head h3')).toContainText('C ·');
  await expect(page.locator('.projekt-head h3')).toBeInViewport({ ratio: 1 });
  await page.locator('#projekt-remove').press('Enter');
  expect(await focused(page)).toBe('box-B');
  await page.locator('#projekt-tool-link').check();
  await box(page, 'A').press('Enter');
  await page.locator('#projekt-cancel').press('Enter');
  expect(await focused(page)).toBe('box-A');
  await page.locator('#projekt-tool-gantt').check();
  await page.locator('[data-key="bar-B"]').press('Enter');
  await page.locator('#projekt-close').press('Enter');
  expect(await focused(page)).toBe('bar-B');
});

test('a refused input shows the real value again', async ({ page }) => {
  await open(page, 'pr-f1');
  await box(page, 'B').click();
  for (const [id, label] of [['dur', 'Dauer in Tagen'], ['late', 'Verzögerung in Tagen']]) {
    const input = page.locator(`#projekt-${id}`);
    await input.fill('5');
    await input.fill('1,5');
    await expect(input).toHaveValue('5');
    await expect(page.locator('#toasts')).toContainText('nur ganze Tage');
    await page.getByRole('button', { name: `${label} erhöhen` }).click();
    await expect(input).toHaveValue('6');
  }
  await expect(box(page, 'B').locator('.projekt-dur')).toHaveText('12');
  await page.locator('#projekt-rename').fill('  ');
  await page.locator('#projekt-rename').blur();
  await expect(page.locator('#projekt-rename')).not.toHaveValue('  ');

  // The tap that leaves the name field counts as well.
  await page.locator('#projekt-rename').fill('Abnahme');
  await page.locator('#projekt-next').click();
  await expect(box(page, 'B')).toContainText('Abnahme');
  await expect(page.locator('.projekt-head h3')).toContainText('C ·');
  await page.locator('#projekt-rename').fill('Schulung');
  await page.keyboard.press('Tab');
  expect(await focused(page)).toBe('projekt-remove');
  await expect(page.locator('.projekt-head h3')).toHaveText('C · Schulung');
  await page.locator('#lab-undo').click();
  await expect(page.locator('.projekt-head h3')).not.toContainText('Schulung');
  await expect(page.locator('#projekt-rename')).not.toHaveValue('Schulung');

  await open(page, 'pr-b5');
  await box(page, 'C').click();
  await page.locator('#projekt-cut').fill('0,5');
  await expect(page.locator('#projekt-cut')).toHaveValue('0');
});

test('sheet: a value set back leaves no step, keeps the focus and stays the same after a reload', async ({ page }) => {
  for (const task of ['pr-r6', 'pr-r7', 'pr-r8']) {
    await open(page, task, 1);
    const [fix] = await solution(page, task, 1);
    const id = fix.id === 'A' ? 'B' : 'A';
    await box(page, id).click();
    const input = page.locator('#projekt-sez');
    const old = await input.inputValue();
    await input.fill(String(Number(old) + 1));
    await expect(page.locator('#lab-undo')).toBeEnabled();
    await input.press('Control+A');
    await input.pressSequentially(old);
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(old);
    await expect(page.locator('#lab-undo')).toBeDisabled();
    const before = await page.locator('.projekt-stage').innerText();
    await page.reload();
    await expect(box(page, id)).toBeVisible();
    expect(await page.locator('.projekt-stage').innerText()).toBe(before);
    await box(page, fix.id).click();
    await page.locator(`#projekt-${fix.field}`).fill(String(fix.value));
    await expect(page.locator('#lab-debrief-title')).toBeVisible();
    // On the phone the keyboard would cover „Auftrag gelöst!“.
    await expect(page.locator(`#projekt-${fix.field}`)).not.toBeFocused();
  }
});

test('Gantt chart: impossible values stay inside the page', async ({ page }) => {
  await open(page, 'pr-r8');
  for (const [id, field, value] of [['F', 'fez', '-99'], ['A', 'faz', '-99'], ['B', 'faz', '9999'], ['C', 'sez', '-9']]) {
    await box(page, id).click();
    await page.locator(`#projekt-${field}`).fill(value);
  }
  await box(page, 'B').click();
  const faz = page.locator('#projekt-faz');
  await expect(faz).toHaveValue('9999');
  expect(await faz.evaluate((x) => x.scrollWidth <= x.clientWidth)).toBe(true); // four digits can be read
  await page.locator('#projekt-tool-gantt').check();
  await expect(page.locator('.projekt-row')).not.toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  expect(await page.locator('.projekt-track > span').evaluateAll((list) => list.every((x) => {
    const [a, b] = [x.getBoundingClientRect(), x.parentElement.getBoundingClientRect()];
    return x.classList.contains('projekt-diamond') || (a.left >= b.left - 2 && a.right <= b.right + 2);
  }))).toBe(true);
});

test('names of the activities are never cut off, also with larger text', async ({ page }) => {
  for (const [width, size] of [[375, 100], [390, 120], [390, 130], [320, 130], [390, 200]]) {
    await page.setViewportSize({ width, height: 700 });
    for (const task of ['pr-b2', 'pr-b7', 'pr-f2']) {
      await gotoApp(page, './#/start');
      await page.evaluate((x) => { document.documentElement.style.fontSize = `${x}%`; }, size);
      await page.evaluate((x) => { location.hash = `#/werkstatt/projekt/${x}?seed=5`; }, task);
      await expect(box(page, 'A')).toBeVisible();
      expect(await page.locator('.projekt-stage .projekt-name').evaluateAll((list) => list.filter((x) => {
        const [a, b] = [x.firstChild.getBoundingClientRect(), x.getBoundingClientRect()];
        return a.height > b.height + 0.5 || a.width > b.width + 0.5;
      }).map((x) => x.textContent)), `${task} ${width} ${size}`).toEqual([]);
      await expectNoHorizontalOverflow(page);
    }
  }
});

test('a circle back to the first box is drawn completely', async ({ page }) => {
  await open(page, 'pr-b1', 5);
  await page.locator('#projekt-tool-link').check();
  await connect(page, 'A', 'C');
  await connect(page, 'C', 'A');
  await expect(page.locator('[data-edge="C-A"]')).toBeAttached();
  expect(await page.locator('[data-edge="C-A"]').evaluate((x) => x.getBBox().y)).toBeGreaterThanOrEqual(3);
});

test('a plan that never ends: the chip says so to screen readers too', async ({ page }) => {
  await open(page, 'pr-r3');
  await page.locator('#projekt-tool-link').check();
  await connect(page, 'F', 'A');
  await expect(page.locator('.projekt-chip.is-bad')).toHaveText('Ende nie ✗, Grenze nicht eingehalten');
});

test('the order of the boxes is the one after a reload, also after removing, adding and undo', async ({ page }) => {
  test.setTimeout(180_000);
  await open(page, 'pr-f1');
  const order = () => page.locator('.projekt-stage > .projekt-box').evaluateAll((list) => list.map((x) => x.dataset.key.slice(4)));
  await box(page, 'B').click();
  await page.locator('#projekt-remove').click();
  await page.locator('#lab-undo').click();
  expect(await order()).toEqual(['A', 'B', 'C']);
  let x = 5;
  const rnd = (n) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor((x / 2147483648) * n); };
  for (let round = 0; round < 4; round += 1) {
    for (let i = 0; i < 8; i += 1) {
      const step = rnd(4);
      const now = await order();
      if (step === 0) await page.locator('#projekt-add').click();
      else if (step === 1 && now.length > 1) {
        const target = box(page, now[rnd(now.length)]);
        if (await target.getAttribute('aria-pressed') === 'false') await target.press('Enter');
        await page.locator('#projekt-remove').click();
      } else if (await page.locator('#lab-undo').isEnabled()) await page.locator('#lab-undo').click();
    }
    const before = await order();
    await page.reload();
    await expect(page.locator('.projekt-stage > .projekt-box').first()).toBeVisible();
    expect(before, `round ${round}`).toEqual(await order());
  }
});

/** Runs in the page: random operation, then everything on screen as text. Real handlers, no waiting for scrolling. */
function installPlay() {
  const all = (q) => [...document.querySelectorAll(q)];
  window.playLab = (seed, steps) => {
    let x = seed;
    const rnd = (n) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor((x / 2147483648) * n); };
    const pick = (list) => list[rnd(list.length)];
    for (let i = 0; i < steps; i += 1) {
      const r = rnd(100);
      const fields = r >= 80 ? all('.projekt-dock :is(input, select)') : [];
      const group = r < 14 ? '#lab-undo' : r < 16 ? '#lab-restart' : r < 35 ? '.projekt-bench [data-key]' : '.projekt-bench :is(button, input, select)';
      const e = pick((fields.length ? fields : all(group)).filter((b) => !b.disabled && !b.closest('[hidden]')));
      if (!e) continue;
      e.focus();
      if (e.tagName === 'SELECT') { e.value = pick([...e.options]).value; e.dispatchEvent(new Event('change', { bubbles: true })); } else if (e.type === 'text') {
        e.value = pick(['', '-', '0', '1', '2', '3', '5', '8', '12', '-3', '1,5', '999', 'abc']);
        e.dispatchEvent(new Event('input', { bubbles: true }));
        e.dispatchEvent(new Event('change', { bubbles: true }));
        e.blur();
      } else e.click();
    }
    document.activeElement?.blur();
  };
  /** What is open: a selector for the tool and one for the box or bar. */
  window.openLab = () => {
    const tool = document.querySelector('[name=projekt-tool]:checked')?.id ?? null;
    const id = document.querySelector('.projekt-stage:not([hidden]) .is-from')?.dataset.key ?? document.querySelector('.projekt-head h3')?.textContent.split(' · ')[0];
    return [tool && `#${tool}`, id && (id.startsWith('box-') ? `[data-key="${id}"]` : `[data-key="${tool === 'projekt-tool-gantt' ? 'bar' : 'box'}-${id}"]`)].filter(Boolean);
  };
  window.reopenLab = (list) => { for (const q of list) document.querySelector(q).click(); document.activeElement?.blur(); };
  window.readLab = () => all('#lab-goals, #lab-status, .projekt-bench').flatMap((part) => {
    const copy = part.cloneNode(true);
    const fields = [...part.querySelectorAll('input, select')].map((f) => `${f.id}=${f.type === 'radio' ? f.checked : f.value}`);
    // By design: hidden views are drawn when shown, the last note and the scroll hint are transient.
    copy.querySelectorAll('[hidden], .projekt-note, .projekt-more').forEach((e) => e.remove());
    copy.querySelectorAll('[aria-invalid=false]').forEach((e) => e.removeAttribute('aria-invalid'));
    copy.querySelectorAll('[class=""]').forEach((e) => e.removeAttribute('class'));
    return [...copy.innerHTML.replace(/></g, '>\n<').split('\n'), ...fields];
  });
  window.tourLab = () => {
    document.querySelector('#projekt-tool-view')?.click();
    document.querySelector('#projekt-close')?.click();
    const out = [];
    for (const key of all('.projekt-stage > .projekt-box').map((b) => b.dataset.key)) {
      document.querySelector(`[data-key="${key}"]`).click();
      out.push(...window.readLab());
    }
    for (const id of ['gantt', 'link']) { document.querySelector(`#projekt-tool-${id}`)?.click(); out.push(...window.readLab()); }
    return out;
  };
}

test('after any steps the screen, open dock included, is the one built from the state', async ({ page }) => {
  const problems = watchProblems(page);
  await page.addInitScript(installPlay);
  for (const [task, seed, steps] of [['pr-f1', 39, 60], ['pr-f2', 20, 70], ['pr-b6', 6, 60], ['pr-r1', 7, 40], ['pr-r7', 8, 40]]) {
    await open(page, task, seed);
    const before = await page.evaluate(([s, n]) => {
      window.playLab(s, n);
      const where = window.openLab();
      return { where, now: window.readLab(), tour: window.tourLab() };
    }, [seed, steps]);
    await page.reload();
    await expect(page.locator('.projekt-box').first()).toBeAttached();
    const after = await page.evaluate((where) => { window.reopenLab(where); return { now: window.readLab(), tour: window.tourLab() }; }, before.where);
    expect(before.now, `${task} ${seed}: open at ${before.where}`).toEqual(after.now);
    expect(before.tour, `${task} ${seed}: every box`).toEqual(after.tour);
    await page.evaluate(() => localStorage.removeItem('prueffit.labs'));
  }
  expect(problems).toEqual([]);
});

test('calculating by hand: the open dock follows the duration, the circle note and typing go on', async ({ page }) => {
  await open(page, 'pr-f1', 5);
  await page.locator('#projekt-calc').click();
  await box(page, 'A').click();
  const plus = page.getByRole('button', { name: 'Dauer in Tagen erhöhen' });
  await plus.click();
  await expect(page.locator('.projekt-entry > .projekt-field').nth(1)).toHaveText('Dauer3');
  await expect(box(page, 'A').locator('.projekt-dur')).toHaveText('3');
  await page.locator('#projekt-calc').click();
  // D → B → C: C would close a circle as predecessor of D, but only as long as B → C is there.
  await page.locator('#projekt-add').click();
  await box(page, 'B').click();
  await page.locator('#projekt-pred').selectOption('D');
  await box(page, 'C').click();
  await page.locator('#projekt-pred').selectOption('B');
  await box(page, 'D').click();
  const note = page.locator('#projekt-pred option', { hasText: 'ergibt einen Kreis' });
  await expect(note).toHaveCount(2);
  await page.locator('#lab-undo').click();
  await expect(note).toHaveText(['B Vorgang B (ergibt einen Kreis)']);
  await page.locator('#projekt-close').click();
  await page.locator('#projekt-tool-link').check();
  await box(page, 'A').click();
  await page.locator('#projekt-add').click();
  await expect(page.locator('.projekt-box.is-from')).toHaveCount(0);
});

test('typing a duration goes on although the choice of measures changes with it', async ({ page }) => {
  await open(page, 'pr-f2', 5);
  await box(page, 'F').click();
  const field = page.locator('#projekt-dur');
  await field.fill('');
  await field.pressSequentially('12');
  await expect(field).toHaveValue('12');
  await expect(box(page, 'F').locator('.projekt-dur')).toHaveText('12');
});

test('the first tap after filling a field works: box, dock button, arrow, bar, tool', async ({ page }, info) => {
  test.setTimeout(180_000);
  const tap = (target) => (info.project.use.hasTouch ? target.tap() : target.click());
  const title = page.locator('.projekt-head h3');
  const tool = (id) => page.locator('label', { has: page.locator(`#projekt-tool-${id}`) });
  const targets = {
    box: [() => box(page, 'C'), () => expect(title).toHaveText(/^C ·/)],
    next: [() => page.locator('#projekt-next'), () => expect(title).toHaveText(/^C ·/)],
    close: [() => page.locator('#projekt-close'), () => expect(title).toHaveCount(0)],
    arrow: [() => page.locator('[data-key="pred-A"]'), () => expect(page.locator('[data-edge="A-B"]')).toHaveCount(0)],
    link: [() => tool('link'), () => expect(page.locator('#projekt-tool-link')).toBeChecked()],
    bar: [() => page.locator('[data-key="bar-C"]'), () => expect(title).toHaveText(/^C ·/)],
  };
  await open(page, 'pr-f1', 5);
  // Every target after the name, the redrawn ones also after a number.
  for (const [field, text, names] of [['rename', 'Neuer Name', Object.keys(targets)], ['dur', '14', ['box', 'arrow', 'bar']]]) {
    for (const name of names) {
      const [target, works] = targets[name];
      await test.step(`${field} → ${name}`, async () => {
        await tap(tool(name === 'bar' ? 'gantt' : 'view'));
        if (!/^B ·/.test(await title.textContent({ timeout: 200 }).catch(() => ''))) await tap(page.locator(name === 'bar' ? '[data-key="bar-B"]' : '[data-key="box-B"]'));
        await expect(title).toHaveText(/^B ·/);
        const input = page.locator(`#projekt-${field}`);
        await tap(input);
        await input.press('ControlOrMeta+A');
        await page.keyboard.type(text);
        await tap(target());
        await works();
        while (await page.locator('#lab-undo').isEnabled()) await page.locator('#lab-undo').click();
      });
    }
  }
  // Calculating by hand: the typed value counts and the tap too.
  await tap(page.locator('#projekt-calc'));
  if (!/^B ·/.test(await title.textContent({ timeout: 200 }).catch(() => ''))) await tap(box(page, 'B'));
  await tap(page.locator('#projekt-faz'));
  await page.keyboard.type('2');
  await tap(page.locator('#projekt-check'));
  await expect(page.locator('.projekt-note')).toHaveText('Alles richtig, was du bisher eingetragen hast.');
  await tap(page.locator('#projekt-fez'));
  await page.keyboard.type('5');
  await tap(box(page, 'C'));
  await expect(title).toHaveText(/^C ·/);
});

test('renaming: one step for "Rückgängig", an emptied field keeps the old name', async ({ page }) => {
  await open(page, 'pr-f1', 5);
  await box(page, 'B').click();
  const name = page.locator('#projekt-rename');
  await name.click();
  for (let i = 'Vorgang B'.length; i > 0; i -= 1) await name.press('End').then(() => name.press('Backspace'));
  await name.blur();
  await expect(name).toHaveValue('Vorgang B');
  await expect(page.locator('#lab-undo')).toBeDisabled();
  await name.fill('');
  await name.pressSequentially('Neuer Server');
  await expect(name).toHaveValue('Neuer Server');
  await expect(box(page, 'B')).toContainText('Neuer Server');
  await page.locator('#lab-undo').click();
  await expect(name).toHaveValue('Vorgang B');
  await expect(page.locator('#lab-undo')).toBeDisabled();
});

test('stepping backwards and around: the chosen box is between header and dock', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  for (const [task, from, taps] of [['pr-b3', 'E', ['#projekt-prev', '#projekt-prev']], ['pr-b6', null, ['#projekt-prev', '#projekt-next']]]) {
    await open(page, task, 5);
    await box(page, from ?? 'A').click();
    for (const tap of taps) await page.locator(tap).click();
    await expect.poll(() => page.evaluate(() => {
      const at = (find) => document.querySelector(find).getBoundingClientRect();
      const chosen = at('.projekt-box[aria-pressed="true"]');
      return chosen.top >= at('header').bottom && chosen.bottom <= at('.projekt-dock').top;
    }), task).toBe(true);
  }
});

test('keyboard: whatever has the focus is not behind the dock', async ({ page }, info) => {
  if (info.project.name === 'desktop-chromium') await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, 'pr-r1', 5);
  /** Presses the key until the focus is in the dock or above the lab; every stop must be uncovered. */
  const walk = async (key) => {
    const seen = [];
    for (let i = 0; i < 20; i += 1) {
      await page.keyboard.press(key);
      const at = await page.evaluate(async () => {
        await new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); });
        const e = document.activeElement;
        if (!e.closest('.projekt-bench') || e.closest('.projekt-dock')) return null;
        const [a, d] = [e.getBoundingClientRect(), document.querySelector('.projekt-dock').getBoundingClientRect()];
        const covered = a.bottom > d.top && a.top < d.bottom && a.right > d.left && a.left < d.right;
        return { name: e.dataset.key || e.id || e.tagName, covered: covered || a.top < 0 || a.bottom > window.innerHeight };
      });
      if (!at) break;
      seen.push(at);
    }
    expect(seen.filter((x) => x.covered)).toEqual([]);
    return seen;
  };
  await box(page, 'B').press('Enter');
  const down = await walk('Tab');
  expect(down.map((x) => x.name)).toEqual(['box-C', 'box-D', 'box-E', 'SUMMARY']);
  await page.locator('#projekt-prev').focus();
  expect((await walk('Shift+Tab')).length).toBeGreaterThan(5);
  await page.locator('#projekt-tool-gantt').check();
  await page.locator('[data-key="bar-B"]').press('Enter');
  expect((await walk('Tab')).length).toBeGreaterThanOrEqual(4);
});

test('free mode: the milestone sign follows the duration, in both directions', async ({ page }) => {
  await open(page, 'pr-f2', 5);
  await expect(box(page, 'G')).toContainText('◆');
  await box(page, 'G').click();
  await page.locator('#projekt-dur').fill('4');
  await expect(box(page, 'G')).not.toContainText('◆');
  await expect(box(page, 'G')).toHaveAttribute('aria-label', /Dauer 4 Tage/);
  await box(page, 'A').click();
  await page.locator('#projekt-dur').fill('0');
  await expect(box(page, 'A')).toContainText('◆');
  await expect(box(page, 'A')).toHaveAttribute('aria-label', /Meilenstein/);
});

test('own values with a circle in the plan: nothing is called wrong, the check says why', async ({ page }) => {
  await open(page, 'pr-f1');
  await page.locator('#projekt-calc').click();
  await box(page, 'A').click();
  await page.locator('#projekt-faz').fill('0');
  await page.locator('#projekt-check').click();
  await expect(box(page, 'A').locator('.is-ok')).toHaveCount(1);
  await page.locator('#projekt-pred').selectOption('B');
  await expect(box(page, 'A').locator('.is-wrong, .is-ok')).toHaveCount(0);
  await page.locator('#projekt-faz').fill('1');
  await page.locator('#projekt-check').click();
  await expect(page.locator('#lab-bench')).toContainText('Solange der Plan einen Kreis hat');
  await expect(box(page, 'A').locator('.is-wrong, .is-ok')).toHaveCount(0);
});

test('with a penalty being late is no broken limit, only the sum is', async ({ page }) => {
  await open(page, 'pr-b7', 5);
  await expect(page.locator('.projekt-chip', { hasText: 'Ende' })).toHaveText(/^Ende Tag \d+ \/ \d+$/);
  await expect(page.locator('.projekt-chip', { hasText: 'Kosten + Strafe' })).toContainText('✗');
});

test('„Prüfen“ at the top of the page: the answer comes into view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await open(page, 'pr-b3', 9);
  await page.locator('#projekt-check').click({ position: { x: 20, y: 8 } });
  const note = page.locator('.projekt-note');
  await expect(note).toHaveText('Trag zuerst etwas ein.');
  await expect.poll(async () => { const box = await note.boundingBox(); return box.y + box.height; }).toBeLessThanOrEqual(604);
});

test('„Neu starten“ taken back in the toast with the keyboard: the focus stays in the lab', async ({ page }) => {
  await open(page, 'pr-r1');
  await box(page, 'E').click();
  await page.locator('[data-key="pred-D"]').click();
  await page.locator('#lab-restart').press('Enter');
  await page.locator('.toast button').press('Enter');
  await expect(page.locator('#lab-bench')).toBeFocused();
  await expect(page.locator('#lab-restart')).toBeEnabled();
});

test('typing the solution keeps the plan in sight', async ({ page }) => {
  for (const [width, height] of [[390, 664], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await open(page, 'pr-r6', 17);
    await box(page, 'D').click();
    await page.locator('#projekt-faz').press('ControlOrMeta+a');
    const before = await page.evaluate(() => window.scrollY);
    await page.keyboard.type('7');
    await expect(page.locator('#lab-bench')).toBeFocused();
    await page.waitForTimeout(100); // the jump came one frame later
    expect(Math.abs(await page.evaluate(() => window.scrollY) - before), `${width}`).toBeLessThan(5);
    await page.evaluate(() => localStorage.removeItem('prueffit.labs'));
    await page.goto('about:blank');
  }
});

test('numbers of four digits: boxes and axis of the Gantt chart stay readable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, 'pr-r6', 5);
  await box(page, 'A').click();
  await page.locator('#projekt-faz').fill('9999');
  await expect(box(page, 'A')).toContainText('10002');
  expect(await page.locator('.projekt-stage .projekt-cell').evaluateAll((list) => list.filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.textContent))).toEqual([]);
  await page.locator('#projekt-tool-gantt').check();
  const lefts = await page.locator('.projekt-axis span').evaluateAll((list) => list.map((x) => { const r = x.getBoundingClientRect(); return [r.left, r.right]; }));
  expect(lefts.length).toBeGreaterThan(3);
  expect(lefts.every(([left], i) => !i || left >= lefts[i - 1][1])).toBe(true);
});

/** Lines of the boxes in which two numbers touch or one touches the frame, measured at the digits themselves. */
const crowded = (page) => page.locator('.projekt-stage .projekt-line').evaluateAll((lines) => lines.flatMap((line) => {
  const frame = line.getBoundingClientRect();
  const texts = [...line.querySelectorAll('.projekt-cell')].filter((x) => x.textContent).map((x) => {
    const r = document.createRange();
    r.selectNodeContents(x);
    return r.getBoundingClientRect();
  });
  const edges = [frame.left, ...texts.flatMap((r) => [r.left, r.right]), frame.right];
  return edges.some((x, k) => k % 2 && x - edges[k - 1] < 2) ? [line.textContent] : [];
}));

for (const width of [320, 375, 390, 402, 412, 430, 440]) {
  test(`numbers of three digits stand apart and in their box at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page, 'pr-f1', 5);
    for (const id of ['A', 'B', 'C']) { await box(page, id).click(); await page.locator('#projekt-dur').fill('60'); }
    await expect(page.locator('.projekt-stage')).toContainText('120');
    await page.locator('#lab-bench button', { hasText: 'Vorgang' }).first().click(); // a loose one has buffers of three digits, too
    await expect(page.locator('.projekt-stage')).toContainText('119|119');
    expect(await crowded(page), `${width}`).toEqual([]);
    await box(page, 'C').click();
    await page.locator('#projekt-dur').fill('5');
    await expect(page.locator('.projekt-stage')).toContainText('55|55');
    expect(await crowded(page), `${width}, C = 5`).toEqual([]);
    // Typing errors of three digits in every field.
    await open(page, 'pr-b4', 3);
    await box(page, 'A').click();
    for (const f of ['faz', 'fez', 'saz', 'sez', 'gp', 'fp']) if (await page.locator(`#projekt-${f}`).count()) await page.locator(`#projekt-${f}`).fill('100');
    await page.locator('#projekt-check').click();
    expect(await crowded(page), `${width}, own calculation`).toEqual([]);
  });
}

test('calculating by hand: „Prüfen“ after the last right number tells that the task is solved', async ({ page }) => {
  await open(page, 'pr-b4', 3);
  const steps = await solution(page, 'pr-b4', 3);
  const last = steps.at(-1);
  for (const { id, field, value } of steps) {
    if (!(await page.locator('.projekt-dock').textContent()).includes(`${id} ·`)) await box(page, id).click();
    await page.locator(`#projekt-${field}`).fill(String(value));
  }
  await expect(page.locator(`#projekt-${last.field}`)).toHaveValue(String(last.value));
  await page.locator('#projekt-check').click();
  await expect(page.locator('.projekt-note')).toHaveText('Alle Felder sind richtig. Auftrag gelöst!');
  await page.locator('.toast').getByRole('button', { name: 'Auflösung' }).click();
  await expect(page.locator('#lab-debrief-title')).toBeInViewport();
  await expect(page.locator('#lab-debrief-title')).toBeFocused();
  // Taking a step back is said, too: the old sentence no longer fits.
  await page.locator('#lab-undo').click();
  await expect(page.locator('.visually-hidden[aria-live]').filter({ hasText: 'Letzter Schritt' })).toContainText('Letzter Schritt zurückgenommen.');
});

test('calculating by hand: „Prüfen“ after the shown solution does not call the task solved', async ({ page }) => {
  await open(page, 'pr-b4', 3);
  for (let i = 0; i < 3; i += 1) await page.locator('#lab-hint-next').click();
  await page.locator('#lab-demo').click();
  await expect(page.locator('#lab-debrief-title')).toHaveText('So sieht die Lösung aus');
  if (!(await page.locator('#projekt-check').isVisible())) await box(page, 'A').click();
  await page.locator('#projekt-check').click();
  await expect(page.locator('.projekt-note')).toHaveText('Alle Felder sind richtig.');
});

test('bar chart and network plan mark the same activities as critical', async ({ page }) => {
  const flagged = (selector) => page.locator(selector).evaluateAll((list) => list.filter((x) => /, kritisch(,|$)/.test(x.getAttribute('aria-label'))).map((x) => x.dataset.key.split('-')[1]).sort());
  for (const task of ['pr-r6', 'pr-r7', 'pr-r8', 'pr-b2']) {
    await open(page, task, 8);
    const plan = await flagged('.projekt-box');
    expect(plan.length, task).toBeGreaterThan(0);
    await page.locator('#projekt-tool-gantt').check();
    await expect(page.locator('.projekt-row').first()).toBeVisible();
    expect(await flagged('.projekt-row'), task).toEqual(plan);
    await expect(page.locator('.projekt-row', { has: page.locator('.projekt-diamond') }), task).toHaveCount(await page.locator('.projekt-row[aria-label*="Meilenstein"]').count());
    expect(await page.locator('.projekt-row :is(.projekt-work, .projekt-diamond).is-critical').count(), task).toBe(plan.length);
  }
});

test('screen readers hear of a drawn arrow that causes no other news', async ({ page }) => {
  await open(page, 'pr-b1', 5);
  const live = page.locator('p[aria-live="polite"].visually-hidden');
  await page.locator('#projekt-tool-link').check();
  await connect(page, 'A', 'B');
  await connect(page, 'B', 'A');
  await connect(page, 'B', 'D');
  await expect(live).toContainText('Pfeil B → D gezeichnet.');
});

test('„Prüfen“ twice: every answer is announced once', async ({ page }) => {
  await open(page, 'pr-b3', 5);
  const live = page.locator('p[aria-live="polite"].visually-hidden');
  const check = page.getByRole('button', { name: 'Prüfen', exact: true });
  await check.click();
  await check.click();
  await expect(live).toHaveText('Trag zuerst etwas ein.');
  await box(page, 'A').click();
  await page.locator('#projekt-faz').fill('77');
  await check.click();
  await check.click();
  await expect(live).toHaveText('1 Feld stimmt noch nicht (✗).');
});

test('calculating by hand: Enter does not leave a field with a wrong entry', async ({ page }) => {
  await open(page, 'pr-b3', 44);
  await box(page, 'A').click();
  const field = page.locator('#projekt-fez');
  await field.fill('4,5');
  await field.press('Enter');
  await expect(page.locator('#toasts')).toContainText('ganze Zahl');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('4,5');
});

test('„Selbst rechnen“ while connecting: the next tap opens the fields; a removed predecessor is confirmed', async ({ page }) => {
  await open(page, 'pr-f1', 4);
  await page.locator('#projekt-tool-link').check();
  await box(page, 'A').click(); // an arrow already begun
  await page.locator('#projekt-calc').click();
  await box(page, 'B').click();
  await expect(page.locator('#projekt-faz')).toBeVisible();
  const chip = page.locator('.projekt-pred').first();
  const from = (await chip.textContent()).trim()[0];
  await chip.click();
  await expect(page.locator('[aria-live]', { hasText: `Pfeil ${from} → B gelöst.` })).toHaveCount(1);
  const note = page.locator('.projekt-note');
  await expect(note).toHaveText(`Pfeil ${from} → B gelöst.`);
  await page.locator('#projekt-pred').selectOption(from);
  await expect(note).toHaveText(`Pfeil ${from} → B gezeichnet.`);
  await box(page, 'C').click();
  await expect(note).toHaveCount(0); // and not at another activity
});

test('the box says what its pills show: delay, saved days, contractor', async ({ page }) => {
  await open(page, 'pr-b6', 1);
  await expect(box(page, 'C')).toHaveAttribute('aria-label', /davon 3 Tage Verzögerung/);
  await box(page, 'C').click();
  await page.locator('#projekt-ext').click();
  await expect(box(page, 'C')).toHaveAttribute('aria-label', /an die Fremdfirma vergeben/);
  await expect(box(page, 'C')).not.toHaveAttribute('aria-label', /Verzögerung/); // the contractor starts afresh
});

test('a mishap never hits an activity the contractor has taken over', async ({ page }) => {
  await open(page, 'pr-f2', 5);
  await box(page, 'B').click();
  await page.locator('#projekt-ext').click();
  await page.evaluate(() => { Math.random = () => 0.2; }); // the second activity in the list
  await page.locator('#projekt-panne').click();
  await expect(page.locator('[data-status="late-C"]')).toBeVisible();
  await expect(page.locator('[data-status="late-B"]')).toHaveCount(0);
});
