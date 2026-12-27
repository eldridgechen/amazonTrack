'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');

const read = file => fs.readFileSync(require.resolve('../' + file + '.user.js'), 'utf8');
const amazon = read('amazon-tracking-assistant');
const mod = read('mod-reconcile');
function core(code, end, keys) {
  const boundary = code.lastIndexOf(end);
  assert.ok(boundary > 0);
  const ctx = { localStorage: { getItem: () => null }, navigator: { languages: ['zh-CN'] } };
  vm.runInNewContext(code.slice(0, boundary) + 'globalThis.api={' + keys + '};})();', ctx);
  return ctx.api;
}
const aa = core(amazon, "  window.addEventListener('languagechange'",
  'SCRIPT_VERSION,shippingAddress,packageAddress,mergePackageRow,routingExport,csvContent,tsvContent');
const ma = core(mod, '// Browser UI and userscript storage', 'validatePack,shippingAddress,packageAddress,merge');
const doc = html => parseHTML('<html><body>' + html + '</body></html>').document;
const block = unit => '<div id="shippingAddress"><ul class="displayAddressUL">' +
  '<li class="displayAddressFullName">Private recipient</li>' +
  '<li class="displayAddressAddressLine1">123 Test Road</li>' +
  '<li class="displayAddressAddressLine2">Suite ' + unit + '</li>' +
  '<li class="displayAddressCityStateOrRegionPostalCode">Sample, Delaware 19701-0001</li></ul></div>';
const destination = '123 TEST RD UNIT C5 SAMPLE DE 19701';
const row = { tracking: 'TBA000000000001', orders: ['100-0000000-0000001'], destination,
  orderConfidence: '已确认', state: '已确认', amount: 20, submissionState: 'pending',
  items: [{ name: 'Example', asin: 'B000000001', quantity: 2, price: 10 }] };

test('两个脚本都要求所有订单的收货地址一致，拒绝账单地址、缺单和矛盾的物流页', () => {
  for (const api of [aa, ma]) {
    const cache = new Map([['a', { destination }], ['b', { destination }]]);
    assert.equal(api.shippingAddress(doc(block('C-5'))), destination);
    assert.equal(api.shippingAddress(doc(block('C-5').replace('shippingAddress', 'billingAddress'))), '');
    assert.equal(api.packageAddress(doc(''), ['a', 'b'], cache), destination);
    assert.equal(api.packageAddress(doc(block('C5')), ['c'], cache), '');
    assert.equal(api.packageAddress(doc(block('C50')), ['a'], cache), '');
    assert.equal(api.packageAddress(doc(block('C50') + block('C5')), ['a'], cache), '');
    assert.equal(api.packageAddress(doc('<h3>4 orders in this package</h3>'), ['a', 'b'], cache), '');
    const link = '<a href="/order-details?orderID=' + row.orders[0] + '">100-0000000-0000002</a>';
    assert.equal(api.packageAddress(doc(link), row.orders, new Map([[row.orders[0], { destination }]])), '');
    assert.equal(api.packageAddress(doc(''), ['a', 'b'], new Map([...cache, ['b', { destination: destination + '0' }]])), '');
  }
});

test('分流与 MOD 旧版文件兼容，常规导出无地址或调试数据', () => {
  assert.equal(aa.SCRIPT_VERSION, amazon.match(/@version\s+(\S+)/)[1]);
  const data = aa.routingExport([{ ...row, orderDiagnostics: ['private'] }], '浏览器-A');
  assert.equal(data.format, 'mod-amazon-2');
  const [pack] = data.packs;
  assert.equal(ma.validatePack(pack).destination, destination);
  assert.equal(pack.review, false);
  assert.doesNotMatch(JSON.stringify(data), /private|orderDiagnostics/);
  assert.doesNotMatch(aa.csvContent([row]) + aa.tsvContent([row]), /TEST RD|19701/);
  assert.throws(() => aa.routingExport([row], 'm/2'), /别名/);
  assert.throws(() => aa.routingExport([], 'A'), /勾选/);
  for (const patch of [{ submissionState: 'submitted' }, { itemConflict: true }, { items: [] },
    { orderConfidence: '待复核' }, { state: '待识别' }]) {
    assert.equal(ma.validatePack(aa.routingExport([{ ...row, ...patch }], 'A').packs[0]).review, true);
  }
});

test('同号增补了另一张订单时不能用第一张订单的地址补齐', () => {
  const other = { ...row, orders: ['100-0000000-0000002'], destination: '' };
  assert.equal(aa.mergePackageRow(row, other).destination, '');
  const [one, two] = aa.routingExport([row, other], 'A').packs;
  assert.equal(ma.merge([one], [two])[0].destination, '');
  assert.equal(ma.merge([two], [one])[0].destination, '');
  assert.equal(ma.merge([one], [{ ...two, destination }])[0].destination, destination);
});

test('合包允许街道末尾会员标识不同，仍保留真实单元和原始标记', () => {
  for (const api of [aa, ma]) {
    const apply = (a, b, detail = '') => api.packageAddress(doc(detail), ['a', 'b'],
      new Map([['a', { destination: a }], ['b', { destination: b }]]));
    const ref = destination.replace(' SAMPLE', ' M0099 SAMPLE');
    const other = ref.replace('M0099', 'M-1099');
    assert.equal(apply(ref, other), ref);
    assert.equal(apply(destination, ref), ref);
    assert.equal(apply(ref, other, block('C5')), ref);
    assert.equal(apply(ref, other, block('C50')), '');
    assert.equal(apply(ref, other.replace('C5', 'C50')), '');
    assert.equal(apply(ref, other.replace('19701', '19702')), '');
    assert.equal(apply(destination.replace('C5', 'M0099'), destination.replace('C5', 'M1099')), '');
    assert.equal(apply(destination.replace(' UNIT C5', ' A001 B002'), destination.replace(' UNIT C5', ' A001 C003')), '');
    const street = destination.replace(' UNIT C5', ' M1234');
    assert.equal(apply(street, street.replace('M1234', 'M7890')), street);
    assert.equal(apply(street, street.replace('M1234', 'UNIT M1234')), '');
  }
});
