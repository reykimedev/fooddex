import assert from 'node:assert/strict';
import { test } from 'node:test';
import { barcodeModules, barRuns } from './barcode.ts';

test('EAN-13 modules', () => {
  // 4006381333931: a widely used EAN-13 example.
  const m = barcodeModules('4006381333931')!;
  assert.equal(m.length, 95);
  assert.ok(m.startsWith('101') && m.endsWith('101') && m.slice(45, 50) === '01010');
  // First digit 4 = LGLLGG: digit 0 in L, digit 0 in G, then 6 in L.
  assert.equal(m.slice(3, 24), '0001101' + '0100111' + '0101111');
  // The right half is the R set: 3 = 1000010.
  assert.equal(m.slice(50, 57), '1000010');
});

test('UPC-A draws as EAN-13 with a leading 0, EAN-8 has 67 modules', () => {
  assert.equal(barcodeModules('036000291452'), barcodeModules('0036000291452'));
  assert.equal(barcodeModules('76242090')!.length, 67);
  assert.equal(barcodeModules('12345'), null);
  assert.equal(barcodeModules('BOX-F2'), null);
});

test('bar runs', () => {
  assert.deepEqual(barRuns('1011001110'), [[0, 1], [2, 2], [6, 3]]);
});
