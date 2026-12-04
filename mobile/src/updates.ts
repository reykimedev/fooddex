import { checkDue, fileProblem, hexOf, newestOf, percentOf, progressStep, shouldAnnounce, type Build, type BuildKind, type GhRelease } from '@fooddex/core';
import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Notifications from 'expo-notifications';
import i18n from 'i18next';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { systemDownloads, type DownloadStatus } from '../modules/fooddex-downloads';
import { startBackgroundCheck } from './notify';
import { storage } from './storage';

/**
 * Updates for the Android app, from the repository's GitHub releases (an outside service: read-only,
 * and quietly nothing when GitHub can't be reached). The app downloads the APK itself, checks it against
 * the size and SHA-256 GitHub published, and hands it to Android's installer, which checks the signature
 * and installs it over this app. Notifications tell about a new build, the download and the install step.
 *
 * On Android builds the download goes through Android's DownloadManager (`modules/fooddex-downloads`),
 * so it keeps going with the app in the background or closed, and the native side checks the file and
 * shows "ready to install". Without it (Expo Go) the app downloads in JavaScript, only while open.
 *
 * The build's kind and number are baked in by CI as EXPO_PUBLIC_BUILD_KIND and EXPO_PUBLIC_BUILD_NUMBER;
 * the pure parts (newest build, file check, when to tell) live in @fooddex/core's updates.ts.
 */
const REPO = process.env.EXPO_PUBLIC_UPDATES_REPO ?? 'reykimedev/fooddex';

export type { Build, BuildKind };

export const thisBuild = {
  number: Number(process.env.EXPO_PUBLIC_BUILD_NUMBER ?? 0),
  kind: (process.env.EXPO_PUBLIC_BUILD_KIND === 'release' ? 'release' : 'preview') as BuildKind,
};

/** Only installed Android builds made by CI can update themselves. */
export const canUpdate = Platform.OS === 'android' && !!REPO && thisBuild.number > 0;

