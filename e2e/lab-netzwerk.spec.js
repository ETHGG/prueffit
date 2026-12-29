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
  await solved(page);

  await tool(page, 'Ping');
  await node(page, 'pc2').click();
  await node(page, 'pc1').click();
  await expect(page.locator('#netzwerk-result h2')).toHaveText('✓ Antwort');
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
