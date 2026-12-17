import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { NASTY, rapidClick, slow, loseResponse, fail, twoTabs } from '../../skills/break-app/scripts/abuse.mjs';

// The server keeps state in memory, so the tests run one at a time (see the config).

const count = async (request, path) => (await (await request.get(path)).json()).length;

const isOrder = (r) => r.url().endsWith('/api/orders') && r.request().method() === 'POST';

const isSave = (r) => r.url().endsWith('/api/profile') && r.request().method() === 'PUT';

async function open(page) {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
}

test('double click creates one order', async ({ page, request }) => {
  await open(page);
  const before = await count(request, '/api/orders');

  let pending = 0;
  page.on('request', () => pending++);
  page.on('requestfinished', () => pending--);
  page.on('requestfailed', () => pending--);

  const created = page.waitForResponse(isOrder);
  await rapidClick(page.locator('#order'));
  await created;
  await expect.poll(() => pending).toBe(0);

  expect((await count(request, '/api/orders')) - before).toBe(1);
});

test('retry after a lost response creates one order', async ({ page, request }) => {
  await open(page);
  const before = await count(request, '/api/orders');
  await loseResponse(page, '**/api/orders');

  await page.click('#order');
  await expect(page.locator('#order-status')).toHaveText(/failed/i);
  const retried = page.waitForResponse(isOrder);
  await page.click('#order');
  await retried;

  expect((await count(request, '/api/orders')) - before).toBe(1);
});

test('server ignores a repeated order request', async ({ request }) => {
  const before = await count(request, '/api/orders');
  const headers = { 'idempotency-key': crypto.randomUUID() };

  await request.post('/api/orders', { headers });
  await request.post('/api/orders', { headers });

  expect((await count(request, '/api/orders')) - before).toBe(1);
});

test('failed save tells the user', async ({ page }) => {
  await open(page);
  await fail(page, '**/api/profile');

  await page.click('#save');

  await expect(page.locator('#status')).toHaveText(/error|fail/i);
});

test('second tab does not silently overwrite the first', async ({ context, baseURL, request }) => {
  const [a, b] = await twoTabs(context, baseURL);
  for (const tab of [a, b]) await tab.waitForLoadState('networkidle');

  const name = `Lee ${crypto.randomUUID()}`;
  await a.fill('#name', name);
  await a.click('#save');
  await expect(a.locator('#status')).toHaveText('Saved!');

  await b.fill('#memo', 'no sugar');
  const saved = b.waitForResponse(isSave);
  await b.click('#save');
  await saved;

  // Either B is rejected or both edits survive; A's edit must not vanish.
  expect((await (await request.get('/api/profile')).json()).name).toBe(name);
});

test('refresh after signup does not sign up twice', async ({ page, request }) => {
  await open(page);
  const signups = async () => (await (await request.get('/api/subscriber-count')).json()).count;
  const before = await signups();

  await page.click('text=Subscribe');
  await expect(page.getByText('Thanks!')).toBeVisible();
  await page.reload();

  expect((await signups()) - before).toBe(1);
});

test('old search result does not replace a newer one', async ({ page }) => {
  await open(page);
  const isOld = (url) => url.searchParams.get('q') === 'c';
  await slow(page, (url) => url.pathname === '/api/search' && isOld(url), 1000);
  const old = page.waitForResponse((r) => isOld(new URL(r.url())));

  await page.fill('#q', 'c');
  await page.fill('#q', 'co');
  await expect(page.locator('#results')).toHaveText('coffee, cocoa');
  await (await old).finished();
  // A correct app ignores the old answer, so there is no event to wait for.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));

  await expect(page.locator('#results')).toHaveText('coffee, cocoa');
});

test('name is shown as text, not run as HTML', async ({ page }) => {
  const payload = NASTY.find((value) => value.includes('onerror'));
  await open(page);

  await page.fill('#name', payload);
  const saved = page.waitForResponse(isSave);
  await page.click('#save');
  await saved;

  await expect(page.locator('#hello')).toHaveText(payload);
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
});

test('emoji name is not cut in half', async ({ page }) => {
  await open(page);

  const name = 'abcdefghi👨‍👩‍👧‍👦';
  await page.fill('#name', name);
  await page.click('#save');

  await expect(page.locator('#badge')).toHaveText(name);
});

test('coupon button shows the code', async ({ page }) => {
  await open(page);

  await page.click('#coupon');

  await expect(page.locator('#coupon-code')).toHaveText('COFFEE10');
});

test('help link opens a page', async ({ page }) => {
  await open(page);

  await page.click('text=Help');

  await expect(page.getByRole('heading', { name: 'Help' })).toBeVisible();
});

test('page fits a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page);

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );

  expect(overflow).toBeLessThanOrEqual(1);
});

// A crash would take the shared server down with it, so these start their own.
async function withOwnServer(use) {
  const file = fileURLToPath(new URL(`../${process.env.APP_FILE || 'server.js'}`, import.meta.url));
  const child = spawn(process.execPath, [file], { env: { ...process.env, PORT: '0' } });
  try {
    const [line] = await once(child.stdout, 'data');
    await use(`http://127.0.0.1:${String(line).match(/\d+/)[0]}`);
  } finally {
    child.kill();
  }
}

const answers = (url, init) => fetch(url, init).then(() => true, () => false);

test('an address with two slashes does not stop the shop', async () => {
  await withOwnServer(async (base) => {
    await answers(`${base}//`);
    expect(await answers(base)).toBe(true);
  });
});

test('a broken profile request does not stop the shop', async () => {
  await withOwnServer(async (base) => {
    await answers(`${base}/api/profile`, { method: 'PUT', body: 'not json' });
    expect(await answers(base)).toBe(true);
  });
});

test('the logo loads', async ({ page }) => {
  await open(page);

  expect(await page.locator('h1 img').evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
});

test('every field has a name', async ({ page }) => {
  await open(page);

  await expect(page.getByLabel('Search')).toBeVisible();
  await expect(page.getByLabel('Email')).toBeVisible();
});

test('tells the user when data cannot load', async ({ page }) => {
  await fail(page, '**/api/**', 500, 'reads');
  await page.goto('/');

  await expect(page.getByText(/could not load/i)).toBeVisible();
});

test('Save waits for the profile', async ({ page }) => {
  await fail(page, '**/api/profile', 500, 'reads');
  await open(page);

  await expect(page.locator('#save')).toBeDisabled();
});

test('empty values from the server do not break the page', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/profile', (route) => route.fulfill({ json: { name: null, memo: null } }));
  await open(page);

  expect(errors).toEqual([]);
});

test('offline save tells the user', async ({ page, context }) => {
  await open(page);
  await context.setOffline(true);

  await page.click('#save');

  await expect(page.locator('#status')).toHaveText(/fail/i);
});

test('the subscriber list is not open to everyone', async ({ request }) => {
  expect((await request.get('/api/subscribers')).status()).toBe(401);
});

test('the newsletter refuses an empty email', async ({ request }) => {
  const response = await request.post('/subscribe', { form: { email: '' }, maxRedirects: 0 });

  expect(response.status()).toBe(400);
});

test('a very long name stays inside the page', async ({ page }) => {
  await open(page);

  await page.fill('#name', 'a'.repeat(5000));
  const saved = page.waitForResponse(isSave);
  await page.click('#save');
  await saved;

  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
    .toBeLessThanOrEqual(1);
});
