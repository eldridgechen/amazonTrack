'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');

function standalone(file) {
  const src = fs.readFileSync(require.resolve('../' + file), 'utf8');
  const offset = src.indexOf('  function floatingPanel(');
  assert.ok(offset > 0);
  return src.slice(offset, src.indexOf('\n  }\n', offset) + 5);
}

test('两份独立脚本的拖拽、方向键、边界、还原和释放行为一致', () => {
  const helper = standalone('amazon-tracking-assistant.user.js');
  assert.equal(standalone('mod-reconcile.user.js'), helper);
  const { document } = parseHTML('<html><body><section><header><strong>Test</strong><button>Close</button></header></section></body></html>');
  let resize;
  const window = { innerWidth: 1200, innerHeight: 780,
    addEventListener: (name, cb) => { if (name === 'resize') resize = cb; },
    removeEventListener: (name, cb) => { if (name === 'resize' && cb === resize) resize = null; } };
  const panel = document.querySelector('section');
  const heading = panel.querySelector('strong');
  panel.style.left = '40px';
  panel.style.top = '60px';
  const rect = node => () => ({ left: parseFloat(node.style.left) || 20, top: parseFloat(node.style.top) || 30, width: 400, height: 300 });
  panel.getBoundingClientRect = rect(panel);
  const create = vm.runInNewContext(helper + '\nfloatingPanel', { document, window });
  const view = create(panel, document.body, () => 'Test', { right: '20px' });
  view.bind(panel.querySelector('header'), heading, panel.querySelector('button'));
  const event = { pointerId: 1, button: 0, clientX: 50, clientY: 70, preventDefault() {}, stopPropagation() {} };
  heading.onpointerdown(event);
  heading.onpointermove({ ...event, pointerId: 2, clientX: 500 });
  assert.equal(panel.style.left, '40px');
  heading.onpointermove({ ...event, clientX: 510, clientY: -3 });
  assert.equal(panel.style.left, '500px');
  assert.equal(panel.style.top, '6px');
  heading.onpointerup(event);
  heading.onpointermove(event);
  heading.onkeydown({ ...event, key: 'ArrowRight' });
  assert.equal(panel.style.left, '524px');
  window.innerWidth = 780;
  resize();
  assert.equal(panel.style.left, '374px');
  heading.onkeydown({ ...event, key: 'Home' });
  assert.equal(panel.style.left, '40px');
  const bar = document.body.lastElementChild;
  bar.getBoundingClientRect = rect(bar);
  panel.querySelectorAll('button')[1].click();
  const grip = bar.querySelector('span');
  grip.onpointerdown(event);
  grip.onpointermove({ ...event, clientX: 1000, clientY: 1000 });
  assert.equal(bar.style.left, '374px');
  assert.equal(bar.style.top, '474px');
  bar.querySelector('button').click();
  assert.equal(panel.hidden, false);
  view.dispose();
  assert.equal(resize, null);
  assert.equal(bar.isConnected, false);
});
