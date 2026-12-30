import { test, expect } from 'playwright/test';
import { watchProblems, expectNoHorizontalOverflow, gotoApp } from './helpers.js';

const node = (page, id) => page.locator(`[data-node="${id}"]`);
const tool = (page, name) => page.locator('.netzwerk-bar label', { hasText: name }).click();
const tab = (page, name) => page.locator('.netzwerk-panel .segmented label', { hasText: name }).first().click();
const solved = (page) => expect(page.locator('#lab-debrief-title')).toHaveText(/^Gelöst/);

async function openTask(page, id, seed = 5) {
  await gotoApp(page, `./#/werkstatt/netzwerk/${id}?seed=${seed}`);
  await expect(page.locator('.netzwerk-table')).toBeVisible();
}

/** Variant data straight from the simulation: values of the texts and the stored solution. */
const variant = (page, id, seed = 5) => page.evaluate(async ([taskId, s]) => {
  const { lab } = await import('./js/labs/netzwerk.js');
  const { tasks } = await (await fetch('./data/labs/netzwerk.json')).json();
  return lab.create(tasks.find((t) => t.id === taskId), s);
}, [id, seed]);

async function setAddress(page, id, { ip, mask, gw = '', dns = '' }) {
  await tool(page, 'Einstellen');
  await node(page, id).click();
  if (await page.locator('.netzwerk-panel').getByText('Konsole', { exact: true }).count()) await tab(page, 'Adresse');
  await tab(page, 'Feste Adresse');
  const panel = page.locator('#netzwerk-panel');
  await panel.getByLabel('IP-Adresse', { exact: true }).fill(ip);
  await panel.getByLabel('Subnetzmaske').fill(mask);
  await panel.getByLabel('Standardgateway').fill(gw);
  await panel.getByLabel('DNS-Server').fill(dns);
  await panel.getByRole('button', { name: 'Übernehmen' }).click();
}

