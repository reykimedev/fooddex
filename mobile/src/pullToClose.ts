/** How far a finger has to pull down, in points, before letting go closes the panel. */
export const PULL_TO_CLOSE = 80;

/**
 * A search panel closes on a pull down only when its list was already at the top when the finger
 * went down and still is: a pull down while scrolled further just scrolls back up.
 */
export function pulledToClose(gesture: { startOffset: number; endOffset: number; startY: number; endY: number }): boolean {
  return gesture.startOffset <= 1 && gesture.endOffset <= 1 && gesture.endY - gesture.startY >= PULL_TO_CLOSE;
}