/** The newest build on GitHub; previews only when asked for. Null when there is none or GitHub can't be reached. */
export async function newestBuild(withPreviews: boolean): Promise<Build | null> {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=20`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) return null;
    return newestOf((await res.json()) as GhRelease[], withPreviews);
  } catch {
    return null;
  }
}

/** Settings stored on the phone. */
export const prefs = {
  previews: async () => { const v = await storage.get('updates.previews').catch(() => null); return v === null ? thisBuild.kind === 'preview' : v === '1'; },
  notify: async () => (await storage.get('updates.notify').catch(() => null)) !== '0',
  setPreviews: (v: boolean) => storage.set('updates.previews', v ? '1' : '0').catch(() => undefined),
  setNotify: (v: boolean) => storage.set('updates.notify', v ? '1' : '0').catch(() => undefined),
};

// ── The download ────────────────────────────────────────────────────────────

export type Problem = 'network' | 'size' | 'hash' | 'install';
export type Phase =
  | { state: 'idle' }
  | { state: 'downloading'; build: Build; written: number; total: number }
  | { state: 'checking'; build: Build }
  | { state: 'ready'; build: Build }
  | { state: 'failed'; build: Build; problem: Problem };

let phase: Phase = { state: 'idle' };
let file: File | null = null;
let abort: AbortController | null = null;
const listeners = new Set<() => void>();
function set(p: Phase) {
  phase = p;
  listeners.forEach((l) => l());
}

/** The download as it stands; it keeps going when the user leaves the screen. */
export function useUpdatePhase(): Phase {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => phase);
}

const folder = () => new Directory(Paths.cache, 'updates');
const fileFor = (b: Build) => new File(folder(), `fooddex-${b.kind}-${b.number}.apk`);

/** SHA-256 of a file, as hex. */
async function sha256(f: File): Promise<string> {
  return hexOf(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, await f.bytes()));
}

/** Check the file; a file that fails is deleted, so it can never be installed. */
async function check(f: File, b: Build): Promise<'size' | 'hash' | null> {
  const problem = fileProblem({ size: f.size, sha256: b.sha256 ? await sha256(f) : null }, b);
  if (problem) { try { f.delete(); } catch { /* already gone */ } }
  return problem;
}

/** Download a build into the app's cache, with progress, then check it. Ends ready to install or failed. */
export async function download(b: Build): Promise<void> {
  if (phase.state === 'downloading' || phase.state === 'checking') return;
  if (viaSystem) return downloadViaSystem(b);
  const f = fileFor(b);
  const dir = folder();
  try {
    dir.create({ idempotent: true, intermediates: true });
    // Only one APK is kept: older downloads go.
    for (const old of dir.list()) if (old instanceof File && old.uri !== f.uri) old.delete();
  } catch { /* the download below says if the folder is unusable */ }

  // Already downloaded and still good: straight to the install step.
  if (f.exists) {
    set({ state: 'checking', build: b });
    if (!(await check(f, b).catch(() => 'hash' as const))) return ready(f, b);
  }

  abort = new AbortController();
  let step = -1;
  set({ state: 'downloading', build: b, written: 0, total: b.size });
  void notice.progress(b, 0, b.size);
  try {
    await File.downloadFileAsync(b.url, f, {
      idempotent: true,
      signal: abort.signal,
      onProgress: ({ bytesWritten, totalBytes }) => {
        const total = totalBytes > 0 ? totalBytes : b.size;
        set({ state: 'downloading', build: b, written: bytesWritten, total });
        const now = progressStep(bytesWritten, total);
        if (now !== step) { step = now; void notice.progress(b, bytesWritten, total); }
      },
    });
  } catch {
    abort = null;
    try { if (f.exists) f.delete(); } catch { /* nothing to clean up */ }
    if (phase.state === 'idle') return void notice.clear(); // cancelled
    return fail(b, 'network');
  }
  abort = null;
  set({ state: 'checking', build: b });
  const problem = await check(f, b).catch(() => 'hash' as const);
  if (problem) return fail(b, problem);
  ready(f, b);
}

function ready(f: File, b: Build) {
  file = f;
  set({ state: 'ready', build: b });
  void notice.ready(b);
}

function fail(b: Build, problem: Problem) {
  set({ state: 'failed', build: b, problem });
  void notice.failed(b, problem);
}

/** Stop a running download and forget it. */
export function cancel() {
  set({ state: 'idle' });
  abort?.abort();
  void notice.clear();
  if (viaSystem) {
    stopFollowing();
    void systemDownloads?.cancel().catch(() => undefined);
    void storage.remove('updates.downloading').catch(() => undefined);
  }
}

/** Hand the checked file to Android's installer; it asks the user, checks the signature and installs over this app. */
export async function install(): Promise<void> {
  if (phase.state !== 'ready') return;
  if (viaSystem) {
    const b = phase.build;
    const opened = await systemDownloads!.install().catch(() => false);
    if (!opened) fail(b, 'install');
    return;
  }
  if (!file) return;
  const b = phase.build;
  try {
    if (!file.exists) return fail(b, 'network');
    await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
      data: file.contentUri,
      type: 'application/vnd.android.package-archive',
      flags: 1, // FLAG_GRANT_READ_URI_PERMISSION: the installer may read the file
    });
  } catch {
    fail(b, 'install');
  }
}

// ── The download through Android ────────────────────────────────────────────

const viaSystem = canUpdate && !!systemDownloads;
let follower: ReturnType<typeof setInterval> | null = null;

function stopFollowing() {
  if (follower) clearInterval(follower);
  follower = null;
}

/** Hands the download to Android. Its notifications are posted by the native side, with these texts. */
async function downloadViaSystem(b: Build): Promise<void> {
  set({ state: 'downloading', build: b, written: 0, total: b.size });
  try {
    await systemDownloads!.start(b.url, `fooddex-${b.kind}-${b.number}.apk`, b.size, b.sha256, {
      title: i18n.t('updates.downloadingTitle', { build: b.number }),
      channelId: channels.available,
      channelName: i18n.t('updates.channel'),
      readyTitle: i18n.t('updates.readyTitle', { build: b.number }),
      readyBody: i18n.t('updates.readyBody'),
      failedTitle: i18n.t('updates.failedTitle', { build: b.number }),
      failedBodies: { network: i18n.t('updates.problem.network'), size: i18n.t('updates.problem.size'), hash: i18n.t('updates.problem.hash') },
    });
    await storage.set('updates.downloading', JSON.stringify(b)).catch(() => undefined);
  } catch {
    set({ state: 'failed', build: b, problem: 'network' });
    return;
  }
  follow(b);
}

/** Shows Android's download as the phase; the native side does the check and the notifications. */
function show(b: Build, st: DownloadStatus | null) {
  if (!st) return set({ state: 'idle' });
  if (st.result === 'ok') { stopFollowing(); return set({ state: 'ready', build: b }); }
  if (st.result) { stopFollowing(); return set({ state: 'failed', build: b, problem: st.result }); }
  if (st.state === 'done') return set({ state: 'checking', build: b });
  set({ state: 'downloading', build: b, written: st.written, total: st.total > 0 ? st.total : b.size });
}

/** While the app is open, follows the progress once a second. */
function follow(b: Build) {
  stopFollowing();
  follower = setInterval(() => {
    void systemDownloads!.status().then((st) => show(b, st), () => undefined);
  }, 1000);
}

/** On start and on coming back: pick up a download Android ran (or finished) while the app was away. */
async function pickUp(): Promise<void> {
  if (!viaSystem || (phase.state !== 'idle' && phase.state !== 'downloading')) return;
  const saved = await storage.get('updates.downloading').catch(() => null);
  if (!saved) return;
  const b = JSON.parse(saved) as Build;
  const st = await systemDownloads!.status().catch(() => null);
  if (!st || b.number <= thisBuild.number) {
    // Gone, or already installed: forget it and delete the file.
    if (st) await systemDownloads!.cancel().catch(() => undefined);
    await storage.remove('updates.downloading').catch(() => undefined);
    return;
  }
  show(b, st);
  if (!st.result) follow(b);
}

// ── Notifications ───────────────────────────────────────────────────────────

const channels = { available: 'updates', progress: 'update-progress' } as const;
const ids = { available: 'update-available', progress: 'update-progress' } as const;
export type NoticeAction = 'download' | 'install' | 'open';

let setUp: Promise<boolean> | null = null;
/** Channels and permission, once; false when the user said no or turned update notifications off. */
async function allowed(): Promise<boolean> {
  if (!canUpdate || !(await prefs.notify())) return false;
  setUp ??= (async () => {
    try {
      await Notifications.setNotificationChannelAsync(channels.available, { name: i18n.t('updates.channel'), importance: Notifications.AndroidImportance.DEFAULT });
      await Notifications.setNotificationChannelAsync(channels.progress, { name: i18n.t('updates.channelProgress'), importance: Notifications.AndroidImportance.LOW });
      const now = await Notifications.getPermissionsAsync();
      return now.granted || (now.canAskAgain && (await Notifications.requestPermissionsAsync()).granted);
    } catch {
      return false;
    }
  })();
  const ok = await setUp;
  if (!ok) setUp = null; // ask again next time, Android decides whether it still may
  return ok;
}

async function post(id: string, channel: string, content: Notifications.NotificationContentInput) {
  try {
    if (!(await allowed())) return;
    await Notifications.scheduleNotificationAsync({ identifier: id, content, trigger: { channelId: channel } });
  } catch { /* notifications are a nicety: never break the update for them */ }
}

const mb = (n: number) => (n / 1e6).toFixed(n < 10e6 ? 1 : 0);

const notice = {
  available: (b: Build) => post(ids.available, channels.available, {
    title: i18n.t('updates.availableTitle', { build: b.number }),
    body: i18n.t('updates.availableBody', { size: mb(b.size) }),
    data: { action: 'download' satisfies NoticeAction },
  }),
  progress: (b: Build, written: number, total: number) => post(ids.progress, channels.progress, {
    title: i18n.t('updates.downloadingTitle', { build: b.number }),
    body: i18n.t('updates.downloadingBody', { percent: percentOf(written, total), done: mb(written), size: mb(total) }),
    sticky: true, autoDismiss: false, data: { action: 'open' satisfies NoticeAction },
  }),
  ready: (b: Build) => post(ids.progress, channels.available, {
    title: i18n.t('updates.readyTitle', { build: b.number }),
    body: i18n.t('updates.readyBody'),
    data: { action: 'install' satisfies NoticeAction },
  }),
  failed: (b: Build, problem: Problem) => post(ids.progress, channels.available, {
    title: i18n.t('updates.failedTitle', { build: b.number }),
    body: i18n.t(`updates.problem.${problem}`),
    data: { action: 'open' satisfies NoticeAction },
  }),
  clear: async () => { try { await Notifications.dismissNotificationAsync(ids.progress); } catch { /* none showing */ } },
};

/**
 * On opening the app, coming back to it and in the background check (`background.ts`): look for a new
 * build (at most every 6 hours) and tell the user once per build. Returns the newest build found, or null.
 * In the background it never asks for permission (there is no screen to ask on).
 */
export async function lookAndTell({ inBackground = false } = {}): Promise<Build | null> {
  if (!canUpdate || !(await prefs.notify())) return null;
  if (inBackground && !(await Notifications.getPermissionsAsync().catch(() => null))?.granted) return null;
  const last = Number(await storage.get('updates.lastCheck').catch(() => null)) || null;
  if (!checkDue(last, Date.now())) return null;
  const b = await newestBuild(await prefs.previews());
  if (!b) return null;
  await storage.set('updates.lastCheck', String(Date.now())).catch(() => undefined);
  const told = Number(await storage.get('updates.announced').catch(() => null)) || null;
  if (phase.state === 'idle' && shouldAnnounce(b, thisBuild.number, told)) {
    await notice.available(b);
    await storage.set('updates.announced', String(b.number)).catch(() => undefined);
  }
  return b;
}

/** What a tapped update notification asks for, or null for other notifications. */
export function actionOf(r: Notifications.NotificationResponse | null): NoticeAction | null {
  const a = r?.notification.request.content.data?.action;
  return a === 'download' || a === 'install' || a === 'open' ? a : null;
}

/** Act on a tapped notification: download starts the newest build, install opens the installer. */
export async function onTapped(action: NoticeAction): Promise<void> {
  await pickUp(); // a download Android already runs or finished
  if (action === 'install') return install();
  if (action === 'download' && phase.state === 'idle') {
    const b = await newestBuild(await prefs.previews());
    if (b && b.number > thisBuild.number) await download(b);
  }
}

/** Ask for notification permission now (when the user turns update notifications on). */
export async function askToNotify(): Promise<boolean> {
  setUp = null;
  const ok = await allowed();
  if (ok) await startBackgroundCheck(); // so new builds are told about with the app closed too
  return ok;
}

/**
 * For the app shell: looks for a new build on start and on coming back, and acts on tapped update
 * notifications (also the one that started the app); `openSettings` shows the Updates card.
 */
export function useUpdateNotices(openSettings: () => void) {
  const open = useRef(openSettings);
  useEffect(() => { open.current = openSettings; });
  useEffect(() => {
    if (!canUpdate) return;
    let seen = '';
    const handle = (r: Notifications.NotificationResponse | null) => {
      const action = actionOf(r);
      const key = r ? `${r.notification.request.identifier}@${r.notification.date}` : '';
      if (!action || key === seen) return;
      seen = key;
      open.current();
      void onTapped(action);
    };
    const tapped = Notifications.addNotificationResponseReceivedListener(handle);
    try { handle(Notifications.getLastNotificationResponse()); Notifications.clearLastNotificationResponse(); } catch { /* none */ }
    void pickUp();
    void lookAndTell();
    const app = AppState.addEventListener('change', (st) => { if (st === 'active') { void pickUp(); void lookAndTell(); } });
    return () => { tapped.remove(); app.remove(); stopFollowing(); };
  }, []);
}