test('Netzwerk-Labor: first order by tapping, ping with packet, reload keeps the state', async ({ page }) => {
  const problems = watchProblems(page);
  await openTask(page, 'netz-b1');
  const { vars } = await variant(page, 'netz-b1');
  await expectNoHorizontalOverflow(page);

  await tool(page, 'Kabel');
  await node(page, 'pc2').click();
  await expect(page.locator('#netzwerk-note')).toContainText('zweite Gerät');
  await node(page, 'sw').click();
  await expect(page.locator('#lab-goals li.is-ok')).toHaveCount(1);

  await page.reload();
  await expect(page.locator('.netzwerk-cable')).toHaveCount(2);

  // Broadcast address: refused with a reason, nothing changes.
  await setAddress(page, 'pc2', { ip: vars.ip2.replace(/\d+$/, '255'), mask: '/24' });
  await expect(page.locator('.netzwerk-field-note.is-error')).toContainText('Broadcastadresse');
  await setAddress(page, 'pc2', { ip: vars.ip2.replaceAll('.', ','), mask: '255.255.255.0' });
  await expect(page.locator('#lab-goals li.is-ok')).toHaveCount(2);

  // Only the ping itself solves the order, and its result stays.
  await tool(page, 'Ping');
  await node(page, 'pc2').click();
  await node(page, 'pc1').click();
  await solved(page);
  await expect(page.locator('#netzwerk-result h2')).toHaveText('✓ Antwort');
  const toast = await page.locator('.toast').last().boundingBox();
  const head = await page.locator('#netzwerk-result h2').boundingBox();
  expect(head.y + head.height).toBeLessThanOrEqual(toast.y);
  await expect(page.locator('.netzwerk-end.is-good')).toBeAttached();
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

test('Netzwerk-Labor: wrong gateway is found with the console and repaired', async ({ page }) => {
  const problems = watchProblems(page);
  await openTask(page, 'netz-r3');
  const { vars, solution: [fix] } = await variant(page, 'netz-r3');
  await expect(page.locator('#lab-status .is-bad')).toHaveCount(1);
  await expect(page.locator('#lab-status')).not.toContainText('Warum?');

  await node(page, fix.node).click();
  await tab(page, 'Konsole');
  const out = page.locator('#netzwerk-out');
  await page.getByRole('button', { name: 'ipconfig', exact: true }).click();
  await expect(out).toContainText(vars.wrong);
  await page.getByRole('button', { name: 'ping 9.9.9.9 (Internet)' }).click();
  await expect(out).toContainText('Zielhost nicht erreichbar.');
  await page.locator('#netzwerk-line').fill('nslookup server.firma.internal');
  await page.locator('#netzwerk-line').press('Enter');
  await expect(out).toContainText('Name:    server.firma.internal');

  await setAddress(page, fix.node, { ip: fix.ip, mask: `/${fix.prefix}`, gw: vars.right, dns: fix.dns });
  await solved(page);
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

test('Netzwerk-Labor: break the finished company, undo and restart', async ({ page }) => {
  const problems = watchProblems(page);
  await openTask(page, 'netz-f2');
  await expect(page.locator('[data-status="internet"]')).toContainText('Gast 1');
  await tool(page, 'Kabel');
  await node(page, 'router').click();
  await node(page, 'sw').click();
  await expect(page.locator('[data-status="internet"]')).toHaveCount(0);
  await expect(page.locator('[data-status="apipa-g1"]')).toContainText('169.254.');

  await page.locator('#lab-undo').click();
  await expect(page.locator('[data-status="internet"]')).toBeVisible();

  await tool(page, 'Einstellen');
  await node(page, 'printer').click();
  await page.locator('#netzwerk-remove').click();
  await expect(node(page, 'printer')).toHaveCount(0);
  await tool(page, 'Gerät');
  await page.locator('.netzwerk-panel label', { hasText: 'Switch' }).click();
  await page.locator('[data-cell]').first().click();
  await expect(page.locator('[data-node]')).toHaveCount(9);
  await page.locator('#lab-restart').click();
  await expect(node(page, 'printer')).toHaveCount(1);
  await expect(page.locator('#lab-restart')).toBeDisabled();
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

test('Netzwerk-Labor: usable with the keyboard only', async ({ page }) => {
  await openTask(page, 'netz-b1');
  await page.locator('#netzwerk-mode-cable').focus();
  await page.keyboard.press('Space');
  await node(page, 'pc2').focus();
  await page.keyboard.press('Enter');
  await expect(node(page, 'pc2')).toBeFocused();
  await expect(node(page, 'pc2')).toHaveAttribute('aria-pressed', 'true');
  await node(page, 'sw').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.netzwerk-cable')).toHaveCount(2);
});

/** Waits until a smooth scroll has ended, then the box of the element and the free area between header and tab bar. */
async function inSight(page, selector) {
  await expect(async () => {
    const [box, top] = await page.evaluate((s) => [document.querySelector(s).getBoundingClientRect().toJSON(), document.querySelector('.app-header').getBoundingClientRect().bottom], selector);
    expect(box.top).toBeGreaterThanOrEqual(top - 1);
    expect(box.bottom).toBeLessThanOrEqual(page.viewportSize().height);
  }).toPass({ timeout: 4000 });
}

test('Netzwerk-Labor: moving, console output and conflicts show where you look', async ({ page }) => {
  const problems = watchProblems(page);
  await openTask(page, 'netz-b1', 6);
  const { vars, state } = await variant(page, 'netz-b1', 6);
  await node(page, 'pc1').click();
  await page.locator('#netzwerk-move').click();
  await inSight(page, '#netzwerk-note');
  await inSight(page, '[data-cell="0-0"]');
  await page.locator('[data-cell="0-0"]').click();

  // Low window, as with the keyboard open: what was typed is answered in sight.
  await tab(page, 'Konsole');
  await page.setViewportSize({ width: page.viewportSize().width, height: 508 });
  await page.locator('#netzwerk-line').fill('ping 9.9.9.9');
  await page.locator('#netzwerk-line').press('Enter');
  await expect(page.locator('#netzwerk-out')).toContainText('Ping wird ausgeführt');
  await inSight(page, '#netzwerk-out');
  await inSight(page, '#netzwerk-line');

  // Same address twice: said right below the button.
  await tool(page, 'Kabel');
  await node(page, 'pc2').click();
  await node(page, 'sw').click();
  await setAddress(page, 'pc2', { ip: vars.ip1, mask: '/24' });
  await expect(page.locator('.netzwerk-saved.is-warn')).toContainText('Adresskonflikt');
  await setAddress(page, 'pc2', { ip: vars.ip2, mask: '/24' });
  await expect(page.locator('.netzwerk-saved')).toHaveCount(1);
  expect(state.sent).toBe(false);

  // The choice of the new device is above the table.
  await tool(page, 'Gerät');
  const [choice, table] = [await page.locator('.netzwerk-add').boundingBox(), await page.locator('.netzwerk-table').boundingBox()];
  expect(choice.y + choice.height).toBeLessThanOrEqual(table.y);
  await expectNoHorizontalOverflow(page);
  expect(problems).toEqual([]);
});

/** Lamps and VLAN labels that touch a name, an address, a warning sign, an icon or each other. */
const covered = (page) => page.evaluate(() => {
  const box = (e) => ({ e, r: e.getBoundingClientRect() });
  const signs = [...document.querySelectorAll('.netzwerk-lamp, .netzwerk-vlan-box')].map(box);
  const rest = [...document.querySelectorAll('.netzwerk-name, .netzwerk-addr, .netzwerk-badge circle, .netzwerk-dev')].map(box);
  const name = (e) => e.closest('[data-node]')?.getAttribute('aria-label') ?? e.getAttribute('class');
  return signs.flatMap((a, i) => [...rest, ...signs.slice(i + 1)]
    .filter((b) => Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 1.5 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 1.5)
    .map((b) => `${name(a.e)} / ${b.e.getAttribute('class')} ${name(b.e)}`));
});

test('Netzwerk-Labor: lamps and VLAN labels cover no name, address or warning sign', async ({ page }) => {
  for (const [id, seed] of [['netz-b6', 5], ['netz-f2', 5], ['netz-r8', 4], ['netz-r9', 5], ['netz-b4', 5]]) {
    await openTask(page, id, seed);
    await expect(page.locator('h1')).toHaveText(await page.evaluate(async (t) => (await (await fetch('./data/labs/netzwerk.json')).json()).tasks.find((x) => x.id === t).title, id));
    expect(await covered(page), id).toEqual([]);
  }
  await openTask(page, 'netz-f1');
  await expect(page.locator('h1')).toHaveText('Leerer Tisch');
  for (const [kind, cell] of [['Switch', '1-1'], ['PC', '0-3'], ['Server', '2-3']]) {
    await tool(page, 'Gerät');
    await page.locator('.netzwerk-add label', { hasText: kind }).click();
    await page.locator(`[data-cell="${cell}"]`).click();
  }
  const [sw, pc, server] = await page.locator('[data-node]').evaluateAll((all) => all.map((n) => n.dataset.node).slice(2)); // after internet and router
  await tool(page, 'Kabel');
  for (const other of [pc, server]) {
    await node(page, sw).click();
    await node(page, other).click();
  }
  await expect(page.locator('.netzwerk-cable')).toHaveCount(3);
  expect(await covered(page)).toEqual([]);
});

test('Netzwerk-Labor: the focus never falls out of the lab when the pressed button disappears', async ({ page }) => {
  await openTask(page, 'netz-f2');
  const press = async (button) => { await button.focus(); await page.keyboard.press('Enter'); };
  const focus = (selector) => expect(page.locator(selector)).toBeFocused();
  await node(page, 'server').click();
  await tab(page, 'Konsole');
  for (const cmd of ['ipconfig', 'ipconfig /all']) {
    await press(page.getByRole('button', { name: cmd, exact: true }));
    await focus(`[data-key="run-${cmd}"]`);
  }
  await tab(page, 'DNS');
  await press(page.getByRole('button', { name: /löschen$/ }).first());
  await focus('#netzwerk-panel');
  await node(page, 'router').click();
  await tab(page, '+ VLAN');
  await page.locator('#netzwerk-sub-vlan').selectOption('50');
  await press(page.locator('#netzwerk-sub-apply'));
  await focus('#netzwerk-panel');
  await press(page.getByRole('button', { name: 'Schnittstelle löschen' }));
  await expect(page.locator('.toast')).toContainText('am Router gelöscht.');
  await focus('#netzwerk-panel');
  await node(page, 'printer').click();
  await press(page.locator('#netzwerk-remove'));
  await focus('#netzwerk-board');
  await tool(page, 'Ping');
  await node(page, 'pc1').click();
  await node(page, 'server').click();
  await press(page.getByRole('button', { name: /^Konsole von/ }));
  await focus('#netzwerk-panel');
});

test('Netzwerk-Labor: a new VLAN interface does not take over the input of a removed one', async ({ page }) => {
  await openTask(page, 'netz-b6');
  await node(page, 'router').click();
  const add = async (vlan) => {
    await tab(page, '+ VLAN');
    await page.locator('#netzwerk-sub-vlan').selectOption(vlan);
    await page.locator('#netzwerk-sub-apply').click();
  };
  const ip = page.locator('[id^="netzwerk-router-if"][id$="-ip"]');
  await add('10');
  await ip.fill('10.0.10.1');
  await page.locator('#lab-undo').click();
  await add('20');
  await expect(ip).toHaveValue('');
});

test('Netzwerk-Labor: a refused or later change takes the old confirmation away', async ({ page }) => {
  const problems = watchProblems(page);
  await openTask(page, 'netz-b2');
  const { vars } = await variant(page, 'netz-b2');
  const saved = page.locator('.netzwerk-saved');
  const refused = page.locator('.netzwerk-field-note.is-error', { hasText: '✗' });
  await setAddress(page, 'pc2', { ip: vars.free, mask: '/24' });
  await expect(saved.first()).toContainText('übernommen');
  await setAddress(page, 'pc2', { ip: '192.168.77.300', mask: '/24' });
  await expect(refused).toHaveCount(1);
  await expect(saved).toHaveCount(0);

  await node(page, 'server').click();
  await tab(page, 'DNS');
  const panel = page.locator('#netzwerk-panel');
  const save = panel.getByRole('button', { name: 'Eintrag speichern' });
  const entry = async (name, ip) => { await panel.getByLabel('Name', { exact: true }).fill(name); await panel.getByLabel('IP-Adresse').fill(ip); await save.click(); };
  await entry('kasse.firma.internal', vars.free);
  await expect(saved.first()).toContainText('gespeichert');
  await entry('kasse 2', vars.free);
  await expect(refused).toHaveCount(1);
  await expect(saved).toHaveCount(0);
  await entry('kasse.firma.internal', vars.gw);
  await expect(saved.first()).toContainText('gespeichert');
  // Both buttons of an entry stand side by side, also on the phone.
  const row = panel.locator('.is-dns > li', { hasText: 'kasse.firma.internal' });
  const [change, remove] = [await row.getByText('Ändern').boundingBox(), await row.getByText('Löschen').boundingBox()];
  expect(Math.abs(change.y - remove.y)).toBeLessThan(2);
  expect((await row.locator('.netzwerk-ip').boundingBox()).height).toBeLessThan(30); // the address stays in one line
  await row.getByText('Löschen').click();
  await expect(row).toHaveCount(0);
  await expect(saved).toHaveCount(0);

  await tab(page, 'Konsole');
  await panel.getByRole('button', { name: 'nslookup …' }).click();
  await expect(page.locator('.netzwerk-to')).toHaveText('Welchen Namen soll nslookup nachschlagen?');
  expect(problems).toEqual([]);
});

test('Netzwerk-Labor: a removed device is confirmed in sight', async ({ page }) => {
  await openTask(page, 'netz-f1');
  const pc = page.locator('[data-node]').first();
  if (!await pc.count()) { await tool(page, 'Gerät'); await page.locator('[data-cell="0-0"]').click(); await tool(page, 'Einstellen'); }
  await pc.click();
  await page.locator('#netzwerk-remove').scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 400));
  await page.locator('#netzwerk-remove').click();
  await expect(page.locator('#netzwerk-note')).toContainText('entfernt');
  await inSight(page, '#netzwerk-note');
});

test('Netzwerk-Labor: no feedback outlives the state it was about', async ({ page }) => {
  const problems = watchProblems(page);
  await openTask(page, 'netz-f2');
  const note = page.locator('#netzwerk-note');
  const undo = page.locator('#lab-undo');
  await tool(page, 'Kabel');
  await node(page, 'router').click();
  await node(page, 'sw').click();
  await expect(note).toContainText('gezogen');
  await undo.click();
  await expect(note).toHaveText(/^Tippe auf zwei Geräte/);
  await node(page, 'router').click();
  await node(page, 'sw').click();
  await page.locator('#lab-restart').click();
  await expect(note).toHaveText(/^Tippe auf zwei Geräte/);

  await tool(page, 'Einstellen');
  await node(page, 'printer').click();
  await page.locator('#netzwerk-remove').click();
  await expect(note).toContainText('entfernt');
  await undo.click();
  await expect(note).toHaveText(/^Tippe auf ein Gerät/);

  await node(page, 'server').click();
  await tab(page, 'DNS');
  const panel = page.locator('#netzwerk-panel');
  await panel.getByLabel('Name', { exact: true }).fill('kasse.firma.internal');
  await panel.getByLabel('IP-Adresse').fill('9.9.9.9');
  await panel.getByRole('button', { name: 'Eintrag speichern' }).click();
  await expect(page.locator('.netzwerk-saved')).toHaveCount(1);
  await undo.click();
  await expect(page.locator('.netzwerk-saved')).toHaveCount(0);

  // Undo while the packet is on its way: the ping belongs to the old state and stops.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await tool(page, 'Kabel');
  await node(page, 'g1').click();
  await node(page, 'sw').click();
  await tool(page, 'Ping');
  await page.evaluate(() => {
    const tap = (id) => document.querySelector(`[data-node="${id}"]`).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    tap('pc1');
    tap('server');
    if (!document.querySelector('#netzwerk-note').textContent.includes('läuft')) throw new Error('no ping running');
    document.querySelector('#lab-undo').click();
  });
  await expect(note).toHaveText(/^Von wo nach wo/);
  await page.waitForTimeout(1500);
  await expect(page.locator('#netzwerk-result')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('Netzwerk-Labor: the longest addresses stay apart on the smallest phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openTask(page, 'netz-f1');
  await tool(page, 'Gerät');
  for (let x = 0; x < 3; x += 1) await page.locator(`[data-cell="${x}-2"]`).click();
  const ids = await page.locator('[data-node]').evaluateAll((all) => all.slice(-3).map((n) => n.dataset.node));
  for (const [i, id] of ids.entries()) await setAddress(page, id, { ip: `192.168.200.${201 + i}`, mask: '/24' });
  const boxes = await page.locator('.netzwerk-addr', { hasText: '192.168.200.' }).evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).map((r) => [r.left, r.right]).sort((a, b) => a[0] - b[0]));
  expect(boxes).toHaveLength(3);
  for (const i of [1, 2]) expect(boxes[i][0] - boxes[i - 1][1]).toBeGreaterThan(5);
  await expectNoHorizontalOverflow(page);
});

test('Netzwerk-Labor: a form does not give away the searched mask, but warns about an own gateway', async ({ page }) => {
  const problems = watchProblems(page);
  await openTask(page, 'netz-r8');
  const { state, solution: [fix] } = await variant(page, 'netz-r8');
  const { cfg } = state.nodes.find((n) => n.id === fix.node);
  const form = page.locator('#netzwerk-panel');
  const now = { ip: cfg.ip, mask: `/${cfg.prefix}`, gw: cfg.gw };
  await setAddress(page, fix.node, { ...now, dns: '9.9.9.9' });
  await expect(form).toContainText('✓');
  await expect(form).not.toContainText('außerhalb');
  await setAddress(page, fix.node, { ...now, dns: 'abc' });
  await expect(form.locator('.netzwerk-field-note.is-error')).toHaveCount(1);
  await expect(form).not.toContainText('außerhalb');
  await setAddress(page, fix.node, { ip: cfg.ip, mask: `/${fix.prefix}`, gw: '172.31.0.1', dns: cfg.dns });
  await expect(form).toContainText('außerhalb');
  expect(problems).toEqual([]);
});

test('Netzwerk-Labor: arp -a answers in the console', async ({ page }) => {
  await openTask(page, 'netz-r4');
  await tool(page, 'Einstellen');
  await node(page, 'pc1').click();
  await tab(page, 'Konsole');
  await page.getByRole('button', { name: 'arp -a', exact: true }).click();
  await expect(page.locator('#netzwerk-panel')).toContainText('Physische Adresse');
  await expectNoHorizontalOverflow(page);
});

test('Netzwerk-Labor: removing a device while moving it, and a new device without the past of an old one', async ({ page }) => {
  const problems = watchProblems(page);
  await openTask(page, 'netz-f2');
  await node(page, 'printer').click();
  await page.click('#netzwerk-move');
  await page.click('#netzwerk-remove');
  await expect(node(page, 'printer')).toHaveCount(0);
  await expect(page.locator('#netzwerk-note')).toContainText('entfernt');
  await expect(page.locator('.netzwerk-cell')).toHaveCount(0);
  await page.click('#lab-undo');
  await expect(node(page, 'printer')).toHaveCount(1);

  const place = async (kind) => {
    await tool(page, 'Gerät');
    await page.locator(`#netzwerk-kind-${kind}`).locator('..').click();
    await page.locator('.netzwerk-cell').first().click();
    const id = await page.locator('.netzwerk-node').last().getAttribute('data-node');
    await tool(page, 'Einstellen');
    await node(page, id).click();
    await tab(page, 'Konsole');
    return id;
  };
  const old = await place('pc');
  await page.getByRole('button', { name: 'ipconfig /all' }).click();
  await expect(page.locator('#netzwerk-out')).toContainText('Windows-IP');
  await page.click('#lab-undo');
  expect(await place('server')).toBe(old);
  await expect(page.locator('#netzwerk-out')).not.toContainText('Windows-IP');
  expect(problems).toEqual([]);
});

test('Netzwerk-Labor: the explanation below the console ends with its state, input that does not count says so', async ({ page }) => {
  await openTask(page, 'netz-f2');
  const cable = async () => { await tool(page, 'Kabel'); await node(page, 'pc1').click(); await node(page, 'sw').click(); };
  const look = async (name) => { await tool(page, 'Einstellen'); await node(page, 'pc1').click(); await tab(page, name); };
  await cable();
  await look('Konsole');
  await page.locator('.netzwerk-chip', { hasText: 'Server' }).first().click();
  await expect(page.locator('#netzwerk-explain')).toContainText('Link-Lampe ist aus');
  await cable();
  await look('Konsole');
  await expect(page.locator('#netzwerk-out')).toContainText('ping');
  await expect(page.locator('#netzwerk-explain')).toHaveCount(0);

  await tool(page, 'Einstellen');
  await node(page, 'server').click();
  await tab(page, 'DHCP');
  const pending = page.locator('.netzwerk-pending');
  const from = page.locator('#netzwerk-server-pool-from');
  const before = await from.inputValue();
  await expect(pending).toBeHidden();
  await from.fill('1.2.3.4');
  await expect(pending).toHaveText('! Noch nicht übernommen.');
  await node(page, 'pc1').click();
  await node(page, 'server').click();
  await expect(from).toHaveValue('1.2.3.4');
  await expect(pending).toBeVisible();
  await from.fill(before);
  await expect(pending).toBeHidden();
  await page.locator('#netzwerk-server-pool-on').click();
  await expect(pending).toBeVisible();
  await page.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(page.locator('.netzwerk-saved').first()).toContainText('übernommen');
  await expect(pending).toBeHidden();
  await from.fill('1.2.3.4'); // the confirmation was about the old input
  await expect(page.locator('.netzwerk-saved')).toHaveCount(0);
});

/**
 * In the page: random clicks and input, at last a step that changes the state, then compares everything on screen
 * with the same run mounted afresh. Left out: the console output (history) and input marked as not applied.
 */
async function clickAround([id, seed, steps]) {
  let a = seed * 7919; // mulberry32
  const rnd = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const all = (sel) => [...document.querySelectorAll(sel)].filter((x) => !x.disabled);
  const one = (sel) => document.querySelector(sel);
  const click = (x) => { x.focus?.({ preventScroll: true }); x.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); };
  const until = async (ok) => { for (let i = 0; i < 500; i += 1) { if (ok()) return; await new Promise((r) => { setTimeout(r, 5); }); } throw new Error(`waited in vain: ${id} ${seed}`); };
  const open = async (query = '') => { location.hash = `#/werkstatt/netzwerk/${id}${query}`; await until(() => one('.netzwerk-table')); };
  const leave = async () => { location.hash = '#/werkstatt'; await until(() => !one('.netzwerk-table')); };
  const TEXT = ['', '1', 'abc', '/25', '255.255.255.0', '255.0.255.0', '192.168.1.1', '10.0.0.5', '9.9.9.9', '169.254.1.1', 'ping 9.9.9.9', 'arp -a'];
  const trail = [];
  const wrong = [];

  const step = () => {
    const r = rnd();
    const tools = r < 0.12 ? all('#lab-undo') : r < 0.14 ? all('#lab-restart') : [];
    const groups = ['.netzwerk-bar input', '.netzwerk-node', '.netzwerk-cell', '.netzwerk-foot button', '.netzwerk-foot button', '#netzwerk-panel .button', '.netzwerk-chip', '[name=netzwerk-tab]', '#lab-bench .netzwerk-panel :is(button, input, select)'].map(all).filter((g) => g.length);
    const x = pick(tools.length ? tools : pick(groups));
    trail.push(x.id || x.dataset.key || x.dataset.cell || x.textContent.slice(0, 20));
    if (x.matches('select')) { x.value = pick([...x.options]).value; x.dispatchEvent(new Event('change', { bubbles: true })); } else if (x.type === 'text') {
      x.focus({ preventScroll: true });
      x.value = pick(TEXT);
      x.dispatchEvent(new Event('input', { bubbles: true }));
      if (x.id === 'netzwerk-line') click(x.nextSibling);
    } else click(x);
    // Undo and restart: no feedback about the state before may be left.
    const old = tools.length ? one('.netzwerk-saved, .netzwerk-field-note.is-error, #netzwerk-explain, #netzwerk-result') : null;
    if (old) wrong.push({ id, seed, old: old.textContent, trail: trail.slice(-12) });
  };

  /** Texts, attributes and values of an element, as a list; the console output is history and left out. */
  const read = (x, out = []) => {
    if (x.nodeType === 3) { if (x.data.trim()) out.push(x.data.trim()); return out; }
    if (x.nodeType !== 1 || x.matches('.netzwerk-out')) return out;
    out.push(`<${x.localName} ${[...x.attributes].map((at) => `${at.name}=${at.value}`).sort().join(' ')}${x.matches('input, select') ? ` ${x.type === 'radio' || x.type === 'checkbox' ? x.checked : x.value}` : ''}${x.disabled ? ' disabled' : ''}>`);
    for (const c of x.childNodes) read(c, out);
    return out;
  };
  const screen = () => ({ draft: draftOpen(), list: ['#lab-goals', '#lab-status', '.lab-tools', '.netzwerk-bar', '.netzwerk-add', '.netzwerk-board'].flatMap((sel) => (one(sel) ? read(one(sel)) : [])), panel: one('#netzwerk-panel') ? read(one('#netzwerk-panel')) : [], result: Boolean(one('#netzwerk-result')) });
  /** Input that is marked as not applied (or belongs to a new interface) is not part of the state: the panel is left out on both sides. */
  const draftOpen = () => Boolean(one('#netzwerk-sub-apply, .netzwerk-open') || one('.netzwerk-pending')?.textContent);
  /** What is open: tool, kind of a new device, chosen device, its tab, moving. */
  const opened = () => ({
    tool: one('[name=netzwerk-mode]:checked').id, kind: one('[name=netzwerk-kind]:checked')?.id, node: one('.netzwerk-node.is-active')?.dataset.node, tab: one('[name=netzwerk-tab]:checked')?.id,
    cmd: one('.netzwerk-chip[aria-pressed=true]')?.dataset.key, moving: one('#netzwerk-move')?.textContent.startsWith('Doch'),
  });
  const reopen = (o) => {
    for (const x of [o.tool, o.kind]) if (x) one(`#${x}`).click();
    if (o.node) click(one(`[data-node="${o.node}"]`));
    if (o.tab) one(`#${o.tab}`).click();
    if (o.cmd) click(one(`[data-key="${o.cmd}"]`));
    if (o.moving) click(one('#netzwerk-move'));
  };
  /** Every tool, every device and every tab. */
  const tour = () => {
    const out = {};
    const ids = all('.netzwerk-node').map((x) => x.dataset.node);
    one('#netzwerk-mode-cable').click(); // another tool ends moving
    one('#netzwerk-mode-look').click();
    ids.forEach((n) => click(one(`[data-node="${n}"]`))); // repairs: addresses appear after a look
    one('#netzwerk-mode-add').click();
    one('#netzwerk-kind-pc').click();
    out.add = screen();
    one('#netzwerk-mode-look').click();
    for (const n of ids) {
      click(one(`[data-node="${n}"]`));
      const tabs = all('[name=netzwerk-tab]').map((x) => x.id);
      for (const t of tabs.length ? tabs : [null]) {
        if (t) one(`#${t}`).click();
        if (one('[data-key=cmd-ping]')) click(one('[data-key=cmd-ping]'));
        out[`${n} ${t}`] = screen();
      }
      if (tabs.length) one(`#${tabs[0]}`).click();
    }
    return out;
  };

  localStorage.removeItem('prueffit.labs');
  await open(`?seed=${seed}`);
  for (let i = 0; i < steps; i += 1) {
    step();
    if (rnd() < 0.1) await new Promise((r) => { setTimeout(r, 0); }); // a ping ends
  }
  while (one('#lab-undo').disabled) step();
  await new Promise((r) => { setTimeout(r, 0); });
  one('#lab-undo').click(); // from here on no feedback about an earlier state may be left
  const was = opened();
  const now = { open: screen(), ...tour() };
  const kept = localStorage.getItem('prueffit.labs');
  await leave();
  localStorage.setItem('prueffit.labs', kept); // leaving a solved run would clear it
  await open();
  const repair = id.startsWith('netz-r');
  if (repair) tour();
  reopen(was);
  const fresh = { open: screen(), ...tour() };
  if (Object.keys(now).join() !== Object.keys(fresh).join()) wrong.push({ id, seed, now: Object.keys(now), fresh: Object.keys(fresh) });
  for (const [k, view] of Object.entries(now)) {
    if (repair && k === 'open') continue; // which devices were looked at is not stored
    for (const part of ['list', 'panel', 'result']) {
      if (part === 'panel' && view.draft) continue;
      const [x, y] = [view, fresh[k] ?? {}].map((v) => [v[part]].flat());
      const at = [...(x.length > y.length ? x : y).keys()].find((i) => x[i] !== y[i]);
      if (at !== undefined) wrong.push({ id, seed, where: k, was, now: x.slice(at, at + 3), fresh: y.slice(at, at + 3), trail: trail.slice(-12) });
    }
  }
  await leave();
  return wrong;
}

test('Netzwerk-Labor: after many random steps the screen is the one of a fresh start', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = watchProblems(page);
  await page.emulateMedia({ reducedMotion: 'reduce' }); // pings answer at once
  await gotoApp(page, './#/werkstatt');
  for (const [i, id] of ['netz-f2', 'netz-f1', 'netz-b3', 'netz-b5', 'netz-b6', 'netz-r4', 'netz-r6'].entries()) {
    expect(await page.evaluate(clickAround, [id, i + 11, 220]), id).toEqual([]);
  }
  expect(problems).toEqual([]);
});

test('Netzwerk-Labor: the confirmation rolls into sight, a router with two addresses says so', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openTask(page, 'netz-b1');
  const { vars } = await variant(page, 'netz-b1');
  await tool(page, 'Einstellen');
  await node(page, 'pc2').click();
  await tab(page, 'Feste Adresse');
  await page.getByLabel('IP-Adresse', { exact: true }).fill(vars.ip1); // conflict: confirmation and warning
  await page.getByLabel('Subnetzmaske').fill('/24');
  // The button just above the tab bar: what appears below it would be hidden.
  const apply = page.locator('#netzwerk-pc2-ip-apply');
  await apply.evaluate((x) => window.scrollBy(0, x.getBoundingClientRect().bottom - document.querySelector('.tabbar').getBoundingClientRect().top + 4));
  await apply.evaluate((x) => x.click());
  const last = await page.locator('.netzwerk-saved').last().boundingBox();
  const bar = await page.locator('.tabbar').boundingBox();
  expect(last.y + last.height).toBeLessThanOrEqual(bar.y);

  await openTask(page, 'netz-b5');
  const [net1, net2] = ['10.1.1.1', '10.1.2.1'];
  for (const [i, address] of [net1, net2].entries()) {
    await node(page, 'router').click();
    await page.locator(`#netzwerk-tab-if${i}`).locator('..').click();
    await page.getByLabel('IP-Adresse', { exact: true }).fill(address);
    await page.getByRole('button', { name: 'Übernehmen' }).click();
  }
  await expect(node(page, 'router').locator('.netzwerk-addr')).toHaveText(`${net1} +1`);
  await expect(node(page, 'router')).toHaveAttribute('aria-label', new RegExp(`${net1}, ${net2}`));
});

test('Netzwerk-Labor: Enter in a field works like the button of the form', async ({ page }) => {
  const problems = watchProblems(page);
  await openTask(page, 'netz-b1');
  const { vars } = await variant(page, 'netz-b1');
  await tool(page, 'Einstellen');
  await node(page, 'pc2').click();
  await tab(page, 'Feste Adresse');
  const field = page.getByLabel('IP-Adresse', { exact: true });
  await field.fill('1.2.3');
  await field.press('Enter');
  await expect(page.locator('.netzwerk-field-note.is-error')).toHaveCount(1);
  await expect(field).toBeFocused();
  await field.fill(vars.ip2);
  await page.getByLabel('Subnetzmaske').fill('/24');
  await page.getByLabel('Subnetzmaske').press('Enter');
  await expect(page.locator('.netzwerk-saved').first()).toContainText('übernommen');
  await expect(page.getByLabel('Subnetzmaske')).toBeFocused();
  // Once more without a change: the confirmation stays. After typing the same value again it says so.
  await page.getByLabel('Subnetzmaske').press('Enter');
  await expect(page.locator('.netzwerk-saved').first()).toContainText('✓');
  await field.fill('1.2.3');
  await field.fill(vars.ip2);
  await field.press('Enter');
  await expect(page.locator('.netzwerk-saved').first()).toHaveText('Das war schon so eingestellt.');

  await openTask(page, 'netz-f2');
  await node(page, 'server').click();
  await tab(page, 'DNS');
  await page.locator('#netzwerk-server-dns-ip').fill('10.0.0.7');
  await page.locator('#netzwerk-server-dns-name').fill('kasse.firma.internal');
  await page.locator('#netzwerk-server-dns-name').press('Enter');
  await expect(page.locator('.netzwerk-ports.is-dns')).toContainText('kasse.firma.internal');
  expect(problems).toEqual([]);
});

test('Netzwerk-Labor: a long mask is completely visible in its field and on one line in the console', async ({ page }) => {
  await openTask(page, 'netz-r8', 9);
  await node(page, 'pc1').click();
  const mask = page.getByLabel('Subnetzmaske');
  for (const [width, size] of [[320, '100%'], [320, '130%'], [390, '100%'], [390, '115%'], [390, '130%']]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate((x) => { document.documentElement.style.fontSize = x; }, size);
    await mask.fill('255.255.255.192');
    expect(await mask.evaluate((x) => x.scrollWidth - x.clientWidth), `${width} px, ${size}`).toBeLessThanOrEqual(0);
    await expectNoHorizontalOverflow(page);
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  await setAddress(page, 'pc1', { ip: '192.168.1.20', mask: '255.255.255.192' });
  await tab(page, 'Konsole');
  await page.locator('#netzwerk-line').fill('ipconfig /all');
  await page.locator('#netzwerk-line').press('Enter');
  const out = page.locator('.netzwerk-out');
  await expect(out).toContainText('255.255.255.192');
  const wrapped = await out.evaluate((x) => {
    const long = x.textContent.split('\n').filter((l) => /Subnetzmaske|Physische/.test(l));
    const probe = Object.assign(document.createElement('span'), { style: 'white-space: pre' });
    x.append(probe);
    const room = x.clientWidth - parseFloat(getComputedStyle(x).paddingLeft) * 2;
    return long.filter((l) => { probe.textContent = l; return probe.getBoundingClientRect().width > room; });
  });
  expect(wrapped).toEqual([]);
});

test('Netzwerk-Labor: limits are named as limits and keep the input', async ({ page }) => {
  await openTask(page, 'netz-f2');
  await tool(page, 'Einstellen');
  await node(page, 'server').click();
  await tab(page, 'DNS');
  const name = page.locator('#netzwerk-server-dns-name');
  const ip = page.locator('#netzwerk-server-dns-ip');
  const records = page.locator('.netzwerk-ports.is-dns li');
  for (let i = await records.count(); i < 12; i += 1) {
    await name.fill(`pc${i}.firma.internal`);
    await ip.fill(`10.0.0.${i + 1}`);
    await ip.press('Enter');
    await expect(records).toHaveCount(i + 1);
  }
  await name.fill('zuviel.firma.internal');
  await ip.fill('10.0.0.99');
  await ip.press('Enter');
  await expect(page.locator('#netzwerk-server-dns-name-text')).toContainText('Mehr als 12 Einträge');
  await expect(name).toHaveValue('zuviel.firma.internal');
  await expect(page.locator('.netzwerk-saved')).toHaveCount(0);
  // Following the advice keeps the input: delete one, then save.
  await records.last().getByRole('button', { name: /löschen/ }).click();
  await expect(records).toHaveCount(11);
  await expect(name).toHaveValue('zuviel.firma.internal');
  await expect(ip).toHaveValue('10.0.0.99');
  await ip.press('Enter');
  await expect(records).toHaveCount(12);
  await expect(name).toHaveValue('');
  await ip.fill('10.0.0.98');
  await name.fill('zuviel.firma.internal'); // a known name can still be changed
  await ip.press('Enter');
  await expect(page.locator('.netzwerk-saved')).toContainText('gespeichert');

  await tab(page, 'DHCP');
  await page.locator('#netzwerk-server-pool-on').uncheck();
  await page.locator('#netzwerk-server-pool-from').fill('abc');
  await page.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(page.locator('.netzwerk-field-note.is-error')).toContainText('keine gültige IPv4-Adresse');
  await expect(page.locator('#netzwerk-server-pool-on')).not.toBeChecked();
});

test('Netzwerk-Labor: too many interfaces and a full log are not called „schon da“', async ({ page }) => {
  await openTask(page, 'netz-f1');
  await tool(page, 'Einstellen');
  await page.locator('[data-node]').nth(1).click();
  const add = async (port, vlan) => {
    await tab(page, '+ VLAN');
    await page.locator('#netzwerk-sub-vlan').selectOption(String(vlan));
    await page.locator('[name="netzwerk-sub-port"]').nth(port).check({ force: true });
    await page.locator('#netzwerk-sub-apply').click();
  };
  await add(0, 10);
  await add(0, 10);
  await expect(page.locator('.toast').last()).toContainText('gibt es schon');
  for (const vlan of [20, 30, 40, 50]) await add(0, vlan);
  await add(1, 10);
  await add(1, 20);
  await expect(page.locator('.toast').last()).toContainText('Mehr als 8 Schnittstellen');

  await page.evaluate(() => {
    const log = Array.from({ length: 1000 }, (_, i) => ({ type: 'dns', node: 'server', on: i % 2 === 1 }));
    localStorage.setItem('prueffit.labs', JSON.stringify({ v: 1, solved: {}, runs: { 'netz-f2': { lab: 'netzwerk', seed: 5, log, help: 0, done: false, demo: false, at: new Date().toISOString() } } }));
  });
  await page.goto('./#/werkstatt/netzwerk/netz-f2');
  await page.reload();
  await tool(page, 'Einstellen');
  await node(page, 'server').click();
  await tab(page, 'DNS');
  await page.locator('#netzwerk-server-dns-name').fill('neu.firma.internal');
  await page.locator('#netzwerk-server-dns-ip').fill('10.0.0.9');
  await page.locator('#netzwerk-server-dns-ip').press('Enter');
  await expect(page.locator('.toast').last()).toContainText('So viele Schritte');
  await expect(page.locator('.netzwerk-saved')).toHaveCount(0);
  await expect(page.locator('#netzwerk-server-dns-name')).toHaveValue('neu.firma.internal');
});

test('a refused address: the field with its reason comes into view, also on a low screen', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openTask(page, 'netz-b2');
  await setAddress(page, 'pc2', { ip: '192.168.1.300', mask: '/24' });
  const reason = page.locator('.netzwerk-field-note.is-error');
  await expect(reason).toBeInViewport({ ratio: 1 });
  await expect.poll(async () => {
    const [bar, field] = [await page.locator('header').first().boundingBox(), await page.locator('.lab-field', { has: reason }).boundingBox()];
    return field.y >= bar.y + bar.height;
  }).toBe(true);
});

test('adding a device: a tap on an occupied place changes nothing, the reason is in sight', async ({ page }) => {
  await openTask(page, 'netz-f2');
  await tool(page, 'Gerät');
  for (const id of ['pc1', 'sw']) await node(page, id).click();
  await expect(page.locator('#netzwerk-note')).toContainText('Hier steht schon');
  await expect(page.locator('#lab-undo')).toBeDisabled();
  // Moving answers as well.
  await tool(page, 'Einstellen');
  await node(page, 'pc1').click();
  await page.locator('#netzwerk-move').click();
  await node(page, 'sw').click();
  await expect(page.locator('#netzwerk-note')).toContainText('Hier steht schon Switch');
  await tool(page, 'Gerät');
  // On a full table there is no free place to send anyone to.
  const free = page.locator('.netzwerk-cell');
  while (await free.count()) await free.first().click();
  await node(page, 'pc1').click();
  await expect(page.locator('#netzwerk-note')).toHaveText('Der Tisch ist voll. Entferne zuerst ein Gerät.');
});

test('a refused cable: the reason above the table comes into view', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 340 });
  await openTask(page, 'netz-b3');
  await tool(page, 'Kabel');
  await node(page, 'pc1').click();
  await node(page, 'net').click();
  const note = page.locator('#netzwerk-note');
  await expect(note).toContainText('gehört der Router');
  await expect.poll(async () => {
    const [bar, box] = [await page.locator('header').first().boundingBox(), await note.boundingBox()];
    return box.y >= bar.y + bar.height && box.y + box.height <= 340;
  }).toBe(true);
});

