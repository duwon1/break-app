// Automatic pass over a local web app: node scan.mjs http://localhost:3000 [report.json]
// Run it from the project folder; Playwright is loaded from that project's node_modules.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { NASTY, assertLocal } from './abuse.mjs';

const [start, reportFile = 'break-app-report.json'] = process.argv.slice(2);
if (!start) {
  console.error('usage: node scan.mjs http://localhost:3000 [report.json]');
  process.exit(2);
}
assertLocal(start);

const require = createRequire(join(process.cwd(), 'noop.js'));
let chromium;
for (const name of ['@playwright/test', 'playwright']) {
  try {
    ({ chromium } = require(name));
    break;
  } catch {}
}
if (!chromium) {
  console.error('Playwright not found here. Install it first: npm install -D @playwright/test');
  process.exit(2);
}

const MAX_PAGES = 20;
const BUTTONS = 'button, input[type=submit], input[type=button], [role=button]';
const FIELDS = 'textarea, input:not([type]), input[type=text], input[type=search], input[type=email]';
const RISKY = /delete|remove|log ?out|sign ?out|pay|buy|purchase|삭제|탈퇴|로그아웃|결제|구매/i;
const SUCCESS = /saved|success|done|complete|thank|완료|성공|저장되/i;
const isWrite = (request) => !['GET', 'HEAD', 'OPTIONS'].includes(request.method());
const isLocal = (url) => ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);

const findings = new Map();
function report(severity, type, page, target, detail) {
  findings.set(`${type} ${page} ${target}`, { severity, type, page, target, detail });
}

const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch());

async function open(url, { viewport, failWrites } = {}) {
  const context = await browser.newContext(viewport ? { viewport } : {});
  const page = await context.newPage();
  const state = { pending: 0, errors: [], writes: [] };

  // Never let a test write to a service outside this machine.
  await context.route('**/*', (route) => {
    const request = route.request();
    if (!isWrite(request)) return route.fallback();
    if (!isLocal(request.url())) return route.abort();
    if (failWrites) return route.fulfill({ status: 500, body: 'error' });
    return route.fallback();
  });

  page.on('dialog', (dialog) => dialog.dismiss());
  page.on('pageerror', (error) => state.errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      state.errors.push(message.text());
    }
  });
  page.on('request', (request) => {
    state.pending++;
    if (isWrite(request)) state.writes.push(request);
  });
  page.on('requestfinished', () => state.pending--);
  page.on('requestfailed', () => state.pending--);
  page.on('response', (response) => {
    if (response.request().isNavigationRequest() && response.frame() === page.mainFrame()) {
      state.status = response.status();
    }
    if (response.status() >= 500 && !failWrites) {
      state.errors.push(`${response.status()} from ${new URL(response.url()).pathname}`);
    }
  });

  // An error page with an empty body makes goto throw; the status is still recorded above.
  await page.goto(url).catch((error) => {
    if (!state.status) throw error;
  });
  await settle(page, state);
  return { context, page, state };
}

async function settle(page, state) {
  await page.waitForTimeout(300);
  const end = Date.now() + 5000;
  while (state.pending > 0 && Date.now() < end) await page.waitForTimeout(100);
  await page.waitForTimeout(200);
}

async function fill(page, value) {
  for (const field of await page.locator(FIELDS).all()) {
    if (!(await field.isEditable())) continue;
    if (value !== undefined) await field.fill(value);
    else if (!(await field.inputValue())) await field.fill('test@example.com');
  }
}

// 1. Visit every page reachable by links.
const origin = new URL(start).origin;
const queue = [{ url: new URL(start).href, from: '' }];
const seen = new Set([queue[0].url]);
const pages = [];

