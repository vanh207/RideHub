import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const handover = readFileSync(
  new URL('../js/handover.js', import.meta.url),
  'utf8'
);

test('handover tải CCCD đã eKYC từ API có phân quyền', () => {
  assert.ok(handover.includes('/bookings/${bookingId}/customer-identity'));
  assert.ok(handover.includes("Authorization: `Bearer ${token}`"));
  assert.ok(handover.includes('state.contract.customerCCCD = data.document_number'));
  assert.ok(handover.includes('state.contract.identityVerified = true'));
});

test('handover khóa ô CCCD khi đã lấy từ hồ sơ định danh', () => {
  assert.ok(handover.includes("const cccdEl = qs('#coCustCCCD')"));
  assert.ok(handover.includes('cccdEl.readOnly = Boolean(c.identityVerified)'));
});
