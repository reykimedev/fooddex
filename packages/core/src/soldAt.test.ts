import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchChain, soldAt } from './soldAt.ts';
import type { Chain } from './types.ts';

const chain = (id: number, name: string): Chain => ({ id, name, colour: 'mint', stores: [], builtin_key: null, kind: 'supermarket', website: null, new_layout: false });
const chains = [chain(1, 'Migros'), chain(2, 'Coop'), chain(3, 'Coop Pronto'), chain(4, 'Volg')];

test('a store name finds its chain: same name, any case or accents, or a longer name it starts', () => {
  assert.equal(matchChain('MIGROS', chains)?.id, 1);
  assert.equal(matchChain('Migros Zürich HB', chains)?.id, 1);
  assert.equal(matchChain('coop pronto bern', chains)?.id, 3);
  assert.equal(matchChain('Coopérative', chains), null); // not a word of its own
  assert.equal(matchChain('Völg', [chain(5, 'Volg')])?.id, 5);
  assert.equal(matchChain('Lidl', chains), null);
});

test('Open Food Facts stores become names linked to chains, each chain once', () => {
  const got = soldAt('Migros, Coop; migros Bern, Lidl, , Spar', chains);
  assert.deepEqual(got.map((x) => [x.name, x.chain?.id ?? null]), [['Migros', 1], ['Coop', 2], ['Lidl', null], ['Spar', null]]);
  assert.deepEqual(soldAt(null, chains), []);
});
