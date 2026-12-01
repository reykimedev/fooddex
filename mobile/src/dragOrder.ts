/** The rules for dragging a row into a new place in a list (kept free of React Native, so they can be tested). */

/** Where a row is in its list: its top and its height, in points. */
export type RowBox = { y: number; height: number };

/**
 * Where a row dragged by `dy` lands: the row whose middle band its own middle is over now. Rows not
 * yet measured count as not there; a drag past either end lands at that end.
 */
export function dropIndex(rows: (RowBox | undefined)[], from: number, dy: number): number {
  const own = rows[from];
  if (!own) return from;
  const middle = own.y + own.height / 2 + dy;
  let to = from;
  rows.forEach((r, i) => {
    if (!r) return;
    if (i < from && middle < r.y + r.height / 2) to = Math.min(to, i);
    if (i > from && middle > r.y + r.height / 2) to = Math.max(to, i);
  });
  return to;
}

/** The ids with the one at `from` taken out and put back in at `to`. */
export function moveTo<T>(ids: readonly T[], from: number, to: number): T[] {
  const next = ids.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}
