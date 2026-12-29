'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { parseHTML } = require('linkedom');

const source = readFileSync(require.resolve('../apps/desktop/mod-assist.user.js'), 'utf8');
function fixture() {
  const { document } = parseHTML('<html><body><a>Sign out</a><form><input value="untouched"></form></body></html>');
  const location = { origin: 'https://www.maxoutdeals.com', pathname: '/p/it@deals/_fast/130/' };
  const roots = [], listeners = new Map(), events = [];
  const create = document.createElement.bind(document);
  document.createElement = tag => {
    const element = create(tag);
    const attach = element.attachShadow.bind(element);
    element.attachShadow = options => {
      assert.equal(options.mode, 'closed');
      const root = attach(options);
      roots.push(root);
      return root;
    };
    return element;
  };
  for (const event of ['input', 'change', 'click', 'submit']) document.addEventListener(event, () => events.push(event));
  document.querySelector('a').getClientRects = () => [{}];
  const context = {
    location, document, innerWidth: 800, innerHeight: 600, getComputedStyle: () => ({}),
    requestAnimationFrame: fn => fn(), addEventListener: (key, fn) => listeners.set(key, fn),
    removeEventListener: (key, fn) => { if (listeners.get(key) === fn) listeners.delete(key); },
    MutationObserver: class { constructor(fn) { context.refresh = fn; } observe() {} },
    ResizeObserver: class {
      constructor(fn) { context.reflow = fn; }
      observe() {}
      disconnect() { context.disconnected = true; }
    },
  };
  runInNewContext(source, context);
  const [root] = roots;
  const box = root.querySelector('aside');
  const section = root.querySelector('section');
  const grip = root.querySelector('.grip');
  section.getBoundingClientRect = () => ({
    left: parseFloat(section.style.left || '16'), top: parseFloat(section.style.top || '100'),
    width: box.hidden ? 150 : 350, height: box.hidden ? 38 : 480,
  });
  grip.setPointerCapture = id => { context.pointer = id; };
  const press = async (label, isTrusted = true) => {
    const button = [...root.querySelectorAll('button')].find(node => node.textContent === label && !node.hidden);
    assert.ok(button, label);
    await button.onclick({ isTrusted });
  };
  return { context, listeners, roots, root, box, section, grip, press, events };
}

test('MOD 原站辅助最小化恢复保留两个输入，关闭清空，不改动网站表单', async () => {
  const { root, press, box, events, context } = fixture();
  await press('MOD 原站辅助', false);
  assert.equal(box.hidden, true);
  await press('MOD 原站辅助');
  const [qty, tracking] = root.querySelectorAll('textarea');
  qty.value = '2';
  tracking.value = 'TBA000000000001';
  await press('最小化', false);
  assert.equal(box.hidden, false);
  await press('最小化');
  assert.equal(box.hidden, true);
  assert.equal(root.querySelector('[aria-controls]').getAttribute('aria-expanded'), 'false');
  await press('恢复 MOD 辅助');
  assert.equal(box.hidden, false);
  assert.deepEqual([qty.value, tracking.value], ['2', 'TBA000000000001']);
  await press('关闭');
  await press('MOD 原站辅助');
  assert.deepEqual([qty.value, tracking.value], ['', '']);
  assert.equal(context.document.querySelector('form input').value, 'untouched');
  assert.deepEqual(events, []);
});

test('标题栏和最小化手柄可移动，保留抓取偏移，手势结束、缩放与恢复时仍在窗口内', async () => {
  const { context, listeners, section, grip, press } = fixture();
  const pointer = { button: 0, isPrimary: true, pointerId: 8, isTrusted: true, clientX: 30, clientY: 115 };
  const at = (x, y) => assert.deepEqual([section.style.left, section.style.top], [x + 'px', y + 'px']);
  grip.onpointerdown({ ...pointer, isTrusted: false });
  grip.onpointerdown({ ...pointer, button: 1 });
  assert.equal(context.pointer, undefined);
  grip.onpointerdown(pointer);
  assert.equal(context.pointer, 8);
  grip.onpointermove({ ...pointer, clientX: 90, clientY: 135 });
  at(76, 120);
  grip.onpointermove({ ...pointer, clientX: 990, clientY: 990 });
  grip.onpointerup(pointer);
  grip.onclick({ isTrusted: true, detail: 1 });
  at(650, 562);
  await press('MOD 原站辅助');
  context.reflow();
  at(450, 120);
  context.innerWidth = 480;
  listeners.get('resize')();
  at(130, 120);
  grip.onpointerdown(pointer);
  grip.onpointermove({ ...pointer, clientX: -500, clientY: -500 });
  grip.onpointercancel(pointer);
  grip.onpointermove({ ...pointer, clientX: 500 });
  at(0, 0);
  await press('最小化');
  const key = key => grip.onkeydown({ key, isTrusted: true, preventDefault() {} });
  key('ArrowDown');
  at(0, 16);
  grip.onclick({ isTrusted: true, detail: 0 });
  at(314, 16);
  key('Home');
  assert.ok(!section.style.left && !section.style.top && !section.style.bottom);
});

test('离开会员页时清空最小化草稿并解除位置监听，不在登录页保留面板', async () => {
  const { context, press, roots, root, listeners, section } = fixture();
  await press('MOD 原站辅助');
  const field = root.querySelector('textarea');
  field.value = '2';
  await press('最小化');
  context.location.pathname = '/p/login/';
  context.refresh();
  assert.equal(field.value, '');
  assert.equal(section.isConnected, false);
  assert.equal(context.disconnected, true);
  assert.equal(listeners.size, 0);
  assert.equal(roots.length, 1);
});
