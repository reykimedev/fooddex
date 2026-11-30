import assert from 'node:assert/strict';
import test from 'node:test';
import { code128Modules, code128Values, CODE128_PATTERNS, guessCardFormat, isEan13 } from './cards.ts';

test('every Code 128 pattern is 11 modules wide (the stop 13) and unique', () => {
  assert.equal(CODE128_PATTERNS.length, 107);
  CODE128_PATTERNS.forEach((p, v) => {
    const width = [...p].reduce((s, w) => s + Number(w), 0);
    assert.equal(width, v === 106 ? 13 : 11, `value ${v}`);
  });
  assert.equal(new Set(CODE128_PATTERNS).size, 107);
});

test('Code 128 values and check symbol', () => {
  // "PJJ123C" in set B: start 104, P=48 J=42 J=42 1=17 2=18 3=19 C=35.
  // Check: (104 + 48·1 + 42·2 + 42·3 + 17·4 + 18·5 + 19·6 + 35·7) mod 103 = 879 mod 103 = 55.
  assert.deepEqual(code128Values('PJJ123C'), [104, 48, 42, 42, 17, 18, 19, 35, 55, 106]);
  // An even run of digits packs two per symbol in set C.
  assert.deepEqual(code128Values('123456')?.slice(0, 4), [105, 12, 34, 56]);
  assert.equal(code128Values('Zürich'), null);
});

test('modules start with a bar and are 11 per symbol plus the stop', () => {
  const m = code128Modules('AB12')!;
  assert.equal(m.length, 11 * 6 + 13);
  assert.equal(m[0], '1');
  assert.equal(m.slice(-2), '11');
});

test('card formats: EAN-13 when the check digit fits, QR when scanned as one', () => {
  assert.ok(isEan13('4006381333931'));
  assert.ok(!isEan13('4006381333932'));
  assert.equal(guessCardFormat('4006381333931'), 'ean13');
  assert.equal(guessCardFormat('2099 1234'), 'code128');
  assert.equal(guessCardFormat('x', 'qr'), 'qr');
});
