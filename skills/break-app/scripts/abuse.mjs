export const NASTY = [
  '',
  '   ',
  'a'.repeat(5000),
  '👨‍👩‍👧‍👦🎉'.repeat(20),
  'مرحبا שלום',
  '<img src=x onerror="window.__xss=1">',
  "' OR '1'='1",
  '-1',
  '0.1e999',
];

export function assertLocal(url) {
  const { hostname } = new URL(url);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)) {
    throw new Error(`break-app only runs against a local server, got ${hostname}`);
  }
}

// DOM clicks in one tick: faster than any re-render, like a queued double click.
export async function rapidClick(locator, times = 2) {
  assertLocal(locator.page().url());
  await locator.evaluate((el, n) => {
    for (let i = 0; i < n; i++) el.click();
  }, times);
}

// The server handles the request at once; only the answer is late.
// `match` is a glob, or a function of the URL to delay one query and not another.
export async function slow(page, match, ms = 2000) {
  await page.route(match, async (route) => {
    const response = await route.fetch();
    await new Promise((resolve) => setTimeout(resolve, ms));
    await route.fulfill({ response });
  });
}

// The server does the work but the browser never hears back. Once, so a retry gets through.
// Reads pass through, so that polling cannot use up the one loss.
export async function loseResponse(page, match) {
  let lost = false;
  await page.route(match, async (route) => {
    if (lost || ['GET', 'HEAD'].includes(route.request().method())) return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort('connectionreset');
  });
}

// The request never reaches the server. `only` is 'reads' or 'writes'; leave it out to fail both.
export async function fail(page, match, status = 500, only) {
  await page.route(match, (route) => {
    const read = ['GET', 'HEAD'].includes(route.request().method());
    if ((only === 'reads' && !read) || (only === 'writes' && read)) return route.fallback();
    return route.fulfill({ status, body: 'error' });
  });
}

export async function twoTabs(context, url) {
  assertLocal(url);
  const tabs = [await context.newPage(), await context.newPage()];
  // Wait for each tab to load its data, or a late load would overwrite what the test types.
  for (const tab of tabs) await tab.goto(url, { waitUntil: 'networkidle' });
  return tabs;
}
