import { useEffect, useRef, useState } from 'react';
import { Animated, Dimensions, PanResponder, Platform } from 'react-native';
import { isSideways, tabAfterSwipe, tabFollow } from './swipeRules';

/** How far a finger must go sideways before the tab swipe takes it. */
const TAKE = 24;
const native = Platform.OS !== 'web';

/**
 * Slide the tab content out one side and the new tab in from the other: left goes to the next tab, right
 * to the one before (`dx` is the swipe, so the old content leaves the way the finger went).
 */
export function slideTabs(x: Animated.Value, dx: number, change: () => void) {
  const width = Dimensions.get('window').width;
  const way = dx < 0 ? -1 : 1;
  Animated.timing(x, { toValue: way * width, duration: 110, useNativeDriver: native }).start(() => {
    change();
    x.setValue(-way * width);
    Animated.timing(x, { toValue: 0, duration: 170, useNativeDriver: native }).start();
  });
}

/** Back to where it was, for a swipe too short to change tabs. */
export const springBack = (v: Animated.Value) => Animated.spring(v, { toValue: 0, useNativeDriver: native, bounciness: 4 }).start();

/**
 * Swipe sideways to switch tabs (#185): left goes to the next tab, right to the previous one. The tab's
 * content follows the finger and slides over to the new tab. Spread `handlers` on an Animated.View around
 * the content and give it `style`. Rows that swipe themselves (SwipeRow) keep their swipe, since the
 * innermost view gets the gesture first. In the browser it does nothing.
 */
export function useTabSwipe<T extends string>(tabs: readonly T[], tab: T, setTab: (t: T) => void) {
  const latest = useRef({ tabs, tab, setTab });
  useEffect(() => { latest.current = { tabs, tab, setTab }; });
  const [x] = useState(() => new Animated.Value(0));
  // eslint-disable-next-line react-hooks/refs -- the handlers read the ref only during a gesture, never while rendering
  const [pan] = useState(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => isSideways(g.dx, g.dy, TAKE),
    onPanResponderMove: (_e, g) => {
      const { tabs: all, tab: now } = latest.current;
      const i = all.indexOf(now);
      x.setValue(tabFollow(g.dx, TAKE, i > 0, i < all.length - 1));
    },
    onPanResponderRelease: (_e, g) => {
      const { tabs: all, tab: now, setTab: set } = latest.current;
      const next = tabAfterSwipe(all, now, g.dx);
      if (next !== now) slideTabs(x, g.dx, () => set(next));
      else springBack(x);
    },
    onPanResponderTerminate: () => springBack(x),
  }));
  if (Platform.OS === 'web') return { handlers: {}, style: undefined };
  return { handlers: pan.panHandlers, style: { transform: [{ translateX: x }] } };
}