test('solution table: an address of full length is never broken in the middle', async ({ page }) => {
  await openTask(page, 'netz-b5', 266);
  for (let i = 0; i < 3; i += 1) await page.locator('#lab-hint-next').click();
  const cells = page.locator('#lab-help td').filter({ hasText: /^\d+\.\d+\.\d+\.\d+(\/\d+)?$/ });
  await expect(cells.first()).toBeVisible();
  // More than one line box means broken.
  expect(await cells.evaluateAll((list) => list.filter((x) => { const r = document.createRange(); r.selectNodeContents(x); return new Set([...r.getClientRects()].map((b) => b.top)).size > 1; }).map((x) => x.textContent))).toEqual([]);
  await expectNoHorizontalOverflow(page);
});

test('a refused input: the reason disappears when the fields get other values or the service is switched off', async ({ page }) => {
  await openTask(page, 'netz-f2');
  await node(page, 'server').click();
  await tab(page, 'DNS');
  const panel = page.locator('#netzwerk-panel');
  const error = panel.locator('.is-error');
  await panel.locator('#netzwerk-server-dns-name').fill('bad name!');
  await panel.locator('#netzwerk-server-dns-ip').fill('1.2');
  await panel.getByRole('button', { name: 'Eintrag speichern' }).click();
  await expect(error).not.toHaveCount(0);
  await panel.getByRole('button', { name: 'server.firma.internal ändern' }).click();
  await expect(error).toHaveCount(0);

  await tab(page, 'DHCP');
  await panel.locator('#netzwerk-server-pool-from').fill('10.9.9.9');
  await panel.locator('#netzwerk-server-pool-to').fill('10.9.9.1');
  await panel.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(error).not.toHaveCount(0);
  await panel.getByText('DHCP-Dienst eingeschaltet').click();
  await expect(error).toHaveCount(0);
});

