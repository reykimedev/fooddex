/**
 * Pull down and Retry should not spin for minutes when the server is down: a machine that is off can
 * leave a request open until the phone's network gives up. `within` waits for the work at most `ms`.
 * The work itself is not cancelled; it ends on its own and its answer still counts.
 */
export const REFRESH_PATIENCE_MS = 5_000;

export async function within(work: Promise<unknown>, ms: number): Promise<'done' | 'slow'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<'slow'>((resolve) => { timer = setTimeout(() => resolve('slow'), ms); });
  try {
    return await Promise.race([work.then(() => 'done' as const, () => 'done' as const), slow]);
  } finally {
    clearTimeout(timer);
  }
}
