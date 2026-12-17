// Automatic pass over a local web app. Run it from the project folder, with the app running:
//   node scan.mjs http://localhost:3000 [--routes inventory.json] [--auth state.json] [--out .break-app]
// Playwright is loaded from the project's node_modules.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { NASTY, assertLocal } from './abuse.mjs';

const [start, ...rest] = process.argv.slice(2);
if (!start) {
  console.error('usage: node scan.mjs <local url> [--routes file] [--auth file] [--out folder]');
  process.exit(2);
}
assertLocal(start);
const option = (name) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
const routesFile = option('--routes');
const authFile = option('--auth');
const outDir = option('--out') || '.break-app';
const inventory = routesFile ? JSON.parse(readFileSync(routesFile, 'utf8')) : {};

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

const MAX_PAGES = 30;
const MAX_BUTTONS = 30; // per page
const BUTTONS = 'button, input[type=submit], input[type=button], [role=button]';
const FIELDS = 'textarea, input:not([type]), input[type=text], input[type=search], input[type=email]';
const RISKY = /delete|remove|log ?out|sign ?out|pay|buy|purchase|refund|삭제|탈퇴|로그아웃|결제|구매|환불/i;
const SUCCESS = /saved|success|done|complete|thank|완료|성공|저장(되|됐|했)|등록(되|됐|했)/i;
const MESSAGE = /error|fail|could ?n.t|could not|unable|not |try again|retry|offline|오류|실패|다시|없습니다|못|않/i;
const isWrite = (request) => !['GET', 'HEAD', 'OPTIONS'].includes(request.method());
const isLocal = (url) => ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
const origin = new URL(start).origin;
const pathOf = (url) => new URL(url).pathname + new URL(url).search;

const findings = new Map();
const notes = new Set();
const skipped = [];
function report(severity, type, where, target, detail) {
  findings.set(`${type} ${where} ${target}`, { severity, type, where, target, detail });
}

// What a server might send one day: nothing, or far too much.
const emptied = (v) =>
  Array.isArray(v) ? [] : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).map((k) => [k, null])) : v;
// Only the outermost list is multiplied: doing it at every level would grow without end.
const swollen = (v, listDone = false) => {
  if (Array.isArray(v)) {
    const length = listDone || !v.length ? v.length : 500;
    return Array.from({ length }, (_, i) => swollen(v[i % v.length], true));
  }
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swollen(x, listDone)]));
  }
  return typeof v === 'string' ? 'x'.repeat(2000) : v;
};

let dead = false;
const alive = () => fetch(start, { signal: AbortSignal.timeout(5000) }).then(() => true, () => false);

const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch());

// If Node cannot reach the app to begin with (it blocks some ports), silence later proves nothing.
const reachable = await alive();

// One step of the scan. A step that breaks is noted, and a dead app ends the scan with a report.
async function attempt(where, target, step) {
  if (dead) return undefined;
  let result;
  let error;
  try {
    result = await step();
  } catch (caught) {
    error = caught.message.split('\n')[0];
  }
  if (reachable && !(await alive())) {
    dead = true;
    report('high', 'server-crash', where, target, 'the app stopped answering here. Restart it.');
  } else if (error) {
    skipped.push(`${where} ${target}: could not be checked (${error})`);
  }
  return result;
}

