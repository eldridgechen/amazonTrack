const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');
const src = fs.readFileSync(require.resolve('../mod-reconcile.user.js'), 'utf8');
const core = src.split('// Browser UI and userscript storage')[0];
assert.notEqual(core, src, 'Missing userscript UI boundary');
const env = {};
vm.runInNewContext(
  core +
    'globalThis.api={merge,parseRow,reconcile,extract,scan,mergePending,pendingCount,parseHistory,priceAudit,parseDeal,modDay,auditMonth,historyTargets,addressKey,shippingAddress,packageAddress,route};})();',
  env,
);
const { merge, parseRow, reconcile, extract, scan } = env.api;
const destination = '123 TEST RD UNIT C5 SAMPLE DE 19701';
const locations = [
  { id: '1', key: destination },
  { id: '2', key: destination.replace('C5', 'C27') },
];
const p = {
  destination,
  source: 'A',
  tracking: 'TBA000001111',
  orders: [],
  review: false,
  amount: null,
  items: [{ asin: 'B000000001', quantity: 4, name: 'Black', price: null }],
};
const row = {
  ID: '10',
  'RECEIPT ID': '100',
  'TRACKING NUMBERS': p.tracking,
  ITEM: 'Black',
  QTY: '4',
  PRICE: '$27.49',
  COMMISSION: '$15.01',
  TAX: '$0.00',
  'TOTAL PRICE': '$42.50',
  'EXT TOTAL': '$170.00',
  COMMITTED: 'radio_button_checked',
  'CREATED DATE': '10/15/26',
  VERIFIED: 'radio_button_checked',
  VOID: 'radio_button_unchecked',
};
const line = parseRow(row, 'lines');
const db = { locations, packs: [p], lines: [line], orders: [], mapping: { Black: 'B000000001' } };
const status = (changes) => reconcile({ ...db, ...changes })[0].status;
test('两个隔离来源，重复导入不翻倍，跨来源同号不归属', () => {
  const packs = merge([p], [p, { ...p, source: 'B' }]);
  assert.equal(packs.length, 2);
  assert.match(status({ packs }), /跨账号/);
  assert.equal(reconcile({ ...db, packs })[0].shipped, null);
  assert.equal(
    reconcile({ ...db, packs: merge([p], [{ ...p, source: 'B', tracking: 'TBA000002222' }]) }).length,
    2,
  );
});
test('冲突和无效文件不修改原记录', () => {
  const before = JSON.stringify(db);
  assert.throws(() => merge(db.packs, [{ ...p, items: [{ ...p.items[0], quantity: 7 }] }]), /冲突/);
  assert.throws(() => merge(db.packs, [{ ...p, source: '../' }]));
  assert.equal(JSON.stringify(db), before);
});
test('商品身份、分批入库、少收、多收、同数错色、作废和未核验', () => {
  assert.equal(status({}), '数量与型号一致');
  assert.match(status({ mapping: {} }), /型号待确认/);
  assert.equal(
    status({
      lines: [
        { ...line, qty: 1 },
        { ...line, id: '11', qty: 3 },
      ],
    }),
    '数量与型号一致',
  );
  assert.match(status({ lines: [{ ...line, qty: 3 }] }), /少收 1/);
  assert.match(status({ lines: [{ ...line, qty: 5 }] }), /多收 1/);
  assert.match(status({ mapping: { Black: 'B000000002' } }), /商品数量不符/);
  assert.match(status({ lines: [{ ...line, void: true }], linesAt: 'today' }), /未见收货/);
  assert.match(status({ lines: [{ ...line, verified: false }] }), /核验状态/);
  assert.match(
    status({ lines: [], linesAt: 'today', orders: [{ tracking: p.tracking, status: 'SUBMITTED' }] }),
    /已报待收/,
  );
});
test('单件佣金按件计入，金额用美分，多个物流号不重复归属', () => {
  assert.equal(line.total, 17000);
  assert.equal(line.error, false);
  assert.equal(parseRow({ ...row, 'EXT TOTAL': '$169.99' }, 'lines').error, true);
  assert.equal(parseRow({ ...row, 'TRACKING NUMBERS': p.tracking + ' TBA000002222' }, 'lines').tracking, '');
  assert.throws(() => parseRow({ ...row, PRICE: 'N/A' }, 'lines'));
});
test('在模拟物流详情页采集，不依赖原油猴脚本', async () => {
  env.location = new URL('https://www.amazon.com/progress-tracker/test');
  env.URL = URL;
  env.document = parseHTML('<html><body><div><span class="pt-delivery-card-trackingId">Tracking ID: TBA000001111SEE</span>' +
    '<ol><li><a href="/dp/B000000001"><img alt="Black"/>4</a></li></ol></div></body></html>').document;
  env.DOMParser = require('linkedom').DOMParser;
  env.fetch = async () => assert.fail('已打开的物流页不能再次请求');
  const result = await extract('A', () => {});
  assert.equal(result.errors.length, 0, result.errors.join());
  assert.equal(result.incoming[0].items[0].quantity, 4);
  assert.equal(result.incoming[0].tracking, p.tracking);
});
test('分页完整性及重复行拦截', async () => {
  let n = 1,
    duplicate = false;
  const cells = (values) => ({ cells: values.map((innerText) => ({ innerText })) });
  const next = {
    offsetWidth: 1,
    click() {
      n++;
    },
    parentElement: {
      get innerText() {
        return n + ' - ' + n + ' of 2';
      },
      querySelector: () => null,
    },
  };
  env.document = {
    querySelectorAll: (s) =>
      s === 'table'
        ? [
            {
              offsetWidth: 1,
              rows: [
                cells(Object.keys(row)),
                cells(Object.values({ ...row, ID: String(n), ...(duplicate ? { ID: '1' } : {}) })),
              ],
            },
          ]
        : [next],
  };
  env.setTimeout = (fn) => fn();
  assert.equal((await scan('lines', () => {})).length, 2);
  n = 1;
  duplicate = true;
  await assert.rejects(
    scan('lines', () => {}),
    /超时|重复/,
  );
});
test('隔离浏览器导出 → 主浏览器多文件导入 → 重复导入 → 坏文件整批回滚', async () => {
  function browser(host, packs, alias) {
    const { document } = parseHTML('<html><body></body></html>');
    const values = { 'mod-offline-v1': { ...db, packs }, 'mod-source': alias };
    let root, download;
    const create = document.createElement.bind(document);
    document.createElement = (tag) => {
      const node = create(tag);
      if (tag === 'div') node.attachShadow = () => (root = create('div'));
      if (tag === 'a') node.click = () => {};
      if (tag === 'select')
        Object.defineProperties(node, { selectedIndex: { value: 0 }, value: { value: '', writable: true } });
      return node;
    };
    vm.runInNewContext(src, {
      location: { hostname: host },
      localStorage: { getItem: () => null },
      document,
      Blob,
      URL: {
        createObjectURL: (blob) => {
          download = blob;
          return 'blob:test';
        },
      },
      setTimeout: () => {},
      GM_getValue: (k) => structuredClone(values[k]),
      GM_setValue: (k, v) => (values[k] = structuredClone(v)),
    });
    return {
      async exportFile() {
        await [...root.querySelectorAll('button')].find((x) => x.textContent === '导出此来源').onclick();
        assert.ok(download);
        return download;
      },
      async loadFiles(files) {
        const file = root.querySelector('input[type=file]');
        file.files = files;
        await file.onchange();
        return values['mod-offline-v1'].packs;
      },
    };
  }
  const a = await browser('www.amazon.com', [p], 'A').exportFile();
  const b = await browser(
    'www.amazon.com',
    [{ ...p, source: 'B', tracking: 'TBA999999999' }],
    'B',
  ).exportFile();
  const payload = JSON.parse(await a.text());
  assert.equal(payload.format, 'mod-amazon-2');
  assert.equal(payload.packs[0].destination, destination);
  const legacy = new Blob([
    JSON.stringify({ ...payload, format: 'mod-amazon-1', packs: [{ ...p, destination: undefined }] }),
  ]);
  const hub = browser('www.maxoutdeals.com', [], '');
  assert.equal((await hub.loadFiles([legacy]))[0].destination, undefined);
  assert.equal((await hub.loadFiles([a]))[0].destination, destination);
  assert.equal((await hub.loadFiles([a, b])).length, 2);
  assert.equal((await hub.loadFiles([a, b])).length, 2);
  const c = await browser('www.amazon.com', [{ ...p, source: 'C' }], 'C').exportFile();
  assert.equal((await hub.loadFiles([c, new Blob(['{'])])).length, 2);
});
test('历史订单拆组，重复配送组不丢失，已取消不收录，无物流不进入收货账', async () => {
  const box = (
    status,
    qty,
  ) => `<div class="delivery-box"><span class="yohtmlc-shipment-status-primaryText">${status}</span>
    <div class="product-image"><a href="/dp/B000000001"><img></a>${qty ? '<span class="product-image__qty">' + qty + '</span>' : ''}</div>
    <div class="yohtmlc-product-title"><a href="/dp/B000000001">Test tablet</a></div></div>`;
  env.document = parseHTML(
    '<html><body><div class="a-box-group">111-1111111-1111111 ' +
      box('Delivered October 13', 2) +
      box('Delivered October 15') +
      box('Delivered October 15') +
      '</div><div class="a-box-group">222-2222222-2222222 ' +
      box('Cancelled', 5) +
      '</div></body></html>',
  ).document;
  env.location = new URL('https://www.amazon.com/your-orders/orders');
  const { pending, cancelled, incoming, errors } = await extract('B', () => {});
  assert.equal(errors.length, 0);
  assert.equal(cancelled, 1);
  assert.equal(incoming.length, 0);
  assert.equal(env.api.pendingCount(env.api.mergePending(pending, pending)), '1 单 / 3 组 / 4 件');
  assert.throws(() => env.api.mergePending([], [{ ...pending[0], order: 'bad' }]));
});
const { parseHistory, priceAudit } = env.api;
const histRaw = (lines, n = 2) =>
  'COMMITMENT HISTORY:\nITEM: Black\nCOMMITMENTS: 9; RECEIPTS: ' +
  n +
  '; EXPECT: 7\n#\tTYPE\tDATE\tCOUNT\tGROUP\tEXPECT\tAMOUNT\n' +
  lines.join('\n');
