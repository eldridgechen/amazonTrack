'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');
const source = fs.readFileSync(require.resolve('../mod-reconcile.user.js'), 'utf8');
const core = source.split('// Browser UI and userscript storage')[0];
assert.notEqual(core, source);

const upc = '000000000001', missing = '000000000002';
const orders = [1, 2, 3].map(i => ({
  ID: String(i), TRACKING: 'TBA00000000000' + i, STATUS: 'SUBMITTED', RECEIPT: 'N/A',
}));
const commitItem = (id, code) => ({
  ID: String(id), ITEM: 'Demo', UPC: code, BATCH: '1@20.00+0.00', EXPIRES: '11/10/2026',
});
const history = [
  'COMMITMENT HISTORY:', 'ITEM: Demo', 'COMMITMENTS: 2; RECEIPTS: 1; EXPECT: 1',
  '#\tTYPE\tDATE\tCOUNT\tGROUP\tEXPECT\tAMOUNT',
  '1\tCOMMIT: 1@20.00+0.00\t10/10/2026 (EXP 11/10/2026)\t2\t1\t2\t$20.00',
  '2\tRECEIPT: TOTAL 1\t10/15/2026\t1\t1\t1\t$20.00',
].join('\n');
const targets = [upc, missing].map(code => ({
  upc: code, name: 'Demo', day: '2026-10-15', void: false, committed: true,
}));

// Each simulated page contains one row. Count native pagination and history actions
// separately from requests. There is no online backend, storage or real page.
function fixture(rows = orders, initial = {}) {
  const data = {
    rows: structuredClone(rows), index: 0, now: Date.UTC(2026, 9, 25),
    db: structuredClone(initial), writes: 0, clicks: [], requests: 0, messages: [],
    dialog: null, onClick() {}, onWait() {},
  };
  class Clock extends Date {
    static now() { return data.now; }
    constructor(...args) { super(...(args.length ? args : [data.now])); }
  }
  const click = (name, fn) => () => {
    data.clicks.push(name);
    fn();
    data.onClick(name);
  };
  const first = { click: click('first', () => { data.index = 0; }) };
  const next = {
    offsetWidth: 1,
    click: click('next', () => { data.index++; }),
    parentElement: {
      get innerText() {
        const num = data.index + 1;
        return num + ' - ' + num + ' of ' + data.rows.length;
      },
      querySelector: () => first,
    },
  };
  const cells = values => values.map(innerText => ({ innerText }));
  const header = { cells: cells(Object.keys(rows[0])) };
  function openHistory(code) {
    data.dialog = {
      offsetWidth: 1, isConnected: true, innerText: data.history?.[code] ?? history,
      querySelectorAll: () => [{
        innerText: 'OK', click: click('close', () => {
          data.dialog.isConnected = false;
          data.dialog = null;
        }),
      }],
    };
  }
  data.table = {
    offsetWidth: 1,
    get rows() {
      const current = data.rows[data.index];
      if (!current) return [header];
      return [header, {
        cells: cells(Object.values(current)), isConnected: true, closest: () => data.table,
        querySelector: name => name.includes('View commitment history')
          ? { click: click('view:' + current.UPC, () => openHistory(current.UPC)) } : null,
      }];
    },
  };
  const document = {
    title: 'Member Area', hidden: false,
    body: { querySelectorAll: () => data.warning ? [data.warning] : [] },
    querySelectorAll(selector) {
      if (selector === 'table') return [data.table];
      if (selector === 'button[aria-label="Next"]') return [next];
      if (selector === 'md-dialog') return data.dialog ? [data.dialog] : [];
      return [];
    },
  };
  const scope = {
    document, location: { pathname: '/p/it@orders-all/_fast/85/' },
    getComputedStyle: () => ({ visibility: 'visible' }),
    Date: Clock, setTimeout: fn => { data.onWait(); fn(); },
    fetch() { data.requests++; throw new Error('No network in tests'); },
    say: msg => data.messages.push(msg), load: () => structuredClone(data.db),
    commit(snapshot) { data.writes++; data.db = structuredClone(snapshot); },
  };
  vm.runInNewContext(core + 'globalThis.api = {syncModTable, syncPrices, stopModRead};})();', scope);
  data.document = document;
  data.location = scope.location;
  data.stop = scope.api.stopModRead;
  data.read = (refresh = false, kind = 'orders') => scope.api.syncModTable(kind, refresh);
  data.prices = (refresh = false, month = '2026-10') => scope.api.syncPrices(month, refresh);
  return data;
}

