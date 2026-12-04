import { requireOptionalNativeModule } from 'expo';

/**
 * Update downloads through Android's DownloadManager (native code in `android/`). Android downloads the
 * APK itself, so it keeps going with Fooddex in the background or closed; a receiver checks the file
 * against the size and SHA-256 GitHub published and shows "ready to install". Null where the native
 * part isn't built in (web, Expo Go): the app then downloads in JavaScript, only while it is open.
 */
export type DownloadState = 'running' | 'paused' | 'pending' | 'done' | 'failed' | 'missing';
export type DownloadResult = 'ok' | 'network' | 'size' | 'hash';

export interface DownloadStatus {
  id: number;
  fileName: string;
  state: DownloadState;
  written: number;
  total: number;
  /** Null while the download runs. */
  result: DownloadResult | null;
}

export interface DownloadTexts {
  title: string;
  channelId: string;
  channelName: string;
  readyTitle: string;
  readyBody: string;
  failedTitle: string;
  failedBodies: Record<'network' | 'size' | 'hash', string>;
}

interface Native {
  start(url: string, fileName: string, size: number, sha256: string | null, texts: DownloadTexts): Promise<number>;
  status(): Promise<DownloadStatus | null>;
  cancel(): Promise<void>;
  install(): Promise<boolean>;
}

export const systemDownloads = requireOptionalNativeModule<Native>('FooddexDownloads');
