import { useRef, useState } from 'react';
import { Animated, Dimensions, Platform, type GestureResponderEvent, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { pullFollow, pulledToClose, pushedToOpen, swipeDirection } from './pullToClose';

/** Where the finger is: a browser only puts it on the touch itself, not on the event. */
const yOf = (e: GestureResponderEvent) => e.nativeEvent.touches?.[0]?.pageY ?? e.nativeEvent.pageY;
const xOf = (e: GestureResponderEvent) => e.nativeEvent.touches?.[0]?.pageX ?? e.nativeEvent.pageX;

/**
 * Props for a ScrollView that closes its panel on a pull down from the top (see pullToClose.ts).
 * Touch only: a mouse in a browser keeps the close button. `skip` is asked when a finger goes down:
 * true leaves that gesture alone (a bottom sheet skips one that starts in a list of its own scrolled down).
 */
export function usePullToClose(onClose: () => void, skip?: () => boolean, follow?: { move: (dy: number) => void; back: () => void }) {
  const offset = useRef(0);
  const gesture = useRef<{ startOffset: number; startY: number; endY: number } | null>(null);
  const end = () => {
    const g = gesture.current;
    gesture.current = null;
    if (g && pulledToClose({ ...g, endOffset: offset.current })) onClose();
    else if (g) follow?.back();
  };
  return {
    scrollEventThrottle: 32,
    onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => { offset.current = e.nativeEvent.contentOffset.y; },
    onTouchStart: (e: GestureResponderEvent) => {
      const y = yOf(e);
      gesture.current = skip?.() ? null : { startOffset: offset.current, startY: y, endY: y };
    },
    onTouchMove: (e: GestureResponderEvent) => {
      const g = gesture.current;
      if (!g) return;
      g.endY = yOf(e);
      follow?.move(pullFollow({ ...g, endOffset: offset.current }));
    },
    onTouchEnd: end,
    onTouchCancel: end,
  };
}

/**
 * usePullToClose for a panel that follows the finger down as it is pulled: let go far enough and it
 * slides off the bottom and closes, otherwise it springs back. Give the ScrollView (an Animated.ScrollView)
 * the returned `props` and `style`.
 */
export function usePullSlide(onClose: () => void, skip?: () => boolean) {
  const [y] = useState(() => new Animated.Value(0));
  const native = Platform.OS !== 'web';
  const props = usePullToClose(
    () => Animated.timing(y, { toValue: Dimensions.get('window').height, duration: 180, useNativeDriver: native }).start(() => { onClose(); y.setValue(0); }),
    skip,
    {
      move: (dy) => y.setValue(dy),
      back: () => Animated.spring(y, { toValue: 0, useNativeDriver: native, bounciness: 4 }).start(),
    },
  );
  return { props, style: { transform: [{ translateY: y }] } };
}

/**
 * Props for a ScrollView that opens a search on a push up past its end (see pullToClose.ts). Pull to
 * refresh at the top and scrolling in between stay as they were. Touch only, like usePullToClose.
 */
export function usePushToOpen(onOpen: () => void) {
  const offset = useRef(0);
  const content = useRef(0);
  const visible = useRef(0);
  const gesture = useRef<{ startOffset: number; startY: number; endY: number } | null>(null);
  const end = () => {
    const g = gesture.current;
    gesture.current = null;
    if (g && pushedToOpen({ ...g, endOffset: offset.current, endOfList: content.current - visible.current })) onOpen();
  };
  return {
    scrollEventThrottle: 32,
    onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      offset.current = e.nativeEvent.contentOffset.y;
      content.current = e.nativeEvent.contentSize.height;
      visible.current = e.nativeEvent.layoutMeasurement.height;
    },
    onContentSizeChange: (_w: number, h: number) => { content.current = h; },
    onLayout: (e: LayoutChangeEvent) => { visible.current = e.nativeEvent.layout.height; },
    onTouchStart: (e: GestureResponderEvent) => {
      const y = yOf(e);
      gesture.current = { startOffset: offset.current, startY: y, endY: y };
    },
    onTouchMove: (e: GestureResponderEvent) => { if (gesture.current) gesture.current.endY = yOf(e); },
    onTouchEnd: end,
    onTouchCancel: end,
  };
}

/** Props for a View that does not scroll, such as the add bar: a swipe up or down on it calls onUp or onDown. */
export function useSwipe(onUp: () => void, onDown: () => void) {
  const gesture = useRef<{ startX: number; startY: number; endX: number; endY: number } | null>(null);
  const end = () => {
    const g = gesture.current;
    gesture.current = null;
    const way = g && swipeDirection(g);
    if (way === 'up') onUp();
    else if (way === 'down') onDown();
  };
  return {
    onTouchStart: (e: GestureResponderEvent) => {
      const x = xOf(e);
      const y = yOf(e);
      gesture.current = { startX: x, startY: y, endX: x, endY: y };
    },
    onTouchMove: (e: GestureResponderEvent) => {
      if (!gesture.current) return;
      gesture.current.endX = xOf(e);
      gesture.current.endY = yOf(e);
    },
    onTouchEnd: end,
    onTouchCancel: () => { gesture.current = null; },
  };
}