test('L04 同页三页完整同步仅点两次下一页，重复读取零点击，明确重读回首再查', async () => {
  const f = fixture();
  await f.read();
  assert.deepEqual(f.clicks, ['next', 'next']);
  assert.equal(f.db.orders.length, 3);
  const old = structuredClone(f.db);
  f.now += 60_000;
  await f.read();
  assert.equal(f.clicks.length, 2);
  assert.equal(f.writes, 1);
  assert.deepEqual(f.db, old);
  assert.ok(f.messages.at(-1).includes(old.ordersAt));
  assert.match(f.messages.at(-1), /复用本机.*未翻页/);
  await f.read(true);
  assert.deepEqual(f.clicks.slice(2), ['first', 'next', 'next']);
  assert.notEqual(f.db.ordersAt, old.ordersAt);
  assert.equal(f.requests, 0);
});

test('L04 同条数不等于同范围，当前页字段、表格、原快照、可见页或时限改变均需重读', async () => {
  for (const change of [
    f => { f.rows[2].STATUS = 'RECEIVED'; },
    f => { f.table = Object.create(f.table); },
    f => { f.db.orders[0].status = 'RECEIVED'; },
    f => { f.db.ordersAt = '从其他标签更新'; },
    f => { f.location.pathname = '/p/it@orders-all/_fast/86/'; },
    f => { f.index = 0; },
    f => { f.now += 120_000; },
    f => { f.now -= 60_000; },
    f => { f.stop('筛选范围改变'); },
  ]) {
    const f = fixture();
    await f.read();
    change(f);
    await f.read();
    assert.equal(f.writes, 2);
    assert.ok(f.clicks.length >= 4);
    assert.equal(f.db.orders[2].status, f.rows[2].STATUS);
  }
});

test('L04 同一同步器适配仓库与收货，不修改旧导出字段或时间', async () => {
  const location = { ID: '1', ADDRESS: '123 TEST RD', ADDRESS2: '', APT: 'C5',
    CITY: 'SAMPLE', STATE: 'DE', ZIP: '19701', COUNTRY: 'United States' };
  const line = { ID: '1', 'RECEIPT ID': '2', 'TRACKING NUMBERS': orders[0].TRACKING,
    ITEM: 'Demo', QTY: '1', VOID: 'radio_button_unchecked', VERIFIED: 'radio_button_checked',
    COMMITTED: 'radio_button_checked', 'CREATED DATE': '10/15/26', PRICE: '$20.00',
    COMMISSION: '$0.00', TAX: '$0.00', 'TOTAL PRICE': '$20.00', 'EXT TOTAL': '$20.00' };
  for (const [kind, row] of [['locations', location], ['lines', line]]) {
    const f = fixture([row, { ...row, ID: '2' }]);
    await f.read(false, kind);
    const saved = structuredClone(f.db);
    f.now += 20_000;
    await f.read(false, kind);
    assert.deepEqual(f.clicks, ['next']);
    assert.deepEqual(f.db, saved);
    assert.deepEqual(Object.keys(saved).sort(), [kind, kind + 'At']);
    assert.equal(f.requests, 0);
  }
});

test('L05 翻页时遇登录、人工验证、受限、切到后台或手动停止，立即保护旧记录', async () => {
  for (const interrupt of [
    f => { f.location.pathname = '/p/login/'; },
    f => { f.location.pathname = '/p/it@orders-all/_fast/86/'; },
    f => { f.document.title = 'Too many requests'; },
    f => { f.document.hidden = true; },
    f => { f.warning = { offsetWidth: 1, matches: () => false, closest: () => null, innerText: 'Verify you are human' }; },
    f => f.stop(),
  ]) {
    const old = { orders: [{ id: '1', status: 'OLD' }], ordersAt: 'old' };
    const f = fixture(orders, old);
    f.onClick = () => interrupt(f);
    await assert.rejects(f.read(), /已核实 1 条，未尝试 2 条.*保留原快照/);
    assert.deepEqual(f.db, old);
    assert.deepEqual(f.clicks, ['next']);
    assert.equal(f.writes, 0);
    assert.equal(f.requests, 0);
  }
});

test('L05 未完成分页、缺原有 ID、总数改变、其他窗口同时写入均不得覆盖', async () => {
  for (const mutate of [
    f => { f.rows[1].ID = '1'; },
    f => { f.rows[1].TRACKING = ''; },
    f => { f.rows.pop(); },
    f => { f.db.ordersAt = 'another tab'; },
  ]) {
    const f = fixture(orders, { orders: [{ id: '1', status: 'old' }], ordersAt: 'original' });
    f.onClick = () => { mutate(f); f.onClick = () => {}; };
    await assert.rejects(f.read(), /保留原快照/);
    assert.equal(f.writes, 0);
    assert.equal(f.db.orders[0].status, 'old');
  }
  const f = fixture(orders, { orders: [{ id: '4' }] });
  await assert.rejects(f.read(), /缺少上次记录/);
  assert.deepEqual(f.db, { orders: [{ id: '4' }] });
});

