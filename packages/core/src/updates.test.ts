import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { checkDue, fileProblem, hexOf, newestOf, percentOf, progressStep, sha256Of, shouldAnnounce, type GhRelease } from './updates.ts';

const hash = 'a'.repeat(64);
const asset = (name: string, digest?: string | null) => ({ name, browser_download_url: `https://example.test/${name}`, size: 33_000_000, digest });
const releases: GhRelease[] = [
  { tag_name: 'android-preview', prerelease: true, draft: false, assets: [asset('fooddex-preview-90.apk', `sha256:${hash.toUpperCase()}`)] },
  { tag_name: 'v0.3.0', prerelease: false, draft: false, assets: [asset('fooddex-release-84.apk', `sha256:${hash}`), asset('notes.md')] },
  { tag_name: 'v0.2.0', prerelease: false, draft: false, assets: [asset('fooddex-release-70.apk')] },
  { tag_name: 'v0.4.0', prerelease: false, draft: true, assets: [asset('fooddex-release-99.apk')] },
];

test('newest build: drafts never, previews only when asked', () => {
  assert.equal(newestOf(releases, false)?.number, 84);
  assert.equal(newestOf(releases, false)?.kind, 'release');
  const p = newestOf(releases, true)!;
  assert.deepEqual([p.number, p.kind, p.preview, p.tag], [90, 'preview', true, 'android-preview']);
  assert.equal(newestOf([], true), null);
  assert.equal(newestOf([{ tag_name: 'x', prerelease: false, draft: false, assets: [asset('other.apk')] }], true), null);
});

test('the digest GitHub publishes is kept as lower-case hex', () => {
  assert.equal(newestOf(releases, true)?.sha256, hash);
  assert.equal(sha256Of(`sha256:${hash}`), hash);
  assert.equal(sha256Of(null), null);
  assert.equal(sha256Of('md5:abc'), null);
  assert.equal(sha256Of('sha256:1234'), null);
  assert.equal(newestOf(releases.slice(2), false)?.sha256, null);
});

test('hex of a digest matches the usual SHA-256 text', () => {
  const bytes = new TextEncoder().encode('fooddex');
  const want = createHash('sha256').update(bytes).digest('hex');
  assert.equal(hexOf(createHash('sha256').update(bytes).digest()), want);
  assert.equal(hexOf(new Uint8Array([0, 15, 255]).buffer), '000fff');
});

test('a downloaded file must match size and hash', () => {
  const want = { size: 10, sha256: hash };
  assert.equal(fileProblem({ size: 10, sha256: hash }, want), null);
  assert.equal(fileProblem({ size: 10, sha256: hash.toUpperCase() }, want), null);
  assert.equal(fileProblem({ size: 9, sha256: hash }, want), 'size');
  assert.equal(fileProblem({ size: 10, sha256: 'b'.repeat(64) }, want), 'hash');
  assert.equal(fileProblem({ size: 10, sha256: null }, want), 'hash');
  // Old uploads have no digest: the size and Android's signature check are all there is.
  assert.equal(fileProblem({ size: 10, sha256: null }, { size: 10, sha256: null }), null);
});

test('progress in whole percent and 5 % steps', () => {
  assert.equal(percentOf(0, 100), 0);
  assert.equal(percentOf(42, 100), 42);
  assert.equal(percentOf(150, 100), 100);
  assert.equal(percentOf(10, -1), 0); // no Content-Length
  assert.equal(progressStep(49, 100), 45);
  assert.equal(progressStep(50, 100), 50);
  assert.equal(progressStep(100, 100), 100);
});

test('check GitHub on its own at most every 6 hours', () => {
  const h = 60 * 60_000;
  assert.equal(checkDue(null, 0), true);
  assert.equal(checkDue(0, 5 * h), false);
  assert.equal(checkDue(0, 6 * h), true);
  assert.equal(checkDue(10 * h, 5 * h), true); // the clock went back
});

test('announce a build once, and only when it is newer', () => {
  const b = newestOf(releases, false);
  assert.equal(shouldAnnounce(b, 80, null), true);
  assert.equal(shouldAnnounce(b, 80, 84), false);
  assert.equal(shouldAnnounce(b, 84, null), false);
  assert.equal(shouldAnnounce(b, 90, null), false);
  assert.equal(shouldAnnounce(null, 1, null), false);
});
