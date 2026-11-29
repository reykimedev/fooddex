/**
 * Live updates: keep one `GET /api/sync/wait` open and act as soon as the household changes,
 * so an open app sees another phone's tick within a second instead of at the next 30-second sync.
 */

export type Wait = (since: number) => Promise<{ cursor: number; changed: boolean }>;

export type WatchOptions = {
  wait: Wait;
  /** The last counter this app has seen. */
  cursor: () => number;
  /** The server is past `cursor()`: pull (phone) or reload the screens (web). */
  onChange: (cursor: number) => void | Promise<void>;
  /** For tests. */
  sleep?: (ms: number) => Promise<void>;
};

const FIRST_PAUSE = 5_000;
const LONGEST_PAUSE = 60_000;

const statusOf = (e: unknown): number | undefined =>
  typeof e === 'object' && e !== null && 'status' in e ? (e as { status?: number }).status : undefined;

/** Starts waiting for changes; the returned function stops. Errors and a full server only slow it down. */
export function watchChanges(o: WatchOptions): () => void {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let on = true;
  let pause = FIRST_PAUSE;
  const backOff = async () => {
    await sleep(pause);
    pause = Math.min(pause * 2, LONGEST_PAUSE);
  };
  void (async () => {
    while (on) {
      try {
        const since = o.cursor();
        const res = await o.wait(since);
        if (!on) break;
        if (res.cursor !== since) await o.onChange(res.cursor);
        // Still behind after acting on it (the pull failed): don't ask again at once.
        if (res.cursor !== since && o.cursor() !== res.cursor) await backOff();
        else pause = FIRST_PAUSE;
      } catch (e) {
        if (!on) break;
        if (statusOf(e) === 503) pause = LONGEST_PAUSE; // the server has enough apps waiting
        await backOff();
      }
    }
  })();
  return () => {
    on = false;
  };
}