test('L04 同步正在进行时拒绝第二个任务，不产生第二次翻页', async () => {
  const f = fixture();
  const first = f.read();
  await assert.rejects(f.read(), /已有读取任务/);
  await first;
  assert.equal(f.writes, 1);
  assert.deepEqual(f.clicks, ['next', 'next']);
});

test('L04 Commit 仅打开目标 UPC 一次，未找到同月剩余项时复用刚查过的结果', async () => {
  const f = fixture([commitItem(1, upc), commitItem(2, upc)], { lines: targets });
  await f.prices();
  assert.deepEqual(f.clicks, ['view:' + upc, 'close', 'next']);
  assert.equal(f.db.histories[upc].rows.length, 2);
  assert.equal(f.db.histories[missing], undefined);
  assert.match(f.messages.at(-1), /未找到 1 个 UPC/);
  const old = structuredClone(f.db);
  f.now += 10_000;
  await f.prices();
  assert.match(f.messages.at(-1), /复用本页.*未找到 1 个 UPC/);
  assert.equal(f.clicks.length, 3);
  assert.deepEqual(f.db, old);
  await f.prices(true);
  assert.deepEqual(f.clicks.slice(3), ['first', 'view:' + upc, 'close', 'next']);
  assert.equal(f.requests, 0);
});

test('L05 Commit 第二项失败或打开时被验证拦截，第一项也不提前写入', async () => {
  const old = { lines: targets, histories: { [missing]: { rows: [], readAt: 'old' } } };
  for (const challenge of [true, false]) {
    const f = fixture([commitItem(1, upc), commitItem(2, missing)], old);
    f.history = { [missing]: history.replace('RECEIPTS: 1', 'RECEIPTS: 2') };
    if (challenge) f.onClick = name => {
      if (name === 'view:' + missing) f.document.title = 'Security Check';
    };
    await assert.rejects(f.prices(true), /已核实 1 个 UPC，未尝试 0 个 UPC.*保留原快照/);
    assert.equal(f.writes, 0);
    assert.deepEqual(f.db, old);
    if (challenge) assert.equal(f.clicks.at(-1), 'view:' + missing);
  }
});

test('L05 明确的登录提示、请求限制和不完整的 Commit 内容都不得保存', async () => {
  for (const title of ['MaxOutDeals - Login', '429 Too many requests', 'Captcha verification']) {
    const f = fixture();
    f.document.title = title;
    await assert.rejects(f.read(), /登录|验证|限制/);
    assert.deepEqual(f.clicks, []);
    assert.equal(f.writes, 0);
  }
  for (const bad of [history.replace('ITEM: Demo', 'ITEM: Other'), history.replace('COMMITMENTS: 2', 'COMMITMENTS: 3')]) {
    const f = fixture([commitItem(1, upc)], { lines: targets });
    f.history = { [upc]: bad };
    await assert.rejects(f.prices(), /不符|不完整/);
    assert.deepEqual(f.db, { lines: targets });
    assert.equal(f.writes, 0);
  }
});

test('L04 Commit 按月隔离，命中已有履约历史保留初次采集时间', async () => {
  const f = fixture([commitItem(1, upc), commitItem(2, upc)], {
    lines: [targets[0], { ...targets[1], day: '2026-11-15' }],
  });
  await f.prices();
  assert.deepEqual(f.clicks, ['view:' + upc, 'close']);
  f.now += 10_000;
  await f.prices();
  assert.equal(f.writes, 1);
  assert.ok(f.messages.at(-1).includes(f.db.histories[upc].readAt));
  assert.deepEqual(f.clicks, ['view:' + upc, 'close']);
  await f.prices(false, '2026-11');
  assert.deepEqual(f.clicks, ['view:' + upc, 'close', 'next']);
  assert.match(f.messages.at(-1), /未找到 1 个 UPC/);
  await f.prices(false, '2026-11');
  assert.equal(f.clicks.length, 3);
  assert.equal(f.writes, 1);
});

test('L04 Commit 历史缺少收货日时保留待核提示，短时复用不重开，允许主动重查', async () => {
  const f = fixture([commitItem(1, upc)], { lines: [targets[0]] });
  f.history = { [upc]: history.replace('10/15/2026', '10/16/2026') };
  f.warning = { offsetWidth: 1, matches: () => false, closest: () => null,
    innerText: 'COMMITMENT HISTORY: GROUP 429 AMOUNT $403.00' };
  await f.prices();
  assert.match(f.messages.at(-1), /未覆盖收货日/);
  await f.prices();
  assert.match(f.messages.at(-1), /复用.*未覆盖收货日/);
  assert.deepEqual(f.clicks, ['view:' + upc, 'close']);
  f.history = {};
  await f.prices(true);
  assert.equal(f.clicks.length, 4);
  assert.doesNotMatch(f.messages.at(-1), /未覆盖收货日/);
});

