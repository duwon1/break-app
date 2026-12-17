const http = require('node:http');

const orders = [];
const subscribers = [];
const products = ['coffee', 'cake', 'cocoa'];
let profile = { name: 'Kim', memo: '' };

const page = (thanks) => `<!doctype html>
<meta charset="utf-8">
<title>Tiny Shop</title>
<h1><img src="/logo.svg" alt="" width="32" height="32"> Tiny Shop</h1>
<p><a href="/help">Help</a></p>
<div style="width: 600px">Today's menu: coffee, cake, cocoa</div>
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
  $('hello').innerHTML = name;
  $('badge').textContent = name.slice(0, 10);
}

async function refresh() {
  const orders = await (await fetch('/api/orders')).json();
  $('count').textContent = 'Orders: ' + orders.length;
}

async function load() {
  const p = await (await fetch('/api/profile')).json();
  $('name').value = p.name;
  $('memo').value = p.memo;
  show(p.name);
}

$('coupon').onclick = () => {
  $('coupon-code').textContent = window.coupons.today;
};

$('order').onclick = async () => {
  try {
    const res = await fetch('/api/orders', { method: 'POST' });
    if (!res.ok) throw new Error();
    $('order-status').textContent = 'Ordered!';
  } catch {
    $('order-status').textContent = 'Order failed, try again';
  }
  refresh();
};

$('q').oninput = async () => {
  const q = $('q').value;
  const found = await (await fetch('/api/search?q=' + encodeURIComponent(q))).json();
  $('results').textContent = found.join(', ');
};

$('save').onclick = async () => {
  await fetch('/api/profile', {
    method: 'PUT',
    body: JSON.stringify({ name: $('name').value, memo: $('memo').value }),
  });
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

const server = http
  .createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const { pathname, searchParams } = new URL(req.url, 'http://localhost');

      if (pathname === '/') return html(res, page(false));
      if (pathname === '/subscribe' && req.method === 'POST') {
        subscribers.push(body);
        return html(res, page(true));
      }
      if (pathname === '/api/subscriber-count') return json(res, { count: subscribers.length });
      if (pathname === '/api/subscribers') return json(res, subscribers);
      if (pathname === '/api/orders') {
        if (req.method === 'POST') orders.push({ id: orders.length + 1 });
        return json(res, orders);
      }
      if (pathname === '/api/search') {
        const q = searchParams.get('q') || '';
        return json(res, products.filter((p) => p.startsWith(q)));
      }
      if (pathname === '/api/profile') {
        if (req.method === 'PUT') profile = JSON.parse(body);
        return json(res, profile);
      }
      res.writeHead(404);
      res.end();
    });
  })
  .listen(Number(process.env.PORT ?? 4178), '127.0.0.1', () => console.log(`listening ${server.address().port}`));
