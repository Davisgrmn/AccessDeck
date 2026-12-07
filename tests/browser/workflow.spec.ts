import { expect, test, type Page } from '@playwright/test';
import type { Server } from 'node:http';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { createApp } from '../../server/app';
import { provisionManager } from '../../server/accounts';
import { prepareDatabase } from '../../scripts/db.mjs';
import { temporaryDatabase } from '../helpers/postgres';

let fixture: Awaited<ReturnType<typeof temporaryDatabase>>;
let server: Server;
let origin: string;
const password = 'Browser workflow password!';

test.beforeAll(async () => {
  fixture = await temporaryDatabase();
  await prepareDatabase(fixture.url);
  await provisionManager(fixture.pool, 'Browser Manager', 'browser.manager@example.test', password);
  const app = createApp(fixture.pool, resolve('dist/client'));
  server = await new Promise<Server>((resolve) => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Browser test server did not start.');
  origin = `http://accessdeck.test:${address.port}`;
});
test.afterAll(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await fixture?.cleanup();
});

async function register(page: Page, email: string, organization: string) {
  await page.goto(origin + '/register');
  await page.getByLabel('Your name').fill('Browser Customer');
  await page.getByLabel('Organization name', { exact: true }).fill(organization);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page).toHaveURL(origin + '/dashboard');
  await expect(page.getByTestId('usage-total')).toContainText('0 / 0');
}

async function choosePlan(page: Page, name: string) {
  await page.goto(origin + '/billing');
  await expect(page.getByLabel('New published plan')).toBeEnabled();
  await page.getByLabel('New published plan').selectOption({ label: name });
  await page.getByRole('button', { name: 'Preview plan change', exact: true }).click();
  await expect(page.getByRole('heading', { name: /preview$/ })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm demonstration change', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Your demonstration subscription is now' })).toBeVisible();
}

