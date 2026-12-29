'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { webcrypto } = require('node:crypto');
const { parseHTML, DOMParser } = require('linkedom');

const history = 'https://www.amazon.com/gp/css/order-history';
const account = '<div id="nav-link-accountList-nav-line-1">Hello, Sample</div>';
const order = n => '100-0000000-' + String(n).padStart(7, '0');
const link = n => '<a href="/progress-tracker/' + n + '?ref_=PRIVATE">Track package</a>';
const cards = n => Array.from({ length: n }, (_, i) =>
  '<div data-order-id="' + order(i + 1) + '">' + link(i + 1) + '</div>').join('');
const number = n => 'TBA' + String(n).padStart(12, '0');
const details = n => '<a href="/gp/your-account/order-details?orderID=' + order(n) + '">Order</a>';
const product = '<a href="/dp/B000000001"><img alt="Example tablet"/></a>';
const delivery = (n, more = '') => '<section><span class="pt-delivery-card-trackingId">Tracking ID: ' +
  number(n) + 'SEE</span><ol><li>' + product + '</li></ol></section>' + more;
const price = '<div>' + product + '<a href="/dp/B000000001">Example tablet</a>' +
  '<div>Sold by: Test</div><span>$32.00</span></div>';
const html = body => '<html><head></head><body>' + body + '</body></html>';
const input = { 'mod-source': 'A', 'mod-offline-v1': { packs: [], lines: [], orders: [], mapping: {} } };

function fixture(mod, body, url = history, language = 'zh-CN') {
  const source = fs.readFileSync(require.resolve('../' +
    (mod ? 'mod-reconcile.user.js' : 'amazon-tracking-assistant.user.js')), 'utf8');
  const { document } = parseHTML(html(account + body));
  const values = structuredClone(input);
  const log = [], writes = [], listeners = new Map(), times = [], delays = [];
  const create = document.createElement.bind(document);
  let root = document, now = Date.parse('2026-01-01T08:11:23Z');
  document.createElement = tag => {
    const node = create(tag);
    if (tag === 'div') node.attachShadow = () => (root = create('div'));
    if (tag === 'select') Object.defineProperties(node, {
      selectedIndex: { value: 0 }, value: { value: '', writable: true },
    });
    return node;
  };
  const context = {
    document, URL, DOMParser, TextEncoder, AbortController, crypto: webcrypto, location: new URL(url),
    setTimeout: (done, ms) => { delays.push(ms); browser.onWait?.(ms); now += ms; done(); },
    Date: class extends Date { static now() { return now; } },
    localStorage: { getItem: () => null, setItem: (k, v) => writes.push([k, v]) },
    navigator: { languages: [language] }, MutationObserver: class {
      constructor(callback) { this.callback = callback; }
      observe(target, options) {
        if (mod && target === document.body && !options.subtree) browser.onHostChange = this.callback;
      }
    },
    window: { addEventListener: (name, listener) => listeners.set(name, listener) },
    GM_getValue: (key, fallback) => structuredClone(values[key] ?? fallback),
    GM_setValue: (key, value) => { values[key] = structuredClone(value); writes.push([key, value]); },
  };
  const browser = {
    context, document, values, log, writes, listeners, times, delays,
    response: p => ({ body: delivery(Number(p.split('/').pop())) }),
    advance: ms => { now += ms; },
    panel: () => mod ? root.querySelector('section > p').textContent :
      document.querySelector('#amazon-tracking-assistant-panel').textContent,
    alias: () => root.querySelector('nav input'),
    preview: () => [...(mod ? root : document).querySelectorAll('button')].find(b => b.textContent === '预核最新订单').onclick(),
    stopButton: () => [...root.querySelectorAll('button')].find(b => b.textContent === '中止读取'),
    stop: () => browser.stopButton().onclick(),
    rows: () => mod ? values['mod-offline-v1'].packs.map(p => p.tracking) :
      [...document.querySelectorAll('tbody tr')].map(row => row.children[1].textContent),
    read: (force = false) => {
      const action = mod
        ? [...root.querySelectorAll('button')].find(b => b.textContent === (force ? '重新读取当前页' : '采集当前页'))
        : document.getElementById(force ? 'amazon-tracking-assistant-refresh' : 'amazon-tracking-assistant-button');
      assert.ok(action, 'missing read button');
      return action.onclick({});
    },
  };
  context.fetch = async (raw, options) => {
    const url = new URL(raw);
    log.push(url.pathname);
    times.push(now);
    const result = await browser.response(url.pathname, url, options);
    const status = result.status ?? 200;
    return { status, ok: status === 200, url: result.url || raw, text: async () => html(result.body || '') };
  };
  vm.runInNewContext(source, context);
  browser.shadow = () => root;
  return browser;
}

test('MOD 旧版同时在场时保留旧入口，新版不重叠，重复注入新版只挂载一次', () => {
  const page = fixture(true, '<div id="mod-local-reconciliation"></div>');
  const legacy = page.document.getElementById('mod-local-reconciliation');
  const primary = page.document.querySelector('button[slot="launcher"]');
  const source = fs.readFileSync(require.resolve('../mod-reconcile.user.js'), 'utf8');
  const version = source.match(/@version\s+(\S+)/)[1];
  assert.ok(parseInt(primary.style.bottom, 10) >= 132);
  assert.ok(primary.textContent.includes(version));
  vm.runInNewContext(source, page.context);
  assert.equal(page.document.querySelectorAll('[data-mod-reconcile-version]').length, 1);
  assert.equal(page.document.querySelectorAll('#mod-local-reconciliation').length, 1);
  assert.equal(page.document.getElementById('mod-local-reconciliation'), legacy);
  assert.deepEqual(page.log, []);
  assert.deepEqual(page.writes, []);
});

test('Amazon 主按钮仍在也能恢复丢失的预核与物流入口，重复挂载不改旧按钮', () => {
  const id = 'amazon-tracking-assistant-button';
  const page = fixture(false, '<button id="' + id + '">Old entry</button>');
  const source = fs.readFileSync(require.resolve('../amazon-tracking-assistant.user.js'), 'utf8');
  const version = source.match(/@version\s+(\S+)/)[1];
  assert.equal(page.document.getElementById(id).textContent, 'Old entry');
  assert.ok(page.document.getElementById(id + '-precheck'));
  assert.ok(page.document.getElementById(id + '-latest').title.includes(version));
  vm.runInNewContext(source, page.context);
  assert.equal(page.document.querySelectorAll('#' + id + '-latest').length, 1);
  assert.equal(page.document.querySelectorAll('#' + id + '-precheck').length, 1);
  assert.deepEqual(page.log, []);
  assert.deepEqual(page.writes, []);
});

test('包裹助手沿用旧脚本标识、存储与站点权限，并显示本地化名称', () => {
  const source = fs.readFileSync(require.resolve('../mod-reconcile.user.js'), 'utf8');
  const meta = key => source.split('\n').filter(line => line.split(/\s+/)[1] === '@' + key)
    .map(line => line.trim().split(/\s+/).slice(2).join(' '));
  assert.deepEqual(meta('name'), ['MOD 对账助手 · Amazon 多账号']);
  assert.deepEqual(meta('namespace'), ['https://github.com/eldridgechen/amazonTrack/mod']);
  for (const locale of ['zh', 'zh-CN']) assert.deepEqual(meta('name:' + locale), ['AmazonTrack 包裹与对账助手']);
  assert.deepEqual(meta('grant'), ['GM_getValue', 'GM_setValue']);
  assert.deepEqual(meta('connect'), []);
  assert.deepEqual([...new Set(meta('match').map(s => new URL(s).hostname))], ['www.amazon.com', 'www.maxoutdeals.com']);
  const page = fixture(true, '');
  const button = page.document.querySelector('[slot="launcher"]');
  const version = page.document.querySelector('[data-mod-reconcile-version]').dataset.modReconcileVersion;
  assert.deepEqual(meta('version'), [version]);
  button.onclick();
  assert.equal(page.alias().value, 'A');
  assert.match(page.shadow().querySelector('header strong').textContent, /AmazonTrack 包裹与对账助手/);
  assert.match(page.shadow().textContent, /工作台.*按地址分流/);
  assert.match(page.shadow().textContent, /Buying Group/);
  assert.deepEqual(page.writes, []);
  assert.deepEqual(page.log, []);
});

test('包裹助手在 Amazon 单独打开，优先核对本页，关闭或取消后恢复入口', () => {
  const page = fixture(true, '', 'https://www.amazon.com/progress-tracker/package?orderId=' + order(1) + '&packageIndex=0');
  const open = page.document.querySelector('[slot="launcher"]');
  const shadow = page.shadow(), modal = shadow.querySelector('dialog');
  assert.ok(modal && modal.querySelector('section'));
  assert.equal(modal.querySelector('header strong').id, modal.getAttribute('aria-labelledby'));
  const close = [...shadow.querySelectorAll('button')].find(b => b.textContent === '关闭');
  let launched = 0;
  modal.showModal = () => { modal.open = true; launched++; };
  modal.close = () => { modal.open = false; modal.onclose?.(); };
  for (const end of ['button', 'dismiss']) {
    open.onclick();
    assert.equal(modal.open, true);
    const first = shadow.querySelector('nav button');
    assert.equal(first.textContent, '核对本页物流');
    assert.match(first.getAttribute('aria-label'), /包裹助手.*核对本页物流/);
    assert.ok(first.hasAttribute('autofocus'));
    assert.match(shadow.querySelector('section > small').textContent, /不额外请求/);
    if (end === 'button') close.onclick();
    else modal.close();
    assert.equal(modal.open, false);
    assert.equal(open.hidden, false);
    assert.equal(shadow.querySelector('section').hidden, true);
  }
  assert.equal(launched, 2);
  assert.deepEqual(page.log, []);
  assert.deepEqual(page.writes, []);
});

test('Amazon 重绘移除入口时退出弹窗，重挂后最多保留一个可用入口', () => {
  const page = fixture(true, '');
  const open = page.document.querySelector('[slot="launcher"]');
  const host = open.parentNode, modal = page.shadow().querySelector('dialog');
  modal.showModal = () => { modal.open = true; };
  modal.close = () => { modal.open = false; modal.onclose?.(); };
  for (const restore of [false, true]) {
    open.onclick();
    page.onHostChange([{ removedNodes: [] }]);
    assert.ok(modal.open);
    host.remove();
    if (restore) page.document.body.append(host);
    page.onHostChange([{ removedNodes: [host] }]);
    assert.equal(modal.open, false);
    assert.equal(modal.querySelector('section').hidden, true);
    assert.equal(page.document.querySelectorAll('[slot="launcher"]').length, 1);
    assert.ok(host.isConnected && !open.hidden);
  }
  assert.deepEqual(page.writes, []);
  assert.deepEqual(page.log, []);
});

test('包裹助手没有 MOD 仓库时分列已采集与待补组，避免误报空列表或确认平台', () => {
  const page = fixture(true, '');
  const db = page.values['mod-offline-v1'];
  const row = { source: 'A', destination: '123 TEST RD UNIT C5 SAMPLE DE 19701', items: [] };
  db.packs = [{ ...row, orders: [order(1)], tracking: number(1), review: false }];
  db.pending = [{ ...row, order: order(1), status: '待核物流' }];
  const before = structuredClone(db);
  const open = page.document.querySelector('[slot="launcher"]');
  open.onclick();
  const shadow = page.shadow();
  assert.match(shadow.textContent, /1 个包裹.*待补物流 1 组/);
  assert.match(shadow.querySelector('summary').textContent, /待分流.*2 条/);
  assert.doesNotMatch(shadow.textContent, /待 MOD 端比对|显示 0 组|已入库|已收货/);
  assert.match(shadow.textContent, /按地址分流/);
  assert.deepEqual(db, before);
  assert.deepEqual(page.writes, []);
  assert.deepEqual(page.log, []);
});

test('Amazon 有仓库时区分匹配、其他地址、筛选无结果，不推断平台收货', () => {
  const page = fixture(true, '');
  const db = page.values['mod-offline-v1'];
  const destination = '123 TEST RD UNIT C5 SAMPLE DE 19701';
  const row = { source: 'A', destination, orders: [order(1)], items: [], review: true };
  db.locations = [{ id: '1', key: destination }];
  db.packs = [{ ...row, tracking: number(1) },
    { ...row, tracking: number(2), destination: destination.replace('C5', 'C6') }];
  const before = structuredClone(db);
  page.document.querySelector('[slot="launcher"]').onclick();
  const root = page.shadow(), filter = root.querySelector('input[placeholder*="物流"]');
  assert.match(root.textContent, /未匹配 MOD 仓库.*1 条/);
  assert.match(root.textContent, /匹配 MOD 仓库 1 组/);
  assert.equal(root.querySelector('summary b').textContent, '订单待复核');
  assert.equal(root.querySelector('summary b').classList.contains('ok'), false);
  filter.value = 'absent';
  filter.oninput();
  assert.match(root.textContent, /当前筛选没有匹配的记录/);
  assert.doesNotMatch(root.textContent, /显示 0 组|已入库|已收货/);
  assert.deepEqual(db, before);
  assert.deepEqual(page.writes, []);
  assert.deepEqual(page.log, []);
});

test('MOD 在 Amazon 显示带版本的入口，仍将账本留在封闭面板', () => {
  const page = fixture(true, '');
  const open = page.document.querySelector('button[slot="launcher"]');
  const version = page.document.querySelector('[data-mod-reconcile-version]').dataset.modReconcileVersion;
  assert.equal(open.textContent, 'AmazonTrack 包裹与对账助手 ' + version);
  assert.equal(page.document.querySelector('section'), null);
  open.onclick();
  assert.equal(page.shadow().querySelector('section').hidden, false);
  assert.deepEqual(page.writes, []);
  assert.deepEqual(page.log, []);
});