test('a refused input: typing and the mask buttons take the reason away, nothing moves', async ({ page }) => {
  await openTask(page, 'netz-f2');
  await tool(page, 'Einstellen');
  await setAddress(page, 'pc2', { ip: '192.168.1.127', mask: '/25' });
  const panel = page.locator('#netzwerk-panel');
  const error = panel.locator('.is-error');
  const ip = panel.getByLabel('IP-Adresse', { exact: true });
  const mask = panel.getByLabel('Subnetzmaske');
  const less = panel.getByRole('button', { name: 'Ein Netzbit weniger' });
  await expect(error).toContainText('Broadcastadresse');
  await expect(ip).toHaveAttribute('aria-invalid', 'true');
  const from = await less.boundingBox();
  await less.click();
  await expect(mask).toHaveValue('255.255.255.0');
  await expect(error).toHaveCount(0);
  await expect(ip).toHaveAttribute('aria-invalid', 'false');
  expect((await less.boundingBox()).y).toBeCloseTo(from.y, 0);

  await setAddress(page, 'pc2', { ip: '300.1.1.1', mask: '/24' });
  await expect(error).toHaveCount(1);
  await ip.fill('192.168.1.60');
  await expect(error).toHaveCount(0);
  await expect(panel.getByText('Das ist keine IPv4-Adresse')).toBeHidden();

  // From a mask outside of the buttons' range: to its neighbour, not to /23.
  await mask.fill('/31');
  await less.click();
  await expect(mask).toHaveValue('255.255.255.252');
});

