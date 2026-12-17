import { test, expect } from '@playwright/test';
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
  const before = await count(request, '/api/subscribers');

  await page.click('text=Subscribe');
  await expect(page.getByText('Thanks!')).toBeVisible();
  await page.reload();

  expect((await count(request, '/api/subscribers')) - before).toBe(1);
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
