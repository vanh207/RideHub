import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(
  new URL('../js/pages/admin-policies-audit.js', import.meta.url),
  'utf8'
);

test('admin policies đánh dấu chính sách chưa áp dụng vào runtime', () => {
  assert.ok(source.includes('Chưa áp dụng'));
  assert.ok(source.includes('p.applied === false'));
  assert.ok(source.includes('policy-badge--pending'));
  assert.ok(
    source.includes('chưa được áp dụng vào luồng tính phí'),
    'cần giải thích rõ giá trị chỉ được lưu cấu hình'
  );
});
