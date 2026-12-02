import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../js/pages/store-orders.js', import.meta.url), 'utf8');
const logicSource = readFileSync(new URL('../js/lib/store-orders-logic.mjs', import.meta.url), 'utf8');

test('store-orders không gọi endpoint bookings không tồn tại', () => {
  assert.equal(/\/bookings\/\$\{[^}]+\}\/status/.test(source), false, '/status không được gọi');
  assert.equal(source.includes('reschedule-decision'), false, 'reschedule-decision không được gọi');
});

test('store-orders thông báo tính năng chưa khả dụng', () => {
  assert.ok(source.includes('Tính năng chưa khả dụng'));
});

test('store-orders hiển thị eKYC theo dữ liệu và chỉ che CCCD khi đạt', () => {
  assert.equal(source.includes('eKYC Chip Đạt Chuẩn'), false);
  assert.ok(source.includes('getEkycInfo'));
  assert.ok(source.includes('${escapeHtml(ekyc.cccd)}'));
  assert.ok(logicSource.includes("ekycStatus === 'pass'"));
  assert.ok(logicSource.includes('maskDocumentNumber'));
  assert.equal(source.includes("ekycStatus: 'pass'"), false);
});

test('store-orders tải đúng API cửa hàng và đọc trường orders', () => {
  assert.ok(source.includes('/bookings/store/orders'));
  assert.equal(/fetch\(`\$\{baseUrl\}\/bookings`/.test(source), false);
  assert.ok(source.includes('normalizeStoreOrdersResponse'));
  assert.ok(logicSource.includes('response.orders'));
});

test('store-orders map eKYC và Authorization từ API thật', () => {
  assert.ok(logicSource.includes('customer?.ekyc_status'));
  assert.ok(logicSource.includes('customer?.cccd'));
  assert.ok(source.includes('Authorization'));
  assert.ok(source.includes('AuthRBAC'));
});

test('store-orders labels demonstration data when API is unavailable', () => {
  assert.ok(source.includes('Dữ liệu minh họa · API không khả dụng'));
});
