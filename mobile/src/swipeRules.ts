/** The rules for sideways swipes, shared by the tab swipe, the scanner and swipeable rows (kept free of React Native, so they can be tested). */

/** How far a finger must move sideways (and how much more sideways than up or down) before a swipe is taken. */
export const isSideways = (dx: number, dy: number, min: number) => Math.abs(dx) > min && Math.abs(dx) > Math.abs(dy) * 2;

/** A drag mostly up or down (twice as much as sideways) and longer than `min`; null for anything else. */
export function upOrDown(dx: number, dy: number, min: number): 'up' | 'down' | null {
  if (Math.abs(dy) <= min || Math.abs(dy) <= Math.abs(dx) * 2) return null;
  return dy < 0 ? 'up' : 'down';
}

/** Which tab a released swipe goes to: left for the next one, right for the one before, staying at the ends. */
export function tabAfterSwipe<T>(tabs: readonly T[], now: T, dx: number): T {
  const i = tabs.indexOf(now) + (dx < -60 ? 1 : dx > 60 ? -1 : 0);
  return tabs[Math.max(0, Math.min(tabs.length - 1, i))];
}

/**
 * How far the tab content moves under a sideways drag of `dx`: it follows the finger once the swipe is
 * taken (past `min`, so it doesn't jump), and only a third as far towards a side with no tab left.
 */
export function tabFollow(dx: number, min: number, canPrev: boolean, canNext: boolean): number {
  const past = Math.sign(dx) * Math.max(0, Math.abs(dx) - min);
  const open = dx < 0 ? canNext : canPrev;
  return open ? past : past / 3;
}

/**
 * A row takes a sideways drag only when it has an action that way. A row with only a left action lets a
 * right swipe through, so the tab swipe around it still goes back a tab.
 */
export function rowTakes(dx: number, dy: number, acts: { right?: unknown; left?: unknown; longLeft?: unknown }): boolean {
  if (!isSideways(dx, dy, 12)) return false;
  return dx > 0 ? !!acts.right : !!(acts.left || acts.longLeft);
}
