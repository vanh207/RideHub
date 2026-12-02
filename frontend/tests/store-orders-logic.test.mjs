import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getEkycInfo,
  escapeHtml,
  formatStoreOrderAmount,
  mapEkycCustomer,
  normalizeStoreOrdersResponse,
  safeMediaUrl,
} from '../js/lib/store-orders-logic.mjs';

test('store-order eKYC mapping shows only a masked document for approved customers', () => {
  const mapped = mapEkycCustomer({
    ekyc_status: 'pass',
    cccd: '079201008899',
  });

  assert.equal(mapped.ekycStatus, 'pass');
  assert.equal(mapped.cccd, '********8899');
  assert.notEqual(mapped.cccd, '079201008899');
  assert.equal(getEkycInfo(mapped).label, 'Đã xác thực');
  assert.match(mapEkycCustomer({ ekyc_status: 'pass', cccd: '***-****-8899' }).cccd, /^\*+8899$/);
  assert.equal(mapEkycCustomer({ ekyc_status: 'pass', cccd: '123' }).cccd, '***');
});

test('store-order eKYC labels cover pending, rejected, none, and missing status', () => {
  const cases = [
    { input: { ekyc_status: 'pending', cccd: '079201008899' }, status: 'pending', label: 'Chờ duyệt' },
    { input: { ekyc_status: 'fail', cccd: '079201008899' }, status: 'fail', label: 'Bị từ chối' },
    { input: { ekyc_status: 'none', cccd: '079201008899' }, status: 'none', label: 'Chưa xác thực' },
    { input: { cccd: '079201008899' }, status: 'none', label: 'Chưa xác thực' },
    { input: undefined, status: 'none', label: 'Chưa xác thực' },
  ];

  for (const { input, status, label } of cases) {
    const mapped = mapEkycCustomer(input);
    assert.equal(mapped.ekycStatus, status);
    assert.equal(mapped.cccd, '');
    assert.equal(getEkycInfo(mapped).label, label);
  }
});

test('store-order API response normalization accepts only the orders contract', () => {
  const orders = [{ id: 1 }, { id: 2 }];

  assert.deepEqual(normalizeStoreOrdersResponse({ orders }), orders);
  assert.deepEqual(normalizeStoreOrdersResponse({}), []);
  assert.deepEqual(normalizeStoreOrdersResponse({ items: orders }), []);
  assert.deepEqual(normalizeStoreOrdersResponse({ orders: null }), []);
});

test('dynamic store-order text is escaped before HTML interpolation', () => {
  assert.equal(escapeHtml(`<img src=x onerror='alert(1)'>&`), '&lt;img src=x onerror=&#39;alert(1)&#39;&gt;&amp;');
  assert.equal(safeMediaUrl('javascript:alert(1)'), '');
  assert.equal(safeMediaUrl('https://cdn.example.test/photo.jpg'), 'https://cdn.example.test/photo.jpg');
  assert.equal(formatStoreOrderAmount('100000'), Number(100000).toLocaleString('vi-VN'));
  assert.equal(formatStoreOrderAmount('<img src=x>'), Number(0).toLocaleString('vi-VN'));
});
