const assert = require('node:assert/strict');

const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../amazon-tracking-assistant.user.js'), 'utf8');
const end = source.lastIndexOf("  window.addEventListener('languagechange'");
assert.ok(end > 0);
const { normalizeTracking, trackingFromDeliveryCard, modelName } = vm.runInNewContext(
  source.slice(0, end) + 'return { normalizeTracking, trackingFromDeliveryCard, modelName };})();',
  { localStorage: { getItem: () => null }, navigator: { languages: ['zh-CN'] } });
const trackingFromField = textContent => trackingFromDeliveryCard({
  querySelectorAll: selector => selector === '.pt-delivery-card-trackingId' ? [{ textContent }] : [],
});

assert.equal(trackingFromField('Tracking ID: TBA334859946912SEE'), 'TBA334859946912');
assert.equal(trackingFromField('Tracking ID: 1Z999AA10123456784'), '1Z999AA10123456784');
assert.equal(trackingFromField('TBA334859946912SEE'), 'TBA334859946912');
assert.equal(normalizeTracking('1Z999AA10123456784SEE'), '1Z999AA10123456784SEE');
assert.equal(modelName('iPad Air 11-inch M4'), 'iPad Air M4');
assert.equal(modelName('Apple 2026 MacBook Air 13-inch Laptop with M5 chip'), 'MacBook Air 13');
assert.equal(modelName('Apple 2026 MacBook Air 15-inch Laptop with M5 chip'), 'MacBook Air 15');
assert.equal(modelName('Apple 2026 Mac mini desktop computer M6 chip'), 'Mac mini M6');
assert.equal(modelName('Protective case for MacBook Air 13-inch'), 'Protective case for MacBook Air 13-inch');
assert.deepEqual([...new Set('Order 111-2222222-3333333 and 444-5555555-6666666'.match(/\b\d{3}-\d{7}-\d{7}\b/g))], ['111-2222222-3333333', '444-5555555-6666666']);
console.log('critical parsing checks passed');
