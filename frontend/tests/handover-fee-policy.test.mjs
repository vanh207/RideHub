import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const handover = readFileSync(
  new URL('../js/handover.js', import.meta.url),
  'utf8'
);
const dashboard = readFileSync(
  new URL('../js/store_revenue_dashboard.js', import.meta.url),
  'utf8'
);
const dashboardHtml = readFileSync(
  new URL('../pages/store_revenue_dashboard.html', import.meta.url),
  'utf8'
);

test('handover tải đơn giá phí từ policy backend', () => {
  assert.ok(handover.includes('/policies/fees'));
  assert.ok(handover.includes('late_return_fee_per_hour_vnd'));
  assert.ok(handover.includes('over_mileage_fee_per_km_vnd'));
  assert.ok(handover.includes('cleaning_fee_vnd'));
  assert.ok(handover.includes('HO_CONFIG.OVER_MILEAGE_FEE_PER_KM'));
});

test('handover gửi giờ trễ và cờ vệ sinh để backend tự tính phí', () => {
  assert.ok(handover.includes('overtime_hours: Number(ci.overtimeHours) || 0'));
  assert.ok(handover.includes('cleaning_fee_applied: Boolean(ci.cleaningFee)'));
});

test('dashboard dùng tỷ lệ phí nền tảng từ API doanh thu', () => {
  assert.ok(dashboard.includes('platform_fee_percent'));
  assert.ok(dashboard.includes('resData.summary?.platform_fee_percent'));
  assert.ok(dashboard.includes('calculatePlatformFee'));
  assert.equal(/Math\.round\([^\n]*0\.1/.test(dashboard), false);
  assert.ok(dashboardHtml.includes('store-revenue-logic.js'));
  assert.ok(dashboardHtml.includes('id="platformFeeTableHeader"'));
  assert.ok(dashboardHtml.includes('id="platformFeePercentLabel"'));
});
