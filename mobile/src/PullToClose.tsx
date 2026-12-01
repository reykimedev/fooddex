import { useRef } from 'react';
import type { GestureResponderEvent, LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { pulledToClose, pushedToOpen, swipeDirection } from './pullToClose';

/** Where the finger is: a browser only puts it on the touch itself, not on the event. */
const yOf = (e: GestureResponderEvent) => e.nativeEvent.touches?.[0]?.pageY ?? e.nativeEvent.pageY;
const xOf = (e: GestureResponderEvent) => e.nativeEvent.touches?.[0]?.pageX ?? e.nativeEvent.pageX;

/**
 * Props for a ScrollView that closes its panel on a pull down from the top (see pullToClose.ts).
 * Touch only: a mouse in a browser keeps the close button. `skip` is asked when a finger goes down:
 * true leaves that gesture alone (a bottom sheet skips one that starts in a list of its own scrolled down).
 */
export function usePullToClose(onClose: () => void, skip?: () => boolean) {
  const offset = useRef(0);
  const gesture = useRef<{ startOffset: number; startY: number; endY: number } | null>(null);
  const end = () => {
    const g = gesture.current;
    gesture.current = null;
    if (g && pulledToClose({ ...g, endOffset: offset.current })) onClose();
  };
  return {
    scrollEventThrottle: 32,
    onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => { offset.current = e.nativeEvent.contentOffset.y; },
    onTouchStart: (e: GestureResponderEvent) => {
      const y = yOf(e);
      gesture.current = skip?.() ? null : { startOffset: offset.current, startY: y, endY: y };
    },
    onTouchMove: (e: GestureResponderEvent) => { if (gesture.current) gesture.current.endY = yOf(e); },
    onTouchEnd: end,
    onTouchCancel: end,
  };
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
