import { dark, iconPath, radii } from '@fooddex/core';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

export function Icon({ name, size = 22, color = dark.text }: { name: string | null | undefined; size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
      <Path d={iconPath(name)} />
    </Svg>
  );
}

/** Edge-to-edge header, rounded only at the bottom. */
export function Header({ children }: { children: ReactNode }) {
  return <View style={s.header}>{children}</View>;
}

export function Title({ children }: { children: ReactNode }) {
  return <Text style={s.title}>{children}</Text>;
}

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: dark.ground },
  header: {
    backgroundColor: dark.bar, borderBottomWidth: 1, borderColor: dark.barLine, paddingTop: 48, paddingBottom: 14,
    paddingHorizontal: 16, borderBottomLeftRadius: radii.bar, borderBottomRightRadius: radii.bar, gap: 12,
  },
  title: { color: dark.text, fontSize: 24, fontWeight: '700', letterSpacing: -0.5 },
  content: { padding: 14, gap: 14, paddingBottom: 100 },
  h2: { color: dark.text, fontSize: 17, fontWeight: '700' },
  muted: { color: dark.muted, fontSize: 12 },
  text: { color: dark.text, fontSize: 15, fontWeight: '600' },
  empty: { color: dark.muted, textAlign: 'center', padding: 24, borderWidth: 1.5, borderStyle: 'dashed', borderColor: dark.lineStrong, borderRadius: radii.card },
});
