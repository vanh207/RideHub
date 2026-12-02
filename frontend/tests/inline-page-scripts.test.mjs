import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const pageFiles = ['../vehicles.html', '../trips.html'];

for (const pageFile of pageFiles) {
  test(`${pageFile} inline scripts are syntactically valid`, () => {
    const html = fs.readFileSync(new URL(pageFile, import.meta.url), 'utf8');
    const scripts = [...html.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script\s*>/gi)];

    assert.ok(scripts.length > 0, 'expected at least one inline script');
    for (const [index, match] of scripts.entries()) {
      assert.doesNotThrow(
        () => new vm.Script(match[1]),
        `${pageFile} inline script ${index + 1}`,
      );
    }
  });
}

test('vehicle detail module is syntactically valid', () => {
  const source = fs.readFileSync(new URL('../js/pages/vehicle-detail.js', import.meta.url), 'utf8');
  assert.doesNotThrow(() => new vm.Script(source));
});