test('all twelve pages support plan change → access → CSV → usage → searchable activity over public HTTP', async ({ page, browser }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
  expect(await page.evaluate(() => ({ secure: isSecureContext, randomUUID: typeof crypto.randomUUID }))).toEqual({ secure: false, randomUUID: 'undefined' });
  await register(page, 'browser.customer@example.test', 'Browser Workflow Organization');
  await expect(page.getByRole('link', { name: 'Billing', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Events', exact: true })).toHaveCount(0);
  await page.goto(origin + '/reports');
  await expect(page.getByRole('button', { name: 'Export CSV', exact: true })).toBeDisabled();
  await choosePlan(page, 'Pro · v1 · $19.00 / month · 10 exports');
  await expect(page.getByTestId('billing-current-plan')).toHaveText('Pro · v1');
  await page.goto(origin + '/reports');
  await expect(page.getByRole('button', { name: 'Export CSV', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Show expanded summary' }).click();
  await expect(page.getByRole('heading', { name: 'Expanded summary', exact: true })).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV', exact: true }).click();
  const download = await downloadPromise;
  const downloadPath = await download.path();
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  expect(await readFile(downloadPath!, 'utf8')).toContain('"Metric","Sample value"');
  await expect(page.getByTestId('usage-total')).toContainText('1 / 10');
  await page.goto(origin + '/usage');
  await expect(page.getByTestId('usage-total')).toContainText('1 / 10');
  await expect(page.getByRole('link', { name: 'Download CSV', exact: true })).toHaveCount(1);
  await page.goto(origin + '/dashboard');
  await expect(page.getByTestId('usage-total')).toContainText('1 / 10');
  await expect(page.getByRole('region', { name: 'Recent activity' })).toContainText('export.generated');
  await page.goto(origin + '/plans');
  await expect(page.getByText('Your plan · assigned v1')).toBeVisible();
  await page.goto(origin + '/organization');
  await expect(page.getByRole('heading', { name: 'Browser Workflow Organization', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Recent activity', exact: true })).toBeVisible();
  await page.goto(origin + '/events');
  await expect(page.getByRole('alert')).toContainText('requires a product manager account');

  const managerContext = await browser.newContext();
  try {
    const manager = await managerContext.newPage();
    manager.on('pageerror', (error) => errors.push(error.message));
    await manager.goto(origin + '/login');
    await manager.getByLabel('Email address').fill('browser.manager@example.test');
    await manager.getByLabel('Password', { exact: true }).fill(password);
    await manager.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(manager).toHaveURL(origin + '/dashboard');
    await expect(manager.getByRole('link', { name: 'Events', exact: true })).toBeVisible();
    await expect(manager.getByRole('link', { name: 'Billing', exact: true })).toHaveCount(0);
    await manager.goto(origin + '/manage');
    await manager.getByLabel('Organization name', { exact: true }).fill('Browser Workflow Organization');
    await manager.getByRole('button', { name: 'Search customers', exact: true }).click();
    await expect(manager.getByRole('status')).toHaveText(/1 matching organization/);
    await manager.getByRole('link', { name: 'View Browser Workflow Organization' }).click();
    await expect(manager.getByRole('heading', { name: 'Browser Workflow Organization', exact: true })).toBeVisible();
    await manager.getByRole('link', { name: 'Search organization activity' }).click();
    await expect(manager.getByRole('heading', { name: 'Event history', exact: true })).toBeVisible();
    await manager.getByLabel('Action', { exact: true }).selectOption('export.generated');
    await manager.getByLabel('Outcome', { exact: true }).selectOption('allowed');
    const today = new Date().toISOString().slice(0, 10);
    await manager.getByLabel('From date (UTC)').fill(today);
    await manager.getByLabel('Through date (UTC)').fill(today);
    await manager.getByRole('button', { name: 'Search events', exact: true }).click();
    await expect(manager.getByRole('status')).toHaveText(/1 matching event/);
    await expect(manager.getByRole('table')).toContainText('export.generated');
    await expect(manager.getByRole('table')).toContainText('Browser Customer');
    await manager.getByText('View event details').click();
    await expect(manager.getByRole('table')).toContainText('export_id');
    await manager.getByLabel('Search activity').fill('does-not-match-any-event');
    await manager.getByRole('button', { name: 'Search events', exact: true }).click();
    await expect(manager.getByRole('status').filter({ hasText: 'No events match' })).toBeVisible();

    await manager.goto(origin + '/features');
    const featureForm = manager.getByRole('form', { name: 'Create feature', exact: true });
    await featureForm.getByLabel('Feature name').fill('Browser draft capability');
    await featureForm.getByLabel('Feature key').fill('browser_draft');
    await featureForm.getByLabel('Description').fill('A fictional draft definition.');
    await featureForm.getByRole('button', { name: 'Create feature', exact: true }).click();
    await expect(manager.getByRole('heading', { name: 'Browser draft capability', exact: true })).toBeVisible();
    await manager.goto(origin + '/plans/new');
    await manager.getByLabel('Plan name', { exact: true }).fill('Browser plan');
    await manager.getByLabel('Description', { exact: true }).fill('Browser-tested demonstration plan.');
    await manager.getByLabel('Monthly price (USD)').fill('29');
    await manager.getByLabel('CSV exports per UTC month').fill('3');
    await manager.getByRole('checkbox', { name: /^View reports/ }).check();
    await manager.getByRole('checkbox', { name: /^CSV export/ }).check();
    await manager.getByRole('button', { name: 'Create draft', exact: true }).click();
    await expect(manager.getByRole('heading', { name: 'Draft version 1', exact: true })).toBeVisible();
    manager.once('dialog', (dialog) => dialog.accept());
    await manager.getByRole('button', { name: 'Publish version', exact: true }).click();
    await expect(manager).toHaveURL(origin + '/plans');
    await expect(manager.getByRole('article', { name: 'Browser plan plan', exact: true })).toContainText('published');

    await choosePlan(page, 'Free · v1 · $0.00 / month · 0 exports');
    await expect(page.getByTestId('usage-total')).toContainText('1 / 0');
    await page.goto(origin + '/reports');
    await expect(page.getByRole('button', { name: 'Export CSV', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'Try a new export', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Denied.' })).toBeVisible();
    await page.goto(origin + '/usage');
    await expect(page.getByTestId('usage-total')).toContainText('1 / 0');
    const savedPromise = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download CSV', exact: true }).click();
    await savedPromise;
    await manager.goto(origin + '/events?action=subscription.changed&outcome=succeeded&q=customer_billing');
    await expect(manager.getByRole('table')).toContainText('return to free');
    await expect(manager.getByRole('table')).toContainText('succeeded');
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(origin + '/login');
    expect(errors).toEqual([]);
  } finally { await managerContext.close(); }
});

test('billing, activity filters, and the shared shell fit a narrow screen', async ({ page, browser }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await register(page, 'mobile.customer@example.test', 'Mobile Organization');
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  const navigation = page.getByRole('navigation', { name: 'Main navigation', exact: true });
  await expect(navigation.getByRole('link', { name: 'Dashboard', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(navigation.getByRole('link', { name: 'Billing', exact: true })).toBeVisible();
  await expect(navigation.getByRole('link', { name: 'Events', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Open navigation', exact: true })).toBeFocused();
  for (const path of ['/dashboard', '/billing', '/reports', '/usage', '/plans', '/organization']) {
    await page.goto(origin + path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Loading your' })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  const managerContext = await browser.newContext({ viewport: { width: 375, height: 812 } });
  try {
    const manager = await managerContext.newPage();
    await manager.goto(origin + '/login');
    await manager.getByLabel('Email address').fill('browser.manager@example.test');
    await manager.getByLabel('Password', { exact: true }).fill(password);
    await manager.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(manager).toHaveURL(origin + '/dashboard');
    await manager.getByRole('button', { name: 'Open navigation', exact: true }).click();
    await expect(manager.getByRole('navigation', { name: 'Main navigation', exact: true }).getByRole('link', { name: 'Events', exact: true })).toBeVisible();
    await manager.keyboard.press('Escape');
    await manager.goto(origin + '/events');
    await expect(manager.getByRole('form', { name: 'Event history filters', exact: true })).toBeVisible();
    expect(await manager.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await managerContext.close(); }
});

test('a gateway failure shows a useful error and the page recovers after reload', async ({ page }) => {
  await register(page, 'gateway.customer@example.test', 'Gateway test organization');
  const route = '**/api/organizations/*/usage';
  await page.route(route, (request) => request.fulfill({ status: 502, contentType: 'text/html', body: '<html>Bad Gateway</html>' }));
  await page.goto(origin + '/usage');
  await expect(page.getByRole('alert')).toContainText('The server is unavailable. Please reload the page and try again.');
  await page.unroute(route);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Export usage', exact: true })).toBeVisible();
  await expect(page.getByTestId('usage-total')).toContainText('0 / 0');
});
