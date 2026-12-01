import { keepAnswer, type Keep } from './remember.ts';

/** One code read by the scanner, on either tab: a product code, or one of our place or box labels. */
export type ScanEntry = {
  code: string;
  /** The product's or the label's name, once the lookup knew it; an unknown code has none. */
  name?: string;
  label?: boolean;
  at: number;
};

/** How many codes the history keeps. */
export const SCAN_HISTORY_MAX = 20;
/** Kept with the other remembered answers, so signing out forgets it (see `rememberedKeys`). */
const KEY = 'scans';

/** The code scanned again moves to the top; one entry per code, newest first, the last 20. */
export function addScan(list: ScanEntry[], entry: ScanEntry): ScanEntry[] {
  return [entry, ...list.filter((e) => e.code !== entry.code)].slice(0, SCAN_HISTORY_MAX);
}

export async function loadScans(keep: Keep): Promise<ScanEntry[]> {
  const raw = await keep.get(`remembered.${KEY}`).catch(() => null);
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as unknown;
    return Array.isArray(list) ? list.filter((e): e is ScanEntry => typeof e?.code === 'string' && typeof e?.at === 'number') : [];
  } catch {
    return [];
  }
}

export function saveScans(keep: Keep, list: ScanEntry[]): Promise<void> {
  return keepAnswer(keep, KEY, list);
}

/** When a code was scanned, as a text key and its values: "just now", "5 min ago", "today 14:05", "yesterday 9:30", "28.11. 18:00". */
export function scannedWhen(at: number, now: number): { key: string; count?: number; time?: string; date?: string } {
  const mins = Math.floor((now - at) / 60_000);
  if (mins < 1) return { key: 'scanHistory.justNow' };
  if (mins < 60) return { key: 'scanHistory.minutesAgo', count: mins };
  const d = new Date(at);
  const time = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(new Date(now)) - day(d)) / 86_400_000);
  if (days === 0) return { key: 'scanHistory.today', time };
  if (days === 1) return { key: 'scanHistory.yesterday', time };
  return { key: 'scanHistory.on', date: `${d.getDate()}.${d.getMonth() + 1}.`, time };
}
