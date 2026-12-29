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
  'SCRIPT_VERSION,normalizeTracking,trackingFromDeliveryCard,shippingAddress,packageAddress,receiverAddress,warehouseCandidates,receiverDestination,receiverIndex,receiverForRow,receiverConsensus,mergePackageRow,routingExport,csvContent,tsvContent');
const ma = core(mod, '// Browser UI and userscript storage', 'validatePack,normalizeTracking,trackingFromDeliveryCard,shippingAddress,packageAddress,receiverAddress,warehouseCandidates,receiverDestination,receiverIndex,receiverForRow,receiverConsensus,merge');
const doc = html => parseHTML('<html><body>' + html + '</body></html>').document;
const block = unit => '<div id="shippingAddress"><ul class="displayAddressUL">' +
  '<li class="displayAddressFullName">Private recipient</li>' +
  '<li class="displayAddressAddressLine1">123 Test Road</li>' +
  '<li class="displayAddressAddressLine2">Suite ' + unit + '</li>' +
  '<li class="displayAddressCityStateOrRegionPostalCode">Sample, Delaware 19701-0001</li></ul></div>';
const destination = '123 TEST RD UNIT C5 SAMPLE DE 19701';

test('仓库粘贴仅保留完整美国地址，忽略名称、附加会员码、导航和配送方式', () => {
  for (const api of [aa, ma]) {
    const parse = raw => Array.from(api.warehouseCandidates(raw));
    const address = '123 Test Road,Suite C-5 M123456,Sample,Delaware 19701-0001,United States';
    const multiline = '123 Test Rd\n#C5 BG-9876\nSample\nDE\n19701';
    const header = 'DELIVERY OPTIONS: DROP OFF, SHIP DIRECT\nSHIP TO ADDRESS:\n';
    const other = destination.replace('C5', 'C6');
    assert.deepEqual(parse('Private recipient\n' + multiline), [destination]);
    assert.deepEqual(parse(header + address + '\n' + multiline + '\n' + other), [destination, other]);
    assert.deepEqual(parse('DELIVERY OPTIONS\nSHIP DIRECT\nSHIP TO ADDRESS\ncontent_copy ' + address +
      ' content_copy ' + other), [destination, other]);
    assert.deepEqual(parse(header + address + '\nBilling Address:\n' + other), [destination]);
    for (const prefix of ['DELIVERY OPTIONS: DROP OFF\n', 'DELIVERY OPTIONS\nDROP OFF\n',
      'DELIVERY OPTIONS: NO SHIP DIRECT\n', ''])
      assert.deepEqual(parse(prefix + 'ship to address:\n' + address + '\n' + other.toLowerCase()), [destination, other]);
    for (const bad of [header + address + '\nSHIP TO ADDRESS:\n' + other, '123 Test Road DE 19701', '19701',
      '123 Test Road Unit C5 Unit C6 Sample DE 19701', '123 Test Road Sample XX 19701', '\u202e' + address])
      assert.deepEqual(parse(bad), []);
  }
});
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

test('同一运单仅统一已知分组格式，不能截断或拼入别的单号和说明文字', () => {
  for (const api of [aa, ma]) {
    const field = value => api.trackingFromDeliveryCard(doc('<span class="pt-delivery-card-trackingId">Tracking ID: ' + value + '</span>'));
    for (const [split, id] of [['1z-000000-00-00000001', '1Z0000000000000001'],
      ['9400-0000-0000-0000-0000-01', '9400000000000000000001'],
      ['TBA-0000-0000-0001SEE', 'TBA000000000001']]) {
      assert.equal(api.normalizeTracking(split), id);
      assert.equal(field(split), id);
      assert.equal(field(split.replaceAll('-', ' ')), id);
    }
    assert.equal(api.normalizeTracking('Local-123456'), 'LOCAL-123456');
    assert.equal(api.normalizeTracking('1Z999AA10123456784SEE'), '1Z999AA10123456784SEE');
    assert.equal(field('TBA000000000001 See all updates'), row.tracking);
    assert.equal(field('TBA000000000001<a>See all updates</a>'), row.tracking);
    assert.equal(field('94000000000&nbsp;00000000001'), '');
    assert.equal(field('1Z 000000 00 00000001 See all updates'), '1Z0000000000000001');
    for (const bad of ['TBA000000000001 TBA000000000002', '1Z000000\t0000000001', '94000000000 00000000001',
      'TrackingTBA000000000001', 'T-000000001', '100-0000000-0000001', 'B000000001'])
      assert.equal(field(bad), '');
  }
});