test('from the ping result to the console: the panel of the device is in sight', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await openTask(page, 'netz-b6', 291);
  await tool(page, 'Ping');
  await node(page, 'pc1').click();
  await node(page, 'sw').click();
  const button = page.getByRole('button', { name: /^Konsole von/ });
  await expect(button).toBeVisible();
  await button.evaluate((x) => window.scrollBy(0, x.getBoundingClientRect().top - 120));
  await button.click();
  await expect.poll(async () => {
    const [bar, box] = [await page.locator('header').first().boundingBox(), await page.locator('#netzwerk-panel').boundingBox()];
    return box.y >= bar.y + bar.height && box.y < 404;
  }).toBe(true);
});

test('a button pressed while the ping ends still does its work', async ({ page }) => {
  await openTask(page, 'netz-f2');
  await page.locator('label:has(#netzwerk-mode-ping)').click();
  await node(page, 'server').click();
  await node(page, 'printer').click();
  await page.locator('label:has(#netzwerk-mode-cable)').click({ delay: 4500 }); // longer than the way there and back
  await expect(page.locator('#netzwerk-mode-cable')).toBeChecked();
  await expect(page.locator('#netzwerk-note')).toContainText('Tippe auf zwei Geräte');
  await expect(page.locator('#netzwerk-result')).toHaveCount(0);
});

