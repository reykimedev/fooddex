import { useRef } from 'react';
import type { GestureResponderEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { pulledToClose } from './pullToClose';

/** Where the finger is: a browser only puts it on the touch itself, not on the event. */
const yOf = (e: GestureResponderEvent) => e.nativeEvent.touches?.[0]?.pageY ?? e.nativeEvent.pageY;

/**
 * Props for a ScrollView that closes its panel on a pull down from the top (see pullToClose.ts).
 * Touch only: a mouse in a browser keeps the close button.
 */
export function usePullToClose(onClose: () => void) {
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
      gesture.current = { startOffset: offset.current, startY: y, endY: y };
    },
    onTouchMove: (e: GestureResponderEvent) => { if (gesture.current) gesture.current.endY = yOf(e); },
    onTouchEnd: end,
    onTouchCancel: end,
  };
}