const tiers = [
  '1\tCOMMIT: 13@483.00+0.00\t10/07/2026 (EXP 11/06/2026)\t6\t1\t6\t$483.00',
  '2\tCOMMIT: 13@486.00+0.00\t10/08/2026 (EXP 11/06/2026)\t3\t2\t3\t$486.00',
];
const receipt = '3\tRECEIPT: TOTAL 1\t10/15/2026\t2\t1\t4\t$483.00';
const actual = {
  ...line,
  upc: '123456789012',
  qty: 2,
  price: 48300,
  unit: 48300,
  commission: 0,
  total: 96600,
};
function audit(raw, entries = [actual]) {
  return priceAudit(entries, { [actual.upc]: parseHistory(raw, actual.upc) });
}
test('同款双价按实际 GROUP，不取最新或最接近的单价', () => {
  let [r] = audit(histRaw([...tiers, receipt]));
  assert.equal(r.state, '核价一致');
  assert.equal(r.groupId, '1');
  assert.equal(r.delta, 0);
  [r] = audit(histRaw([...tiers, receipt.replace('2\t1\t4', '2\t2\t4')]));
  assert.equal(r.state, '承诺价差');
  assert.equal(r.delta, 600);
});
test('N/A 汇总两张收货单，不从其他批次补价', () => {
  const text = histRaw([...tiers, '3\tRECEIPT: TOTAL 2\t10/17/2026 - 10/20/2026\t3\tN/A\t-3\t$1,049.40'], 3);
  const rows = audit(
    text,
    [1, 2].map((qty, i) => ({
      ...actual,
      qty,
      day: i ? '2026-10-20' : '2026-10-17',
      committed: false,
      unit: 104940,
      total: 104940 * qty,
    })),
  );
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.state === '未绑定 Commit' && r.delta === null));
  assert.equal(priceAudit([actual])[0].state, '待核价');
  assert.equal(priceAudit([{ ...actual, committed: false }])[0].state, '未绑定 Commit');
});
test('缺组、重叠、数量不符、已过期、标志冲突不判通过', () => {
  for (const rows of [
    [tiers[1], receipt],
    [...tiers, tiers[0], receipt],
    [tiers[0].replace('11/06', '10/10'), receipt],
  ]) {
    assert.equal(audit(histRaw(rows))[0].state, '待核价');
  }
  assert.equal(audit(histRaw([...tiers, receipt, receipt], 4))[0].state, '待核价');
  assert.equal(audit(histRaw([...tiers, receipt]), [{ ...actual, qty: 1 }])[0].state, '待核价');
  assert.equal(audit(histRaw([...tiers, receipt]), [{ ...actual, committed: false }])[0].state, '待核价');
  assert.throws(() => parseHistory(histRaw(tiers), '1'));
});
test('同价不同佣金构成单独告警，分组不跨 UPC', () => {
  const raw = histRaw([tiers[0].replace('483.00+0.00', '480.00+3.00'), receipt]);
  assert.equal(audit(raw)[0].state, '承诺价差');
  assert.equal(audit(raw, [{ ...actual, upc: '987654321012' }])[0].state, '待核价');
});
test('历史分配横跨月份，按完整区间校验后逐行比较，不重复使用单价', () => {
  const rows = audit(
    histRaw([tiers[0], '2\tRECEIPT: TOTAL 2\t10/31/2026 - 11/01/2026\t3\t1\t3\t$483.00'], 3),
    [
      { ...actual, day: '2026-10-31' },
      { ...actual, id: '11', day: '2026-11-01', qty: 1, total: 48300 },
    ],
  );
  assert.equal(
    rows.reduce((n, r) => n + r.expected, 0),
    144900,
  );
  assert.ok(rows.every((r) => r.state === '核价一致'));
});
test('不同商品同组号各自核价，不用历史收货金额代替承诺金额', () => {
  const a = parseHistory(histRaw([...tiers, receipt]), actual.upc);
  const b = parseHistory(
    histRaw([tiers[0].replaceAll('483.00', '486.00'), receipt]).replace('Black', 'Blue'),
    '222222222222',
  );
  const results = priceAudit([actual, { ...actual, upc: b.upc, name: b.name }], { [a.upc]: a, [b.upc]: b });
  assert.equal(results[0].delta, 0);
  assert.equal(results[1].delta, 600);
});
test('旧快照不能因缺少 COMMITTED 自动归为无承诺', () => {
  const [r] = priceAudit([{ ...actual, upc: undefined, committed: undefined, day: undefined }]);
  assert.equal(r.state, '待核价');
  assert.equal(r.delta, null);
});
test('承诺同步仅打开目标 UPC 的历史按钮，复用缓存，解析失败保留旧值', async () => {
  const fields = ['ID', 'ITEM', 'UPC', 'BATCH', 'EXPIRES'];
  const header = { cells: fields.map((innerText) => ({ innerText })) };
  let views = 0,
    closes = 0,
    dialog,
    malformed = false;
  const table = { offsetWidth: 1, rows: [header] };
  const makeRow = (upc, id) => ({
    isConnected: true,
    closest: () => table,
    cells: [id, 'Black', upc, '13@483.00+0.00', '11/06/2026'].map((innerText) => ({ innerText })),
    querySelector: (selector) => {
      assert.equal(selector, 'button[aria-label="View commitment history"]');
      return {
        click() {
          assert.equal(upc, actual.upc);
          views++;
          dialog = {
            offsetWidth: 1,
            isConnected: true,
            innerText: histRaw([...tiers, receipt], malformed ? 9 : 2),
            querySelectorAll: () => [
              {
                innerText: 'OK',
                click() {
                  closes++;
                  dialog.isConnected = false;
                  dialog = null;
                },
              },
            ],
          };
        },
      };
    },
  });
  table.rows.push(makeRow('222222222222', '4'), makeRow(actual.upc, '5'), makeRow(actual.upc, '6'));
  const next = { offsetWidth: 1, parentElement: { innerText: '1 - 3 of 3', querySelector: () => null } };
  let snapshot = { lines: [actual] };
  // MOD keeps a full-width visibility:hidden dialog mounted between lookups.
  const template = { offsetWidth: 1140, visibility: 'hidden', innerText: histRaw([...tiers, receipt], 99) };
  const scope = {
    getComputedStyle: (d) => ({ visibility: d.visibility || 'visible' }),
    setTimeout: (fn) => fn(),
    load: () => structuredClone(snapshot),
    commit: (x) => (snapshot = x),
    say: () => {},
    document: {
      querySelector: () => template,
      querySelectorAll: (s) =>
        s === 'table' ? [table] : s === 'md-dialog' ? [template, dialog].filter(Boolean) : [next],
    },
  };
  vm.runInNewContext(core + 'globalThis.sync=syncPrices;})();', scope);
  dialog = { offsetWidth: 300, innerText: 'An unrelated dialog' };
  await assert.rejects(scope.sync('2026-10', false), /请关闭已有弹窗/);
  assert.equal(views, 0);
  dialog = null;
  await scope.sync('2026-10', false);
  assert.equal(views, 1);
  assert.equal(closes, 1);
  assert.equal(priceAudit(snapshot.lines, snapshot.histories)[0].state, '核价一致');
  await scope.sync('2026-10', false);
  assert.equal(views, 1);
  const old = JSON.stringify(snapshot);
  malformed = true;
  await assert.rejects(scope.sync('2026-10', true), /不完整/);
  assert.equal(JSON.stringify(snapshot), old);
  assert.equal(closes, 2);
});