test('solved by a typed command: the field loses the focus, so the keyboard closes', async ({ page }) => {
  await gotoApp(page, './#/werkstatt/netzwerk/netz-b1?seed=5');
  await page.evaluate(async () => {
    const { lab } = await import('./js/labs/netzwerk.js');
    const { tasks } = await (await fetch('./data/labs/netzwerk.json')).json();
    const { solution } = lab.create(tasks.find((t) => t.id === 'netz-b1'), 5);
    localStorage.setItem('prueffit.labs', JSON.stringify({ v: 1, solved: {}, runs: { 'netz-b1': { lab: 'netzwerk', seed: 5, log: solution.slice(0, -1), help: 0, done: false, demo: false, at: new Date().toISOString() } } }));
    window.lastStep = solution.at(-1);
  });
  const last = await page.evaluate(() => window.lastStep);
  expect(last.type).toBe('ping');
  await page.reload();
  // The address of the other PC as its own card shows it.
  await page.locator(`[data-key="node-${last.b}"]`).click();
  const ip = await page.locator('#netzwerk-panel input').evaluateAll((all) => all.map((x) => x.value).find((x) => /^\d+\.\d+\.\d+\.\d+$/.test(x)));
  await page.locator(`[data-key="node-${last.a}"]`).click();
  await tab(page, 'Konsole');
  await page.locator('#netzwerk-line').fill(`ping ${ip}`);
  await page.locator('#netzwerk-line').press('Enter');
  await expect(page.locator('#lab-debrief-title')).toBeVisible();
  await expect(page.locator('#netzwerk-line')).not.toBeFocused();
});

