import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lookupOff, offDraft } from './offLookup.ts';

const answer = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;

test('an Open Food Facts product fills the New product form as the server would', () => {
  const d = offDraft({
    product_name: 'Sample oat drink',
    product_name_de: 'Beispiel Haferdrink',
    brands: 'Example Brand, Other',
    quantity: '6 x 1,5 l',
    categories_tags: ['en:beverages', 'en:refrigerated-foods'],
    labels_tags: ['en:vegan'],
    allergens_tags: ['en:gluten'],
    nutriments: { 'energy-kcal_100g': 45.123, sugars_100g: 4, fat_100g: 'x' },
    nutriscore_grade: 'B',
    nova_group: 3,
  })!;
  assert.equal(d.name, 'Beispiel Haferdrink 6 x 1,5 l');
  assert.equal(d.brand, 'Example Brand');
  assert.equal(d.category, 'Drinks');
  assert.deepEqual([d.package_amount, d.package_unit, d.pack_count], [1.5, 'l', 6]);
  assert.equal(d.form, 'chilled');
  assert.deepEqual(d.labels, ['en:vegan']);
  assert.deepEqual(d.nutrition, { energy_kcal: 45.12, sugars: 4 });
  assert.equal(d.nutriscore, 'b');
  assert.equal(d.nova, 3);
  // Units the form doesn't offer are turned into one it does.
  assert.deepEqual([offDraft({ product_name: 'Cream', product_quantity: '2.5', product_quantity_unit: 'dl' })!.package_amount, 'ml'], [250, 'ml']);
  assert.equal(offDraft({ product_name: 'Cream', quantity: '25 cl' })!.package_unit, 'ml');
  assert.equal(offDraft({ brands: 'No name' }), null);
});

test('asking Open Food Facts from the phone fails quietly', async () => {
  const seen: string[] = [];
  const ok = (async (url: string) => {
    seen.push(url);
    return new Response(JSON.stringify({ status: 1, product: { product_name: 'Sample jam', quantity: '350 g' } }));
  }) as unknown as typeof fetch;
  const d = await lookupOff('4000000000006', { fetch: ok, baseUrl: 'https://off.example' });
  assert.equal(d?.name, 'Sample jam 350 g');
  assert.deepEqual([d?.package_amount, d?.package_unit], [350, 'g']);
  assert.ok(seen[0].startsWith('https://off.example/api/v2/product/4000000000006.json?fields='));

  assert.equal(await lookupOff('4000000000006', { fetch: answer({ status: 0 }) }), null);
  assert.equal(await lookupOff('4000000000006', { fetch: answer({}, 404) }), null);
  assert.equal(await lookupOff('4000000000006', { fetch: (async () => { throw new TypeError('Network request failed'); }) as typeof fetch }), null);
  assert.equal(await lookupOff('not-a-code', { fetch: ok }), null);
  assert.equal(seen.length, 1);
});
