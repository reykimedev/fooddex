import { accents, dark, radii } from '@fooddex/core';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dimensions, PanResponder, View } from 'react-native';
import { dropIndex, type RowBox } from './dragOrder';

/**
 * The grip on the right of a section (#269): press it and drag at once, no hold needed. Up and down stay
 * as accessibility actions, for TalkBack and the keyboard.
 */
export function DragHandle({ label, lifted, grip, onUp, onDown }: {
  label: string; lifted?: boolean; grip?: Grip; onUp?: () => void; onDown?: () => void;
}) {
  const { t } = useTranslation();
  const latest = useRef(grip);
  useEffect(() => { latest.current = grip; });
  // The handle answers the touch itself, so the drag starts on the first move; finger and mouse alike.
  // eslint-disable-next-line react-hooks/refs -- the handlers read the ref only during a gesture, never while rendering
  const [pan] = useState(() => PanResponder.create({
    onStartShouldSetPanResponder: () => !!latest.current,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => latest.current?.start(),
    onPanResponderMove: (_e, g) => latest.current?.move(g.dy, g.moveY),
    onPanResponderRelease: (_e, g) => latest.current?.end(g.dy),
    onPanResponderTerminate: () => latest.current?.cancel(),
  }));
  const dot = { width: 4, height: 4, borderRadius: 2, backgroundColor: lifted ? accents.mint : dark.muted };
  return (
    <View {...(grip ? pan.panHandlers : {})} accessible accessibilityRole="adjustable" accessibilityLabel={label}
      accessibilityActions={[{ name: 'increment', label: t('stores.up') }, { name: 'decrement', label: t('stores.down') }]}
      onAccessibilityAction={(e) => (e.nativeEvent.actionName === 'increment' ? onUp?.() : onDown?.())}
      style={{ width: 44, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radii.button,
        backgroundColor: lifted ? dark.ground : 'transparent', cursor: 'grab', userSelect: 'none', touchAction: 'none' } as object}>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {[0, 1].map((c) => <View key={c} style={{ gap: 4 }}>{[0, 1, 2].map((r) => <View key={r} style={dot} />)}</View>)}
      </View>
    </View>
  );
}

/** What a handle tells the list while it is dragged. */
export type Grip = { start: () => void; move: (dy: number, y: number) => void; end: (dy: number) => void; cancel: () => void };

/** How near the top or bottom of the screen a held row makes the page scroll, and how far per tick. */
const EDGE = 150;
const SCROLL_STEP = 7;

/**
 * Press an aisle's handle (or hold its row) and drag it up or down to put it in a new place; TalkBack moves
 * it with the handle's up and down actions. The page stops scrolling while a row is held, but with `scrollBy`
 * (which scrolls the page and answers how far it went) it follows a row held near the top or bottom edge.
 */
export function useRowDrag(count: number, onDrop: (from: number, to: number) => void, onDragging?: (on: boolean) => void, scrollBy?: (px: number) => number) {
  const boxes = useRef<(RowBox | undefined)[]>([]);
  const [drag, setDrag] = useState<{ from: number; dy: number } | null>(null);
  const dragRef = useRef<{ from: number; moved: boolean; by: 'row' | 'handle' } | null>(null);
  const latest = useRef({ onDrop, onDragging, count, scrollBy });
  useEffect(() => { latest.current = { onDrop, onDragging, count, scrollBy }; });
  // Where the finger is, and how far the page went under it.
  const finger = useRef({ dy: 0, y: 0, scrolled: 0 });
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const still = () => { if (timer.current) clearInterval(timer.current); timer.current = null; };
  useEffect(() => still, []);
  const edge = () => {
    const { y } = finger.current;
    const px = !y ? 0 : y < EDGE ? -SCROLL_STEP : y > Dimensions.get('window').height - EDGE ? SCROLL_STEP : 0;
    const went = px ? latest.current.scrollBy?.(px) ?? 0 : 0;
    if (!went || !dragRef.current) return;
    finger.current.scrolled += went;
    setDrag({ from: dragRef.current.from, dy: finger.current.dy + finger.current.scrolled });
  };
  const stop = () => { still(); dragRef.current = null; setDrag(null); latest.current.onDragging?.(false); };
  const follow = (dy: number, y: number) => {
    const d = dragRef.current;
    finger.current = { ...finger.current, dy, y };
    if (d) setDrag({ from: d.from, dy: dy + finger.current.scrolled });
  };
  const drop = (dy: number) => {
    const d = dragRef.current;
    if (d) {
      const to = dropIndex(boxes.current.slice(0, latest.current.count), d.from, dy + finger.current.scrolled);
      if (to !== d.from) latest.current.onDrop(d.from, to);
    }
    stop();
  };
  const hold = (i: number, by: 'row' | 'handle') => { dragRef.current = { from: i, moved: false, by }; finger.current = { dy: 0, y: 0, scrolled: 0 }; still(); if (latest.current.scrollBy) timer.current = setInterval(edge, 16); setDrag({ from: i, dy: 0 }); latest.current.onDragging?.(true); };
  // eslint-disable-next-line react-hooks/refs -- the handlers read the refs only during a gesture, never while rendering
  const [pan] = useState(() => PanResponder.create({
    // Once a row is held, the card takes the moves before the row, its swipe or the page can.
    // A handle keeps its own drag (Grip), so the card leaves that one alone.
    onMoveShouldSetPanResponderCapture: () => dragRef.current?.by === 'row',
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => { if (dragRef.current) dragRef.current.moved = true; },
    onPanResponderMove: (_e, g) => follow(g.dy, g.moveY),
    onPanResponderRelease: (_e, g) => drop(g.dy),
    onPanResponderTerminate: stop,
  }));
  // Let go without moving: the row goes back to normal. The touch end reaches the card whoever holds the touch.
  const letGo = () => { const d = dragRef.current; if (d && d.by === 'row' && !d.moved) stop(); };
  return {
    drag,
    card: { ...pan.panHandlers, onTouchEnd: letGo, onTouchCancel: letGo },
    measure: (i: number) => (e: { nativeEvent: { layout: RowBox } }) => { boxes.current[i] = { y: e.nativeEvent.layout.y, height: e.nativeEvent.layout.height }; },
    box: (i: number) => boxes.current[i],
    /** Where the held row would land if it were let go now. */
    target: (dy: number) => (dragRef.current ? dropIndex(boxes.current.slice(0, count), dragRef.current.from, dy) : null),
    hold: (i: number) => hold(i, 'row'),
    grip: (i: number): Grip => ({ start: () => hold(i, 'handle'), move: follow, end: drop, cancel: stop }),
  };
}
