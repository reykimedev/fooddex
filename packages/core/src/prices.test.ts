import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProductPrices, formatPrice, parsePrice } from './types.ts';

test('prices are written the Swiss way', () => {
  assert.equal(formatPrice(195).replace(/\s/g, ' '), 'CHF 1.95');
  assert.equal(formatPrice(200, 'CHF', 'en').replace(/\s/g, ' '), 'CHF 2.00');
});

test('typed prices become Rappen', () => {
  assert.equal(parsePrice('1.95'), 195);
  assert.equal(parsePrice('1,95'), 195);
  assert.equal(parsePrice('CHF 2'), 200);
  assert.equal(parsePrice('3.-'), 300);
  assert.equal(parsePrice('0'), null);
  assert.equal(parsePrice('abc'), null);
  assert.equal(parsePrice('1.955'), null);
});

test('the server answer for prices parses', () => {
  const r = ProductPrices.parse({
    product_id: 1,
    estimate: { amount_cents: 192, source: 'own' },
    estimates: [
      { store_id: 2, chain_id: 1, label: 'Migros Altstadt', amount_cents: 190, currency: 'CHF', count: 3, last_on: '2026-11-20', source: 'own' },
      { store_id: null, chain_id: null, label: 'Coop', amount_cents: 210, currency: 'CHF', count: 1, last_on: '2026-11-01', source: 'open_prices' },
    ],
    prices: [{ id: 1, product_id: 1, store_id: 2, chain_id: 1, amount_cents: 190, currency: 'CHF', seen_on: '2026-11-20', discounted: false, source: 'manual' }],
    open_prices: [{ id: 9, amount_cents: 210, currency: 'CHF', seen_on: '2026-11-01', discounted: false, shop: 'Coop', city: null }],
    attribution: 'Open Prices, Open Food Facts (ODbL)',
  });
  assert.equal(r.estimates[1].source, 'open_prices');
});
