/**
 * The Android app's updater, the parts without a phone: which build on GitHub is newest, whether a
 * downloaded file is the one GitHub published, and when to tell the user. The app (mobile/src/updates.ts)
 * does the downloading, the notifications and the hand-off to Android's installer.
 *
 * CI names each APK fooddex-<kind>-<build>.apk, where <kind> is the signing key ("preview": the shared
 * React Native key, "release": the household key) and <build> the workflow run number, which only goes up.
 */

export type BuildKind = 'preview' | 'release';

export interface Build {
  number: number;
  kind: BuildKind;
  url: string;
  /** From a pull request ("android-preview") rather than a tagged release. */
  preview: boolean;
  tag: string;
  /** Bytes, as GitHub lists them. */
  size: number;
  /** Lower-case hex SHA-256 that GitHub computed when the file was uploaded; null for old uploads without one. */
  sha256: string | null;
}

/** The fields of a GitHub release that the updater reads. */
export type GhRelease = {
  tag_name: string;
  prerelease: boolean;
  draft: boolean;
  assets: { name: string; browser_download_url: string; size: number; digest?: string | null }[];
};

/** `sha256:<64 hex>` (GitHub's asset digest) to the hex part; null for anything else. */
export function sha256Of(digest: string | null | undefined): string | null {
  const m = digest?.match(/^sha256:([0-9a-fA-F]{64})$/);
  return m ? m[1].toLowerCase() : null;
}

/** The newest APK in a list of releases; previews only when asked for. */
export function newestOf(releases: GhRelease[], withPreviews: boolean): Build | null {
  let best: Build | null = null;
  for (const r of releases) {
    if (r.draft || (r.prerelease && !withPreviews)) continue;
    for (const a of r.assets) {
      const m = a.name.match(/^fooddex-(preview|release)-(\d+)\.apk$/);
      if (!m) continue;
      const b: Build = {
        kind: m[1] as BuildKind, number: Number(m[2]), url: a.browser_download_url,
        preview: r.prerelease, tag: r.tag_name, size: a.size, sha256: sha256Of(a.digest),
      };
      if (!best || b.number > best.number) best = b;
    }
  }
  return best;
}

/** Bytes to lower-case hex. */
export function hexOf(bytes: ArrayBuffer | Uint8Array): string {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const x of u) s += x.toString(16).padStart(2, '0');
  return s;
}

/**
 * Is the downloaded file the one GitHub published? The size must match, and the SHA-256 too when
 * GitHub gave one. Android checks the signature on top when it installs.
 */
export function fileProblem(got: { size: number; sha256: string | null }, want: Pick<Build, 'size' | 'sha256'>): 'size' | 'hash' | null {
  if (got.size !== want.size) return 'size';
  if (want.sha256 && got.sha256?.toLowerCase() !== want.sha256) return 'hash';
  return null;
}

/** Whole percent done, 0 to 100; 0 while the total is unknown. */
export function percentOf(written: number, total: number): number {
  if (!(total > 0)) return 0;
  return Math.max(0, Math.min(100, Math.floor((written / total) * 100)));
}

/** The progress notification moves in steps of 5 %, so the phone isn't asked to redraw it hundreds of times. */
export function progressStep(written: number, total: number): number {
  return percentOf(written, total) - (percentOf(written, total) % 5);
}

/** Look on GitHub again? At most every 6 hours on its own; the user can always check by hand. */
export const checkEvery = 6 * 60 * 60_000;
export function checkDue(lastCheck: number | null, now: number, every = checkEvery): boolean {
  return lastCheck === null || now - lastCheck >= every || now < lastCheck;
}

/** Tell the user about this build? Only when it's newer than the app and not told about before. */
export function shouldAnnounce(newest: Build | null, thisBuild: number, lastAnnounced: number | null): newest is Build {
  return !!newest && newest.number > thisBuild && newest.number > (lastAnnounced ?? 0);
}
