import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../js/pages/store-orders.js', import.meta.url), 'utf8');

test('store-orders không gọi endpoint bookings không tồn tại', () => {
  assert.equal(/\/bookings\/\$\{orderId\}\/status/.test(source), false, '/status không được gọi');
  assert.equal(
    /\/bookings\/\$\{orderId\}\/reschedule-decision/.test(source),
    false,
    'reschedule-decision không được gọi'
  );
});

test('store-orders thông báo tính năng chưa khả dụng', () => {
  assert.ok(source.includes('Tính năng chưa khả dụng'));
});

test('store-orders hiển thị eKYC theo dữ liệu và chỉ che CCCD khi đạt', () => {
  assert.equal(source.includes('eKYC Chip Đạt Chuẩn'), false);
  assert.ok(source.includes('getEkycInfo'));
  assert.ok(source.includes("status === 'pass' && order.cccd"));
  assert.ok(source.includes('${ekyc.cccd}'));
});
