const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

// Execute the production definitions, omitting only browser startup side effects.
const source = fs.readFileSync(path.join(__dirname, '../amazon-tracking-assistant.user.js'), 'utf8');
const boundary = source.lastIndexOf("  window.addEventListener('languagechange'");
assert.ok(boundary > 0);
const context = { localStorage: { getItem: () => null }, navigator: { languages: ['zh-CN'] } };
vm.createContext(context);
vm.runInContext(source.slice(0, boundary) + '\n globalThis.api = { itemName, itemQuantity, modelName, reconcileItems, itemDiagnostics, packageItems, orderItems, groupItems, mergePackageRow, csvContent, tsvContent, packageLinks, showPanel };\n})();', context);
const { itemName, itemQuantity, modelName, reconcileItems, itemDiagnostics } = context.api;
const image = (alt, label, title = '') => ({
  getAttribute: key => key === 'alt' ? alt : '',
  closest: () => ({ textContent: label, getAttribute: key => key === 'title' ? title : '' })
});
assert.equal(itemName(image('Apple iPad Air 11-inch (M4)', '2')), 'Apple iPad Air 11-inch (M4)');
assert.equal(itemName(image('Apple MacBook Air 15-inch', 'B012345678')), 'Apple MacBook Air 15-inch');
assert.equal(itemName(image('', '2')), '');
assert.equal(itemName(image('', 'B012345678')), '');
assert.equal(itemName(image('Climate Pledge Friendly', '')), '');
assert.equal(itemName(image('', '2', 'Apple MacBook Air 13-inch')), 'Apple MacBook Air 13-inch');
assert.equal(itemQuantity({ textContent: 'Quantity: 2' }), 2);
assert.equal(itemQuantity({ textContent: 'MacBook Air 13-inch 512GB' }), null);
assert.equal(itemQuantity({ textContent: 'Quantity: 0' }), null);
assert.equal(modelName('Apple 2026 MacBook Air 13-inch Laptop with M5 chip'), 'MacBook Air 13');
assert.equal(modelName('Apple iPad Air 11-inch (M4)'), 'iPad Air M4');
assert.equal(reconcileItems([{ asin: 'A', quantity: null }], [{ asin: 'A', quantity: 2, price: 10 }]).amount, null);
assert.equal(reconcileItems([{ asin: 'A', quantity: 2 }], [{ asin: 'A', quantity: 2, price: 10 }]).amount, 20);
const report = itemDiagnostics({ querySelectorAll: () => [], querySelector: () => null });
assert.equal(report.items.length, 0);
assert.equal(report.trackingFields, 0);
assert.equal(source.match(/@version\s+(\S+)/)[1], source.match(/SCRIPT_VERSION = '([^']+)'/)[1]);
console.log('Production item parsing regression checks passed');

// Synthetic HTML reproduces the supplied OL/LI/badge structure without personal data.
const { parseHTML } = require('linkedom');
const { packageItems, orderItems, groupItems, mergePackageRow } = context.api;
const doc = html => parseHTML(`<html><body>${html}</body></html>`).document;
const ids = ['B000000001', 'B000000002', 'B000000003', 'B000000004', 'B000000005'];
const names = ['Apple iPad Air 11-inch (M4) Purple', 'Apple MacBook Air 13-inch Silver',
  'Apple iPad 11-inch: A16 chip Pink', 'Apple MacBook Air 13-inch Starlight', 'Apple iPad Air 11-inch (M4) Starlight'];
const thumbnail = (id, name, qty, duplicate = false) => `<a href="https://www.amazon.com/dp/${id}"><img alt="${name}">${duplicate ? `<img alt="${name}">` : ''}${qty > 1 ? `<span>${qty}</span>` : ''}</a>`;
const packageDoc = doc(`<div><ol>${[[0, 2], [0, 1], [1, 2], [2, 2], [3, 1]].map(([i, qty]) =>
  `<li>${thumbnail(ids[i], ids[i], qty, true)}</li>`).join('')}</ol><section><div class="pt-delivery-card-trackingId">TBA000000000001</div></section></div>
  <aside><ol><li>${thumbnail(ids[4], names[4], 99)}</li></ol></aside>`);
const pkg = packageItems(packageDoc);
assert.equal(pkg.length, 5, 'duplicate images and recommendations must not add products');
assert.deepEqual(Array.from(pkg, p => p.quantity), [2, 1, 2, 2, 1]);
assert.ok(pkg.every(p => !p.name), 'ASIN is not a title');

const purchaseRow = (i, qty, price) => `<div class="purchase-row"><div class="image-column">${thumbnail(ids[i], ids[i], qty)}</div>
  <div><a href="https://www.amazon.com/dp/${ids[i]}">${names[i]}</a><p>Sold by: Amazon.com</p><p>Return window closed</p><span>$${price}</span></div></div>`;
const order = rows => doc(`<section>Order Summary Item(s) Subtotal: $99999.00</section><section>${rows}</section>
  <aside>${thumbnail(ids[4], names[4], 99)}<span>$9.99</span></aside>`);