test('重复导入相同商品明细时，已标待复核的包裹不会被干净快照覆盖', () => {
  const [pack] = aa.routingExport([row], 'A').packs;
  const flagged = { ...pack, review: true };
  for (const [a, b] of [[pack, flagged], [flagged, pack]])
    assert.equal(ma.merge([a], [b])[0].review, true);
  assert.equal(ma.merge([pack], [pack])[0].review, false);
});

test('明确的本地报单标记在同号补价或逆序导入后仍需复核', () => {
  const [priced] = aa.routingExport([row], 'A').packs;
  const partial = { ...priced, review: true, amount: null, items: priced.items.map(i => ({ ...i, price: null })) };
  const saved = structuredClone(priced);
  for (const flag of [{ submissionState: 'Submitted (local)' }, { sourceSubmitted: true }, { submitted: true },
    { submissionState: '已報單（本機）' }, { submissionState: 'unknown' }]) {
    assert.equal(aa.routingExport([{ ...row, ...flag }], 'A').packs[0].review, true);
    const flagged = { ...partial, ...flag };
    for (const [a, b] of [[flagged, priced], [priced, flagged], [priced, { ...priced, ...flag }]]) {
      const [merged] = ma.merge([a], [b]);
      assert.equal(merged.review, true);
      assert.equal(merged.amount, priced.amount);
    }
  }
  assert.deepEqual(structuredClone(priced), saved);
  assert.equal(ma.merge([priced], [{ ...priced, submissionState: '待報單' }])[0].review, false);
});

test('同来源的分段旧号与标准号合并时保留复核，旧记录冲突时不静默覆盖', () => {
  const [clean] = aa.routingExport([row], 'A').packs;
  const old = { ...clean, tracking: 'tba-0000-0000-0001see', review: true };
  const before = structuredClone(old);
  for (const [a, b] of [[clean, old], [old, clean]]) {
    const result = ma.merge([a], [b]);
    assert.equal(result.length, 1);
    assert.equal(result[0].review, true);
  }
  assert.equal(ma.merge([old], [{ ...clean, source: 'B' }]).length, 2);
  assert.throws(() => ma.merge([old, clean], [clean]), /同号|重复/);
  assert.deepEqual(structuredClone(old), before);
});

test('专用字段排除粘连双号，常见复制分隔只归一化完整的已知单号', () => {
  const mail = '9400000000000000000001', ups = '1Z0000000000000001';
  for (const api of [aa, ma]) {
    const field = value => api.trackingFromDeliveryCard(doc('<span class="pt-delivery-card-trackingId">Tracking ID: ' + value + '</span>'));
    for (const [code, groups] of [[mail, mail.match(/.{1,4}/g)], [ups, ['1z', '000000', '00', '00000001']],
      [row.tracking, ['TBA', '0000', '0000', '0001SEE']]]) {
      for (const gap of ['--', ' - ', '  ', '–', '\u2009', '\u202f']) {
        assert.equal(field(groups.join(gap)), code);
        assert.equal(api.normalizeTracking(groups.join(gap)), code);
      }
      for (const extra of [row.tracking, mail, ups]) {
        for (const sep of ['', '-']) assert.equal(field(code + sep + extra), '');
      }
    }
    assert.equal(field('94000000000  00000000001'), '');
    assert.equal(field('94000000000\n00000000001'), '');
    assert.equal(field('LOCAL-123456'), 'LOCAL-123456');
  }
});

