const http = require('node:http');

const orders = [];
const orderKeys = new Set();
const subscribers = [];
const products = ['coffee', 'cake', 'cocoa'];
let profile = { name: 'Kim', memo: '', version: 1 };

const page = (thanks) => `<!doctype html>
<meta charset="utf-8">
<title>Tiny Shop</title>
<h1>Tiny Shop</h1>
<p><a href="/help">Help</a></p>
<div style="max-width: 600px">Today's menu: coffee, cake, cocoa</div>
<button id="coupon">Show coupon</button>
<p id="coupon-code"></p>
<button id="order">Order coffee</button>
<p id="order-status"></p>
<p id="count"></p>

<h2>Search</h2>
<input id="q">
<p id="results"></p>

<h2>Profile</h2>
<label>Name <input id="name"></label>
<label>Memo <input id="memo"></label>
<button id="save">Save</button>
<p id="status"></p>
<p>Hello, <span id="hello"></span></p>
<p>Badge: <span id="badge"></span></p>

<h2>Newsletter</h2>
<form method="post" action="/subscribe">
  <input name="email" value="kim@example.com">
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

async function refresh() {
  const orders = await (await fetch('/api/orders')).json();
  $('count').textContent = 'Orders: ' + orders.length;
}

let version;
let orderKey;

async function load() {
  const p = await (await fetch('/api/profile')).json();
  $('name').value = p.name;
  $('memo').value = p.memo;
  version = p.version;
  show(p.name);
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
  const found = await (await fetch('/api/search?q=' + encodeURIComponent(q))).json();
  if (q !== $('q').value) return;
  $('results').textContent = found.join(', ');
};

$('save').onclick = async () => {
  $('save').disabled = true;
  const res = await fetch('/api/profile', {
    method: 'PUT',
    body: JSON.stringify({ name: $('name').value, memo: $('memo').value, version }),
  });
  $('save').disabled = false;
  if (!res.ok) {
    $('status').textContent =
      res.status === 409 ? 'Save failed: changed in another tab, reload' : 'Save failed';
    return;
  }
  version = (await res.json()).version;
  $('status').textContent = 'Saved!';
  show($('name').value);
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

http
  .createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const { pathname, searchParams } = new URL(req.url, 'http://localhost');

      if (pathname === '/') return html(res, page(searchParams.has('subscribed')));
      if (pathname === '/help') return html(res, '<meta charset="utf-8"><h1>Help</h1>');
      if (pathname === '/subscribe' && req.method === 'POST') {
        subscribers.push(body);
        res.writeHead(303, { location: '/?subscribed' });
        return res.end();
      }
      if (pathname === '/api/subscribers') return json(res, subscribers);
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
          const next = JSON.parse(body);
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
  .listen(Number(process.env.PORT) || 4178, '127.0.0.1');
