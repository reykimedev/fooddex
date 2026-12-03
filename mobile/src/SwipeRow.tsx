import { accents, dark } from '@fooddex/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, PanResponder, Platform, View, type ViewStyle } from 'react-native';
import { rowTakes } from './swipeRules';
import { Glyph, Text, type Glyph as G } from './ui';

export type SwipeAction = { label: string; glyph: G; colour: string; run: () => void };

/** How far a row must travel to act, and to take the long action instead. */
const ARM = 72;
const LONG = 170;

/**
 * A row you can swipe on the phone (#151): right for `right`, left for `left`, and further left for
 * `longLeft`. The action shows behind the row as it moves. Only horizontal drags are taken, so the
 * list still scrolls. In the browser the row stays still: it has buttons and right-click there.
 * Each action is also an accessibility action, for TalkBack. `arm` sets a shorter travel for something
 * narrow, such as a tile in a grid of three; `style` goes on the outer view (rounded corners, flex).
 */
export function SwipeRow({ children, right, left, longLeft, arm = ARM, style }: {
  children: ReactNode; right?: SwipeAction; left?: SwipeAction; longLeft?: SwipeAction; arm?: number; style?: ViewStyle;
}) {
  const [x] = useState(() => new Animated.Value(0));
  const [dx, setDx] = useState(0);
  // The handlers are made once; they read the latest actions from here.
  const actsRef = useRef({ right, left, longLeft, arm });
  useEffect(() => { actsRef.current = { right, left, longLeft, arm }; });
  // eslint-disable-next-line react-hooks/refs -- the handlers read the ref only during a gesture, never while rendering
  const [pan] = useState(() => PanResponder.create({
    // Only a drag towards an action: the other way stays free for the tab swipe around the list.
    onMoveShouldSetPanResponder: (_e, g) => rowTakes(g.dx, g.dy, actsRef.current),
    onPanResponderTerminationRequest: () => false,
    onPanResponderMove: (_e, g) => {
      const a = actsRef.current;
      const v = g.dx > 0 ? (a.right ? g.dx : 0) : (a.left || a.longLeft ? g.dx : 0);
      x.setValue(v);
      setDx(v);
    },
    onPanResponderRelease: (_e, g) => {
      const a = actsRef.current;
      const act = g.dx >= a.arm ? a.right : g.dx <= -LONG && a.longLeft ? a.longLeft : g.dx <= -a.arm ? a.left : undefined;
      Animated.spring(x, { toValue: 0, useNativeDriver: Platform.OS !== 'web', bounciness: 4 }).start();
      setDx(0);
      act?.run();
    },
    onPanResponderTerminate: () => { Animated.spring(x, { toValue: 0, useNativeDriver: Platform.OS !== 'web' }).start(); setDx(0); },
  }));
  if (Platform.OS === 'web' || (!right && !left && !longLeft)) return <>{children}</>;
  const shown = dx > 0 ? right : dx <= -LONG && longLeft ? longLeft : dx < 0 ? (left ?? longLeft) : undefined;
  const armed = dx >= arm || dx <= -arm;
  // TalkBack can't swipe a row: the same actions are offered as accessibility actions.
  const acts = [right, left, longLeft].filter((a): a is SwipeAction => !!a);
  return (
    <View style={[{ overflow: 'hidden' }, style]}>
      {shown && (
        <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', justifyContent: dx > 0 ? 'flex-start' : 'flex-end',
          paddingHorizontal: arm < ARM ? 8 : 16, gap: arm < ARM ? 4 : 8, backgroundColor: armed ? shown.colour : dark.surface }}>
          <Glyph name={shown.glyph} size={18} color={armed ? dark.ink : shown.colour} />
          <Text style={{ color: armed ? dark.ink : shown.colour, fontWeight: '700', fontSize: 13 }}>{shown.label}</Text>
        </View>
      )}
      <Animated.View {...pan.panHandlers} accessibilityActions={acts.map((a, i) => ({ name: `swipe${i}`, label: a.label }))}
        onAccessibilityAction={(e) => acts[Number(e.nativeEvent.actionName.slice(5))]?.run()} style={{ flexGrow: 1, transform: [{ translateX: x }], backgroundColor: dark.surface }}>
        {children}
      </Animated.View>
    </View>
  );
}

export const swipeColours = { add: accents.mint, use: accents.butter, remove: accents.rose };
