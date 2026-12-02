/**
 * The phone's hybrid clock for stamping changes (#240).
 *
 * A stamp is device time, but never at or behind the last stamp given out and never behind the newest
 * server time the phone has seen. So a phone whose clock is slow or set back still stamps its changes
 * after everything it has seen happen, and its own changes keep their order. The server keeps the newest
 * stamp per field, and cuts back a stamp too far ahead of its own time (a clock that runs fast).
 */

/** The stamp for a change made now (ms), given the clock's state `last`. */
export function nextStamp(last: number, now: number): number {
  return Math.max(now, last + 1);
}

/** The clock's state after an answer that carries the server's time (ISO); unchanged without one. */
export function seen(last: number, serverTime: string | undefined): number {
  const t = serverTime ? Date.parse(serverTime) : NaN;
  return Number.isFinite(t) ? Math.max(last, t) : last;
}
