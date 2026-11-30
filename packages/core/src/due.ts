/**
 * Due score (#56): how urgently a batch should be used, to rank "Use first". Higher is sooner.
 * Mirrors fooddex.due on the server, so the order is the same online and offline.
 *
 * - Days left (best-before or the opened countdown, whichever is earlier): past or today is 100,
 *   then 80 % of that for each day more (1 day 80, 3 days 51, a week 21).
 * - Opened: +10, an open package goes off faster than its date says.
 * - Almost empty (open, a quarter full or less): +5, finish it before opening the next.
 * - More to get through (with a date): +2 for each piece beyond the first, at most +8.
 */
export type DueFields = { days_left: number | null; opened_on: string | null; fill_percent?: number | null; quantity: number };

export function dueScore(i: DueFields): number {
  let score = 0;
  if (i.days_left !== null) {
    score += i.days_left <= 0 ? 100 : Math.round(100 * 0.8 ** i.days_left);
    score += Math.min(Math.max(i.quantity - 1, 0), 4) * 2;
  }
  if (i.opened_on) score += 10;
  if (i.fill_percent != null && i.fill_percent <= 25) score += 5;
  return score;
}

/** Sort by due score, most urgent first; equal scores by days left, then as they came. */
export function byDue(a: DueFields, b: DueFields): number {
  return dueScore(b) - dueScore(a) || (a.days_left ?? Infinity) - (b.days_left ?? Infinity);
}