const products = [
  ...orderItems(order(purchaseRow(3, 1, '1,099.00') + purchaseRow(0, 1, '749.00')), 'synthetic-a'),
  ...orderItems(order(purchaseRow(1, 2, '1,099.00')), 'synthetic-b'),
  ...orderItems(order(purchaseRow(4, 1, '749.00') + purchaseRow(0, 2, '749.00')), 'synthetic-c'),
  ...orderItems(order(purchaseRow(2, 2, '499.00')), 'synthetic-d')
];
assert.equal(products.length, 6);
const reconciled = reconcileItems(pkg, products);
assert.equal(reconciled.amount, 6542, 'exclude the separate shipment, do not sum whole-order totals');
assert.deepEqual(Array.from(groupItems(reconciled.items), g => [g.name, g.quantity]),
  [['iPad Air M4', 3], ['MacBook Air 13', 3], ['iPad A16', 2]]);
assert.equal(reconcileItems(pkg, products.map((p, i) => i === 1 ? { ...p, price: 700 } : p)).amount, null, 'conflicting unit prices');
assert.equal(reconcileItems([{ ...pkg[0], quantity: 4 }], products).amount, null, 'do not exceed purchased quantity');
assert.equal(reconcileItems(pkg, products.filter(p => p.asin !== ids[2])).amount, null, 'missing purchase row');
assert.equal(reconcileItems(pkg, products.map(p => ({ ...p, price: null }))).amount, null, 'missing prices');
assert.equal(orderItems(order(purchaseRow(0, 2, '749.00').replace('Return window closed', 'Grand Total')), 'x').length, 0);
const base = { items: pkg, orders: ['synthetic-a'], state: '待识别', amount: null, orderConfidence: '已确认' };
const enriched = mergePackageRow(base, { ...base, items: pkg.map(p => ({ ...p, name: 'Apple iPad Air M4' })) });
assert.equal(enriched.items.length, 5);
assert.equal(enriched.items[0].name, 'Apple iPad Air M4');
console.log('Synthetic split/consolidated package DOM checks passed ($6542, 8 units)');

const test = require('node:test');
test('one Amazon price with accessibility and display copies', () => {
  const markup = purchaseRow(0, 1, '49.99')
    .replace('</a>', '</a><div class="od-item-view-qty"><span>4</span></div>')
    .replace('<span>$49.99</span>', '<span class="a-price a-text-price"><span class="a-offscreen">$49.99</span><span aria-hidden="true">$49.99</span></span>');
  const parse = html => orderItems(order(html), 'demo');
  assert.equal(reconcileItems([{ asin: ids[0], quantity: 4 }], parse(markup)).amount, 199.96);
  assert.equal(parse(markup.replace('$49.99', '$39.99')).length, 0);
  assert.equal(parse(markup.replace('Sold by', '$9.99 Sold by')).length, 0);
});
test('product title with Sleep Tracking is not a package', () => {
  context.document = doc('<div class="a-box-group"><a href="/dp/B000000001">Watch with Sleep Tracking</a></div>');
  assert.equal(context.api.packageLinks().length, 0);
});
test('short device names preserve model variants', () => {
  assert.equal(modelName('Amazon Echo Dot (5th gen), Vibrant sounding speaker'), 'Echo Dot 5th gen');
  assert.equal(modelName('Amazon Fire TV Stick 4K Select, start streaming'), 'Fire TV Stick 4K Select');
});
context.URL = URL;
context.location = new URL('https://www.amazon.com/gp/css/order-history');
test('nested order cards keep separate fallback orders', () => {
  const orders = ['100-0000000-0000001', '100-0000000-0000002'];
  context.document = doc('<div class="a-box-group">' + orders.map((id, i) =>
    `<div data-order-id="${id}">${id}<a href="/progress-tracker/${i}">Track package</a></div>`).join('') + '</div>');
  assert.deepEqual(Array.from(context.api.packageLinks(), link => link.fallbackOrder), orders);
  for (const link of context.document.querySelectorAll('a')) link.href = '/progress-tracker/shared';
  assert.deepEqual(Array.from(context.api.packageLinks(), link => link.fallbackOrder), ['']);
});
const five = { ...base, tracking: 'TBA000000000001', items: ['One','Two','Three','Four','Apple iPad Air 11-inch (M4)'].map(name => ({ name, quantity: 1, price: null })) };
for (const format of ['csvContent', 'tsvContent']) test(format + ' includes fifth model', () => {
  assert.match(context.api[format]([five]), /iPad Air M4 ×1/);
});
test('filter finds fifth model and preserves typed text', () => {
  context.document = doc('');
  context.api.showPanel([five], { visited: 1, errors: [] });
  const input = context.document.querySelector('[data-role=filter]');
  assert.match(context.document.querySelector('tbody').textContent, /Four ×1; \+1/);
  input.value = 'pin';
  input.oninput({ isComposing: true });
  assert.equal(input.isConnected, true);
  input.value = 'iPad Air M4';
  input.oninput();
  assert.equal(context.document.querySelectorAll('tbody tr').length, 1);
  assert.equal(context.document.querySelector('[data-role=filter]').value, input.value);
});
test('order history route used by Amazon is supported', () => {
  assert.ok(source.includes('https://www.amazon.com/gp/your-account/order-history*'));
});