test('收货商按完整地址归一，会员附加标识可变，仓库单元、方向、州、邮编不能省略或替换', () => {
  for (const api of [aa, ma]) {
    const key = value => api.receiverAddress(value)?.full;
    for (const raw of ['123 Test Road, Ste. C-5, Sample, Delaware 19701-0001, USA',
      '123 Test Rd Suite C5 M0099 Sample DE 19701', '123 Test Road #C5 ABC-12345 Sample DE 19701']) {
      assert.equal(key(raw), destination);
    }
    assert.equal(api.receiverAddress(destination).annotated, false);
    assert.equal(api.receiverAddress(destination.replace(' SAMPLE', ' M0099 SAMPLE')).annotated, true);
    const building = destination.replace(' UNIT C5', '');
    assert.equal(key(building.replace(' SAMPLE', ' M0099 SAMPLE')), building);
    assert.notEqual(key(destination.replace('C5', 'M0099')), building);
    for (const raw of [building, destination.replace('C5', 'C50'), destination.replace('TEST', 'TESTER'),
      destination.replace('123', '1234'), destination.replace('19701', '19702'), destination.replace('DE', 'MD'),
      destination.replace('RD', 'RD NW'), destination.replace('SAMPLE', 'OTHER')]) {
      assert.ok(key(raw), raw);
      assert.notEqual(key(raw), destination);
      assert.equal(api.receiverConsensus([destination, raw]), null);
    }
    for (const bad of ['', '19701', null, 'Private recipient', '123 TEST ST 19701',
      '123 TEST RD UNIT SAMPLE DE 19701', '123 TEST RD UNIT C5 UNIT C6 SAMPLE DE 19701',
      '123 TEST RD M0099 M1199 SAMPLE DE 19701', '123 TEST RD SAMPLE XX 19701', '123 TEST RD SAMPLE DE 00000'])
      assert.equal(api.receiverAddress(bad), null, bad);
  }
});

test('分流提示不能以合包里的一份地址填补缺失订单，订单与物流页的地址冲突必定复核', () => {
  const a = 'order-a', b = 'order-b', alt = destination.replace('C5', 'C6');
  const ref = destination.replace(' SAMPLE', ' M0099 SAMPLE');
  const record = { tracking: row.tracking, ids: [a, b], direct: '' };
  const pack = { ...row, orders: [a, b] };
  for (const api of [aa, ma]) {
    const result = (values, extra = {}, packs = []) =>
      api.receiverDestination([{ ...record, ...extra }], new Map([[a, values[0]], [b, values[1]]]), packs);
    assert.equal(result([destination, ref]), ref);
    assert.equal(result([destination], { direct: destination }), '');
    assert.equal(result([destination, alt]), null);
    assert.equal(result([destination, destination], { direct: alt }), null);
    assert.equal(result([destination, destination], { direct: null }), null);
    assert.equal(result([], {}, [pack]), destination);
    assert.equal(result([], { ids: [a] }, [pack]), null);
    assert.equal(result([], {}, [{ ...pack, associationHold: true }]), null);
    assert.equal(result([destination, destination], { ids: [] }), null);
    assert.equal(result([destination, null]), null);
    assert.equal(result([], { ids: [a], direct: destination }), destination);
    assert.equal(result([], { ids: [a], tracking: undefined }), '');
    const index = api.receiverIndex([pack, { ...row, orders: [a], destination: alt }]);
    assert.equal(api.receiverForRow(pack, index), null);
    assert.equal(api.receiverForRow(row, api.receiverIndex([row])), destination);
    assert.equal(api.receiverForRow({ ...row, associationHold: true }, new Map()), null);
  }
});