test('同 Deal 仅使用收货日覆盖的唯一价格，分开计算参考差额', () => {
  const upc = '222222222222',
    peer = parseHistory(histRaw([tiers[0], receipt]), upc);
  const target = { ...actual, committed: false, price: 47817, unit: 47817, total: 95634 };
  const page = '1. TITLE: Black\nUPC: ' + target.upc + ' MODEL: A\n2. TITLE: Blue\nUPC: ' + upc + ' MODEL: B';
  const deal = env.api.parseDeal('/p/it@deals/_arg/example/_version/1', page);
  assert.throws(() => env.api.parseDeal('/p/it@deals/_arg/example', page + '\n3. TITLE: incomplete'));
  const check = (patch = {}, deals = [deal], h = peer) =>
    priceAudit([{ ...target, ...patch }], { [upc]: h }, deals)[0];
  const r = check();
  assert.equal(r.state, '未绑定 Commit');
  assert.equal(r.suspectedOnePercent, true);
  assert.equal(r.referenceDelta, 966);
  assert.equal(r.referenceSources[0].upc, upc);
  assert.equal(r.delta, null);
  assert.equal(r.expected, null);
  assert.equal(check({ price: 47818, unit: 47818, total: 95636 }).suspectedOnePercent, false);
  for (const x of [
    check({}, []),
    check({}, [deal, { ...deal, id: 'other' }]),
    check({ day: '2026-11-07' }),
    check({ day: '2026-10-06' }),
    check({ tax: 1 }),
    check({ verified: false }),
    check({ committed: true }),
    check({}, [deal], parseHistory(histRaw([...tiers, receipt]), upc)),
  ]) {
    assert.equal(x.referenceUnit, undefined);
    assert.ok(!x.suspectedOnePercent);
  }
});
test('N/A 汇总数量有误时不推断扣减，其他 Deal 的承诺不能补价', () => {
  const h = parseHistory(
    histRaw([tiers[0], receipt.replace('2\t1\t4', '2\tN/A\t4').replace('$483.00', '$478.17')]),
    actual.upc,
  );
  const l = { ...actual, committed: false, qty: 1, unit: 47817, price: 47817, total: 47817 };
  const [r] = priceAudit([l], { [l.upc]: h }, [{ id: 'test', upcs: [l.upc, '222222222222'] }]);
  assert.match(r.referenceNote, /数量/);
  assert.ok(!r.suspectedOnePercent);
});
test('同 Deal 只补缺失的历史，月份筛选与核价导出共用同一结果', () => {
  const peer = '333333333333';
  const unbound = { ...actual, committed: false, unit: 47817, price: 47817, total: 95634 };
  const data = {
    lines: [unbound, { ...actual, day: '2026-11-07', upc: '444444444444' }],
    histories: {
      [actual.upc]: parseHistory(
        histRaw([receipt.replace('2\t1\t4', '2\tN/A\t4').replace('$483.00', '$478.17')]),
        actual.upc,
      ),
    },
    deals: [{ id: 'sample', upcs: [actual.upc, peer] }],
  };
  const targets = () => [...env.api.historyTargets(data, '2026-10', false)];
  assert.deepEqual(targets(), [peer]);
  data.histories[peer] = parseHistory(histRaw([tiers[0], receipt]), peer);
  assert.deepEqual(targets(), []);
  const rows = env.api.auditMonth(data, '2026-10');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].suspectedOnePercent, true);
  assert.equal(rows[0].delta, null);
});
test('从 Locations 解析仓库，规范街道和 ZIP+4，严格区分单元号', async () => {
  const { route, addressKey } = env.api;
  const fields = ['ID', 'ADDRESS', 'ADDRESS2', 'APT', 'CITY', 'STATE', 'ZIP', 'COUNTRY'];
  const cells = (values) => ({ cells: values.map((innerText) => ({ innerText })) });
  const next = { offsetWidth: 1, parentElement: { innerText: '1 - 2 of 2', querySelector: () => null } };
  env.document = {
    querySelectorAll: (s) =>
      s === 'table'
        ? [
            {
              offsetWidth: 1,
              rows: [
                cells(fields),
                cells(['']),
                ...['C5', 'C27'].map((u, i) =>
                  cells([
                    String(i + 1),
                    '123 Test Road, Unit ' + u,
                    'N/A',
                    'N/A',
                    'Sample',
                    'DE',
                    '19701',
                    'United States of America',
                  ]),
                ),
              ],
            },
          ]
        : [next],
  };
  const found = await scan('locations', () => {});
  assert.deepEqual(
    [...found].map((w) => w.key),
    locations.map((w) => w.key),
  );
  assert.equal(addressKey('123 Test Rd., Suite C-5, Sample, Delaware 19701-0123'), destination);
  assert.equal(route(p, found), '寄往 MOD');
  assert.equal(route({ ...p, destination: destination.replace('C5', 'C27') }, found), '寄往 MOD');
  assert.equal(route({ ...p, destination: destination.replace('C5', 'C50') }, found), '与仓库不符');
  assert.equal(route({ ...p, destination: destination.replace(' UNIT C5', '') }, found), '地址待确认');
  assert.equal(route(p, []), '地址待确认');
  assert.equal(addressKey('Sample DE 19701'), '');
});
test('未同步、旧数据、其他目的地不报少收，同号入库保留冲突提示', () => {
  for (const a of [
    { ...p, destination: '' },
    { ...p, destination: '89 OTHER RD TOWN CA 90210' },
  ]) {
    assert.equal(reconcile({ ...db, packs: [a], lines: [] }).length, 0);
    const [r] = reconcile({ ...db, packs: [a] });
    assert.equal(r.shipped, null);
    assert.equal(r.received, 4);
    assert.match(r.status, /地址/);
    assert.doesNotMatch(r.status, /少收|多收|一致/);
  }
  assert.equal(reconcile({ ...db, locations: [], lines: [] }).length, 0);
  assert.equal(merge([{ ...p, destination: undefined }], [p])[0].destination, destination);
  assert.equal(merge([p], [{ ...p, destination: undefined }])[0].destination, destination);
  assert.throws(() => merge([p], [{ ...p, destination: locations[1].key }]), /地址冲突/);
});
test('仅采集配送地址，忽略姓名和账单，合包多地址无法归属', () => {
  const { shippingAddress, packageAddress } = env.api;
  const html =
    '<ul class="displayAddressUL"><li class="displayAddressFullName">Private Name</li><li class="displayAddressAddressLine1">123 Test Rd</li><li class="displayAddressAddressLine2">#C5</li><li class="displayAddressCityStateOrRegionPostalCode">Sample, DE 19701</li></ul>';
  const doc = parseHTML(
    '<body><div><h4>Shipping address</h4>' +
      html +
      '</div><div id="billingAddress">' +
      html.replace('C5', 'C27') +
      '</div></body>',
  ).document;
  assert.equal(shippingAddress(doc), destination);
  const cache = new Map([
    ['1', { destination }],
    ['2', { destination: locations[1].key }],
  ]);
  assert.equal(packageAddress(doc, ['1', '2'], cache), '');
  assert.equal(packageAddress(doc, ['1'], cache), destination);
  assert.equal(shippingAddress(parseHTML('<div id="billingAddress">' + html + '</div>').document), '');
  assert.equal(
    shippingAddress(
      parseHTML('<div id="shippingAddress">' + html + html.replace('C5', 'C27') + '</div>').document,
    ),
    '',
  );
});

