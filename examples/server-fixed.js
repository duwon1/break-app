const http = require('node:http');

const orders = [];
const orderKeys = new Set();
const subscribers = [];
const products = ['coffee', 'cake', 'cocoa'];
let profile = { name: 'Kim', memo: '', version: 1 };

const page = (thanks) => `<!doctype html>
<meta charset="utf-8">
<style>body { overflow-wrap: anywhere; }</style>
<title>Tiny Shop</title>
<h1><img src="/logo.svg" alt="" width="32" height="32"> Tiny Shop</h1>
<p><a href="/help">Help</a></p>
<div style="max-width: 600px">Today's menu: coffee, cake, cocoa</div>
<button id="coupon">Show coupon</button>
<p id="coupon-code"></p>
<button id="order">Order coffee</button>
<p id="order-status"></p>
<p id="count"></p>

<h2>Search</h2>
<input id="q" aria-label="Search">
<p id="results"></p>

<h2>Profile</h2>
<label>Name <input id="name" disabled></label>
<label>Memo <input id="memo" disabled></label>
<button id="save" disabled>Save</button>
<p id="load-error"></p>
<p id="status"></p>
<p>Hello, <span id="hello"></span></p>
<p>Badge: <span id="badge"></span></p>

<h2>Newsletter</h2>
<form method="post" action="/subscribe">
  <input name="email" type="email" required aria-label="Email" value="kim@example.com">
  <button>Subscribe</button>
</form>
<p>${thanks ? 'Thanks!' : ''}</p>

<script>
const $ = (id) => document.getElementById(id);

function show(name) {
  $('hello').textContent = name;
  const letters = Array.from(new Intl.Segmenter().segment(name), (s) => s.segment);
  $('badge').textContent = letters.slice(0, 10).join('');
}

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(res.status);
  return res.json();
}

function loadFailed() {
  $('load-error').textContent = 'Could not load data, try again';
}

async function refresh() {
  try {
    const orders = await getJson('/api/orders');
    $('count').textContent = 'Orders: ' + orders.length;
  } catch {
    loadFailed();
  }
}

let version;
let orderKey;

async function load() {
  try {
    const p = await getJson('/api/profile');
    $('name').value = p.name ?? '';
    $('memo').value = p.memo ?? '';
    version = p.version;
    show(p.name ?? '');
    $('name').disabled = $('memo').disabled = $('save').disabled = false;
  } catch {
    loadFailed();
  }
}

const coupons = { today: 'COFFEE10' };

$('coupon').onclick = () => {
  $('coupon-code').textContent = coupons.today;
};

$('order').onclick = async () => {
  $('order').disabled = true;
  orderKey ??= crypto.randomUUID(); // kept until the server confirms, so a retry is recognised
  try {
    const res = await fetch('/api/orders', { method: 'POST', headers: { 'idempotency-key': orderKey } });
    if (!res.ok) throw new Error();
    orderKey = undefined;
    $('order-status').textContent = 'Ordered!';
  } catch {
    $('order-status').textContent = 'Order failed, try again';
  }
  $('order').disabled = false;
  refresh();
};

$('q').oninput = async () => {
  const q = $('q').value;
  let found;
  try {
    found = (await getJson('/api/search?q=' + encodeURIComponent(q))).join(', ');
  } catch {
    found = 'Search failed, try again';
  }
  if (q !== $('q').value) return;
  $('results').textContent = found;
};

$('save').onclick = async () => {
  const sent = { name: $('name').value, memo: $('memo').value, version };
  $('save').disabled = true;
  try {
    const res = await fetch('/api/profile', { method: 'PUT', body: JSON.stringify(sent) });
    if (res.ok) {
      version = (await res.json()).version;
      $('status').textContent = 'Saved!';
      show(sent.name);
    } else {
      $('status').textContent =
        res.status === 409 ? 'Save failed: changed in another tab, reload' : 'Save failed';
    }
  } catch {
    $('status').textContent = 'Save failed: no connection';
  }
  $('save').disabled = false;
};

refresh();
load();
</script>`;

function send(res, type, body) {
  res.writeHead(200, { 'content-type': type });
  res.end(body);
}

const json = (res, data) => send(res, 'application/json', JSON.stringify(data));
const html = (res, body) => send(res, 'text/html; charset=utf-8', body);

const server = http
  .createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      let url;
      try {
        url = new URL(req.url, 'http://localhost');
      } catch {
        res.writeHead(400);
        return res.end();
      }
      const { pathname, searchParams } = url;

      if (pathname === '/') return html(res, page(searchParams.has('subscribed')));
      if (pathname === '/help') return html(res, '<meta charset="utf-8"><h1>Help</h1>');
      if (pathname === '/subscribe' && req.method === 'POST') {
        if (!/^[^@\s]+@[^@\s]+$/.test(new URLSearchParams(body).get('email') ?? '')) {
          res.writeHead(400);
          return res.end();
        }
        subscribers.push(body);
        res.writeHead(303, { location: '/?subscribed' });
        return res.end();
      }
      if (pathname === '/api/subscriber-count') return json(res, { count: subscribers.length });
      if (pathname === '/api/subscribers') {
        res.writeHead(401); // the list is private and this shop has no login yet
        return res.end();
      }
      if (pathname === '/logo.svg') {
        return send(res, 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><circle cx="1" cy="1" r="1"/></svg>');
      }
      if (pathname === '/api/orders') {
        const key = req.headers['idempotency-key'];
        if (req.method === 'POST' && !orderKeys.has(key)) {
          if (key) orderKeys.add(key);
          orders.push({ id: orders.length + 1 });
        }
        return json(res, orders);
      }
      if (pathname === '/api/search') {
        const q = searchParams.get('q') || '';
        return json(res, products.filter((p) => p.startsWith(q)));
      }
      if (pathname === '/api/profile') {
        if (req.method === 'PUT') {
          let next;
          try {
            next = JSON.parse(body);
          } catch {}
          if (typeof next?.name !== 'string' || typeof next?.memo !== 'string') {
            res.writeHead(400);
            return res.end();
          }
          if (next.version !== profile.version) {
            res.writeHead(409);
            return res.end();
          }
          profile = { ...next, version: profile.version + 1 };
        }
        return json(res, profile);
      }
      res.writeHead(404);
      res.end();
    });
  })
  .listen(Number(process.env.PORT ?? 4178), '127.0.0.1', () => console.log(`listening ${server.address().port}`));
