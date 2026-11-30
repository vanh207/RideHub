import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

for (const rel of ['../profile.html', '../pages/profile.html']) {
  const source = readFileSync(new URL(rel, import.meta.url), 'utf8');
  const avatarHandler = source.match(/getElementById\("profileAvatarInput"\)[\s\S]{0,900}/)?.[0] || '';

  test(`${rel}: avatar không bị đọc thành data URL`, () => {
    assert.equal(/readAsDataURL\(f\)/.test(avatarHandler), false);
    assert.equal(/avatarUrl:\s*reader\.result/.test(avatarHandler), false);
  });

  test(`${rel}: avatar dùng object URL trong phiên và chỉ lưu metadata`, () => {
    assert.match(avatarHandler, /URL\.createObjectURL\(f\)/);
    assert.match(avatarHandler, /avatarUrl:\s*["']{2}/);
    assert.match(source, /isDisplayableAvatarUrl/);
  });

  test(`${rel}: legacy avatar base64/blob được dọn khi load`, () => {
    assert.match(source, /legacy\.startsWith\("data:"\) \|\| legacy\.startsWith\("blob:"\)/);
    assert.match(source, /AuthRBAC\.updateProfile\(\{ avatarUrl: "" \}\)/);
  });
}
