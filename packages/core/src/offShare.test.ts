import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OffSharePreview, canOfferShare, needsOffAccount, shareRows } from './offShare.ts';

const preview = OffSharePreview.parse({
  enabled: true, account: true, ready: true, dry_run: false, blocked: null,
  fields: { barcode: '7612345678901', name: 'Hafer Drink', brand: null, quantity: '1 l' },
  photo_url: null, shared_at: null, photo_sent: false,
});

test('sharing is offered only when the server allows it and the product is not shared yet', () => {
  assert.equal(canOfferShare(preview), true);
  assert.equal(canOfferShare(undefined), false);
  assert.equal(canOfferShare({ ...preview, enabled: false }), false);
  assert.equal(canOfferShare({ ...preview, ready: false }), false);
  assert.equal(canOfferShare({ ...preview, blocked: 'from_off' }), false);
  assert.equal(canOfferShare({ ...preview, shared_at: '2026-11-30T07:00:00+00:00' }), false);
});

test('a member without an Open Food Facts account is pointed to Settings', () => {
  const none = { ...preview, account: false, ready: false };
  assert.equal(canOfferShare(none), false);
  assert.equal(needsOffAccount(none), true);
  assert.equal(needsOffAccount(preview), false);
  assert.equal(needsOffAccount({ ...none, enabled: false }), false);
  assert.equal(needsOffAccount({ ...none, blocked: 'no_barcode' }), false);
});

test('the preview lists what is sent, without empty fields', () => {
  assert.deepEqual(shareRows(preview.fields), [['barcode', '7612345678901'], ['name', 'Hafer Drink'], ['quantity', '1 l']]);
});