test('MOD 已有分段收货号与来源包裹按同号核对，多号仍需拆分', () => {
  const tracking = '1Z0000000000000001';
  const formatted = '1Z 000000 00 00000001';
  const receipt = raw => parseRow({ ...row, 'TRACKING NUMBERS': raw }, 'lines');
  assert.equal(receipt(formatted).tracking, tracking);
  assert.equal(receipt(formatted + ' ' + p.tracking).tracking, '');
  assert.equal(receipt('94000000000 00000000001').tracking, '');
  assert.equal(receipt('9400 --- 000000000000000001').tracking, '');
  assert.equal(receipt('9400 - 0000 - 0000 - 0000 - 0000 - 01').tracking, '9400000000000000000001');
  const result = reconcile({ ...db, packs: [{ ...p, tracking }], lines: [{ ...line, tracking: formatted }],
    orders: [{ tracking: formatted.replaceAll(' ', '-'), status: 'RECEIVED' }] });
  assert.equal(result.length, 1);
  assert.equal(result[0].tracking, tracking);
  assert.equal(result[0].orders.length, 1);
  assert.equal(result[0].received, 4);
});

test('MOD 多号待拆分时仅相关导出包裹需复核，不分配收货数量、不改底账', () => {
  const first = '9400000000000000000001', second = 'TBA000000000002';
  const packs = [first, second, p.tracking].map(tracking => ({ ...p, tracking }));
  for (const raw of [
    first.match(/.{1,4}/g).join('-') + '／tba 0000 0000 0002SEE',
    first.slice(0, 9) + '\n' + first.slice(9) + '、' + second,
    first + '|' + second.toLowerCase() + 'SEE',
    first + '+' + second,
    'USPS：' + first + '＋TBA:' + second,
    'USPS#' + first + '＆(' + second + ')',
    '[' + second + '] → [' + first + ']',
  ]) {
    const multi = parseRow({ ...row, 'TRACKING NUMBERS': raw }, 'lines');
    assert.equal(multi.tracking, '');
    const input = { ...db, packs, lines: [multi], linesAt: 'today', ordersAt: 'today' };
    const before = structuredClone(input);
    const groups = structuredClone(reconcile(input));
    assert.deepEqual(groups.slice(0, 3).map(g => g.packs[0].review), [true, true, false]);
    assert.deepEqual(groups.map(g => g.received), [null, null, null, 4]);
    assert.deepEqual(groups.map(g => g.total), [null, null, null, 17000]);
    assert.equal(groups[3].lines[0].raw, raw);
    assert.deepEqual(structuredClone(input), before);
    const cancelled = reconcile({ ...input, lines: [{ ...multi, void: true }] });
    assert.ok(cancelled.every(g => g.packs[0].review === false));
  }
});

test('MOD 旧库分段物流号的子行与导出分组统一，原文和缓存保持不变', () => {
  const tracking = '1Z0000000000000001';
  const formatted = '1Z 000000 00 00000001';
  const input = { ...db, packs: [{ ...p, tracking: formatted.replaceAll(' ', '-') }],
    lines: [{ ...line, tracking: formatted, raw: formatted }],
    orders: [{ id: '91', tracking: formatted.toLowerCase(), status: 'RECEIVED' }] };
  const before = structuredClone(input);
  const groups = reconcile(input);
  assert.equal(groups.length, 1);
  const group = groups[0];
  for (const field of ['packs', 'orders', 'lines']) assert.equal(group[field][0].tracking, tracking);
  assert.equal(group.lines[0].raw, formatted);
  assert.equal(group.received, 4);
  assert.deepEqual(structuredClone(input), before);
});