for (const mod of [false, true]) {
  const prefix = mod ? 'MOD' : 'Amazon';

  function latestCard(n, groups, date = 'December 26, 2026', extra = '') {
    const item = (q, carousel) => '<div class="' + (carousel ? 'yo-enhanced-item-carousel__card' : 'item-box') +
      '"><div class="product-image"><span class="product-image__qty">' + q + '</span></div><div class="' +
      (carousel ? 'yo-enhanced-title' : 'yohtmlc-product-title') + '"><a href="/dp/B000000001">Test speaker</a></div></div>';
    return '<article class="order-card"><div class="order-header"><div>ORDER PLACED</div><div>' + date +
      '</div><div class="yohtmlc-recipient">Ship to <a class="a-popover-trigger">Private recipient</a></div>' +
      '<div>' + details(n) + '</div> Order # ' + order(n) + '</div>' + groups.map((amounts, j) =>
      '<section class="delivery-box"><div class="yohtmlc-shipment-status-primaryText">Arriving Wednesday</div>' +
      '<a href="/progress-tracker/package?orderId=' + order(n) + '&amp;pkg=' + j + '">Track package</a>' +
      amounts.map(q => item(q, amounts.length === 3)).join('') + '</section>').join('') + extra + '</article>';
  }
  function setupPrecheck(body) {
    const page = fixture(mod, body);
    const notes = [], downloads = [];
    page.notes = notes;
    page.downloads = downloads;
    page.context.window.prompt = () => 'A';
    page.context.window.confirm = () => true;
    page.context.window.alert = s => notes.push(s);
    page.context.Blob = class { constructor(parts) { downloads.push(JSON.parse(parts[0])); } };
    page.context.URL = class extends URL { static createObjectURL() { return 'blob:sample'; } static revokeObjectURL() {} };
    page.response = (path, url) => ({
      body: '<div id="orderId">' + url.searchParams.get('orderID') + '</div><div id="shippingAddress">' +
        '<ul class="displayAddressUL"><li class="displayAddressFullName">Private person</li>' +
        '<li class="displayAddressAddressLine1">777 NE Example Way</li><li class="displayAddressAddressLine2">M0099</li>' +
        '<li class="displayAddressCityStateOrRegionPostalCode">Sample, Oregon 97002-0001</li></ul></div>',
    });
    return page;
  }

  const stateKey = 'amazon-tracking-assistant-submissions-v1';
  async function reportFixture() {
    const page = setupPrecheck(cards(2));
    const address = page.response;
    page.response = (path, url) => {
      const n = Number(path.split('/').pop());
      return { body: path.includes('order-details') ? price + address(path, url).body : delivery(n, details(n)) };
    };
    page.find = title => [...page.shadow().querySelectorAll('button')].find(b => b.textContent === title);
    page.export = () => page.find(mod ? '导出此来源' : '按地址分流 · JSON').onclick({ isTrusted: true });
    page.marks = {};
    page.context.localStorage = {
      getItem: k => k === stateKey ? JSON.stringify(page.marks) : null,
      setItem: (k, value) => { assert.equal(k, stateKey); page.marks = JSON.parse(value); },
    };
    page.copies = [];
    page.context.navigator.clipboard = { writeText: v => page.copies.push(v) };
    await page.read();
    return page;
  }

  test(prefix + ' 导出时重新核对同一浏览器的报单标记，识别旧版中文和 SEE 后缀', async () => {
    const page = await reportFixture();
    const before = structuredClone(page.values);
    const requests = page.log.length;
    const reviews = async () => {
      await page.export();
      return page.downloads.at(-1).packs.map(p => p.review);
    };
    assert.deepEqual(await reviews(), [false, false]);
    page.marks[number(1)] = { status: 'submitted' };
    assert.deepEqual(await reviews(), [true, false]);
    page.marks[number(2) + 'SEE'] = { status: '已报单（本地）' };
    assert.deepEqual(await reviews(), [true, true]);
    page.marks[number(1)] = { status: 'pending' };
    assert.deepEqual(await reviews(), [false, true]);
    assert.deepEqual(page.values, before);
    assert.equal(page.log.length, requests);
    assert.doesNotMatch(JSON.stringify(page.downloads), /submitted|已报单|SEE|updatedAt/);
  });

  test(prefix + ' 报单标记接受中英繁界面和分段单号，导出前复检且不重读 Amazon', async () => {
    const page = await reportFixture();
    const requests = page.log.length;
    for (const [status, waiting] of [['已报单（本地）', '待报单'], ['已報單（本機）', '待報單'],
      ['Submitted (local)', 'Pending submission']]) {
      page.marks = { 'tba-0000-0000-0001see': { status }, [number(2)]: { status: waiting } };
      await page.export();
      assert.deepEqual(page.downloads.at(-1).packs.map(p => p.review), [true, false]);
      if (!mod) {
        await page.find('复制单号').onclick();
        assert.equal(page.copies.at(-1), number(2));
      }
    }
    assert.equal(page.log.length, requests);
    assert.equal(page.downloads.length, 3);
  });

  test(prefix + ' 本地报单记录不可用时中止导出，不覆盖原记录', async () => {
    const page = await reportFixture();
    for (const read of [() => '{', () => '[]', () => JSON.stringify({ [number(2)]: { status: 'unknown' } }),
      () => JSON.stringify({ '94000000000 00000000001': { status: 'submitted' } }),
      () => { throw Error('denied'); }]) {
      page.context.localStorage.getItem = read;
      await page.export();
      assert.equal(page.downloads.length, 0);
      assert.match(mod ? page.panel() : page.notes.at(-1), /本地报单/);
    }
    assert.deepEqual(page.marks, {});
  });

  if (mod) {
    test('MOD 同号出现在已同步报单或收货中时，分流导出待复核且不带平台明细', async () => {
      const page = await reportFixture();
      const db = page.values['mod-offline-v1'];
      db.orders = [{ tracking: number(1).toLowerCase(), status: 'SUBMITTED', receipt: 'private-order' }];
      db.lines = [{ raw: number(2) + ', ' + number(3), tracking: '', void: false, name: 'private-receipt' }];
      const unchanged = structuredClone(db);
      await page.export();
      assert.deepEqual(page.downloads[0].packs.map(p => p.review), [true, true]);
      assert.doesNotMatch(JSON.stringify(page.downloads), /private-order|private-receipt|SUBMITTED/);
      assert.deepEqual(db, unchanged);
      db.orders = [];
      db.lines[0].raw = 'TBA 0000 0000 0002';
      await page.export();
      assert.deepEqual(page.downloads[1].packs.map(p => p.review), [false, true]);
      db.lines[0].void = true;
      await page.export();
      assert.deepEqual(page.downloads[2].packs.map(p => p.review), [false, false]);
    });
  } else {
    test('Amazon 旧按钮不能撤销其他页刚写入的标记，重复旧键可由用户手动恢复待报', async () => {
      const page = await reportFixture();
      const old = page.find('标为已报单（本地）');
      page.marks[number(1)] = { status: 'submitted', updatedAt: 'another page' };
      page.marks[number(1).toLowerCase() + 'see'] = { status: '已报单（本地）' };
      const previous = structuredClone(page.marks);
      old.onclick();
      assert.deepEqual(page.marks, previous);
      page.find('标为待报单').onclick();
      assert.deepEqual(Object.values(page.marks).map(m => m.status), ['pending', 'pending']);
      page.marks[number(1)] = { status: 'submitted' };
      page.listeners.get('storage')({ key: stateKey });
      assert.ok(page.find('标为待报单'));
    });

    test('Amazon 复制单号排除已标记项，空清单不写剪贴板，TSV 仍可复核', async () => {
      const page = await reportFixture();
      page.marks[number(1)] = { status: '已报单（本地）' };
      await page.find('复制单号').onclick();
      assert.deepEqual(page.copies, [number(2)]);
      page.marks[number(2)] = { status: 'submitted' };
      await page.find('复制单号').onclick();
      assert.equal(page.copies.length, 1);
      await page.find('复制 TSV').onclick();
      assert.match(page.copies[1], /已报单（本地）/);
      assert.ok(page.copies[1].includes(number(1)) && page.copies[1].includes(number(2)));
      page.marks = {};
      page.context.localStorage.getItem = () => 'invalid';
      await page.find('复制单号').onclick();
      assert.equal(page.copies.length, 2);
    });

    test('Amazon 标记前合并其他页记录，存储异常时不显示保存成功', async () => {
      const page = await reportFixture();
      const other = { status: 'submitted', updatedAt: 'earlier' };
      page.marks[number(2)] = other;
      page.find('标为已报单（本地）').onclick();
      assert.deepEqual(page.marks[number(2)], other);
      assert.equal(page.marks[number(1)].status, 'submitted');
      page.context.localStorage.setItem = () => { throw Error('full'); };
      page.find('标为待报单').onclick();
      assert.equal(page.marks[number(1)].status, 'submitted');
      assert.match(page.notes.at(-1), /本地报单/);
      assert.equal(page.find('标为已报单（本地）'), undefined);
    });

    test('Amazon 输入来源别名期间若另一页标为已报，仍在最终导出拦截', async () => {
      const page = await reportFixture();
      page.context.window.prompt = () => { page.marks[number(2)] = { status: 'submitted' }; return 'A'; };
      await page.export();
      assert.deepEqual(page.downloads[0].packs.map(p => p.review), [false, true]);
    });
  }

  function checkSetup(body) {
    const page = setupPrecheck(body);
    const button = [...page.shadow().querySelectorAll('button')].find(b => b.textContent === '核对最新物流');
    assert.ok(button, 'missing scoped entry');
    page.check = () => button.onclick({ isTrusted: true });
    page.result = () => mod ? page.panel() :
      page.document.getElementById('amazon-tracking-assistant-latest-view') ?
        page.shadow().querySelector('[role=status]').textContent : page.notes.at(-1) || '';
    return page;
  }

  const warehouse = (street = '777 NE Example Way M0099') =>
    '<div class="shipping-address">' + street + ', Sample, Oregon 97002-0001</div>';
  const atWarehouse = (n, street) => latestCard(n, [[1]], undefined, warehouse(street));
  function localChoices(page, storage = new Map()) {
    page.context.localStorage = {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, v),
      removeItem: k => storage.delete(k),
    };
    return storage;
  }
  async function badges(page, selector = '') {
    const root = selector === 'table' && !mod ? page.document : page.shadow();
    const query = (selector ? selector + ' ' : '') + '[data-receiver]';
    for (let i = 0; i < 100; i++) {
      const views = [...root.querySelectorAll(query)];
      if (views.length && views.every(v => !v.textContent.includes(' …'))) return views;
      await new Promise(resolve => setTimeout(resolve, 2));
    }
    assert.fail('收货商提示未显示或未完成');
  }
  function pick(view, name) {
    const toggle = view.querySelector('button');
    assert.ok(toggle, view.textContent);
    toggle.onclick({ isTrusted: true });
    const target = [...view.querySelectorAll('button')].find(b => b.textContent === name);
    assert.ok(target, '缺少选项 ' + name);
    target.onclick({ isTrusted: true });
  }

  async function parcelMenus(root, size) {
    for (let i = 0; i < 100; i++) {
      const menus = [...root.querySelectorAll('[data-parcel]')];
      if (menus.length === size && menus.every(menu => !menu.disabled)) return menus;
      await new Promise(resolve => setTimeout(resolve, 2));
    }
    assert.fail('包裹平台选项未就绪');
  }
  const choose = (menu, site, isTrusted = true) => {
    menu.value = site;
    menu.onchange({ isTrusted });
  };
  const findButton = (root, label) => [...root.querySelectorAll('button')].find(b => b.textContent === label);
  const click = (root, label) => {
    const button = findButton(root, label);
    assert.ok(button, '缺少按钮 ' + label);
    return button.onclick({ isTrusted: true });
  };

  test(prefix + ' 缺地址的物流号可单独指定、纠正与撤销，两脚本共享且只复制当前平台未拦截的号', async () => {
    const body = [1, 2, 3].map(n => latestCard(n, [[1]])).join('');
    const page = checkSetup(body), storage = localChoices(page), copies = [];
    page.context.navigator.clipboard = { writeText: v => copies.push(v) };
    page.response = (_, url) => {
      const n = Number(url.searchParams.get('orderId').slice(-1));
      return { body: delivery(n, details(n)) };
    };
    await page.check();
    const root = page.shadow(), [a, b, c] = await parcelMenus(root, 3);
    assert.match(page.result(), /缺地址/);
    choose(a, 'MOD', false);
    assert.equal(storage.size, 0);
    choose(a, 'MOD');
    choose(a, 'Buying Group');
    choose(b, 'Buying Group');
    choose(c, 'BFMR');
    assert.deepEqual([a.value, b.value, c.value], ['Buying Group', 'Buying Group', 'BFMR']);
    assert.equal(storage.size, 3);
    assert.doesNotMatch(JSON.stringify([...storage]), /TBA|100-0000000|PRIVATE|amazon\.com|SHIP|Sample/);
    const filter = root.querySelector('[data-platform-filter]');
    choose(filter, 'Buying Group');
    assert.equal(a.parentElement.hidden, false);
    assert.equal(c.parentElement.hidden, true);
    const copy = () => click(root, '复制该平台单号 · Buying Group');
    await copy();
    assert.deepEqual(copies, [number(1) + '\n' + number(2)]);
    await click(root, '复制给工作台');
    assert.equal(copies.pop(), 'Buying Group\n' + number(1) + '\n' + number(2));
    storage.set(stateKey, JSON.stringify({ [number(1) + 'SEE']: { status: 'submitted' } }));
    await copy();
    assert.equal(copies.at(-1), number(2));
    await click(root, '复制给工作台');
    assert.equal(copies.pop(), 'Buying Group\n' + number(2));
    if (mod) page.values['mod-offline-v1'].lines = [{ raw: number(2) + '/' + number(4), void: false }];
    else storage.set(stateKey, '{');
    await copy();
    assert.equal(copies.length, 2);
    storage.delete(stateKey);
    const other = fixture(!mod, delivery(1, details(1)), history.replace('/gp/css/order-history',
      '/progress-tracker/package?orderId=' + order(1) + '&pkg=0'));
    localChoices(other, storage);
    await click(other.shadow(), '核对本页物流');
    const [same] = await parcelMenus(other.shadow(), 1);
    assert.equal(same.value, 'Buying Group');
    choose(same, '');
    assert.equal(storage.size, 2);
    page.listeners.get('storage')({ key: null });
    assert.equal(a.value, '');
    assert.equal(b.value, 'Buying Group');
    assert.equal(c.value, 'BFMR');
    assert.equal(page.log.length, 3);
    assert.deepEqual(other.log, []);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 其他标签页改了包裹平台、账号切换或存储损坏时，旧选择不会写入或复制', async () => {
    const page = checkSetup(latestCard(1, [[1]])), storage = localChoices(page), copies = [];
    page.response = () => ({ body: delivery(1, details(1)) });
    page.context.navigator.clipboard = { writeText: v => copies.push(v) };
    await page.check();
    const root = page.shadow(), [menu] = await parcelMenus(root, 1);
    choose(menu, 'MOD');
    const key = [...storage.keys()][0];
    storage.set(key, 'BFMR');
    choose(menu, 'Buying Group');
    assert.match(page.notes.at(-1), /设置已变化/);
    assert.equal(storage.get(key), 'BFMR');
    assert.equal(menu.value, 'BFMR');
    choose(root.querySelector('[data-platform-filter]'), 'BFMR');
    storage.set(key, 'MOD');
    await click(root, '复制该平台单号 · BFMR');
    assert.deepEqual(copies, []);
    assert.equal(menu.value, 'MOD');
    storage.set(key, 'unexpected');
    page.listeners.get('storage')({ key });
    assert.ok(menu.disabled);
    assert.equal(storage.get(key), 'unexpected');
    storage.set(key, 'BFMR');
    page.listeners.get('storage')({ key });
    page.document.querySelector('#nav-link-accountList-nav-line-1').textContent = 'Changed';
    choose(menu, 'MOD');
    await click(root, '复制该平台单号 · BFMR');
    assert.equal(storage.get(key), 'BFMR');
    assert.deepEqual(copies, []);
  });

  test(prefix + ' 预核同单多组独立手选，换序后按配送链接提示，合包有分歧须另行核实', async () => {
    const page = checkSetup(latestCard(1, [[2], [3]])), storage = localChoices(page), copies = [];
    let joined = false;
    page.context.navigator.clipboard = { writeText: v => copies.push(v) };
    page.response = (path, url) => ({ body: path.includes('order-details') ?
      '<div id="orderId">' + order(1) + '</div>' : delivery(joined ? 3 : 1 + Number(url.searchParams.get('pkg')), details(1)) });
    await page.preview();
    const [a, b] = await parcelMenus(page.shadow(), 2);
    choose(a, 'BFMR');
    choose(b, 'MOD');
    assert.equal(storage.size, 2);
    assert.doesNotMatch(JSON.stringify(page.downloads), /groupKey|BFMR|MOD|platform|parcel|pkg=/);
    const card = page.document.querySelector('.order-card');
    card.append(card.querySelector('.delivery-box'));
    await page.check();
    const [two, one] = await parcelMenus(page.shadow(), 2);
    assert.ok(two.parentElement.textContent.includes(number(2)));
    assert.match(two.parentElement.textContent, /配送组指定 · MOD/);
    assert.match(one.parentElement.textContent, /配送组指定 · BFMR/);
    choose(page.shadow().querySelector('[data-platform-filter]'), 'BFMR');
    await click(page.shadow(), '复制该平台单号 · BFMR');
    assert.deepEqual(copies, [number(1)]);
    joined = true;
    page.advance(121000);
    await page.check();
    const [both] = await parcelMenus(page.shadow(), 1);
    assert.match(both.parentElement.textContent, /待复核/);
    assert.doesNotMatch(both.parentElement.textContent, /配送组指定/);
    choose(page.shadow().querySelector('[data-platform-filter]'), 'BFMR');
    await click(page.shadow(), '复制该平台单号 · BFMR');
    assert.equal(copies.length, 1);
    assert.equal(storage.size, 2);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 完整扫描手选优先于仓库，搜索、重绘及查重保留选择，导出沿用原协议', async () => {
    const page = await reportFixture(), storage = localChoices(page), root = page.shadow();
    const before = structuredClone(page.values);
    const [a, b] = await parcelMenus(root, 2);
    const views = await badges(page, mod ? 'section' : 'table');
    pick(views[0], 'Buying Group');
    choose(a, 'MOD');
    assert.equal(b.value, '');
    assert.match(views[1].textContent, /Buying Group/);
    choose(root.querySelector('[data-platform-filter]'), 'MOD');
    await click(root, '复制该平台单号 · MOD');
    assert.deepEqual(page.copies, [number(1)]);
    await page.export();
    const file = page.downloads[0];
    assert.equal(file.format, 'mod-amazon-2');
    assert.equal(file.packs.length, mod ? 2 : 1);
    assert.doesNotMatch(JSON.stringify(file), /Buying Group|MOD|platform|receiver|fingerprint/);
    const filter = mod ? root.querySelector('input[placeholder*="物流"]') : root.querySelector('[data-role=filter]');
    filter.value = number(1);
    filter.oninput();
    const [restored] = await parcelMenus(root, 1);
    assert.equal(restored.value, 'MOD');
    assert.equal(root.querySelector('[data-platform-filter]').value, 'MOD');
    storage.set(stateKey, JSON.stringify({ [number(1)]: { status: 'submitted' } }));
    await click(root, '复制该平台单号 · MOD');
    assert.equal(page.copies.length, 1);
    choose(restored, '');
    assert.deepEqual(page.values, before);
    assert.doesNotMatch(JSON.stringify([...storage].filter(([key]) => key !== stateKey)), /TBA|EXAMPLE|M0099/);
  });

  test(prefix + ' 仓库地址簿可从整段地址勾选、去重、修改和删除，摘要不含会员，跨平台共址不误选', async () => {
    const body = atWarehouse(1, '777 NE Example Way STE C-5 M0099') + atWarehouse(2, '777 NE Example Way #C6');
    const page = checkSetup(body), storage = localChoices(page);
    page.response = (_, url) => {
      const n = Number(url.searchParams.get('orderId').slice(-1));
      return { body: delivery(n, details(n)) };
    };
    await page.check();
    const root = page.shadow(), [a, b] = await badges(page);
    if (mod) await click(root, '仓库地址簿');
    else {
      const section = root.querySelector('details');
      section.open = true;
      section.ontoggle();
    }
    const book = root.querySelector('textarea').parentElement.parentElement;
    const address = '777 NE Example Way,Suite C5 M-12345,Sample,Oregon 97002-1234, United States';
    const second = '777 NE Example Way\nUnit C6\nSample OR 97002';
    const fill = async (value, site) => {
      const input = book.querySelector('textarea');
      input.value = value;
      input.oninput();
      book.querySelector('select').value = site;
      await click(book, '识别地址');
    };
    const save = () => click(book, '保存所选');
    await fill('TITLE: Private\nDELIVERY OPTIONS: SHIP DIRECT\nSHIP TO ADDRESS:\n' + address + '\n' + second, 'BFMR');
    const options = [...book.querySelectorAll('input[type=checkbox]')];
    assert.equal(options.length, 2);
    assert.ok(options.every(option => !option.checked));
    options[0].checked = true;
    await save();
    assert.equal(storage.size, 1);
    assert.match(a.textContent, /收货商 · BFMR.*核对会员标识/);
    assert.doesNotMatch(b.textContent, /BFMR/);
    assert.doesNotMatch(JSON.stringify([...storage]), /EXAMPLE|777 NE|M0099|M-12345|97002|Private|TBA|https/i);
    await fill(address, 'BFMR');
    await save();
    assert.match(book.textContent, /已在地址簿中/);
    await fill(address, 'MOD');
    await save();
    assert.match(a.textContent, /多平台共址/);
    await click(book, '修改');
    await fill(second, 'Buying Group');
    await save();
    assert.match(a.textContent, /收货商 · MOD/);
    assert.match(b.textContent, /收货商 · Buying Group/);
    page.context.window.confirm = () => false;
    await click(book, '删除');
    assert.match(a.textContent, /收货商 · MOD/);
    page.context.window.confirm = () => true;
    await click(book, '删除');
    assert.doesNotMatch(a.textContent, /收货商 · MOD/);
    assert.match(b.textContent, /收货商 · Buying Group/);
    await fill('777 NE Example Way 97002', 'BFMR');
    assert.match(book.textContent, /完整美国仓库/);
    const key = [...storage.keys()][0];
    storage.set(key, 'broken');
    await click(book, '删除');
    assert.equal(storage.get(key), 'broken');
    assert.match(book.textContent, /未能保存|设置已变化/);
    assert.equal(page.log.length, 2);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 若订单与包裹实际收货地址冲突，手动标平台也不放行复制', async () => {
    const page = checkSetup(atWarehouse(1)), copies = [];
    localChoices(page);
    page.context.navigator.clipboard = { writeText: v => copies.push(v) };
    page.response = () => ({ body: delivery(1, details(1) + warehouse('777 NE Example Way Unit C5')) });
    await page.check();
    const root = page.shadow(), [menu] = await parcelMenus(root, 1);
    choose(menu, 'MOD');
    choose(root.querySelector('[data-platform-filter]'), 'MOD');
    await click(root, '复制该平台单号 · MOD');
    assert.match(page.result(), /地址或关联冲突/);
    assert.match(page.result(), /没有可复制/);
    assert.deepEqual(copies, []);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 预核一次即可标记同仓包裹，最新物流复用，会员码可变，查重、回执与导出独立', async () => {
    const page = checkSetup(latestCard(1, [[1], [1]]) + latestCard(2, [[1]]));
    const storage = localChoices(page);
    const before = structuredClone(page.values);
    const detail = page.response;
    page.response = (path, url) => {
      const n = Number((url.searchParams.get('orderID') || url.searchParams.get('orderId')).slice(-1));
      if (path.includes('order-details'))
        return { body: detail(path, url).body.replace('M0099', n === 1 ? 'M0099' : 'M-0098') };
      return { body: n === 2 ? details(2) : delivery(Number(url.searchParams.get('pkg')) + 1, details(1)) };
    };
    await page.preview();
    const preview = await badges(page);
    assert.equal(preview.length, 2);
    assert.ok(preview.every(b => b.textContent === '设置收货商'));
    assert.equal(page.log.length, 2);
    assert.equal(storage.size, 0);
    preview[0].querySelector('button').onclick({ isTrusted: false });
    assert.equal(preview[0].querySelectorAll('button').length, 1);
    page.context.window.confirm = () => false;
    pick(preview[0], 'Buying Group');
    assert.equal(storage.size, 0);
    let confirmation;
    page.context.window.confirm = s => { confirmation = s; return true; };
    pick(preview[0], 'Buying Group');
    assert.match(confirmation, /777 NE EXAMPLE WAY SAMPLE OR 97002/);
    assert.doesNotMatch(confirmation, /M0099|Private|0000001/);
    assert.equal(storage.size, 1);
    assert.doesNotMatch(JSON.stringify([...storage]), /Private|777 NE|EXAMPLE|M0099|SAMPLE OR|https|TBA/);
    assert.ok(preview.every(v => v.textContent.includes('收货商 · Buying Group')));
    assert.doesNotMatch(JSON.stringify(page.downloads[0]), /Buying Group|receiver/);
    storage.set(stateKey, JSON.stringify({ [number(1)]: { status: 'submitted' } }));
    await page.check();
    const views = await badges(page);
    assert.equal(views.length, 3);
    assert.ok(views.every(b => b.textContent.includes('Buying Group') && b.textContent.includes('核对会员标识')));
    assert.match(page.result(), /本地同号，已拦截.*收货商 · Buying Group/);
    assert.match(page.result(), /未显示物流号.*收货商 · Buying Group/);
    assert.match(page.result(), /平台收货 · 待确认/);
    assert.doesNotMatch(page.result(), /M0099|M-0098|EXAMPLE|Private|97002|已报单|已收货/);
    assert.equal(page.log.length, 5);
    await page.check();
    const cached = await badges(page);
    assert.match(page.result(), /复用本页结果/);
    pick(cached[0], 'BFMR');
    assert.ok(cached.every(b => b.textContent.includes('BFMR')));
    pick(cached[0], '多平台共址');
    assert.ok(cached.every(b => b.textContent.includes('多平台共址') && !b.textContent.includes('BFMR')));
    pick(cached[0], '取消关联');
    assert.equal(storage.size, 1);
    assert.ok(cached.every(b => b.textContent === '设置收货商'));
    assert.equal(page.log.length, 5);
    assert.deepEqual(page.values, before);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 同单元可复用选择，缺单元或不同单元不推断，另一脚本可读且可在本页清除', async () => {
    const page = checkSetup(atWarehouse(1, '777 NE Example Way STE C-5 M0099') +
      atWarehouse(2, '777 NE Example Way') + atWarehouse(3, '777 NE Example Way #C6'));
    const storage = localChoices(page);
    page.response = (_, url) => {
      const n = Number(url.searchParams.get('orderId').slice(-1));
      return { body: delivery(n, details(n)) };
    };
    await page.check();
    const [first, missing, different] = await badges(page);
    pick(first, 'Buying Group');
    assert.match(missing.textContent, /核对单元/);
    assert.equal(missing.querySelector('button'), null);
    assert.doesNotMatch(different.textContent, /Buying Group/);
    pick(different, 'MOD');
    assert.match(first.textContent, /Buying Group/);
    assert.match(different.textContent, /收货商 · MOD/);
    const other = fixture(!mod, delivery(1, details(1) + warehouse('777 NE Example Way Unit C5 M1234')),
      'https://www.amazon.com/progress-tracker/package?orderId=' + order(1) + '&itemId=ITEM');
    localChoices(other, storage);
    const check = [...other.shadow().querySelectorAll('button')].find(b => b.textContent === '核对本页物流');
    await check.onclick({ isTrusted: true });
    const [matched] = await badges(other);
    assert.match(matched.textContent, /收货商 · Buying Group/);
    assert.match(matched.textContent, /核对会员标识/);
    assert.deepEqual(other.log, []);
    other.context.window.confirm = () => true;
    pick(matched, '取消关联');
    page.listeners.get('storage')({ key: [...storage.keys()][0] });
    assert.equal(first.textContent, '设置收货商');
    assert.match(different.textContent, /收货商 · MOD/);
    assert.equal(page.log.length, 3);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 合包地址冲突或资料不全不推荐，物流页错单不借用卡片，读取次数不变', async () => {
    const page = checkSetup(atWarehouse(1) + atWarehouse(2, '777 NE Example Way STE A1') +
      latestCard(3, [[1]]) + atWarehouse(4));
    page.response = (_, url) => {
      const n = Number(url.searchParams.get('orderId').slice(-1));
      return { body: n <= 2 ? delivery(1, details(1) + details(2)) :
        n === 3 ? delivery(3, details(1) + details(3) + warehouse()) : delivery(4, details(2) + warehouse()) };
    };
    await page.check();
    const views = await badges(page);
    assert.equal(views.length, 3);
    assert.ok(views.every(v => !v.querySelector('button')));
    assert.match(views[0].textContent, /冲突/);
    assert.match(views[1].textContent, /缺地址/);
    assert.match(page.result(), /关联待复核/);
    assert.equal(page.log.length, 4);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 完整扫描使用已有订单详情指示收货商，筛选、重绘、断网和旧规则不改包裹数据', async () => {
    const page = checkSetup(latestCard(1, [[1]]));
    const storage = localChoices(page);
    const lookup = page.response;
    page.response = (path, url) => path.includes('order-details')
      ? { body: price + lookup(path, url).body } : { body: delivery(1, details(1)) };
    await page.read();
    const current = () => badges(page, mod ? 'section' : 'table');
    const before = structuredClone(page.values), writes = page.writes.length;
    const view = (await current())[0];
    assert.equal(view.textContent, '设置收货商');
    assert.deepEqual(page.log, ['/progress-tracker/package', '/gp/your-account/order-details']);
    page.response = () => { throw Error('offline'); };
    pick(view, 'BFMR');
    assert.match(view.textContent, /收货商 · BFMR/);
    const key = [...storage.keys()][0], previous = storage.get(key);
    storage.set(key, '{"invalid":"BFMR"}');
    page.listeners.get('storage')({ key });
    assert.match(view.textContent, /规则不可用/);
    assert.equal(view.querySelector('button'), null);
    storage.set(key, previous);
    page.listeners.get('storage')({ key });
    assert.match(view.textContent, /BFMR/);
    const filter = mod ? page.shadow().querySelector('input[placeholder*="物流"]') : page.document.querySelector('[data-role=filter]');
    filter.value = number(1);
    filter.oninput();
    assert.match((await current())[0].textContent, /收货商 · BFMR/);
    assert.equal(page.log.length, 2);
    assert.equal(page.writes.length, writes);
    assert.deepEqual(page.values, before);
  });

  test(prefix + ' 规则存储被禁用、被其他页改写或写入失败时不误报保存成功', async () => {
    const page = checkSetup(atWarehouse(1));
    const storage = localChoices(page);
    page.response = () => ({ body: delivery(1, details(1)) });
    await page.check();
    const [view] = await badges(page);
    pick(view, 'BFMR');
    const key = [...storage.keys()][0];
    storage.set(key, storage.get(key).replace('BFMR', 'MOD'));
    pick(view, 'Buying Group');
    assert.match(page.notes.at(-1), /设置已变化/);
    assert.match(view.textContent, /收货商 · MOD/);
    page.context.localStorage.setItem = () => { throw Error('quota'); };
    pick(view, 'BFMR');
    assert.match(page.notes.at(-1), /未能保存/);
    assert.match(view.textContent, /收货商 · MOD/);
    page.context.localStorage.getItem = () => { throw Error('blocked'); };
    page.listeners.get('storage')({ key });
    assert.match(view.textContent, /规则不可用/);
    assert.equal(page.log.length, 1);
    assert.deepEqual(page.writes, []);
  });

  if (mod) test('包裹助手在 MOD 已打开的 Deal 勾选仓库，Amazon 自动提示并可选取到同源地址簿', async () => {
    const content = '<main><div>DELIVERY OPTIONS: DROP OFF</div><section>' +
      '<strong>SHIP TO ADDRESS:</strong>' +
      '<div>content_copy 777 NE Example Way, Ste. C-5 M12345, Sample, OR 97002-1000, United States</div>' +
      '<div>777 NE Example Way #C6 Sample OR 97002</div>' +
      '<div hidden>778 NE Private Way Sample OR 97002</div>' +
      '<form><div>779 NE Personal Way Sample OR 97002</div></form></section>' +
      '<section><div>780 NE Billing Way Sample OR 97002</div></section></main>';
    const deal = fixture(true, content, 'https://www.maxoutdeals.com/p/it@deals/_arg/sample/_version/1');
    const before = structuredClone(deal.values['mod-offline-v1']);
    deal.context.getComputedStyle = () => ({ visibility: 'visible' });
    deal.context.window.confirm = () => true;
    const root = deal.shadow();
    await click(root, '从 Deal / Locations 选仓库');
    const choices = [...root.querySelectorAll('label input[type=checkbox]')].filter(n => n.closest('label').textContent.includes('WAY'));
    assert.equal(choices.length, 2);
    assert.deepEqual(deal.writes, []);
    assert.doesNotMatch(root.textContent, /Private|Billing|Personal|M12345/i);
    choices[0].checked = true;
    await click(root, '保存所选');
    assert.deepEqual(structuredClone(deal.writes), [['amazontrack-mod-warehouse-v1', [{ site: 'MOD', address: '777 NE EXAMPLE WAY UNIT C5 SAMPLE OR 97002' }]]]);
    assert.deepEqual(deal.values['mod-offline-v1'], before);
    const amazonPage = checkSetup(atWarehouse(1, '777 NE Example Way Unit C5 M98765') + atWarehouse(2, '777 NE Example Way Ste C6'));
    const storage = localChoices(amazonPage);
    Object.assign(amazonPage.values, structuredClone(deal.values));
    amazonPage.response = (_, url) => {
      const n = Number(url.searchParams.get('orderId').slice(-1));
      return { body: delivery(n, details(n)) };
    };
    await amazonPage.check();
    const [a, b] = await badges(amazonPage);
    assert.match(a.textContent, /收货商 · MOD.*核对会员标识/);
    assert.doesNotMatch(b.textContent, /MOD/);
    assert.equal(storage.size, 0);
    await click(amazonPage.shadow(), '仓库地址簿');
    await click(amazonPage.shadow(), '选取 MOD 仓库');
    const pick = amazonPage.shadow().querySelector('label input[type=checkbox]');
    assert.equal(pick.checked, false);
    pick.checked = true;
    await click(amazonPage.shadow(), '保存所选');
    assert.equal(storage.size, 1);
    assert.doesNotMatch(JSON.stringify([...storage]), /777 NE|M98765|EXAMPLE|97002/);
    assert.deepEqual(amazonPage.writes, []);
    const other = fixture(false, delivery(1, details(1) + warehouse('777 NE Example Way STE C5 M0912')),
      'https://www.amazon.com/progress-tracker/package?orderId=' + order(1) + '&pkg=0');
    localChoices(other, storage);
    await click(other.shadow(), '核对本页物流');
    assert.match((await badges(other))[0].textContent, /收货商 · MOD/);
    await click(root, '删除');
    assert.deepEqual(deal.values['amazontrack-mod-warehouse-v1'], []);
    assert.deepEqual(deal.values['mod-offline-v1'], before);
    assert.deepEqual(deal.log, []);
  });

  if (mod) test('MOD 列表的选项默认不勾选，原标签内容已变化时要重新读取，确认后只保存所勾单元', async () => {
    const card = unit => '<div class="pf-deal-card"><md-card class="pf-deal-surface"><md-card-content>' +
      '<div><b>SHIP TO ADDRESS:</b><div><button aria-label="clipboard">content_copy</button>' +
      '<a class="pf-link pf-nocolor">123 Test Rd, Unit ' + unit + ', Sample DE 19701</a></div></div>' +
      '</md-card-content></md-card></div>';
    const deal = fixture(true, '<md-tab-content class="md-active">' + card('C50') + card('c50') + card('C51') +
      '</md-tab-content>', 'https://www.maxoutdeals.com/p/it@deals/_fast/130/_version/sample');
    deal.context.getComputedStyle = () => ({ visibility: 'visible' });
    deal.context.window.confirm = () => true;
    const root = deal.shadow();
    const choices = () => [...root.querySelectorAll('label input[type=checkbox]')]
      .filter(n => n.closest('label').textContent.includes('TEST RD'));
    assert.deepEqual(deal.writes, []);
    await click(root, '从 Deal / Locations 选仓库');
    assert.equal(choices().length, 2);
    assert.ok(choices().every(check => !check.checked));
    assert.deepEqual(deal.writes, []);
    choices()[0].checked = true;
    deal.document.querySelector('md-tab-content').innerHTML = card('C51');
    await click(root, '保存所选');
    assert.deepEqual(deal.writes, []);
    await click(root, '重新读取本页');
    assert.equal(choices().length, 1);
    assert.equal(choices()[0].checked, false);
    choices()[0].checked = true;
    await click(root, '保存所选');
    assert.deepEqual(structuredClone(deal.writes), [['amazontrack-mod-warehouse-v1',
      [{ site: 'MOD', address: '123 TEST RD UNIT C51 SAMPLE DE 19701' }]]]);
    assert.deepEqual(deal.log, []);
  });

  if (mod) test('没有收货地址、非 Deal 页面、验证、页面变化时不把其他地址写成 MOD 仓库', async () => {
    const content = '<main>DELIVERY OPTIONS: SHIP DIRECT<div>SHIP TO ADDRESS:</div>' +
      '<div>777 NE Example Way Unit C5 Sample OR 97002</div></main>';
    for (const kind of ['missing', 'account', 'restricted', 'changed']) {
      const deal = fixture(true, kind === 'missing' ? content.replace('SHIP TO ADDRESS:', 'BILLING ADDRESS:') : content,
      'https://www.maxoutdeals.com/p/' + (kind === 'account' ? 'account' : 'it@deals/_arg/sample'));
      deal.context.getComputedStyle = () => ({ visibility: 'visible' });
      deal.context.window.confirm = () => true;
      if (kind === 'restricted') deal.document.title = 'Security Check';
      const root = deal.shadow();
      await click(root, '从 Deal / Locations 选仓库');
      const option = [...root.querySelectorAll('label input')].find(n => n.closest('label').textContent.includes('WAY'));
      if (kind === 'changed') {
        assert.ok(option);
        option.checked = true;
        deal.context.location.pathname = '/p/it@deals/_arg/next';
        await click(root, '保存所选');
      } else assert.equal(option, undefined, kind);
      assert.deepEqual(deal.log, []);
      assert.deepEqual(deal.writes, []);
    }
  });

  if (mod) test('包裹助手按已同步 MOD 仓库提示，跨来源同号和手动选项冲突不覆盖对账资格', async () => {
    const page = checkSetup(atWarehouse(1));
    const db = page.values['mod-offline-v1'];
    db.locations = [{ id: '1', key: '777 NE EXAMPLE WAY SAMPLE OR 97002' }];
    const storage = localChoices(page);
    page.response = () => ({ body: delivery(1, details(1)) });
    await page.check();
    const [view] = await badges(page);
    assert.match(view.textContent, /收货商 · MOD/);
    assert.equal(storage.size, 0);
    pick(view, 'Buying Group');
    assert.match(view.textContent, /多平台共址/);
    assert.doesNotMatch(view.textContent, /收货商 · Buying Group/);
    pick(view, '取消关联');
    assert.match(view.textContent, /收货商 · MOD/);
    const pack = { source: 'A', orders: [order(1)], tracking: number(1),
      destination: db.locations[0].key, review: false, items: [] };
    db.packs = [pack, { ...pack, source: 'B' }];
    const before = structuredClone(db);
    await page.check();
    assert.match(page.result(), /地址或关联冲突/);
    assert.equal(page.log.length, 1);
    assert.deepEqual(page.writes, []);
    assert.deepEqual(db, before);
  });

  test(prefix + ' 只读结果可选取，关闭、离页、本地标记或账号变化时清除，无额外请求', async () => {
    const page = checkSetup(latestCard(1, [[1]]));
    page.response = () => ({ body: delivery(1, details(1)) });
    await page.check();
    assert.ok(page.result().includes(number(1)));
    assert.deepEqual(page.notes, []);
    if (!mod) {
      const target = page.document.getElementById('amazon-tracking-assistant-latest-view');
      assert.ok(target);
      assert.equal(target.shadowRoot, null);
      assert.equal(target.textContent.includes(number(1)), false);
      assert.deepEqual([...page.shadow().querySelectorAll('button')].map(b => b.textContent.split(' · ')[0]),
        ['还原', '靠边', '最小化', '关闭']);
    }
    const close = [...page.shadow().querySelectorAll('button')].find(b => b.textContent === '关闭');
    close.onclick();
    assert.ok(!page.result().includes(number(1)));
    await page.check();
    assert.ok(page.result().includes(number(1)));
    page.listeners.get('storage')({ key: stateKey });
    assert.ok(!page.result().includes(number(1)));
    await page.check();
    assert.ok(page.result().includes(number(1)));
    page.document.querySelector('#nav-link-accountList-nav-line-1').textContent = 'Hello, Other';
    page.listeners.get('focus')();
    assert.ok(!page.result().includes(number(1)));
    assert.equal(page.log.length, 1);
    await page.check();
    assert.equal(page.log.length, 2);
    page.document.querySelector('.yohtmlc-shipment-status-primaryText').textContent = 'Delivered';
    page.listeners.get('focus')();
    assert.ok(!page.result().includes(number(1)));
    await page.check();
    assert.match(page.result(), /Amazon 显示送达/);
    page.listeners.get('pagehide')();
    assert.ok(!page.result().includes(number(1)));
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 只读核对四单七组，合包不算重复报单，重看时复查本地标记，不读其他订单或明细', async () => {
    const body = latestCard(1, [[4, 3]]) + latestCard(2, [[4], [4], [4]]) +
      latestCard(3, [[2], [4, 4, 4]]) + latestCard(4, [[4]]) + latestCard(5, [[8]], 'December 25, 2026');
    const page = checkSetup(body.replace('pkg=2', 'shipmentId=SHIP000001&amp;packageIndex=1').replaceAll('pkg=', 'itemId='));
    const questions = [], ids = [];
    page.context.window.confirm = msg => { questions.push(msg); return true; };
    page.response = (p, url) => {
      ids.push(url.searchParams.get('orderId'));
      const n = ids.length;
      return { body: n < 3 ? delivery(1, details(1) + details(2)) :
        n === 3 ? '<p>' + number(8) + '</p>' : n === 4 ? delivery(4, details(5)) :
        n === 5 ? delivery(5) + delivery(6) : delivery(n, details(n === 6 ? 3 : 4)) };
    };
    assert.deepEqual(page.log, []);
    await page.check();
    assert.match(questions[0], /December 26, 2026.*4 笔.*7 个/);
    assert.deepEqual(ids, [1, 2, 2, 2, 3, 3, 4].map(order));
    assert.deepEqual(page.log, Array(7).fill('/progress-tracker/package'));
    assert.equal(page.result().split(number(1)).length, 2);
    assert.match(page.result(), /同号合并/);
    assert.match(page.result(), /未显示物流号/);
    assert.match(page.result(), /关联待复核/);
    assert.match(page.result(), /多条物流字段/);
    assert.match(page.result(), /待核对平台历史/);
    assert.doesNotMatch(page.result(), /SEE|SHIP000001|Private|itemId=|https|本地同号/);
    for (const n of [4, 5, 8]) assert.ok(!page.result().includes(number(n)));
    page.context.localStorage.getItem = key => key === stateKey ?
      JSON.stringify({ 'TBA 0000 0000 0001SEE': { status: '已報單（本機）' } }) : null;
    if (mod) page.values['mod-offline-v1'].lines = [{ raw: 'TBA 0000 0000 0006', void: false }];
    await page.check();
    assert.equal(page.log.length, 7);
    assert.match(page.result(), /本地同号.*拦截/);
    assert.equal(page.result().split('本地同号').length - 1, mod ? 2 : 1);
    assert.deepEqual(page.downloads, []);
    assert.deepEqual(page.writes, []);
  });

  const postNumber = '9400000000000000000001';
  const tracker = (n, status, step, id = '', event = '') =>
    '<h1 class="pt-promise-main-slot">Arriving Wednesday</h1>' +
    '<div class="pt-status-header"><div class="pt-status-statuses"><h1 class="pt-status-main-status">' +
    status + '</h1><div class="pt-status-secondary-status">' + event + '</div></div>' +
    '<div class="pt-status-milestones" aria-label="Delivery status: ' + status + '; Step ' + step +
    ' of 4."><img aria-label="Out for delivery: Incomplete"><img aria-label="Delivered: Incomplete"></div></div>' +
    (id ? '<div class="pt-delivery-card-wrapper"><div><h3>Shipped with USPS</h3>' +
      '<div class="pt-delivery-card-trackingId">Tracking ID: ' + id + '</div></div></div>' : '') + details(n);
  const shippedTracker = n => tracker(n, 'Shipped', 2, postNumber, 'Package left the shipper facility');

  test(prefix + ' 普通订单卡与预核识别相同配送链接，非配送区和错单不发请求', async () => {
    const valid = latestCard(1, [[4], [4]], 'December 26, 2026', link(9));
    const wrong = latestCard(2, [[4]]).replace('orderId=' + order(2), 'orderId=' + order(3));
    const wrongHeader = latestCard(3, [[4]]).replace(details(3), details(2));
    const page = setupPrecheck(valid + wrong + wrongHeader);
    const address = page.response;
    page.response = (path, url) => {
      if (path.includes('order-details')) {
        assert.equal(url.searchParams.get('orderID'), order(1));
        return { body: price.replace('<div>', '<div><span class="od-item-view-qty">8</span>') + address(path, url).body };
      }
      assert.equal(url.searchParams.get('orderId'), order(1));
      const item = '<ol><li>' + product + '<span>4</span></li></ol>';
      return { body: url.searchParams.get('pkg') === '0' ? '<section>' + shippedTracker(1) + item + '</section>' :
        tracker(1, 'Ordered', 1) };
    };
    await page.read();
    assert.deepEqual(page.log, ['/progress-tracker/package', '/gp/your-account/order-details', '/progress-tracker/package']);
    assert.deepEqual([...page.rows()], [postNumber]);
    const exportButton = [...page.shadow().querySelectorAll('button')].find(b =>
      b.textContent === (mod ? '导出此来源' : '按地址分流 · JSON'));
    await exportButton.onclick({ isTrusted: true });
    const file = page.downloads.at(-1);
    assert.equal(file.packs.length, 1);
    assert.deepEqual(file.packs[0].orders, [order(1)]);
    assert.equal(file.packs[0].items[0].quantity, 4);
    assert.equal(file.packs[0].review, false);
    assert.equal(page.log.length, 3);
  });

  test(prefix + ' 专用物流页缺少详情链接时保留唯一订单卡线索，保持待复核且不额外请求', async () => {
    const page = setupPrecheck(latestCard(1, [[4]]));
    page.response = () => ({ body: delivery(1) });
    await page.read();
    assert.deepEqual(page.log, ['/progress-tracker/package']);
    assert.deepEqual([...page.rows()], [number(1)]);
    const exportButton = [...page.shadow().querySelectorAll('button')].find(b =>
      b.textContent === (mod ? '导出此来源' : '按地址分流 · JSON'));
    await exportButton.onclick({ isTrusted: true });
    const [pack] = page.downloads.at(-1).packs;
    assert.deepEqual(pack.orders, [order(1)]);
    assert.equal(pack.review, true);
    assert.equal(pack.amount, null);
    assert.equal(pack.destination, '');
    if (!mod) {
      const copies = [];
      page.context.navigator.clipboard = { writeText: value => copies.push(value) };
      await [...page.shadow().querySelectorAll('button')].find(b => b.textContent === '复制单号').onclick();
      assert.deepEqual(copies, []);
    }
    assert.deepEqual(page.log, ['/progress-tracker/package']);
  });

  test(prefix + ' 常规采集跳过订单参数冲突的旧卡，直开异常链接也不读订单详情', async () => {
    const card = latestCard(1, [[4]]).replace('class="order-card"', 'class="order-card" data-order-id="' + order(1) + '"');
    for (const href of ['orderId=' + order(2), 'orderId=' + order(1) + '&amp;orderID=' + order(2),
      'orderId=invalid', 'orderId=' + order(1) + '&amp;pkg=9']) {
      const page = setupPrecheck(card.replace('orderId=' + order(1), href));
      page.response = () => ({ body: delivery(1, details(2)) });
      await page.read();
      assert.deepEqual(page.log, []);
      assert.deepEqual([...page.rows()], []);
    }
    const current = fixture(mod, delivery(1, details(2)),
      'https://www.amazon.com/progress-tracker/package?orderId=' + order(1) + '&orderID=' + order(2));
    await current.read();
    assert.deepEqual(current.log, []);
    if (mod) assert.deepEqual([...current.rows()], []);
    else {
      assert.match(current.panel(), /待复核/);
      assert.doesNotMatch(current.panel(), new RegExp(order(2)));
    }
  });

  test(prefix + ' 常规采集不能将错订单的物流页当作已确认候选，不能额外拉取错单详情', async () => {
    const body = latestCard(1, [[4]]).replace('class="order-card"', 'class="order-card" data-order-id="' + order(1) + '"');
    const page = setupPrecheck(body);
    const address = page.response;
    page.response = (path, url) => ({ body: path.includes('order-details') ?
      price + address(path, url).body : delivery(1, details(2)) });
    await page.read();
    assert.deepEqual(page.log, ['/progress-tracker/package']);
    if (mod) assert.deepEqual([...page.rows()], []);
    else {
      const row = page.document.querySelector('tbody tr');
      assert.ok(row);
      assert.doesNotMatch(row.textContent, new RegExp(order(2)));
      assert.match(row.textContent, /待复核/);
      const copies = [];
      page.context.navigator.clipboard = { writeText: value => copies.push(value) };
      await [...page.shadow().querySelectorAll('button')].find(b => b.textContent === '复制单号').onclick();
      assert.deepEqual(copies, []);
      const download = [...page.shadow().querySelectorAll('button')].find(b => b.textContent === '按地址分流 · JSON');
      await download.onclick({ isTrusted: true });
      assert.equal(page.downloads.at(-1).packs[0].review, true);
      assert.equal(page.downloads.at(-1).packs[0].destination, '');
    }
  });

  test(prefix + ' 物流详情的已发货、离开发货方和当前步骤应覆盖仅有预计日期的卡片', async () => {
    const page = checkSetup(latestCard(1, [[4]]));
    page.response = () => ({ body: shippedTracker(1) });
    await page.check();
    assert.match(page.result(), /预计送达 周三.*物流 · 已出号 · USPS · 已发货 · 已离开发货方设施 · 第 2\/4 步/);
    assert.match(page.result(), /平台收货 · 待确认/);
    assert.doesNotMatch(page.result(), /派送中|显示送达|已收货|已入库|已揽收|运输进度待核/);
    assert.ok(page.result().includes(postNumber));
    assert.deepEqual(page.log, ['/progress-tracker/package']);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 物流详情未出号也能核实 Ordered，不能把未完成节点当作送达', async () => {
    const page = checkSetup(latestCard(1, [[4, 3]]).replace('pkg=0', 'itemId=ITEM0001'));
    page.response = () => ({ body: tracker(1, 'Ordered', 1) });
    await page.check();
    assert.match(page.result(), /7 件 · 订单 · 已下单 · 预计送达 周三.*物流 · 未显示物流号 · 第 1\/4 步/);
    assert.doesNotMatch(page.result(), /已发货|派送中|显示送达|已签收|USPS/);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 物流详情只属于实际配送组，重排复用不串进度、不增加读取', async () => {
    const page = checkSetup(latestCard(1, [[4], [2]]).replace('pkg=0', 'shipmentId=SHIP001&amp;packageIndex=1')
      .replace('pkg=1', 'itemId=ITEM0001'));
    page.response = (path, url) => ({ body: url.searchParams.has('itemId') ? tracker(1, 'Ordered', 1) : shippedTracker(1) });
    await page.check();
    assert.match(page.result(), /…0000001 \/ 1 · 4 件 .*USPS.*第 2\/4 步/);
    assert.match(page.result(), /…0000001 \/ 2 · 2 件 .*未显示物流号 · 第 1\/4 步/);
    const card = page.document.querySelector('.order-card');
    card.append(card.querySelector('.delivery-box'));
    page.listeners.get('focus')();
    await page.check();
    assert.match(page.result(), /…0000001 \/ 2 · 4 件 .*USPS.*第 2\/4 步/);
    assert.match(page.result(), /…0000001 \/ 1 · 2 件 .*未显示物流号 · 第 1\/4 步/);
    assert.equal(page.log.length, 2);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 物流详情不能采信同单换包裹或换商品的响应', async () => {
    for (const param of ['packageIndex', 'shipmentId', 'itemId']) {
      const page = checkSetup(latestCard(1, [[1], [1]]).replace('pkg=0', param + '=1'));
      page.response = (p, url) => {
        url.searchParams.set(param, '2');
        return { body: shippedTracker(1), url: url.href };
      };
      await page.check();
      assert.match(page.result(), /已停止/);
      assert.doesNotMatch(page.result(), /USPS|已发货|94000/);
      assert.equal(page.log.length, 1);
      assert.deepEqual(page.writes, []);
    }
  });

  test(prefix + ' 物流详情拒绝歧义、冲突和无关文案，不把 Amazon 送达当平台收货', async () => {
    const shipped = shippedTracker(1);
    for (const [body, expected] of [
      [shipped.replace('Step 2 of 4', 'Step 4 of 4'), /进度冲突/],
      [shipped.replace('status: Shipped', 'status: Delivered'), /进度冲突/],
      [shipped + '<div class="pt-status-statuses"><h1 class="pt-status-main-status">Delivered</h1></div>', /进度冲突/],
      [shipped.replace('Shipped with USPS', 'Shipped with Private').replace('Package left the shipper facility', 'Private 43210, Delivered'), /已发货 · 第 2\/4 步/],
      [tracker(1, 'Out for delivery', 3, postNumber), /派送中 · 第 3\/4 步/],
      [tracker(1, 'Delivered', 4, postNumber), /Amazon 显示送达 · 第 4\/4 步/],
      [tracker(2, 'Delivered', 4, postNumber), /关联待复核/],
      [tracker(2, 'Ordered', 1), /未显示物流号/],
      [shipped.replace('Shipped</h1>', 'Delivered to Private</h1>'), /运输进度待核|进度冲突/],
    ]) {
      const page = checkSetup(latestCard(1, [[1]]));
      page.response = () => ({ body });
      await page.check();
      const out = page.result();
      assert.match(out, expected);
      assert.match(out, /平台收货 · 待确认/);
      assert.doesNotMatch(out, /Private|43210|已收货|已入库|已签收/);
      if (/进度冲突|待复核|未显示物流号|运输进度待核/.test(out))
        assert.doesNotMatch(out, /Amazon 显示送达|第 \d\/|已离开发货方设施/);
      assert.deepEqual(page.writes, []);
    }
    const page = checkSetup(latestCard(1, [[1]]).replace('Arriving Wednesday', 'Delivered Friday'));
    page.response = () => ({ body: shipped });
    await page.check();
    assert.match(page.result(), /进度冲突/);
    assert.doesNotMatch(page.result(), /Amazon 显示送达|已离开发货方设施/);
  });

  test(prefix + ' 物流详情当前页只核对本包，零额外请求，链接或进度变化时清除', async () => {
    const check = page => {
      const read = [...(mod ? page.shadow() : page.document).querySelectorAll('button')].find(b => b.textContent === '核对本页物流');
      assert.ok(read);
      return read.onclick({ isTrusted: true });
    };
    for (const [body, expected] of [[shippedTracker(1), /USPS · 已发货 · 已离开发货方设施 · 第 2\/4 步/],
      [tracker(1, 'Ordered', 1), /已下单.*预计送达 周三.*未显示物流号 · 第 1\/4 步/],
      [shippedTracker(2), /关联待复核/]]) {
      const page = fixture(mod, body, 'https://www.amazon.com/progress-tracker/package?orderId=' + order(1) + '&itemId=ITEM001');
      // Unlike URL, window.location has no searchParams property.
      const url = page.context.location;
      page.context.location = { get href() { return url.href; }, origin: url.origin, pathname: url.pathname,
        hostname: url.hostname, set search(v) { url.search = v; } };
      const result = () => mod ? page.panel() : page.shadow().querySelector('[role=status]')?.textContent || '';
      await check(page);
      assert.match(result(), expected);
      assert.match(result(), /平台收货 · 待确认/);
      if (body === shippedTracker(2)) assert.doesNotMatch(result(), /USPS|94000|已发货/);
      page.document.querySelector('.pt-status-main-status').textContent = 'Delivered';
      page.listeners.get('focus')();
      assert.equal(result(), '');
      await check(page);
      page.context.location.search = '?orderId=' + order(1) + '&itemId=ITEM002';
      page.listeners.get('popstate')();
      assert.equal(result(), '');
      assert.deepEqual(page.log, []);
      assert.deepEqual(page.writes, []);
    }
  });

  if (!mod) {
    test('Amazon 物流详情常规提取保留已验证的运输节点，合包冲突不沿用先读进度', async () => {
      const card = n => latestCard(n, [[1]]).replace('class="order-card"', 'class="order-card" data-order-id="' + order(n) + '"');
      for (const combined of [false, true]) {
        const page = fixture(false, card(1) + (combined ? card(2) : ''));
        page.response = (p, url) => {
          if (p.includes('order-details')) return { body: price };
          const isFirst = url.searchParams.get('orderId') === order(1);
          return { body: (isFirst ? shippedTracker(1) : tracker(2, 'Delivered', 4, postNumber)) +
            (combined ? details(isFirst ? 2 : 1) : '') };
        };
        await page.read();
        const row = page.document.querySelector('tbody tr').textContent;
        if (combined) {
          assert.match(row, /进度冲突/);
          assert.doesNotMatch(row, /Amazon 显示送达|已离开发货方设施/);
        } else assert.match(row, /预计送达 周三.*USPS · 已发货 · 已离开发货方设施 · 第 2\/4 步/);
      }
    });
  }

  test(prefix + ' 物流详情订单页原地更换配送链接，清除旧的单号和进度', async () => {
    const page = checkSetup(latestCard(1, [[1]]).replace('pkg=0', 'itemId=ITEM1'));
    page.response = () => ({ body: shippedTracker(1) });
    await page.check();
    assert.ok(page.result().includes(postNumber));
    page.document.querySelector('.delivery-box a').href =
      '/progress-tracker/package?orderId=' + order(1) + '&itemId=ITEM2';
    page.listeners.get('focus')();
    assert.doesNotMatch(page.result(), /94000|USPS/);
    page.response = () => ({ body: tracker(1, 'Ordered', 1) });
    await page.check();
    assert.match(page.result(), /第 1\/4 步/);
    assert.equal(page.log.length, 2);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 物流详情同号矛盾的节点保留单号和查重，不能同时显示送达和发货', async () => {
    const page = checkSetup(latestCard(1, [[1]]) + latestCard(2, [[2]]));
    page.response = (p, url) => ({ body: url.searchParams.get('orderId') === order(1)
      ? shippedTracker(1) + details(2) : tracker(2, 'Delivered', 4, postNumber) + details(1) });
    await page.check();
    assert.equal(page.result().split(postNumber).length, 2);
    assert.match(page.result(), /查重.*同号合并/);
    assert.equal(page.result().split('进度冲突').length - 1, 2);
    assert.doesNotMatch(page.result(), /Amazon 显示送达|已离开|已入库/);
    assert.match(page.result(), /平台收货 · 待确认/);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 配送标识缺失时隔离该组，其他组正常查号，不借用同单已发货件数', async () => {
    const body = latestCard(1, [[4], [4], [4]]).replace('pkg=0', 'shipmentId=S1&amp;packageIndex=0')
      .replace('pkg=1', 'ref_=navigation').replace('pkg=2', 'itemId=I3');
    const response = (p, url) => ({ body: url.searchParams.has('itemId') ? tracker(1, 'Ordered', 1) : shippedTracker(1) });
    const page = checkSetup(body);
    page.response = response;
    await page.check();
    assert.match(page.result(), /已出号 1 组 · 4 件.*待核单号 2 组 · 8 件/);
    assert.match(page.result(), /…0000001 \/ 2 · 4 件 .*关联待复核/);
    assert.match(page.result(), /…0000001 \/ 3 · 4 件 .*第 1\/4 步/);
    assert.equal(page.result().split(postNumber).length, 2);
    await page.check();
    assert.equal(page.log.length, 2);
    assert.deepEqual(page.writes, []);
    const regular = setupPrecheck(body);
    regular.response = response;
    await regular.read();
    assert.equal(regular.log.filter(p => p === '/progress-tracker/package').length, 2);
  });

  test(prefix + ' 同组重复导航入口只读一次，其他组保留，异组入口不能混用', async () => {
    const body = latestCard(1, [[4], [2]]).replace('pkg=0', 'shipmentId=S1&amp;packageIndex=0&amp;ref_=a')
      .replace('Track package</a>', 'Track package</a><a href="/progress-tracker/package?orderId=' + order(1) +
        '&amp;packageIndex=0&amp;shipmentId=S1&amp;ref_=b">Track package</a>');
    const response = (p, url) => ({ body: url.searchParams.has('pkg') ? tracker(1, 'Ordered', 1) : shippedTracker(1) });
    const regular = setupPrecheck(body);
    regular.response = response;
    await regular.read();
    assert.equal(regular.log.filter(p => p === '/progress-tracker/package').length, 2);
    const page = checkSetup(body);
    page.response = response;
    await page.check();
    assert.match(page.result(), /已出号 1 组 · 4 件.*待核单号 1 组 · 2 件/);
    assert.equal(page.log.length, 2);
    for (const changed of [body.replace('shipmentId=S1&amp;ref_=b', 'shipmentId=S2'),
      body.replace('packageIndex=0&amp;shipmentId=S1', 'packageIndex=0&amp;shipmentId=S1&amp;orderId=' + order(2))]) {
      const bad = checkSetup(changed);
      await bad.check();
      assert.deepEqual(bad.log, []);
    }
    assert.deepEqual(page.writes, []);
  });

  function onPackage(body, query = 'orderId=' + order(1) + '&shipmentId=S1&packageIndex=0') {
    const page = fixture(mod, body, 'https://www.amazon.com/progress-tracker/package?' + query);
    const button = [...(mod ? page.shadow() : page.document).querySelectorAll('button')]
      .find(b => b.textContent === '核对本页物流');
    page.check = () => button.onclick({ isTrusted: true });
    page.result = () => mod ? page.panel() : page.shadow().querySelector('[role=status]')?.textContent || '';
    return page;
  }

  test(prefix + ' 配送标识不完整的本页不能仅凭订单号认领物流号', async () => {
    for (const query of ['orderId=' + order(1) + '&ref_=navigation', 'shipmentId=S1', 'orderId=' + order(1) + '&itemId=']) {
      const page = onPackage(shippedTracker(1), query);
      await page.check();
      assert.match(page.result(), /关联待复核/);
      assert.doesNotMatch(page.result(), /94000|USPS|已发货/);
      assert.deepEqual(page.log, []);
      assert.deepEqual(page.writes, []);
    }
  });

  test(prefix + ' 物流标题或步骤矛盾时保留查重，隐藏有冲突的进度，不认定收货', async () => {
    for (const body of [shippedTracker(1).replace('Arriving Wednesday', 'Delivered Friday'),
      tracker(1, 'Delivered', 4, postNumber).replace('Arriving Wednesday', 'Out for delivery'),
      tracker(1, 'In transit', 4, postNumber), tracker(1, 'Not yet shipped', 4, postNumber),
      tracker(1, 'Preparing for shipment', 4, postNumber)]) {
      const page = onPackage(body);
      const batch = checkSetup(latestCard(1, [[4]]));
      batch.response = () => ({ body });
      for (const testPage of [page, batch]) {
        await testPage.check();
        assert.match(testPage.result(), /进度冲突/);
        assert.ok(testPage.result().includes(postNumber));
        assert.match(testPage.result(), /查重/);
        assert.match(testPage.result(), /平台收货 · 待确认/);
        assert.doesNotMatch(testPage.result(), /Amazon 显示送达|已离开发货方设施|第 \d\/|已收货|已入库/);
        assert.deepEqual(testPage.writes, []);
      }
      assert.deepEqual(page.log, []);
    }
    const delivered = onPackage(tracker(1, 'Delivered', 4, postNumber).replace('Arriving Wednesday', 'Delivered Friday'));
    await delivered.check();
    assert.match(delivered.result(), /Amazon 显示送达 · 第 4\/4 步/);
    assert.match(delivered.result(), /平台收货 · 待确认/);
  });

  test(prefix + ' 本页合包订单数变动清除旧结果，重新核对需匹配完整订单集合', async () => {
    const page = onPackage(shippedTracker(1));
    await page.check();
    assert.ok(page.result().includes(postNumber));
    const heading = page.document.createElement('h2');
    heading.textContent = '2 orders in this package';
    page.document.body.append(heading);
    page.listeners.get('focus')();
    assert.equal(page.result(), '');
    await page.check();
    assert.match(page.result(), /关联待复核/);
    assert.ok(!page.result().includes(postNumber));
    heading.textContent = '1 order in this package';
    page.listeners.get('focus')();
    assert.equal(page.result(), '');
    await page.check();
    assert.ok(page.result().includes(postNumber));
    assert.deepEqual(page.log, []);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 多个无配送标识的入口不能挡住同单有明确标识的包裹', async () => {
    const page = checkSetup(latestCard(1, [[4], [4], [4]]).replaceAll(/pkg=[12]/g, 'ref_=landing'));
    page.response = () => ({ body: shippedTracker(1) });
    await page.check();
    assert.match(page.result(), /已出号 1 组 · 4 件.*待核单号 2 组 · 8 件/);
    assert.equal(page.result().split('关联待复核').length - 1, 2);
    assert.equal(page.log.length, 1);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 常规采集遇到延迟加载的合包数变化，不复用原先的已确认结果', async () => {
    const page = onPackage(delivery(1, details(1)));
    page.response = () => ({ body: price });
    await page.read();
    assert.deepEqual(page.log, ['/gp/your-account/order-details']);
    assert.deepEqual([...page.rows()], [number(1)]);
    const heading = page.document.createElement('h2');
    heading.textContent = '2 orders in this package';
    page.document.body.append(heading);
    const writes = page.writes.length;
    await page.read();
    assert.match(page.panel(), /待复核/);
    assert.doesNotMatch(page.panel(), /已复用|复用本页/);
    assert.equal(page.writes.length, writes);
    assert.equal(page.log.length, 1);
  });

  test(prefix + ' 同一配送入口仅调整导航参数时复用，变更配送标识重新核对', async () => {
    const page = checkSetup(latestCard(1, [[4]]).replace('pkg=0', 'shipmentId=S1&amp;packageIndex=0&amp;ref_=a'));
    page.response = (p, url) => ({ body: url.searchParams.get('shipmentId') === 'S1' ? shippedTracker(1) : tracker(1, 'Ordered', 1) });
    await page.check();
    const a = page.document.querySelector('.delivery-box a');
    a.href = a.href.replace('shipmentId=S1&packageIndex=0&ref_=a', 'ref_=b&packageIndex=0&shipmentId=S1');
    assert.ok(a.href.includes('ref_=b'));
    await page.check();
    assert.equal(page.log.length, 1);
    assert.ok(page.result().includes(postNumber));
    a.href = a.href.replace('shipmentId=S1', 'shipmentId=S2');
    await page.check();
    assert.equal(page.log.length, 2);
    assert.match(page.result(), /未显示物流号/);
    assert.ok(!page.result().includes(postNumber));
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 同号合包中一张订单卡与详情进度冲突时整包待核，保留查重', async () => {
    const body = latestCard(1, [[1]]).replace('Arriving Wednesday', 'Delivered Friday') + latestCard(2, [[2]]);
    const page = checkSetup(body);
    page.response = () => ({ body: shippedTracker(1) + details(2) });
    await page.check();
    assert.equal(page.result().split('进度冲突').length - 1, 2);
    assert.match(page.result(), /查重.*同号合并/);
    assert.equal(page.result().split(postNumber).length, 2);
    assert.doesNotMatch(page.result(), /已离开|Amazon 显示送达/);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 物流详情同单不同导航参数不能把同一配送入口重复读两次', async () => {
    const body = latestCard(1, [[1], [2]]).replace('pkg=0', 'shipmentId=SHIP1&amp;packageIndex=2&amp;ref_=a')
      .replace('pkg=1', 'packageIndex=2&amp;shipmentId=SHIP1&amp;ref_=b');
    for (const bad of [body, latestCard(1, [[2]]).replace('pkg=0', 'itemId=A&amp;itemId=B')]) {
      const page = checkSetup(bad);
      page.response = () => ({ body: shippedTracker(1) });
      await page.check();
      assert.deepEqual(page.log, []);
      assert.doesNotMatch(page.result(), /USPS|已发货|94000/);
      assert.deepEqual(page.writes, []);
    }
  });

  test(prefix + ' 物流详情多单同包与单页证据变动时不沿用上一个单号', async () => {
    const page = fixture(mod, shippedTracker(1) + details(2),
      'https://www.amazon.com/progress-tracker/package?orderId=' + order(1) + '&shipmentId=SHIP1&packageIndex=1');
    const entry = [...(mod ? page.shadow() : page.document).querySelectorAll('button')]
      .find(b => b.textContent === '核对本页物流');
    const result = () => mod ? page.panel() : page.shadow().querySelector('[role=status]')?.textContent || '';
    await entry.onclick({ isTrusted: true });
    assert.match(result(), /…0000001.*…0000002/);
    assert.ok(result().includes(postNumber));
    const anchor = page.document.querySelector('a[href*="order-details"]');
    anchor.href = anchor.href.replace('order-details', 'invalid-order-details');
    page.listeners.get('focus')();
    assert.equal(result(), '');
    await entry.onclick({ isTrusted: true });
    assert.match(result(), /关联待复核/);
    assert.doesNotMatch(result(), /USPS|94000|已发货/);
    assert.deepEqual(page.log, []);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 物流详情明确遇人机验证立即提示处理，不重试、不展示半批单号', async () => {
    for (const gate of [
      { body: '<h4>Check the box to continue.</h4><label>I am human</label>' },
      { body: '<div><label>I am human</label><button>Continue shopping</button></div>' },
      { url: 'https://www.amazon.com/checkpoint/continue?ref_=PRIVATE' },
    ]) {
      const page = checkSetup(latestCard(1, [[1], [2], [1]]));
      page.response = () => page.log.length === 1 ? { body: shippedTracker(1) } : gate;
      await page.check();
      assert.equal(page.log.length, 2);
      assert.match(page.result(), /已停止.*请在 Amazon 完成人机验证.*未自动重试/);
      assert.doesNotMatch(page.result(), /USPS|94000|PRIVATE|https/);
      assert.deepEqual(page.downloads, []);
      assert.deepEqual(page.writes, []);
    }
    const page = checkSetup(latestCard(1, [[1]]));
    page.response = () => ({ status: 429, body: '<button>Continue shopping</button>' });
    await page.check();
    assert.doesNotMatch(page.result(), /请在 Amazon 完成人机验证/);
  });

  test(prefix + ' 当前页有相同的分组旧标记时拦截，重新读取仍不触发外部请求', async () => {
    const page = fixture(mod, shippedTracker(1), 'https://www.amazon.com/progress-tracker/package?orderId=' +
      order(1) + '&shipmentId=SHIP001&packageIndex=1');
    const entry = [...(mod ? page.shadow() : page.document).querySelectorAll('button')]
      .find(b => b.textContent === '核对本页物流');
    for (const separator of ['--', '–', '  ']) {
      const formatted = postNumber.match(/.{1,4}/g).join(separator);
      page.context.localStorage.getItem = key => key === stateKey ?
        JSON.stringify({ [formatted]: { status: 'submitted' } }) : null;
      await entry.onclick({ isTrusted: true });
      const result = mod ? page.panel() : page.shadow().querySelector('[role=status]').textContent;
      assert.match(result, /本地同号，已拦截/);
      assert.match(result, /平台收货 · 待确认/);
      assert.doesNotMatch(result, /平台已收货|已签收|待核对平台历史/);
    }
    assert.deepEqual(page.log, []);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 物流详情单页同号标记实时拦截，不显示错误地址或未经核实的关联', async () => {
    const page = fixture(mod, shippedTracker(1), 'https://www.amazon.com/progress-tracker/package?orderId=' +
      order(1) + '&shipmentId=SHIP001&packageIndex=1');
    const entry = [...(mod ? page.shadow() : page.document).querySelectorAll('button')]
      .find(b => b.textContent === '核对本页物流');
    const result = () => mod ? page.panel() : page.shadow().querySelector('[role=status]')?.textContent || '';
    await entry.onclick({ isTrusted: true });
    assert.match(result(), /待核对平台历史/);
    page.context.localStorage.getItem = key => key === stateKey ?
      JSON.stringify({ [postNumber]: { status: '已报单（本地）' } }) : null;
    page.listeners.get('storage')({ key: stateKey });
    assert.equal(result(), '');
    await entry.onclick({ isTrusted: true });
    assert.match(result(), /平台收货 · 待确认/);
    assert.match(result(), /本地同号，已拦截/);
    assert.doesNotMatch(result(), /已入库|平台已收|已签收/);
    assert.deepEqual(page.log, []);
    assert.deepEqual(page.writes, []);
  });

  if (!mod) {
    test('Amazon 物流详情独立入口支持英文与繁中，状态仅取当前节点', async () => {
      for (const [lang, title, match] of [
        ['en', 'Check this package', /USPS · Shipped · Left the shipper facility · Step 2\/4/],
        ['zh-TW', '核對本頁物流', /USPS · 已出貨 · 已離開出貨方設施 · 第 2\/4 步/],
      ]) {
        const page = fixture(false, shippedTracker(1),
          'https://www.amazon.com/progress-tracker/package?orderId=' + order(1) + '&itemId=ITEM', lang);
        const entry = page.document.getElementById('amazon-tracking-assistant-button-latest');
        assert.equal(entry.textContent, title);
        await entry.onclick({ isTrusted: true });
        const result = page.shadow().querySelector('[role=status]');
        assert.match(result.textContent, match);
        assert.equal(result.querySelector('span').style.whiteSpace, 'nowrap');
        assert.deepEqual(page.log, []);
        assert.deepEqual(page.writes, []);
      }
    });
  }

  test(prefix + ' 四单七组只有一组出号时，预计送达、运输进度、报单和平台收货分开核对', async () => {
    const page = checkSetup(latestCard(1, [[4, 3]]) + latestCard(2, [[4], [4], [4]]) +
      latestCard(3, [[4, 4, 4], [2]]) + latestCard(4, [[4]]));
    const mail = '9400000000000000000001';
    page.response = () => ({ body: page.log.length === 2
      ? delivery(1, details(2)).replace(number(1) + 'SEE', mail) : '<p>Not shipped</p>' });
    await page.check();
    const out = page.result();
    assert.match(out, /平台收货 · 待确认/);
    assert.equal(out.split('订单 · 已下单').length - 1, 7);
    assert.equal(out.split('未显示物流号').length - 1, 6);
    assert.equal(out.split('物流 · 已出号').length - 1, 1);
    assert.match(out, /…0000002 \/ 1.*已下单.*已出号.*运输进度待核/);
    assert.match(out, /预计送达 周三/);
    assert.match(out, /已出号 1 组 · 4 件.*待核单号 6 组 · 33 件/);
    assert.match(out, /…0000002 \/ 1 · 4 件 · 订单/);
    assert.ok(out.includes(mail));
    assert.doesNotMatch(out, /平台已收|已入库|已签收|已发货|运输中|少收|未报单|已送达/);
    assert.deepEqual(page.writes, []);
    assert.deepEqual(page.downloads, []);
    assert.equal(page.log.length, 7);
  });

  test(prefix + ' 配送组数量不确定时保留待核，不用已出号的件数补齐，也不影响查号', async () => {
    for (const badge of ['?', '0', '4.5', '99999999999999999', '1</span><span class="product-image__qty">2']) {
      const page = checkSetup(latestCard(1, [[4], [3]]).replace('qty">4', 'qty">' + badge));
      page.response = () => ({ body: page.log.length === 2 ? delivery(1, details(1)) : '<p>Preparing</p>' });
      await page.check();
      assert.match(page.result(), /已出号 1 组 · 3 件.*待核单号 1 组 · 件数待核/);
      assert.match(page.result(), /…0000001 \/ 1 · 件数待核/);
      assert.ok(page.result().includes(number(1)));
      assert.equal(page.log.length, 2);
      assert.deepEqual(page.writes, []);
    }
  });

  test(prefix + ' 已送达与平台收货独立，订单卡状态变化不污染同单其他组', async () => {
    const statuses = ['Not yet shipped', 'Preparing for shipment', 'Shipped', 'In transit',
      'Out for delivery', 'Delivered yesterday', 'Delayed', 'Arrives January 2 - January 7'];
    const page = checkSetup(latestCard(1, statuses.map(() => [1])));
    const cards = [...page.document.querySelectorAll('.yohtmlc-shipment-status-primaryText')];
    cards.forEach((card, i) => { card.textContent = statuses[i]; });
    page.response = (p, url) => {
      const i = Number(url.searchParams.get('pkg'));
      return { body: i < 2 ? '<p>Delivered</p>' : delivery(i + 1, details(1)) };
    };
    await page.check();
    const out = page.result();
    for (const [i, expected] of ['待发货', '准备发货', '已发货', '运输中', '派送中', 'Amazon 显示送达', '延误', '预计送达'].entries())
      assert.ok(out.split('\n').some(line => line.includes('…0000001 / ' + (i + 1) + ' ·') && line.includes(expected)), expected);
    assert.match(out, /平台收货 · 待确认/);
    assert.doesNotMatch(out, /平台已收|已入库|已签收|少收/);
    assert.match(out, /1月2日 – 1月7日/);
    cards[2].textContent = 'Delivered Thursday';
    cards[7].textContent = 'Arriving Private recipient 12345678';
    await page.check();
    assert.match(page.result(), /…0000001 \/ 3 .*Amazon 显示送达/);
    assert.doesNotMatch(page.result(), /Private|12345678/);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 暂无链接也给出订单状态，不用预计时间推断物流或收货', async () => {
    const page = checkSetup(latestCard(1, [[1]]).replace(/<a href="\/progress-tracker.*?<\/a>/, ''));
    await page.check();
    assert.match(page.result(), /订单 · 已下单 · 预计送达 周三.*物流 · 无物流链接/);
    assert.match(page.result(), /平台收货 · 待确认/);
    assert.deepEqual(page.log, []);
  });

  if (!mod) {
    test('Amazon 常规提取按明确关联显示配送组进度，合包冲突和错单不沿用送达', async () => {
      const card = (n, state) => latestCard(n, [[1]]).replace('class="order-card"', 'class="order-card" data-order-id="' +
        order(n) + '"').replace('Arriving Wednesday', state);
      const page = fixture(false, card(1, 'Delivered yesterday') + card(2, 'Shipped') +
        card(3, 'Arriving Thursday') + card(4, 'Delivered Wednesday') + card(5, 'Delivered Friday'));
      page.response = (p, url) => {
        if (p.includes('order-details')) return { body: price };
        const n = Number(url.searchParams.get('orderId').slice(-1));
        if (n === 2 || n === 3) return { body: delivery(2, details(2) + details(3)) };
        return { body: delivery(n, n === 4 ? details(6) : n === 5 ? '' : details(n)) };
      };
      await page.read();
      const rows = [...page.document.querySelectorAll('tbody tr')];
      assert.equal(rows.length, 4);
      assert.match(page.panel(), /平台收货 · 待确认/);
      assert.match(rows[0].textContent, /订单 · 已发货.*物流 · 已出号 · Amazon 显示送达/);
      for (const row of rows.slice(1)) {
        assert.match(row.textContent, /订单 · 进度待核.*物流 · 已出号 · 运输进度待核/);
        assert.doesNotMatch(row.textContent, /已发货|显示送达|平台已收/);
      }
    });

    test('Amazon 物流状态支持英文和繁体中文，切换不增加请求', async () => {
      for (const [lang, message] of [['en', /Order · Placed · Estimated delivery Wednesday.*Tracking · Number issued/],
        ['zh-TW', /訂單 · 已下單.*周三.*物流 · 已出單號/]]) {
        const page = fixture(false, latestCard(1, [[1]]), history, lang);
        let out = '';
        page.context.window.confirm = () => true;
        page.context.window.alert = text => { out = text; };
        page.response = () => ({ body: delivery(1, details(1)) });
        const b = page.document.getElementById('amazon-tracking-assistant-button-latest');
        await b.onclick({ isTrusted: true });
        assert.equal(out, '');
        assert.match(page.shadow().querySelector('[role=status]').textContent, message);
        await b.onclick({ isTrusted: true });
        assert.equal(page.log.length, 1);
      }
    });
  }

  test(prefix + ' 取消、错误链接或无链接均不发请求，缺乏同单证据不显示单号', async () => {
    const body = latestCard(1, [[4]]);
    for (const altered of [body.replace('orderId=', 'orderId=wrong&amp;orderId='),
      body.replace('/progress-tracker/package', '/progress-tracker/elsewhere'),
      body.replace('/progress-tracker/package', 'https://other.example/progress-tracker/package'),
      body.replace(/<a href="\/progress-tracker.*?<\/a>/, '')]) {
      const page = checkSetup(altered);
      await page.check();
      assert.deepEqual(page.log, []);
    }
    const page = checkSetup(body);
    page.context.window.confirm = () => false;
    await page.check();
    assert.deepEqual(page.log, []);
    page.context.window.confirm = () => true;
    page.response = () => ({ body: delivery(1) });
    await page.check();
    assert.match(page.result(), /关联待复核/);
    assert.ok(!page.result().includes(number(1)));
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 核对物流遇到验证、限频、账户变化或跳到别的订单即停，不能展示或导出部分结果', async () => {
    for (const kind of ['challenge', 'rate', 'change', 'redirect', 'stop']) {
      const page = checkSetup(latestCard(1, [[4], [4], [4]]));
      page.response = () => {
        if (page.log.length === 1) return { body: delivery(1, details(1)) };
        if (kind === 'challenge') return { body: '<h4>Check the box to continue.</h4>' };
        if (kind === 'rate') return { status: 429 };
        if (kind === 'redirect') return { url: 'https://www.amazon.com/progress-tracker/package?orderId=' + order(2) };
        if (kind === 'change') page.document.querySelector('#nav-link-accountList-nav-line-1').textContent = 'Different';
        if (kind === 'stop') page.stop();
        return { body: delivery(2, details(1)) };
      };
      await page.check();
      assert.equal(page.log.length, 2);
      assert.match(page.result(), /已停止/);
      assert.doesNotMatch(page.result(), /TBA|https/);
      assert.deepEqual(page.downloads, []);
      assert.deepEqual(page.writes, []);
    }
  });

  test(prefix + ' 发货和送达后仍核对本批次，已取消的配送组不读，预核口径不变', async () => {
    const states = ['Shipped', 'Out for delivery', 'In transit', 'Delivered yesterday', 'Cancelled'];
    const page = checkSetup(states.map((label, i) => latestCard(i+1, [[1]]).replace('Arriving Wednesday', label)).join(''));
    page.response = (p, url) => {
      const n = Number(url.searchParams.get('orderId').slice(-7));
      return { body: delivery(n, details(n)) };
    };
    await page.preview();
    assert.deepEqual(page.log, []);
    await page.check();
    assert.equal(page.log.length, 4);
    for (const n of [1, 2, 3, 4]) assert.ok(page.result().includes(number(n)));
    assert.ok(!page.result().includes(number(5)));
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 最新核对不跟随重定向，拒绝伪详情链接及不完整的多订单包裹', async () => {
    const page = checkSetup(latestCard(1, [[1], [2], [3]]));
    const redirects = [];
    page.response = (p, url, options) => {
      redirects.push(options.redirect);
      const detail = [details(1).replace('order-details', 'fake-order-details'),
        details(1).replace('orderID=', 'orderID=wrong&amp;orderID='), '<h3>2 orders in this package</h3>' + details(1)];
      return { body: delivery(8, detail[redirects.length - 1]) };
    };
    await page.check();
    assert.equal(page.result().split('关联待复核').length - 1, 3);
    assert.doesNotMatch(page.result(), /TBA/);
    assert.deepEqual(redirects, Array(3).fill('error'));
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 普通采集也不能把多物流卡的第一个单号分配给所有订单', async () => {
    const page = setupPrecheck(cards(1));
    page.response = () => ({ body: delivery(1, details(1)) + delivery(2, details(2)) });
    await page.read();
    assert.deepEqual(page.rows(), []);
    assert.deepEqual(page.log, ['/progress-tracker/1']);
  });

  test(prefix + ' 最新核对中途换单时停止，换单后的第二次核对不能复用旧号，存储不可读不得放行', async () => {
    const page = checkSetup(latestCard(1, [[1], [2]]));
    const changed = () => { page.document.querySelector('.delivery-box a').href += '&vt=changed'; };
    page.response = () => ({ body: delivery(page.log.length, details(1)) });
    await page.check();
    assert.equal(page.log.length, 2);
    page.context.localStorage.getItem = () => '{';
    await page.check();
    assert.match(page.result(), /本地记录不可用/);
    assert.doesNotMatch(page.result(), /待核对平台历史/);
    assert.equal(page.log.length, 2);
    page.context.localStorage.getItem = () => null;
    changed();
    page.response = () => { changed(); return { body: delivery(3, details(1)) }; };
    await page.check();
    assert.equal(page.log.length, 3);
    assert.match(page.result(), /已停止/);
    assert.doesNotMatch(page.result(), /TBA/);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 物流核对缓存按页面隔离，连点不并发，换序安全，离页和超时后更新', async () => {
    const page = checkSetup(latestCard(1, [[2], [1]]));
    page.response = (p, url) => ({ body: delivery(1 + Number(url.searchParams.get('pkg')), details(1)) });
    await Promise.all([page.check(), page.check()]);
    assert.equal(page.log.length, 2);
    await page.check();
    assert.equal(page.log.length, 2);
    page.advance(121000);
    await page.check();
    assert.equal(page.log.length, 4);
    page.listeners.get('pagehide')();
    await page.check();
    assert.equal(page.log.length, 6);
    const card = page.document.querySelector('.order-card');
    card.append(card.querySelector('.delivery-box'));
    page.listeners.get('focus')();
    assert.ok(!page.result().includes(number(1)));
    await page.check();
    assert.ok(page.result().indexOf(number(2)) < page.result().indexOf(number(1)));
    assert.equal(page.log.length, 6);
    assert.ok(page.result().split(number(2))[1].split(number(1))[0].includes('…0000001 / 1 ·'));
    assert.ok(page.result().split(number(1))[1].includes('…0000001 / 2 · 2 件'));
    assert.ok(page.result().split(number(2))[1].split(number(1))[0].includes('…0000001 / 1 · 1 件'));
    assert.deepEqual(page.writes, []);
  });

  if (mod) {
    test('MOD 并列运单在只读核对和来源导出均拦截，作废、独立片段和无关包裹除外', async () => {
      const page = checkSetup(latestCard(1, [[4]]));
      page.response = () => ({ body: shippedTracker(1) });
      // A deferred URL cleanup should not advance this immediate sequence past the cache TTL.
      page.onWait = ms => { if (ms === 30000) page.advance(-ms); };
      const db = page.values['mod-offline-v1'];
      db.packs = [postNumber, number(2), number(3)].map(tracking => ({
        source: 'A', tracking, orders: [order(1)], amount: 10, review: false,
        items: [{ asin: 'B000000001', name: 'Example tablet', price: 10, quantity: 1 }],
      }));
      const download = [...page.shadow().querySelectorAll('button')].find(b => b.textContent === '导出此来源');
      const separators = ['/', '|', '，', '；', '、', '／', '｜', '·', ',', ';', '+', '＋', ':', '：',
        '&', '＆', '‧', '・', '●', '‖', '│', '#', '(', ')', '][', '（', '）', ' → '];
      for (const sep of separators) {
        const raw = number(2).toLowerCase() + 'SEE' + sep + postNumber.match(/.{1,4}/g).join('-');
        db.lines = [{ raw, tracking: '', void: false, receipt: 'private-receipt' }];
        const before = structuredClone(db);
        await page.check();
        assert.match(page.result(), /本地同号，已拦截/);
        assert.match(page.result(), /平台收货 · 待确认/);
        await download.onclick();
        assert.deepEqual(page.downloads.at(-1).packs.map(p => p.review), [true, true, false]);
        assert.doesNotMatch(JSON.stringify(page.downloads.at(-1)), /private-receipt|SEE/);
        assert.deepEqual(db, before);
        db.lines[0].void = true;
        db.lines.push({ raw: postNumber.slice(0, 9) + sep + postNumber.slice(9) });
        await page.check();
        assert.match(page.result(), /待核对平台历史/);
        await download.onclick();
        assert.deepEqual(page.downloads.at(-1).packs.map(p => p.review), [false, false, false]);
      }
      assert.equal(page.log.length, 1);
      assert.deepEqual(page.writes, []);
    });

    test('MOD 粘连的两个完整运单暂停复核，不按同号或收货处理，也不从任意文本截号', async () => {
      const page = checkSetup(latestCard(1, [[4]]));
      page.response = () => ({ body: shippedTracker(1) });
      const db = page.values['mod-offline-v1'];
      const ups = '1Z0000000000000001';
      db.packs = [postNumber, number(2), ups, number(3)].map(tracking => ({
        source: 'A', tracking, orders: [order(1)], amount: 10, review: false,
        items: [{ asin: 'B000000001', name: 'Example tablet', price: 10, quantity: 1 }],
      }));
      const download = [...page.shadow().querySelectorAll('button')].find(b => b.textContent === '导出此来源');
      for (const sep of ['', '-', '--']) {
        db.lines = [{ raw: postNumber + sep + number(2) + 'SEE', tracking: '' },
          { raw: ups + sep + postNumber, tracking: '' }];
        await page.check();
        assert.match(page.result(), /粘连/);
        assert.doesNotMatch(page.result(), /本地同号|待核对平台历史/);
        await download.onclick();
        assert.deepEqual(page.downloads.at(-1).packs.map(p => p.review), [true, true, true, false]);
      }
      db.lines = [{ raw: 'NOTATRACKING' + postNumber + number(2) }, { raw: ups + 'XYZ' },
        { raw: '备注' + postNumber + '非运单', receipt: number(2) }, { raw: 'ZZZ' + ups, name: postNumber }];
      await download.onclick();
      assert.ok(page.downloads.at(-1).packs.every(p => !p.review));
      assert.deepEqual(page.writes, []);
    });

    test('MOD 不等长、多段和带连字符的旧断行只暂停对应候选，原文与无关包裹不变', async () => {
      const page = checkSetup(latestCard(1, [[4]]));
      page.response = () => ({ body: shippedTracker(1) });
      const db = page.values['mod-offline-v1'];
      const pack = { source: 'A', orders: [order(1)], amount: 10, review: false,
        items: [{ asin: 'B000000001', name: 'Example tablet', price: 10, quantity: 1 }] };
      db.packs = [postNumber, number(2), '1Z0000000000000012', number(3)].map(tracking => ({ ...pack, tracking }));
      const download = [...page.shadow().querySelectorAll('button')].find(b => b.textContent === '导出此来源');
      const splits = Array.from({ length: postNumber.length - 1 }, (_, i) =>
        postNumber.slice(0, i + 1) + '\n' + postNumber.slice(i + 1));
      splits.push(postNumber.match(/.{1,4}/g).join('\r\n'), '9400-0000-000\n0000-0000-001',
        '9400 0000\n00000000\n000001', '9400\n0000 0000 0000 0000 01',
        '9400 - 0000 - 000\n0000 - 0000 - 001', '9400 – 0000\n0000 – 0000 – 0000 – 01',
        '9400\n0000 -- 0000 -- 0000 -- 0000 -- 01');
      for (const raw of splits) {
        db.lines = [{ raw: raw + ',TBA\n0000-0000-0002SEE', tracking: '' },
          { raw: '1z-000000\n00-00000012', tracking: '' }];
        const before = structuredClone(db);
        await page.check();
        assert.match(page.result(), /本地单号疑似断行/);
        assert.doesNotMatch(page.result(), /本地同号|待核对平台历史/);
        await download.onclick();
        assert.deepEqual(page.downloads.at(-1).packs.map(row => row.review), [true, true, true, false]);
        assert.deepEqual(db, before);
      }
      db.lines = [{ raw: '9400,000000000000000001;TBA,000000000002' },
        { raw: '9400 --- 000000000000000001' }, { raw: '1Z000000\n0000000012', void: true }];
      await download.onclick();
      assert.deepEqual(page.downloads.at(-1).packs.map(row => row.review), [false, false, false, false]);
      assert.deepEqual(page.writes, []);
    });

    test('MOD 旧收货记录可能在长号中间换行时只暂停相关号，不冒认同号或收货，导出列为待复核', async () => {
      for (const sep of ['\n', '\r\n', ' ', '  ']) {
        const page = checkSetup(latestCard(1, [[4]]));
        page.response = () => ({ body: shippedTracker(1) });
        const db = page.values['mod-offline-v1'];
        const pack = { source: 'A', orders: [order(1)], amount: 10, review: false,
          items: [{ asin: 'B000000001', name: 'Example tablet', price: 10, quantity: 1 }] };
        db.packs = [{ ...pack, tracking: postNumber }, { ...pack, tracking: number(3) }];
        const exportButton = [...page.shadow().querySelectorAll('button')].find(b => b.textContent === '导出此来源');
        const split = postNumber.slice(0, 11) + sep + postNumber.slice(11);
        db.lines = [{ raw: split, tracking: '', void: false }];
        const before = structuredClone(db);
        await page.check();
        assert.match(page.result(), /本地单号疑似断行/);
        assert.match(page.result(), /平台收货 · 待确认/);
        assert.doesNotMatch(page.result(), /本地同号|待核对平台历史/);
        await exportButton.onclick();
        assert.deepEqual(page.downloads.at(-1).packs.map(row => row.review), [true, false]);
        assert.deepEqual(db, before);
        const current = fixture(true, shippedTracker(1), 'https://www.amazon.com/progress-tracker/package?orderId=' +
          order(1) + '&shipmentId=SHIP001&packageIndex=1');
        current.values['mod-offline-v1'] = db;
        const button = [...current.shadow().querySelectorAll('button')].find(b => b.textContent === '核对本页物流');
        await button.onclick({ isTrusted: true });
        assert.match(current.panel(), /本地单号疑似断行/);
        assert.doesNotMatch(current.panel(), /本地同号|待核对平台历史/);
        assert.deepEqual(current.log, []);
        assert.deepEqual(current.writes, []);
        db.lines[0].void = true;
        await page.check();
        assert.match(page.result(), /待核对平台历史/);
        db.lines = [{ raw: split, tracking: '', void: false }, { raw: postNumber, tracking: postNumber }];
        await page.check();
        assert.match(page.result(), /本地同号，已拦截/);
        assert.equal(page.log.length, 1);
        assert.deepEqual(page.writes, []);
      }
    });

    test('MOD 导入包裹的旧版已报状态同样拦截，保留本地记录和其他待报单号', async () => {
      const page = checkSetup(latestCard(1, [[1], [2], [3]]));
      page.response = (p, url) => ({ body: delivery(1 + Number(url.searchParams.get('pkg')), details(1)) });
      const db = page.values['mod-offline-v1'];
      const pack = { source: 'A', orders: [order(1)], amount: 10, review: false,
        items: [{ asin: 'B000000001', name: 'Example tablet', price: 10, quantity: 1 }] };
      db.packs = [{ ...pack, tracking: 'tba 0000 0000 0001SEE', submitted: true },
        { ...pack, tracking: number(2), submissionState: '已报单（本地）' },
        { ...pack, tracking: number(3), submissionState: 'pending' }];
      const before = structuredClone(db);
      await page.check();
      assert.equal(page.result().split('本地同号').length - 1, 2);
      assert.equal(page.result().split('待核对平台历史').length - 1, 1);
      const exportButton = [...page.shadow().querySelectorAll('button')].find(b => b.textContent === '导出此来源');
      await exportButton.onclick();
      assert.deepEqual(page.downloads[0].packs.map(row => row.review), [true, true, false]);
      assert.deepEqual(db, before);
      assert.deepEqual(page.writes, []);
    });
  }

  test(prefix + ' 最新下单日按订单预核四单七组，覆盖轮播、缓存、隐私与不写账本', async () => {
    const page = setupPrecheck(latestCard(1, [[4, 3]]) + latestCard(2, [[4], [4], [4]]) +
      latestCard(3, [[2], [4, 4, 4]]) + latestCard(4, [[4]]) + latestCard(5, [[8]], 'December 25, 2026'));
    assert.equal(page.log.length, 0);
    await page.preview();
    assert.deepEqual(page.log, Array(4).fill('/gp/your-account/order-details'));
    assert.equal(page.downloads.length, 1);
    const data = page.downloads[0];
    assert.deepEqual(data.packs, []);
    assert.equal(data.format, 'mod-amazon-2');
    assert.deepEqual(data.pending.map(p => p.items.reduce((n, v) => n + v.quantity, 0)), [7, 4, 4, 4, 2, 12, 4]);
    assert.ok(data.pending.every(r => r.destination === '777 NE EXAMPLE WAY M0099 SAMPLE OR 97002' && r.status === '待核物流'));
    assert.deepEqual(data.pending.map(r => r.copy), [1, 1, 2, 3, 1, 1, 1]);
    assert.doesNotMatch(JSON.stringify(data), /Private|tracking|https|ref_=|97002-0001/);
    await page.preview();
    assert.equal(page.log.length, 4);
    assert.equal(page.downloads.length, 2);
    assert.deepEqual(page.writes, []);
    page.advance(121000);
    await page.preview();
    assert.equal(page.log.length, 8);
  });

  test(prefix + ' 预核配送组换序时序号随商品，保留真正的同款多组', async () => {
    const card = keys => {
      let pos = 0;
      return latestCard(1, keys.map(() => [4]))
        .replaceAll('B000000001', () => 'B00000000' + keys[pos++]);
    };
    const page = setupPrecheck(card([3, 1, 2]));
    await page.preview();
    const first = page.downloads[0];
    const header = page.document.querySelector('.order-header');
    const group = page.document.querySelector('.delivery-box');
    header.parentElement.append(group);
    await page.preview();
    const second = page.downloads[1];
    assert.equal(new Set([...first.pending, ...second.pending]
      .map(r => r.order + '/' + r.items[0].asin + '/' + r.copy)).size, 3);
    assert.equal(page.log.length, 1, '仅换序应复用同页地址');
    assert.equal(second.pending.reduce((n, r) => n + r.items[0].quantity, 0), 12);
    assert.deepEqual(page.writes, []);
    const repeats = setupPrecheck(card([1, 3, 1]));
    await repeats.preview();
    const twins = repeats.downloads[0].pending.filter(r => r.items[0].asin === 'B000000001');
    assert.deepEqual(twins.map(r => r.copy), [1, 2]);
    assert.equal(repeats.downloads[0].pending.length, 3);
    // Check independent exports too. A cache hit alone can hide unstable copy IDs.
    const fresh = setupPrecheck(card([1, 2, 3]));
    await fresh.preview();
    const signature = data => data.pending.map(r => [r.items[0].asin, r.copy]).sort();
    assert.deepEqual(signature(first), signature(fresh.downloads[0]));
    const badge = page.document.querySelector('.product-image__qty');
    badge.textContent = '2';
    await page.preview();
    assert.equal(page.downloads[2].pending.reduce((n, r) => n + r.items[0].quantity, 0), 10);
    assert.equal(page.log.length, 2, '数量变化后应重新核实');
  });

  test(prefix + ' 预核保留含五至八位数字的会员标识，两个邮编仍然拒绝', async () => {
    for (const mark of ['M12345', 'BG-12345678', 'Suite X54321', '19701', '97002-0012']) {
      const page = setupPrecheck(latestCard(1, [[4]]));
      const detail = page.response;
      page.response = (...args) => ({ body: detail(...args).body.replace('M0099', mark) });
      await page.preview();
      const expected = /^\d/.test(mark) ? '' : '777 NE EXAMPLE WAY ' + mark.replace('Suite', 'UNIT') + ' SAMPLE OR 97002';
      assert.equal(page.downloads[0].pending[0].destination, expected);
    }
  });

  test(prefix + ' 预核遇到 Amazon 勾选人机验证时停止，不再读下一笔', async () => {
    const page = setupPrecheck(latestCard(1, [[4]]) + latestCard(2, [[4]]));
    page.response = () => ({ body: '<h4>Check the box to continue.</h4>' +
      '<label><input type="checkbox">I am human</label><button disabled>Continue shopping</button>' });
    await page.preview();
    assert.equal(page.log.length, 1);
    assert.equal(page.downloads.length, 0);
    assert.deepEqual(page.writes, []);
  });

  test(prefix + ' 预核拒绝错号与非详情链接，取消、验证或切换账户后不得导出', async () => {
    const card = latestCard(1, [[3]]);
    for (const bad of [card.replace('orderId=' + order(1), 'orderId=' + order(2)),
      card.replace('/gp/your-account/', 'https://invalid.example/'), card.replace('Arriving Wednesday', 'Cancelled'),
      card.replace('December 26, 2026', 'invalid'), card.replace('order-details?', 'order-details/buy?')]) {
      const page = setupPrecheck(bad);
      await page.preview();
      assert.deepEqual(page.log, []);
      assert.deepEqual(page.downloads, []);
    }
    for (const stop of ['cancel', 'challenge', 'account']) {
      const page = setupPrecheck(card + latestCard(2, [[4]]));
      if (stop === 'cancel') page.context.window.prompt = page.context.window.confirm = () => null;
      page.response = () => {
        if (stop === 'account') page.document.querySelector('#nav-link-accountList-nav-line-1').textContent = 'Other';
        return { status: stop === 'challenge' ? 429 : 200 };
      };
      await page.preview();
      assert.equal(page.log.length, stop === 'cancel' ? 0 : 1);
      assert.equal(page.downloads.length, 0);
      assert.deepEqual(page.writes, []);
    }
  });

  test(prefix + ' 分流禁止使用跳转到其他订单的商品与地址', async () => {
    for (const reply of [
      { url: new URL('/gp/your-account/order-details?orderID=' + order(2), history).href, body: price },
      { body: '<div id="orderId">' + order(2) + '</div>' + price },
    ]) {
      const page = fixture(mod, cards(1));
      page.response = path => path.includes('order-details') ? reply : { body: delivery(1, details(1)) };
      await page.read();
      assert.equal(page.log.length, 2);
      if (mod) assert.deepEqual(page.rows(), []);
      else assert.doesNotMatch(page.panel(), /\$32\.00/);
    }
  });

  test(prefix + ' L08 物流和订单详情共用请求间隔，耗时超过两秒后可直接继续', async () => {
    const page = fixture(mod, cards(3));
    page.response = path => {
      const n = Number(path.split('/').pop());
      page.advance(path.includes('order-details') ? 2200 : 250);
      return { body: path.includes('order-details') ? price : delivery(n, details(n)) };
    };
    await page.read();
    assert.deepEqual(page.rows(), [1, 2, 3].map(number));
    assert.deepEqual(page.log, [1, 2, 3].flatMap(n => ['/progress-tracker/' + n, '/gp/your-account/order-details']));
    assert.deepEqual(page.times.map(at => at - page.times[0]), [0, 2000, 4200, 6200, 8400, 10400]);
    assert.deepEqual(page.delays, [1750, 1750, 1750]);
    await page.read();
    assert.equal(page.times.length, 6);
    await page.read(true);
    assert.equal(page.times.length, 12);
    assert.ok(page.times.slice(1).every((at, i) => at - page.times[i] >= 2000));
  });

  test(prefix + ' L08 间隔内停止、换页、登录或验证时不请求下一页，未尝试数不包含已开始的物流页', async () => {
    for (const action of ['stop', 'navigate', 'captcha', 'signin', 'leave']) {
      for (const detail of [false, true]) {
        const page = fixture(mod, cards(3));
        if (detail) page.response = () => ({ body: delivery(1, details(1)) });
        page.onWait = () => {
          if (action === 'stop') page.stop();
          if (action === 'navigate') page.context.location.search = '?startIndex=50';
          if (action === 'captcha') page.document.body.insertAdjacentHTML('afterbegin', '<h1>Robot Check</h1>');
          if (action === 'signin') page.context.location.pathname = '/ap/signin';
          if (action === 'leave') page.listeners.get('pagehide')();
        };
        await page.read();
        assert.deepEqual(page.log, ['/progress-tracker/1']);
        assert.deepEqual(page.delays, [2000]);
        assert.deepEqual(page.rows(), detail ? [] : [number(1)]);
        assert.match(page.panel(), /未尝试\s*2/);
        assert.match(page.panel(), action === 'stop' ? /手动中止/ : /验证|页面变化/);
        assert.equal(page.stopButton().hidden, true);
      }
    }
  });

  test(prefix + ' L08 连续两个订单详情也受间隔保护，手动中止后不会自动恢复', async () => {
    const page = fixture(mod, cards(3));
    page.response = path => path.includes('order-details') ? { body: price } :
      { body: delivery(Number(path.split('/').pop()), details(1) + details(2)) };
    page.onWait = () => { if (page.delays.length === 2) page.stop(); };
    await page.read();
    assert.deepEqual(page.log, ['/progress-tracker/1', '/gp/your-account/order-details']);
    assert.deepEqual(page.delays, [2000, 2000]);
    assert.deepEqual(page.rows(), []);
    assert.match(page.panel(), /手动中止.*未尝试\s*2/);
    page.advance(120000);
    assert.equal(page.log.length, 2);
    await page.read();
    assert.deepEqual(page.rows(), [1, 2, 3].map(number));
    assert.deepEqual(page.times.slice(2).map(t => t - page.times[2]), [0, 2000, 4000, 6000, 8000]);
  });

  test(prefix + ' L08 进行中中止会取消请求，之后只能由用户重读，保持间隔并恢复控件', async () => {
    for (const action of ['stop', 'leave']) {
      for (const detail of [false, true]) {
        const page = fixture(mod, cards(3));
        const original = page.response;
        let signal, aborted = false;
        page.response = (path, url, options) => {
          if (detail && !path.includes('order-details')) return { body: delivery(1, details(1)) };
          signal = options.signal;
          return new Promise((resolve, reject) => {
            signal.addEventListener('abort', () => {
              aborted = true;
              reject(new Error('PRIVATE abort details'));
            }, { once: true });
            if (action === 'leave') page.listeners.get('pagehide')();
            else page.stop();
            if (!signal.aborted) resolve({ body: delivery(9) });
          });
        };
        await page.read();
        assert.equal(aborted, true);
        assert.equal(signal.aborted, true);
        assert.deepEqual(page.rows(), []);
        assert.equal(page.times.length, detail ? 2 : 1);
        assert.match(page.panel(), /未尝试\s*2/);
        assert.match(page.panel(), action === 'stop' ? /手动中止/ : /验证|页面变化/);
        assert.doesNotMatch(page.panel(), /PRIVATE/);
        assert.equal(page.stopButton().hidden, true);
        if (mod) assert.equal(page.alias().disabled, false);
        page.response = original;
        await page.read();
        assert.equal(page.log.length, detail ? 5 : 4);
        assert.deepEqual(page.rows(), [1, 2, 3].map(number));
        assert.ok(page.times.slice(1).every((at, i) => at - page.times[i] >= 2000));
        assert.doesNotMatch(page.panel(), /中止|未尝试/);
      }
    }
  });

  test(prefix + ' L04 已打开物流页只读当前卡片，复用不再请求订单详情，主动重读保留来源', async () => {
    const page = fixture(mod, delivery(1, details(1)) + cards(1), 'https://www.amazon.com/progress-tracker/test');
    page.response = () => ({ body: price });
    await page.read();
    assert.deepEqual(page.log, ['/gp/your-account/order-details']);
    assert.deepEqual(page.rows(), [number(1)]);
    const collected = page.panel().match(/\d\d:\d\d:\d\d/)?.[0];
    assert.ok(collected, 'show original capture time');
    const n = page.writes.length;
    page.advance(60000);
    await page.read();
    assert.equal(page.log.length, 1);
    assert.equal(page.writes.length, n);
    assert.match(page.panel(), /复用/);
    assert.ok(page.panel().includes(collected));
    await page.read(true);
    assert.equal(page.log.length, 2);
    assert.doesNotMatch(page.panel(), /PRIVATE/);
    page.advance(119000);
    await page.read();
    assert.equal(page.log.length, 2);
    page.advance(2000);
    await page.read();
    assert.equal(page.log.length, 3, 'a cache hit must not extend the reuse window');
    page.document.querySelector('.pt-delivery-card-trackingId').textContent = number(2);
    await page.read();
    assert.equal(page.log.length, 4, 'same URL, changed card');
    assert.ok(page.rows().includes(number(2)));
    assert.doesNotMatch(JSON.stringify(page.writes), /PRIVATE|Hello, Sample|<html>/);
  });

  test(prefix + ' L04 页面、登录显示、候选链接和来源隔离，连点不并发', async () => {
    const page = fixture(mod, cards(1));
    await Promise.all([page.read(), page.read()]);
    assert.equal(page.log.length, 1);
    await page.read();
    assert.equal(page.log.length, 1);
    page.context.location.search = '?startIndex=10';
    await page.read();
    assert.equal(page.log.length, 2);
    page.document.getElementById('nav-link-accountList-nav-line-1').textContent = 'Hello, Other';
    await page.read();
    assert.equal(page.log.length, 3);
    page.document.querySelector('[data-order-id] a').href = '/progress-tracker/2';
    await page.read();
    assert.equal(page.log.length, 4);
    if (mod) {
      page.alias().value = 'B';
      await page.read();
      assert.equal(page.log.length, 5);
      assert.equal(page.values['mod-source'], 'B');
      page.values['mod-offline-v1'].packs = [];
      await page.read();
      assert.equal(page.log.length, 6);
    }
  });

  test(prefix + ' L05 限流、登录和验证页中断，保留已完成结果，未尝试计数准确', async () => {
    for (const stop of [
      ...[401, 403, 429, 503].map(status => ({ status })),
      { url: 'https://www.amazon.com/ap/signin?token=PRIVATE' },
      { url: 'https://www.amazon.com/ax/claim/verify/checkpoint/test' },
      { body: '<h4>Check the box to continue.</h4><label><input type="checkbox">I am human</label>' },
      { body: '<h1>Robot Check</h1>' }, { body: '<form action="/errors/validateCaptcha"><input id="captchacharacters"></form>' },
      { body: '<form name="signIn"><input id="ap_email"></form>' }, { body: '<h1>Too Many Requests</h1>' },
      { body: '<p>Sorry, we just need to make sure you’re not a robot.</p>' },
      { url: 'https://other.invalid/different' }, { interrupted: true },
    ]) {
      const page = fixture(mod, cards(4));
      page.response = path => {
        if (path === '/progress-tracker/1') return { body: delivery(1) };
        if (stop.interrupted) throw new Error('PRIVATE');
        return stop;
      };
      await page.read();
      assert.equal(page.log.length, 2, JSON.stringify(stop));
      assert.deepEqual(page.rows(), [number(1)]);
      assert.match(page.panel(), /未尝试\s*2/);
      assert.doesNotMatch(page.panel(), /PRIVATE/);
    }
  });

  test(prefix + ' L05 订单详情受限不继续后面的订单或物流页，不缓存半成品', async () => {
    for (const stop of [{ status: 503 }, { body: '<form action="/ap/signin"></form>' }]) {
      const page = fixture(mod, cards(3));
      page.response = path => path.includes('order-details') ? stop :
        { body: delivery(1, details(1) + details(2)) };
      await page.read();
      assert.deepEqual(page.log, ['/progress-tracker/1', '/gp/your-account/order-details']);
      assert.deepEqual(page.rows(), []);
      assert.match(page.panel(), /未尝试\s*2/);
      page.response = p => ({ body: delivery(Number(p.split('/').pop())) });
      await page.read();
      assert.equal(page.log.length, 5);
    }
  });

  test(prefix + ' L05 404 单页继续，重复订单失败不自动重试，失败范围不复用', async () => {
    const page = fixture(mod, cards(3));
    page.response = p => /order-details|\/2$/.test(p) ? { status: 404 } :
      { body: delivery(Number(p.split('/').pop()), details(1)) };
    await page.read();
    assert.deepEqual(page.log, ['/progress-tracker/1', '/gp/your-account/order-details',
      '/progress-tracker/2', '/progress-tracker/3']);
    assert.deepEqual(page.rows(), mod ? [] : [number(1), number(3)]);
    assert.match(page.panel(), /404/);
    await page.read();
    assert.equal(page.log.length, 8);
  });

  test(prefix + ' L05 已打开页面出现挑战时不复用成功结果，不发请求', async () => {
    const page = fixture(mod, cards(2));
    await page.read();
    page.document.body.insertAdjacentHTML('afterbegin', '<form action="/errors/validateCaptcha"></form>');
    await page.read();
    assert.equal(page.log.length, 2);
    assert.match(page.panel(), /验证|限制/);
  });

  test(prefix + ' L05 读取中切换账号或返回其他账号 HTML 时阻止继续，既有记录不变', async () => {
    for (const mutate of [false, true]) {
      const page = fixture(mod, cards(3));
      page.response = () => {
        if (mutate) page.document.getElementById('nav-link-accountList-nav-line-1').textContent = 'Hello, Changed';
        return { body: account.replace('Sample', 'Changed') + delivery(1, details(1)) };
      };
      await page.read();
      assert.equal(page.log.length, 1);
      assert.deepEqual(page.rows(), []);
      assert.match(page.panel(), /未尝试\s*2/);
    }
  });

  test(prefix + ' L04 主动重读失败，原结果可复核，下一次采集不自动恢复失败范围', async () => {
    const page = fixture(mod, cards(2));
    await page.read();
    page.response = () => ({ status: 429 });
    await page.read(true);
    assert.match(page.panel(), /未尝试\s*1/);
    if (!mod) {
      const previous = [...page.document.querySelectorAll('button')].find(b => b.textContent === '查看上次成功结果');
      assert.ok(previous);
      await previous.onclick({});
      assert.match(page.panel(), /复用/);
    }
    assert.deepEqual(page.rows(), [number(1), number(2)]);
    assert.equal(page.log.length, 3);
    page.response = path => ({ body: delivery(Number(path.split('/').pop())) });
    await page.read();
    assert.equal(page.log.length, 5);
  });

  test(prefix + ' L05 登录引导、限流提示、验证表单及异常 HTTP 的验证页面均停止', async () => {
    for (const response of [
      { body: account.replace('Sample', 'Sign in') + delivery(1) },
      { body: '<section><h1>Amazon.com: Sign-In</h1></section>' },
      { body: '<section><h1>Access Denied</h1></section>' },
      { body: '<div>Automated access to Amazon data</div>' },
      { body: '<main><p>Rate limit exceeded. Try again later.</p></main>' },
      { body: '<form action="/ap/signin"><input type="password" /></form>' },
      { body: '<main><p>Sorry, we just need to make sure <b>you’re not a robot.</b></p></main>' },
      { body: '<main><h3>Security check</h3></main>' },
      { body: '<form action="/errors/validateCaptcha"></form>', status: 404 },
      { body: '<div id="auth-mfa-form"><input name="otpCode"></div>' },
      { body: '<section><p>Enter the characters you see in this image:</p></section>' },
    ]) {
      const page = fixture(mod, cards(2));
      page.response = () => response;
      await page.read();
      assert.equal(page.log.length, 1);
      assert.match(page.panel(), /未尝试\s*1/);
      assert.deepEqual(page.rows(), []);
    }
  });

  test(prefix + ' L04 重复成功订单只请求一次，不读取本地固定按钮的提示文字', async () => {
    const page = fixture(mod, cards(2));
    page.response = p => ({ body: p.includes('order-details') ? price :
      delivery(Number(p.split('/').pop()), details(1)) });
    await page.read();
    await page.read();
    assert.deepEqual(page.log, ['/progress-tracker/1', '/gp/your-account/order-details', '/progress-tracker/2']);
    assert.deepEqual(page.rows(), [number(1), number(2)]);
  });

  test(prefix + ' L04 跨页面不同文档与身份、登录或检查点路径不允许复用', async () => {
    for (const url of ['/ap/signin', '/ap/cvf', '/checkpoint/verify']) {
      const page = fixture(mod, cards(1));
      await page.read();
      page.context.location = new URL(url, history);
      await page.read();
      assert.equal(page.log.length, 1);
      assert.match(page.panel(), /验证|限制/);
    }
  });

  test(prefix + ' L04 不经用户操作不采集，缺少可靠指纹时关闭复用', async () => {
    const page = fixture(mod, cards(1));
    delete page.context.crypto;
    assert.deepEqual(page.log, []);
    await page.read();
    await page.read();
    assert.equal(page.log.length, 2);
  });

  test(prefix + ' 已打开的包裹页缺号或多卡时，不能重读原页或采集推荐的订单', async () => {
    for (const body of ['<p>Preparing to ship</p>', delivery(1) + delivery(2), '<span class="pt-delivery-card-trackingId">TBA</span>']) {
      const page = fixture(mod, body + cards(2), 'https://www.amazon.com/progress-tracker/package?orderId=' + order(6));
      await page.read();
      assert.deepEqual(page.log, []);
      assert.deepEqual(page.rows(), []);
    }
  });

  test(prefix + ' L04 物流页无订单链接时零请求，离开页面后返回不自动使用旧快照', async () => {
    const tracker = fixture(mod, delivery(1), 'https://www.amazon.com/gp/progress-tracker/test');
    await tracker.read();
    assert.deepEqual(tracker.log, []);
    assert.deepEqual(tracker.rows(), [number(1)]);
    const page = fixture(mod, cards(1));
    await page.read();
    page.listeners.get('pagehide')?.({});
    await page.read();
    assert.equal(page.log.length, 2);
  });
}

test('MOD 80 条以后保留正常读取，单页 404 后继续且不会重复写入失败包裹', async () => {
  const page = fixture(true, cards(84));
  page.response = path => path.endsWith('/82') ? { status: 404 } :
    { body: delivery(Number(path.split('/').pop())) };
  await page.read();
  assert.equal(page.log.length, 84);
  assert.equal(page.rows().length, 83);
  assert.equal(page.rows().at(-1), number(84));
  assert.match(page.panel(), /404/);
});

test('主助手读数时间、复用提示和受限提示支持繁体和英文', async () => {
  for (const [language, reused, stopped] of [['zh-TW', /重複使用/, /未嘗試/], ['en', /Reused/, /Not attempted/]]) {
    const page = fixture(false, cards(2), history, language);
    await page.read();
    await page.read();
    assert.match(page.panel(), reused);
    page.response = () => ({ status: 403 });
    await page.read(true);
    assert.match(page.panel(), stopped);
  }
});

test('MOD L05 详情 404 或缺价不写半份数据，后续成功能补读，已核对数据保留', async () => {
  for (const failure of [{ status: 404 }, { body: '<h1>Order details</h1>' }]) {
    const page = fixture(true, cards(2));
    let error = true;
    page.response = (path, url) => {
      if (path.includes('order-details')) return error && url.searchParams.get('orderID') === order(1)
        ? failure : { body: price };
      const i = Number(path.split('/').pop());
      return { body: delivery(i, details(i)) };
    };
    await page.read();
    assert.deepEqual(page.rows(), [number(2)], 'a separate complete package is still saved');
    assert.match(page.panel(), /本次未保存/);
    error = false;
    await page.read();
    assert.deepEqual(page.rows().sort(), [number(1), number(2)]);
    const previous = structuredClone(page.values['mod-offline-v1']);
    error = true;
    await page.read(true);
    assert.deepEqual(page.values['mod-offline-v1'], previous);
    assert.match(page.panel(), /本次未保存/);
  }
});

test('主助手 L05 详情没有可核对价格时保留单号和未识别状态，重新读取可补缺', async () => {
  const page = fixture(false, cards(1));
  let valid = false;
  page.response = path => ({ body: path.includes('order-details') ?
    (valid ? price : '<h1>Order details</h1>') : delivery(1, details(1)) });
  await page.read();
  assert.deepEqual(page.rows(), [number(1)]);
  assert.match(page.panel(), /待识别/);
  valid = true;
  await page.read();
  assert.equal(page.log.length, 4);
  assert.match(page.panel(), /\$32\.00/);
});

test('MOD L05 订单明细可读但同款多价或无匹配时保留包裹，后续补全并阻止退化', async () => {
  for (const uncertain of ['prices', 'unmatched']) {
    const page = fixture(true, cards(1));
    let resolved = false;
    page.response = (path, url) => {
      if (!path.includes('order-details')) return { body: delivery(1, details(1) + details(2)) };
      if (!resolved && uncertain === 'unmatched') return { body: price.replaceAll('B000000001', 'B000000002') };
      if (!resolved && url.searchParams.get('orderID') === order(2)) return { body: price.replace('$32.00', '$35.00') };
      return { body: price };
    };
    await page.read();
    const pack = () => page.values['mod-offline-v1'].packs[0];
    assert.deepEqual(page.rows(), [number(1)]);
    assert.deepEqual(pack().orders, [order(1), order(2)]);
    assert.equal(pack().amount, null);
    assert.equal(pack().items[0].price, null);
    assert.equal(pack().items[0].asin, 'B000000001');
    assert.equal(pack().items[0].name, 'Example tablet');
    assert.equal(pack().items[0].quantity, 1);
    assert.equal(pack().review, true);
    assert.match(page.panel(), /金额待识别/);
    resolved = true;
    await page.read();
    assert.equal(pack().amount, 32);
    assert.equal(pack().items[0].price, 32);
    assert.equal(pack().review, false);
    const verified = structuredClone(pack());
    resolved = false;
    await page.read(true);
    assert.deepEqual(pack(), verified);
    assert.match(page.panel(), /金额待识别/);
  }
});

test('MOD 同一 ASIN 只有价格冲突时保留唯一订单名称，不能从不同名称中任取一项', async () => {
  for (const different of [false, true]) {
    const page = fixture(true, cards(1));
    page.response = (path, url) => {
      if (!path.includes('order-details')) return {
        body: delivery(1, details(1) + details(2)).replace('alt="Example tablet"', 'alt="B000000001"'),
      };
      if (url.searchParams.get('orderID') === order(1)) return { body: price };
      return { body: price.replace('$32.00', '$35.00').replaceAll('Example tablet', different ? 'Other' : 'Example tablet') };
    };
    await page.read();
    const [pack] = page.values['mod-offline-v1'].packs;
    assert.equal(pack.items[0].name, different ? '' : 'Example tablet');
    assert.equal(pack.items[0].price, null);
    assert.equal(pack.amount, null);
    assert.equal(pack.review, true);
  }
});

function offlineMerge() {
  const src = fs.readFileSync(require.resolve('../mod-reconcile.user.js'), 'utf8');
  const context = {};
  vm.runInNewContext(src.split('// Browser UI and userscript storage')[0] + 'globalThis.merge=merge;})();', context);
  return (first, second) => structuredClone(context.merge([first], [second]));
}

const unknown = {
  source: 'A', tracking: number(1), orders: [order(1), order(2)], review: true, amount: null,
  destination: '123 TEST RD UNIT C5 SAMPLE DE 19701',
  items: [
    { asin: 'B000000001', name: 'One', quantity: 2, price: null },
    { asin: 'B000000002', name: 'Two', quantity: 1, price: 3.12 },
  ],
};
const priced = {
  ...unknown, orders: unknown.orders.slice().reverse(), review: false, amount: 8.10,
  items: [unknown.items[1], { ...unknown.items[0], name: 'Updated', price: 2.49 }],
};

test('MOD 仅在相同来源、订单集合和逐行 ASIN 件数一致时按美分补全缺价，不改原记录和商品名称', () => {
  const merge = offlineMerge();
  const before = structuredClone(unknown);
  const [filled] = merge(unknown, priced);
  assert.deepEqual(unknown, before);
  assert.deepEqual(filled.orders, unknown.orders);
  assert.equal(filled.items[0].name, 'One');
  assert.equal(filled.items[0].price, 2.49);
  assert.equal(filled.items[1].price, 3.12);
  assert.equal(filled.review, false);
  assert.equal(filled.amount, 8.10);
  assert.deepEqual(merge(filled, unknown), [filled]);
  assert.deepEqual(merge(filled, priced), [filled]);
  assert.deepEqual(merge(unknown, { ...priced, source: 'B' }).map(p => p.amount), [null, 8.10]);
  assert.deepEqual(merge(unknown, { ...priced, tracking: number(2) }).map(p => p.amount), [null, 8.10]);
});

test('MOD 订单、数量、已知价或地址冲突及总价不可核实时拒绝补全，不覆盖旧数据', () => {
  const merge = offlineMerge();
  for (const change of [
    p => { p.orders = [order(1)]; },
    p => { p.orders = [order(1), order(1)]; },
    p => { p.items[0].price = 3.13; p.amount = 8.11; },
    p => { p.items[1].price = 2.489; },
    p => { p.items[1].quantity = 1; p.amount = 5.61; },
    p => { p.items[1].asin = 'B000000004'; },
    p => { p.items[1].asin = ''; },
    p => { p.destination = '123 TEST RD UNIT C27 SAMPLE DE 19701'; },
    p => { p.amount = 8.11; },
    p => { p.amount = 8.101; },
    p => { p.amount = null; },
    p => { p.review = true; },
    p => { p.items[1].price = Number.MAX_SAFE_INTEGER; },
    p => { p.items[1].quantity = null; },
    p => { p.items.push({ ...p.items[1] }); p.amount = 13.08; },
  ]) {
    const next = structuredClone(priced);
    change(next);
    assert.throws(() => merge(unknown, next), /冲突|无效/);
    assert.equal(unknown.amount, null);
  }
  assert.throws(() => merge({ ...unknown, orders: [] }, { ...priced, orders: [] }), /冲突/);
  assert.throws(() => merge({ ...unknown, amount: 5 }, priced), /冲突/);
  const repeated = { ...unknown, items: [unknown.items[0], unknown.items[0]] };
  const sameId = { ...priced, items: [priced.items[1], priced.items[1]], amount: 9.96 };
  assert.equal(merge(repeated, sameId)[0].amount, 9.96);
  const mixed = { ...sameId, items: [priced.items[1], { ...priced.items[1], price: 2.50 }], amount: 9.98 };
  assert.throws(() => merge(repeated, mixed), /冲突/);
});

test('物流面板最小化可从启动按钮原位恢复，保留筛选与勾选，不重扫', async () => {
  const page = fixture(false, cards(2));
  await page.read();
  const panel = page.document.querySelector('#amazon-tracking-assistant-panel');
  const find = name => [...panel.querySelectorAll('button')].find(b => b.textContent === name);
  const first = panel.querySelector('tbody input');
  first.checked = false;
  first.onchange();
  const filter = panel.querySelector('[data-role="filter"]');
  filter.value = 'TBA';
  const before = [...page.log];
  find('最小化').click();
  assert.equal(panel.hidden, true);
  await page.read();
  assert.deepEqual(page.log, before);
  assert.equal(panel.hidden, false);
  assert.equal(panel.querySelector('[data-role="filter"]').value, 'TBA');
  assert.equal(panel.querySelector('tbody input').checked, false);
  find('靠边').click();
  assert.match(panel.style.width, /550px/);
  find('展开').click();
  assert.match(panel.style.width, /1160px/);
  find('关闭').click();
  assert.equal(panel.isConnected, false);
  assert.equal([...page.document.querySelectorAll('button')].some(b => b.textContent.startsWith('还原 · ')), false);
});

test('Amazon 对账窗口最小化和靠边均释放原站交互，恢复不取消输入或重读', () => {
  const page = fixture(true, cards(1));
  const scope = page.shadow();
  const modal = scope.querySelector('dialog');
  const panel = modal.querySelector('section');
  modal.showModal = () => { modal.open = true; };
  modal.close = () => { modal.open = false; modal.onclose(); };
  const find = name => [...scope.querySelectorAll('button')].find(b => b.textContent.startsWith(name));
  page.document.querySelector('[slot="launcher"]').click();
  assert.ok(modal.open);
  const alias = page.alias();
  alias.value = 'Example';
  find('最小化').click();
  assert.ok(!modal.open && panel.hidden);
  find('还原 · ').click();
  assert.ok(modal.open && !panel.hidden);
  find('靠边').click();
  assert.ok(!modal.open && modal.classList.contains('fallback') && !panel.hidden);
  find('最小化').click();
  find('还原 · ').click();
  assert.ok(!modal.open && !panel.hidden);
  find('展开').click();
  assert.ok(modal.open && !modal.classList.contains('fallback'));
  assert.equal(page.alias().value, 'Example');
  find('关闭').click();
  assert.ok(panel.hidden && !modal.open);
  assert.deepEqual(page.log, []);
  assert.deepEqual(page.writes, []);
});
