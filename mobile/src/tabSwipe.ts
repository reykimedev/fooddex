import { useEffect, useRef, useState } from 'react';
import { PanResponder, Platform } from 'react-native';

/**
 * Swipe sideways to switch tabs (#185): left goes to the next tab, right to the previous one. Spread the
 * returned handlers on the view around the tab's content. Rows that swipe themselves (SwipeRow) keep
 * their swipe, since the innermost view gets the gesture first. In the browser it does nothing.
 */
export function useTabSwipe<T extends string>(tabs: readonly T[], tab: T, setTab: (t: T) => void) {
  const latest = useRef({ tabs, tab, setTab });
  useEffect(() => { latest.current = { tabs, tab, setTab }; });
  // eslint-disable-next-line react-hooks/refs -- the handlers read the ref only during a gesture, never while rendering
  const [pan] = useState(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 24 && Math.abs(g.dx) > Math.abs(g.dy) * 2,
    onPanResponderRelease: (_e, g) => {
      const { tabs: all, tab: now, setTab: set } = latest.current;
      const i = all.indexOf(now) + (g.dx < -60 ? 1 : g.dx > 60 ? -1 : 0);
      const next = all[Math.max(0, Math.min(all.length - 1, i))];
      if (next !== now) set(next);
    },
  }));
  return Platform.OS === 'web' ? {} : pan.panHandlers;
}
