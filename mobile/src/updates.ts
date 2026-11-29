import { Platform } from 'react-native';

/**
 * Updates for the Android app, from the repository's GitHub releases (an outside service: read-only,
 * and quietly nothing when GitHub can't be reached). CI names each APK fooddex-<kind>-<build>.apk,
 * where <kind> is the signing key ("preview": the shared React Native key, "release": the household
 * key) and <build> the workflow run number, which only goes up. The same two values are baked into
 * this build as EXPO_PUBLIC_BUILD_KIND and EXPO_PUBLIC_BUILD_NUMBER.
 */
const REPO = process.env.EXPO_PUBLIC_UPDATES_REPO ?? 'reykimedev/fooddex';

export type BuildKind = 'preview' | 'release';

export const thisBuild = {
  number: Number(process.env.EXPO_PUBLIC_BUILD_NUMBER ?? 0),
  kind: (process.env.EXPO_PUBLIC_BUILD_KIND === 'release' ? 'release' : 'preview') as BuildKind,
};

/** Only installed Android builds made by CI can update themselves. */
export const canUpdate = Platform.OS === 'android' && !!REPO && thisBuild.number > 0;

export interface Build {
  number: number;
  kind: BuildKind;
  url: string;
  /** From a pull request ("android-preview") rather than a tagged release. */
  preview: boolean;
  tag: string;
  size: number;
}

type GhRelease = { tag_name: string; prerelease: boolean; draft: boolean; assets: { name: string; browser_download_url: string; size: number }[] };

/** The newest build on GitHub; previews only when asked for. Null when there is none or GitHub can't be reached. */
export async function newestBuild(withPreviews: boolean): Promise<Build | null> {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=20`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) return null;
    const releases = (await res.json()) as GhRelease[];
    const builds: Build[] = [];
    for (const r of releases) {
      if (r.draft || (r.prerelease && !withPreviews)) continue;
      for (const a of r.assets) {
        const m = a.name.match(/^fooddex-(preview|release)-(\d+)\.apk$/);
        if (m) builds.push({ kind: m[1] as BuildKind, number: Number(m[2]), url: a.browser_download_url, preview: r.prerelease, tag: r.tag_name, size: a.size });
      }
    }
    return builds.sort((a, b) => b.number - a.number)[0] ?? null;
  } catch {
    return null;
  }
}