while (queue.length && pages.length < MAX_PAGES) {
  const { url, from } = queue.shift();
  const path = new URL(url).pathname + new URL(url).search;
  const { context, page, state } = await open(url);

  if (state.status >= 400) {
    report('medium', 'broken-link', from, path, `the link leads to ${state.status}`);
    await context.close();
    continue;
  }
  if (state.errors.length) report('medium', 'error-on-load', path, 'page', state.errors[0]);

  const links = await page.locator('a[href]').evaluateAll((all) => all.map((a) => a.href));
  for (const link of links.map((href) => href.split('#')[0])) {
    if (!link.startsWith(origin) || seen.has(link) || RISKY.test(link)) continue;
    seen.add(link);
    queue.push({ url: link, from: path });
  }

  const buttons = [];
  for (const [index, button] of (await page.locator(BUTTONS).all()).entries()) {
    const label = await button.evaluate(
      (el) => (el.innerText || el.value || el.getAttribute('aria-label') || el.id || '').trim(),
    );
    if ((await button.isVisible()) && (await button.isEnabled())) buttons.push({ index, label });
  }
  pages.push({ url, path, buttons });

  await page.setViewportSize({ width: 375, height: 812 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  if (overflow > 1) report('low', 'phone-layout', path, 'page', `${overflow}px wider than a phone screen`);
  await context.close();
}

// 2. Press every button: once, twice, and with the server failing.
const skipped = [];
for (const { url, path, buttons } of pages) {
  for (const { index, label } of buttons) {
    const name = `button "${label}"`;
    if (RISKY.test(label)) {
      skipped.push(`${path} ${name}: looks destructive or paid`);
      continue;
    }

    const once = await open(url);
    await fill(once.page);
    once.state.errors.length = 0;
    await once.page.locator(BUTTONS).nth(index).click({ timeout: 3000 }).catch(() => {});
    await settle(once.page, once.state);
    if (once.state.errors.length) report('high', 'button-error', path, name, once.state.errors[0]);
    const writes = once.state.writes.length;
    const posted = once.state.writes.some((r) => r.isNavigationRequest());
    if (posted) {
      await once.page.reload().catch(() => {});
      await settle(once.page, once.state);
      if (once.state.writes.length > writes) {
        report('medium', 'refresh-resubmits', path, name, 'refreshing the result sends the form again');
      }
    }
    await once.context.close();
    if (!writes) continue;

    const twice = await open(url);
    await fill(twice.page);
    await twice.page.locator(BUTTONS).nth(index).evaluate((el) => {
      el.click();
      el.click();
    });
    await settle(twice.page, twice.state);
    const sent = new Set();
    for (const r of twice.state.writes) {
      const key = `${r.method()} ${r.url()} ${r.postData()}`;
      // A repeated POST usually creates a second record; PUT and PATCH usually do not.
      const severity = r.method() === 'POST' ? 'high' : 'low';
      if (sent.has(key)) report(severity, 'double-submit', path, name, 'a double click sends the same request twice');
      sent.add(key);
    }
    await twice.context.close();

    const broken = await open(url, { failWrites: true });
    await fill(broken.page);
    const before = await broken.page.locator('body').innerText();
    await broken.page.locator(BUTTONS).nth(index).click({ timeout: 3000 }).catch(() => {});
    await settle(broken.page, broken.state);
    const after = await broken.page.locator('body').innerText();
    const added = after.split('\n').filter((line) => !before.split('\n').includes(line)).join(' ');
    if (after === before) {
      report('medium', 'silent-failure', path, name, 'the server fails and the screen does not change');
    } else if (SUCCESS.test(added)) {
      report('high', 'false-success', path, name, `the server fails but the screen says "${added.trim()}"`);
    }
    await broken.context.close();
  }
}

// 3. Script injection last, because it leaves the payload in the data.
const payload = NASTY.find((value) => value.includes('onerror'));
for (const { url, path, buttons } of pages) {
  for (const { index, label } of buttons) {
    if (RISKY.test(label)) continue;
    const { context, page, state } = await open(url);
    await fill(page, payload);
    await page.locator(BUTTONS).nth(index).click({ timeout: 3000 }).catch(() => {});
    await settle(page, state);
    let ran = await page.evaluate(() => window.__xss);
    if (!ran) {
      await page.goto(url);
      await settle(page, state);
      ran = await page.evaluate(() => window.__xss);
    }
    if (ran) report('high', 'script-injection', path, `button "${label}"`, 'text typed by a user runs as code');
    await context.close();
    if (ran) break;
  }
}

await browser.close();

const order = { high: 0, medium: 1, low: 2 };
const list = [...findings.values()].sort((a, b) => order[a.severity] - order[b.severity]);
writeFileSync(reportFile, JSON.stringify({ url: start, pages: pages.map((p) => p.path), findings: list, skipped }, null, 2));

console.log(`Checked ${pages.length} page(s). Found ${list.length} problem(s).`);
for (const f of list) console.log(`[${f.severity}] ${f.type}  ${f.page} ${f.target}: ${f.detail}`);
for (const line of skipped) console.log(`skipped ${line}`);
console.log(`Report: ${reportFile}`);
process.exitCode = list.length ? 1 : 0;