// writes: 'error' | 'offline'   reads (fetch and XHR only): 'error' | 'empty' | 'huge'
async function open(url, { writes, reads } = {}) {
  const context = await browser.newContext(authFile ? { storageState: authFile } : {});
  const page = await context.newPage();
  const state = { pending: 0, errors: [], writes: [], missing: [], tampered: 0 };

  await context.route('**/*', async (route) => {
    const request = route.request();
    if (isWrite(request)) {
      // Never let a test write to a service outside this machine.
      if (!isLocal(request.url())) return route.abort();
      if (writes === 'error') return route.fulfill({ status: 500, body: 'error' });
      if (writes === 'offline') return route.abort('internetdisconnected');
      return route.fallback();
    }
    if (!reads || !['fetch', 'xhr'].includes(request.resourceType())) return route.fallback();
    state.tampered++;
    if (reads === 'error') return route.fulfill({ status: 500, body: 'error' });
    try {
      const response = await route.fetch();
      const data = await response.json().catch(() => undefined);
      if (data === undefined) return route.fulfill({ response });
      await route.fulfill({ response, json: reads === 'empty' ? emptied(data) : swollen(data) });
    } catch {
      await route.abort().catch(() => {});
    }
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
    const request = response.request();
    if (request.isNavigationRequest() && response.frame() === page.mainFrame()) state.status = response.status();
    if (response.status() >= 400 && ['image', 'script', 'stylesheet'].includes(request.resourceType())) {
      if (!response.url().endsWith('/favicon.ico')) state.missing.push(pathOf(response.url()));
    }
    if (response.status() >= 500 && !writes && !reads) {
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
    if (!(await field.isVisible()) || !(await field.isEditable())) continue;
    if (value !== undefined) await field.fill(value);
    else if (!(await field.inputValue())) await field.fill('test@example.com');
  }
}

const press = async ({ page, state }, index) => {
  await page.locator(BUTTONS).nth(index).click({ timeout: 3000 }).catch(() => {});
  await settle(page, state);
};
const bodyText = (page) => page.locator('body').innerText();
const overflowOf = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

// 1. Every page: reachable by links, plus the ones the code inventory lists.
const listed = [start];
for (const entry of inventory.pages || []) {
  const url = new URL(entry, start);
  if (url.origin === origin) listed.push(url.href);
  else skipped.push(`${entry}: listed page is on another address, not opened`);
}
const queue = listed.map((url) => ({ url: new URL(url).href, from: '(listed)' }));
const seen = new Set(queue.map((item) => item.url));
const pages = [];

async function visit(url, from) {
  const path = pathOf(url);
  console.log(`opening ${path}`);
  const { context, page, state } = await open(url);

  if (state.status >= 400) {
    report('medium', 'broken-link', from, path, `opening it gives ${state.status}`);
    await context.close();
    return;
  }
  if (state.errors.length) report('medium', 'error-on-load', path, 'page', state.errors[0]);
  for (const file of state.missing) report('medium', 'missing-file', path, file, 'the page asks for a file that is not there');

  const links = await page.locator('a[href]').evaluateAll((all) => all.map((a) => a.href));
  for (const link of links.map((href) => href.split('#')[0])) {
    if (!link.startsWith(origin) || seen.has(link) || RISKY.test(link)) continue;
    seen.add(link);
    queue.push({ url: link, from: path });
  }

  const unnamed = await page
    .locator('input:not([type=hidden]):not([type=submit]):not([type=button]), textarea, select')
    .evaluateAll((all) =>
      all
        .filter((el) => el.offsetParent && !el.labels?.length && !el.title && !el.placeholder)
        .filter((el) => !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby'))
        .map((el) => el.name || el.id || el.type),
    );
  for (const field of unnamed) report('low', 'unnamed-field', path, field, 'no label, so screen readers cannot say what it is');

  const buttons = [];
  for (const [index, button] of (await page.locator(BUTTONS).all()).entries()) {
    const label = await button.evaluate(
      (el) => (el.innerText || el.value || el.getAttribute('aria-label') || el.id || '').trim(),
    );
    if ((await button.isVisible()) && (await button.isEnabled())) buttons.push({ index, label });
  }
  if (buttons.length > MAX_BUTTONS) {
    skipped.push(`${path}: ${buttons.length - MAX_BUTTONS} more buttons were not pressed`);
    buttons.length = MAX_BUTTONS;
  }
  const text = await bodyText(page);
  pages.push({ url, path, buttons, text });

  await page.setViewportSize({ width: 375, height: 812 });
  const overflow = await overflowOf(page);
  if (overflow > 1) report('low', 'phone-layout', path, 'page', `${overflow}px wider than a phone screen`);
  await context.close();
}

while (queue.length && pages.length < MAX_PAGES && !dead) {
  const { url, from } = queue.shift();
  await attempt(from, pathOf(url), () => visit(url, from));
}
if (!pages.length && !findings.size) {
  console.error(`Could not check ${start}. ${skipped.join('; ')}`);
  await browser.close();
  process.exit(2);
}

// 2. The same pages when loading goes wrong.
const newLines = (before, after) => {
  const old = new Set(before.split('\n'));
  return after.split('\n').filter((line) => !old.has(line)).join(' ');
};

async function loadBadly(url, path, text) {
  const failed = await open(url, { reads: 'error' });
  if (failed.state.tampered) {
    if (failed.state.errors.length) {
      report('medium', 'load-failure-crash', path, 'page', failed.state.errors[0]);
    } else if (!MESSAGE.test(newLines(text, await bodyText(failed.page)))) {
      report('medium', 'load-failure-silent', path, 'page', 'data cannot be loaded and nothing says so');
    }
  }
  await failed.context.close();

  for (const reads of ['empty', 'huge']) {
    const odd = await open(url, { reads });
    if (odd.state.tampered) {
      const what = reads === 'empty' ? 'empty values' : 'very long data';
      if (odd.state.errors.length) {
        report('low', `${reads}-data-crash`, path, 'page', `if the server sends ${what}: ${odd.state.errors[0]}`);
      } else if (reads === 'huge' && (await overflowOf(odd.page)) > 1) {
        report('low', 'huge-data-layout', path, 'page', 'very long data pushes the page sideways');
      }
    }
    await odd.context.close();
  }
}

for (const { url, path, text } of pages) {
  await attempt(path, 'page', () => loadBadly(url, path, text));
}

// 3. Press every button: once, twice, with the server failing, and offline.
async function pressAll(url, path, button) {
  const { index, label } = button;
  const name = `button "${label}"`;
  if (RISKY.test(label)) {
    skipped.push(`${path} ${name}: looks destructive or paid`);
    return;
  }

  const once = await open(url);
  await fill(once.page);
  once.state.errors.length = 0;
  await press(once, index);
  if (once.state.errors.length) report('high', 'button-error', path, name, once.state.errors[0]);
  const writes = once.state.writes.length;
  if (once.state.writes.some((r) => r.isNavigationRequest())) {
    await once.page.reload().catch(() => {});
    await settle(once.page, once.state);
    if (once.state.writes.length > writes) {
      report('medium', 'refresh-resubmits', path, name, 'refreshing the result sends the form again');
    }
  }
  await once.context.close();
  if (!writes) return;
  button.sends = true;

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
    if (sent.has(key)) {
      // A repeated POST usually creates a second record; PUT and PATCH usually do not.
      if (r.method() === 'POST') report('high', 'double-submit', path, name, 'a double click sends the same request twice');
      else notes.add(`${path} ${name}: a double click repeats a ${r.method()} request`);
    }
    sent.add(key);
  }
  await twice.context.close();

  for (const mode of ['error', 'offline']) {
    const broken = await open(url, { writes: mode });
    await fill(broken.page);
    const before = await bodyText(broken.page);
    await press(broken, index);
    const after = await bodyText(broken.page);
    const added = newLines(before, after);
    const when = mode === 'error' ? 'the server fails' : 'the internet is off';
    if (after === before) {
      report('medium', `${mode}-silent`, path, name, `${when} and the screen does not change`);
    } else if (SUCCESS.test(added) && !MESSAGE.test(added)) {
      report('high', `${mode}-false-success`, path, name, `${when} but the screen says "${added.trim()}"`);
    }
    await broken.context.close();
  }
}

for (const { url, path, buttons } of pages) {
  if (dead) break;
  console.log(`pressing ${buttons.length} button(s) on ${path}`);
  for (const button of buttons) {
    await attempt(path, `button "${button.label}"`, () => pressAll(url, path, button));
  }
}

// Input checks are slow, so they use the buttons that send data, or else the first few.
const forInput = (buttons) => {
  const sending = buttons.filter((b) => b.sends);
  return sending.length ? sending : buttons.slice(0, 5);
};

// 4. Empty and very long input.
async function oddInput(url, path, index, label, kind, value) {
  const run = await open(url);
  if (await run.page.locator(FIELDS).count()) {
    await fill(run.page, value);
    run.state.errors.length = 0;
    const before = await overflowOf(run.page);
    await press(run, index);
    if (run.state.errors.length) {
      report('high', 'input-error', path, `button "${label}"`, `${kind} input: ${run.state.errors[0]}`);
    } else if (before <= 1 && (await overflowOf(run.page)) > 1) {
      report('low', 'long-input-layout', path, `button "${label}"`, 'very long input pushes the page sideways');
    }
  }
  await run.context.close();
}

console.log('trying empty, very long and script input');
for (const { url, path, buttons } of pages) {
  for (const { index, label } of forInput(buttons)) {
    if (RISKY.test(label)) continue;
    for (const [kind, value] of [['empty', ''], ['very long', 'a'.repeat(5000)]]) {
      await attempt(path, `button "${label}"`, () => oddInput(url, path, index, label, kind, value));
    }
  }
}

// 5. Script injection, late because it leaves the payload in the data.
const payload = NASTY.find((value) => value.includes('onerror'));
async function inject(url, path, index, label) {
  const run = await open(url);
  await fill(run.page, payload);
  await press(run, index);
  let ran = await run.page.evaluate(() => window.__xss);
  if (!ran) {
    await run.page.goto(url);
    await settle(run.page, run.state);
    ran = await run.page.evaluate(() => window.__xss);
  }
  if (ran) report('high', 'script-injection', path, `button "${label}"`, 'text typed by a user runs as code');
  await run.context.close();
  return ran;
}

for (const { url, path, buttons } of pages) {
  for (const { index, label } of forInput(buttons)) {
    if (RISKY.test(label)) continue;
    if (await attempt(path, `button "${label}"`, () => inject(url, path, index, label))) break;
  }
}
await browser.close();

// 6. Requests the page would never send. Last, because a crash here stops everything.
const cookies = authFile
  ? JSON.parse(readFileSync(authFile, 'utf8')).cookies.map((c) => `${c.name}=${c.value}`).join('; ')
  : '';
if (!reachable) skipped.push('direct requests: Node could not reach this address, so none were sent');

async function send(target, init, what) {
  if (dead || !reachable) return undefined;
  const response = await fetch(target, { redirect: 'manual', signal: AbortSignal.timeout(5000), ...init }).catch(
    () => undefined,
  );
  if (!(await alive())) {
    dead = true;
    report('high', 'server-crash', new URL(target).pathname, what, 'the app stopped answering. Restart it.');
  }
  return response;
}

function badBodies(api) {
  if (api.form) {
    return Object.keys(api.form).flatMap((key) => {
      const values = [['is empty', '']];
      if (/mail/i.test(key)) values.push(['is not an address', 'not-an-address']);
      return values.map(([how, value]) => [`${key} ${how}`, String(new URLSearchParams({ ...api.form, [key]: value }))]);
    });
  }
  if (!api.body) return [];
  const list = [['no fields', '{}']];
  for (const [key, value] of Object.entries(api.body)) {
    list.push([`${key} has the wrong type`, JSON.stringify({ ...api.body, [key]: typeof value === 'number' ? 'abc' : 12345 })]);
    if (typeof value === 'number') list.push([`${key} is negative`, JSON.stringify({ ...api.body, [key]: -1 })]);
  }
  list.push(['broken JSON', 'not json{']);
  return list;
}

for (const api of inventory.api || []) {
  const target = new URL(api.path, start);
  const method = (api.method || 'GET').toUpperCase();
  const where = `${method} ${api.path}`;
  if (target.origin !== origin || method === 'DELETE' || RISKY.test(api.path)) {
    skipped.push(`${where}: not called (other origin, destructive or paid)`);
    continue;
  }
  if (method === 'GET') {
    if (!api.private) continue;
    const response = await send(target, {}, 'request without login');
    if (response?.ok) report('high', 'open-without-login', where, 'no login', 'private data is given to anyone who asks');
    continue;
  }
  const type = api.form ? 'application/x-www-form-urlencoded' : 'application/json';
  const statuses = [];
  for (const [what, body] of badBodies(api)) {
    const response = await send(target, { method, body, headers: { 'content-type': type, cookie: cookies } }, what);
    if (!response) continue;
    const text = await response.text().catch(() => '');
    statuses.push(response.status);
    if (response.status >= 500) report('high', 'server-error', where, what, `answers ${response.status}`);
    if (/Traceback \(most recent|\n\s+at .+:\d+:\d+/.test(text)) {
      report('medium', 'stack-trace-shown', where, what, 'the error shows internal code');
    }
    if (response.status < 400) report('medium', 'accepts-bad-input', where, what, `answers ${response.status} instead of refusing`);
  }
  if (statuses.length && statuses.every((code) => [401, 403, 404].includes(code))) {
    skipped.push(`${where}: every request was turned away (login, CSRF token or wrong path), so bad input was not tested`);
  }
}
await send(new URL(`${origin}//`), {}, 'address with two slashes');

const order = { high: 0, medium: 1, low: 2 };
const list = [...findings.values()].sort((a, b) => order[a.severity] - order[b.severity]);
const cell = (value) => String(value).replace(/\s+/g, ' ').replaceAll('|', '\\|').slice(0, 200);
const section = (title, lines) => (lines.length ? `\n## ${title}\n\n${lines.map((l) => `- ${l}`).join('\n')}\n` : '');

mkdirSync(outDir, { recursive: true });
const reportFile = join(outDir, 'scan.md');
writeFileSync(
  reportFile,
  `# break-app scan

- App: ${start}
- Pages checked: ${pages.map((p) => p.path).join(', ')}
- API entries from the code inventory: ${(inventory.api || []).length}
- Logged in: ${authFile ? 'yes' : 'no'}

## Problems (${list.length})

These are leads. Confirm each with a test before fixing.

| Severity | Problem | Where | Target | Detail |
|---|---|---|---|---|
${list.map((f) => `| ${f.severity} | ${f.type} | ${cell(f.where)} | ${cell(f.target)} | ${cell(f.detail)} |`).join('\n')}
${section('Worth a look', [...notes])}${section('Skipped', skipped)}
## Not checked by the scan

- Two tabs, lost responses, out-of-order answers, the back button
- Rules only this app has: prices, permissions, limits
- Input checks on buttons that send nothing, beyond the first few
${inventory.api ? '' : '- API requests: no code inventory was given (--routes)\n'}`,
);

console.log(`Checked ${pages.length} page(s). Found ${list.length} problem(s).`);
for (const f of list) console.log(`[${f.severity}] ${f.type}  ${f.where} ${f.target}: ${cell(f.detail)}`);
if (dead) console.log('The app stopped answering during the scan. Restart it before going on.');
console.log(`Report: ${reportFile}`);
process.exitCode = list.length ? 1 : 0;
