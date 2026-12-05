/** How far a finger has to pull down, in points, before letting go closes the panel. */
export const PULL_TO_CLOSE = 80;

/**
 * A search panel closes on a pull down only when its list was already at the top when the finger
 * went down and still is: a pull down while scrolled further just scrolls back up.
 */
export function pulledToClose(gesture: { startOffset: number; endOffset: number; startY: number; endY: number }): boolean {
  return gesture.startOffset <= 1 && gesture.endOffset <= 1 && gesture.endY - gesture.startY >= PULL_TO_CLOSE;
}

/**
 * A drag on a sheet's grip (#281) closes it when let go far enough down, or after a quick flick down.
 * The grip holds the gesture itself, so no list scroll position plays a part. `vy` is points per ms.
 */
export function gripReleasedToClose(dy: number, vy: number): boolean {
  return dy >= PULL_TO_CLOSE || (dy >= SWIPE / 2 && vy >= 0.5);
}

/**
 * How far a panel follows the finger during a pull down: the pull itself while the list is at the top,
 * and nothing once the list has scrolled (then the pull just scrolls it back up).
 */
export function pullFollow(gesture: { startOffset: number; endOffset: number; startY: number; endY: number }): number {
  if (gesture.startOffset > 1 || gesture.endOffset > 1) return 0;
  return Math.max(0, gesture.endY - gesture.startY);
}

/**
 * The mirror image: a list opens its search on a push up only when it was already at its end when
 * the finger went down and still is. A push up anywhere else just scrolls the list on.
 * `endOfList` is the offset at the end (content height minus the visible height, 0 or less when it all fits).
 */
export function pushedToOpen(gesture: { startOffset: number; endOffset: number; endOfList: number; startY: number; endY: number }): boolean {
  const atEnd = (offset: number) => offset >= gesture.endOfList - 1;
  return atEnd(gesture.startOffset) && atEnd(gesture.endOffset) && gesture.startY - gesture.endY >= PULL_TO_CLOSE;
}

/** A shorter swipe counts on something that does not scroll, such as the add bar. */
export const SWIPE = 40;

/** Up or down when the finger went mostly up or down and far enough; nothing for a tap or a sideways swipe. */
export function swipeDirection(gesture: { startX: number; startY: number; endX: number; endY: number }): 'up' | 'down' | null {
  const dx = gesture.endX - gesture.startX;
  const dy = gesture.endY - gesture.startY;
  if (Math.abs(dy) < SWIPE || Math.abs(dy) < 2 * Math.abs(dx)) return null;
  return dy < 0 ? 'up' : 'down';
}