// Exercise the same shadow panel handlers users click, with a synthetic paginated table.
function panel() {
  const f = fixture();
  const { document } = parseHTML('<html><body></body></html>');
  const create = document.createElement.bind(document);
  const query = document.querySelectorAll.bind(document);
  document.querySelectorAll = selector =>
    ['table', 'button[aria-label="Next"]'].includes(selector) ? f.document.querySelectorAll(selector) : query(selector);
  let root;
  document.createElement = tag => {
    const node = create(tag);
    if (tag === 'div') node.attachShadow = () => (root = create('div'));
    if (tag === 'select')
      Object.defineProperties(node, { selectedIndex: { value: 0 }, value: { value: '', writable: true } });
    return node;
  };
  f.db = { packs: [], lines: [], orders: [], mapping: {} };
  const scope = {
    document, location: { ...f.location, hostname: 'www.maxoutdeals.com' },
    setTimeout: fn => fn(), getComputedStyle: () => ({ visibility: 'visible' }),
    GM_getValue: (key, fallback) => key === 'mod-offline-v1' ? structuredClone(f.db) : fallback,
    GM_setValue: (key, value) => {
      assert.equal(key, 'mod-offline-v1');
      f.db = structuredClone(value);
      f.writes++;
    },
  };
  vm.runInNewContext(source, scope);
  const button = label => [...root.querySelectorAll('button')].find(b => b.textContent === label);
  return { f, document, root, button, press: label => button(label).onclick() };
}

test('包裹助手在 MOD 站保留收货对账入口，允许继续核对站内表格', async () => {
  const { f, root, button, press } = panel();
  assert.match(button('MOD 对账').title, /AmazonTrack 包裹与对账助手/);
  await press('MOD 对账');
  assert.equal(root.querySelector('dialog'), null);
  assert.match(root.querySelector('header strong').textContent, /MaxOutDeals · 收货对账/);
  assert.equal(button('核对本页物流'), undefined);
  assert.ok(button('同步收货'));
  assert.equal(f.writes, 0);
  assert.deepEqual(f.clicks, []);
});

test('MOD 收货行待拆分时面板不能将相关号提示为未见报单或收货', async () => {
  const { f, root, press } = panel();
  const destination = '123 TEST RD UNIT C5 SAMPLE DE 19701';
  const tracking = orders[0].TRACKING;
  const pack = { source: 'A', tracking, orders: ['100-0000000-0000001'], review: false, destination,
    items: [{ asin: 'B000000001', name: 'Demo', price: 10, quantity: 1 }], amount: 10 };
  f.db = { ...f.db, packs: [pack], locations: [{ id: '1', key: destination }], ordersAt: 'today', linesAt: 'today',
    lines: [{ id: '7', receipt: '8', tracking: '', raw: tracking + '/' + orders[1].TRACKING,
      name: 'Demo', total: 2000, qty: 2, verified: true, void: false }] };
  const before = structuredClone(f.db);
  await press('MOD 对账');
  const entry = [...root.querySelectorAll('summary')].find(node => node.textContent.includes(tracking));
  assert.ok(entry);
  assert.match(entry.textContent, /待复核/);
  assert.doesNotMatch(entry.textContent, /未见报单或收货/);
  assert.deepEqual(f.db, before);
  assert.equal(f.writes, 0);
  assert.deepEqual(f.clicks, []);
});

test('L04/L05 真实面板复用、单次重读、中止与关闭保护，切换筛选使复用失效', async () => {
  const { f, root, button, press, document } = panel();
  await press('MOD 对账');
  const version = source.match(/@version\s+(\d+\.\d+\.\d+)/)[1];
  assert.ok(root.querySelector('header small').textContent.endsWith('v' + version));
  assert.deepEqual(f.clicks, []);
  await press('同步报单');
  await press('同步报单');
  assert.equal(f.writes, 1);
  assert.deepEqual(f.clicks, ['next', 'next']);
  assert.match(root.querySelector('p').textContent, /复用本机/);
  const force = root.querySelector('input[type=checkbox]');
  force.checked = true;
  await press('同步报单');
  assert.equal(force.checked, false);
  assert.equal(f.clicks.length, 5);
  document.dispatchEvent(new document.defaultView.Event('change'));
  await press('同步报单');
  assert.equal(f.clicks.length, 8);
  const before = structuredClone(f.db);
  for (const action of ['中止读取', '关闭']) {
    force.checked = true;
    f.onClick = () => {
      assert.equal(button('中止读取').hidden, false);
      press(action);
    };
    await press('同步报单');
    assert.equal(button('中止读取').hidden, true);
    assert.match(root.querySelector('p').textContent, /保留原快照/);
    assert.deepEqual(f.db, before);
  }
});
