import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  calculatePlatformFee,
  calculateNetRevenue,
  resolvePlatformFeePercent,
} = require('../js/lib/store-revenue-logic.js');

test('store revenue fee calculation follows the backend policy percentage', () => {
  const percent = resolvePlatformFeePercent({ platform_fee_percent: 12 });
  assert.equal(percent, 12);
  assert.equal(calculatePlatformFee(1000, percent), 120);
  assert.equal(calculateNetRevenue(1000, percent), 880);
});

test('store revenue fee calculation uses the documented fallback when policy is absent or invalid', () => {
  for (const summary of [undefined, {}, { platform_fee_percent: 'invalid' }, { platform_fee_percent: 101 }]) {
    const percent = resolvePlatformFeePercent(summary);
    assert.equal(percent, 10);
    assert.equal(calculatePlatformFee(1000, percent), 100);
  }
});