test('screen readers hear the confirmation and the news of the same step', async ({ page }) => {
  await openTask(page, 'netz-f1', 3);
  const live = page.locator('p[aria-live="polite"].visually-hidden');
  await page.locator('label:has(#netzwerk-mode-add)').click();
  await page.locator('.netzwerk-cell').first().click();
  await expect(live).toContainText(/steht\. Als Nächstes braucht das Gerät ein Kabel\. .*keine Netzwerkverbindung/);
});

test('double tap on „Eintrag speichern“ keeps the confirmation', async ({ page }) => {
  await openTask(page, 'netz-f2', 5);
  await tool(page, 'Einstellen');
  await page.locator('.netzwerk-node', { hasText: 'Server' }).first().click();
  await tab(page, 'DNS');
  await page.locator('[id$="-dns-name"]').fill('neu.firma.internal');
  await page.locator('[id$="-dns-ip"]').fill('9.9.9.9');
  await page.locator('[id$="-dns-ip"]').press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.locator('.netzwerk-saved')).toHaveText('✓ Eintrag für neu.firma.internal gespeichert.');
  await expect(page.locator('.netzwerk-field-note.is-error')).toHaveCount(0);
});

test('large font: the tools wrap instead of running into each other', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openTask(page, 'netz-f2', 5);
  const measure = (size) => page.evaluate((px) => {
    document.documentElement.style.fontSize = px;
    const all = [...document.querySelectorAll('.netzwerk-bar .segmented')[0].querySelectorAll('label')];
    return { rows: new Set(all.map((x) => x.offsetTop)).size, over: all.some((x) => x.querySelector('span').scrollWidth > x.clientWidth + 1) };
  }, size);
  expect(await measure('16px')).toEqual({ rows: 1, over: false });
  expect((await measure('32px')).over).toBe(false);
});
