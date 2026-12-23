import { accents, brand, dark, iconPath, radii } from '@fooddex/core';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Animated, BackHandler, Keyboard, Modal, type NativeScrollEvent, type NativeSyntheticEvent, Platform, Pressable, ScrollView, type ScrollViewProps, type StyleProp, StyleSheet, Text as RNText, TextInput, type TextProps, type TextStyle, useWindowDimensions, View, type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { keyboardCover } from './keyboard';
import { usePullSlide } from './PullToClose';
import { rememberTitle, titleOf, useNav, type Route } from './nav';

/** Wide windows (a desktop browser, a tablet) get a side menu and a centred column instead of the dock. */
export const WIDE = 900;
export const useWide = () => useWindowDimensions().width >= WIDE;

const families: Record<string, string> = {
  '400': 'SpaceGrotesk_400Regular', '500': 'SpaceGrotesk_500Medium', '600': 'SpaceGrotesk_600SemiBold', '700': 'SpaceGrotesk_700Bold',
};

/** Text in Space Grotesk: the font file is picked from the style's fontWeight. */
export function Text({ style, ...rest }: TextProps) {
  const flat = StyleSheet.flatten(style) ?? {};
  const family = families[String(flat.fontWeight ?? '400')] ?? families['400'];
  return <RNText {...rest} style={[{ color: dark.text }, flat, { fontFamily: family, fontWeight: undefined }]} />;
}

/** Item icons (line art from the shared icon set). */
export function Icon({ name, size = 26, color = dark.text, stroke = 1.9 }: { name: string | null | undefined; size?: number; color?: string; stroke?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round">
      <Path d={iconPath(name)} fill={color} fillOpacity={0.2} />
    </Svg>
  );
}

/** Interface icons: navigation, actions. */
const glyphs = {
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  list: 'M9 6h11 M9 12h11 M9 18h11 M4 6l1 1 2-2 M4 12l1 1 2-2 M4 18l1 1 2-2',
  sort: 'M8 5v14 M5 8l3-3 3 3 M16 19V5 M13 16l3 3 3-3',
  scan: 'M4 8V6a2 2 0 0 1 2-2h2 M16 4h2a2 2 0 0 1 2 2v2 M20 16v2a2 2 0 0 1-2 2h-2 M8 20H6a2 2 0 0 1-2-2v-2 M7 12h10',
  grid: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z',
  back: 'M15 6l-6 6 6 6',
  next: 'M9 6l6 6-6 6',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  search: 'M11 4a7 7 0 1 0 .01 0z M20 20l-3.5-3.5',
  history: 'M4 12a8 8 0 1 0 2.3-5.7 M4 4v5h5 M12 8v4l3 2',
  plus: 'M12 5v14 M5 12h14',
  minus: 'M5 12h14',
  close: 'M6 6l12 12 M18 6L6 18',
  check: 'M5 12l5 5 9-10',
  edit: 'M4 20h4l10-10-4-4L4 16z M13 7l4 4',
  pin: 'M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11z M12 8a2 2 0 1 0 .01 0z',
  torch: 'M8 3h8v3l-2 3v12h-4V9L8 6z M12 12v2',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v5 M14 11v5',
  user: 'M12 4a4 4 0 1 0 .01 0z M5 20c0-4 3-6 7-6s7 2 7 6',
  qr: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h2v2h-2z M18 18h2v2h-2z M18 14h2 M14 18v2',
  store: 'M4 9l1-5h14l1 5 M5 9v11h14V9 M4 9a3 3 0 0 0 5 1 3 3 0 0 0 6 0 3 3 0 0 0 5-1 M10 20v-5h4v5',
  clipboard: 'M8 5H6v15h12V5h-2 M9 3h6v4H9z M9 12l2 2 4-4',
  book: 'M5 4h13v16H7a2 2 0 0 1-2-2z M5 18a2 2 0 0 1 2-2h11 M9 8h6',
  link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1 M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1',
  alert: 'M12 4l9 16H3z M12 10v4 M12 17h.01',
  logout: 'M10 4H5v16h5 M15 8l4 4-4 4 M19 12H9',
} as const;
export type Glyph = keyof typeof glyphs;

export function Glyph({ name, size = 22, color = dark.text, stroke = 2 }: { name: Glyph; size?: number; color?: string; stroke?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round">
      <Path d={glyphs[name]} />
    </Svg>
  );
}

/** Edge-to-edge header, rounded only at the bottom. */
export function Header({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const top = useSafeAreaInsets().top;
  return <View style={[s.header, { paddingTop: Math.max(top, 12) + 10 }, style]}>{children}</View>;
}

/**
 * Header of an inner screen: back, a small kicker line, the title, and an optional action.
 * `crumb` names the screen in breadcrumbs when the title doesn't (an item page shows its name below).
 */
export function BackHeader({ title, kicker, right, children, crumb }: { title: string; kicker?: string; right?: ReactNode; children?: ReactNode; crumb?: string }) {
  const nav = useNav();
  rememberTitle(nav.route, crumb ?? title);
  return (
    <Header>
      <Crumbs />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Pressable onPress={nav.back} accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} style={{ width: 40, height: 44, justifyContent: 'center' }}>
          <Glyph name="back" />
        </Pressable>
        <View style={{ flex: 1 }}>
          {!!kicker && <Text style={{ color: dark.muted, fontSize: 12 }} numberOfLines={1}>{kicker}</Text>}
          <Text style={{ fontSize: 22, fontWeight: '700', letterSpacing: -0.5 }} numberOfLines={1}>{title}</Text>
        </View>
        {right}
      </View>
      {children}
    </Header>
  );
}

/** The tab screens' names, for breadcrumbs. */
const TAB_TITLES: Partial<Record<Route['name'], string>> = {
  home: 'nav.home', list: 'nav.list', catalog: 'homie.catalog', stores: 'homie.stores', homie: 'nav.homie', account: 'nav.account',
  search: 'search.title', scan: 'nav.scan', brands: 'stores.brands', labels: 'labels.title',
};

/**
 * Where you are (#91): Home › Freezer › Drawer 2, each one a link back. Shown when there is more than
 * one screen to go back to, or on wide windows; the current screen is the title under it.
 */
function Crumbs() {
  const nav = useNav();
  const { t } = useTranslation();
  const wide = useWide();
  const below = nav.stack.slice(0, -1);
  if (below.length < (wide ? 1 : 2)) return null;
  const name = (r: Route) => titleOf(r) ?? (TAB_TITLES[r.name] ? t(TAB_TITLES[r.name]!) : '…');
  return (
    <View accessibilityRole="header" style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'nowrap', overflow: 'hidden', paddingLeft: 46, marginBottom: -4, gap: 4 }}>
      {below.map((r, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: i === 0 ? 0 : 1 }}>
          {i > 0 && <Text style={{ color: dark.faint, fontSize: 12 }}>›</Text>}
          <Pressable onPress={() => nav.popTo(i)} accessibilityRole="link" hitSlop={6}>
            {({ hovered }: { hovered?: boolean; pressed: boolean }) => (
              <Text numberOfLines={1} style={{ color: hovered ? dark.text : dark.muted, fontSize: 12, textDecorationLine: hovered ? 'underline' : 'none' }}>{name(r)}</Text>
            )}
          </Pressable>
        </View>
      ))}
    </View>
  );
}

export function Title({ children }: { children: ReactNode }) {
  return <Text style={s.title}>{children}</Text>;
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[s.card, style]}>{children}</View>;
}

export function SectionTitle({ children, action, onAction }: { children: ReactNode; action?: string; onAction?: () => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 4 }}>
      <Text style={s.h2}>{children}</Text>
      {!!action && <Pressable onPress={onAction} hitSlop={10}><Text style={s.link}>{action}</Text></Pressable>}
    </View>
  );
}

export function Chip({ children, tone }: { children: ReactNode; tone?: 'mint' | 'butter' | 'rose' }) {
  const bg = tone === 'mint' ? '#17381F' : dark.surface;
  const fg = tone ? accents[tone] : dark.muted;
  return (
    <View style={{ paddingHorizontal: 9, height: 26, borderRadius: radii.badge + 2, backgroundColor: bg, borderWidth: 1, borderColor: tone ? 'transparent' : dark.line, justifyContent: 'center' }}>
      <Text style={{ color: fg, fontSize: 12, fontWeight: '600' }}>{children}</Text>
    </View>
  );
}

export function Pill({ children, colour }: { children: ReactNode; colour: string }) {
  return (
    <View style={{ backgroundColor: colour, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 }}>
      <Text style={{ color: dark.ink, fontWeight: '700', fontSize: 12 }}>{children}</Text>
    </View>
  );
}

type ButtonKind = 'primary' | 'light' | 'outline' | 'quiet' | 'danger';
export function Button({ label, onPress, kind = 'primary', disabled, icon, style, small }: {
  label: string; onPress?: () => void; kind?: ButtonKind; disabled?: boolean; icon?: Glyph; style?: StyleProp<ViewStyle>; small?: boolean;
}) {
  const bg = { primary: accents.mint, light: dark.text, outline: 'transparent', quiet: dark.surface, danger: 'transparent' }[kind];
  const fg = { primary: brand.greenDeep, light: dark.ink, outline: dark.text, quiet: dark.text, danger: accents.rose }[kind];
  const border = kind === 'outline' ? dark.lineStrong : kind === 'danger' ? accents.rose : 'transparent';
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button"
      style={({ pressed }) => [{
        height: small ? 40 : 48, paddingHorizontal: small ? 12 : 16, borderRadius: radii.button, backgroundColor: bg, borderWidth: 1, borderColor: border,
        flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.4 : pressed ? 0.8 : 1,
      }, style]}>
      {icon && <Glyph name={icon} size={18} color={fg} />}
      <Text style={{ color: fg, fontWeight: '700', fontSize: small ? 14 : 15 }}>{label}</Text>
    </Pressable>
  );
}

export function IconButton({ glyph, onPress, label, light, size = 44 }: { glyph: Glyph; onPress?: () => void; label: string; light?: boolean; size?: number }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={4}
      style={({ pressed }) => ({ width: size, height: size, borderRadius: radii.button, backgroundColor: light ? dark.text : dark.surface, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}>
      <Glyph name={glyph} size={20} color={light ? dark.ink : dark.text} />
    </Pressable>
  );
}

/** Minus, the amount, plus: plus is the bright one, as in the mockups. */
export function Stepper({ value, onMinus, onPlus, big, unit, hideValue }: { value: number; onMinus?: () => void; onPlus?: () => void; big?: boolean; unit?: string; hideValue?: boolean }) {
  const size = big ? 52 : 40;
  const shown = Number.isInteger(value) ? String(value) : value.toFixed(1);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: big ? 14 : 10 }}>
      <Pressable onPress={onMinus} accessibilityRole="button" accessibilityLabel="Less" hitSlop={6}
        style={{ width: size, height: size, borderRadius: radii.button, borderWidth: 1, borderColor: dark.lineStrong, alignItems: 'center', justifyContent: 'center' }}>
        <Glyph name="minus" size={18} />
      </Pressable>
      {!hideValue && (
        <Text style={{ fontSize: big ? 30 : 18, fontWeight: '700', minWidth: big ? 44 : 26, textAlign: 'center' }}>
          {shown}{unit && unit !== 'pcs' ? <Text style={{ fontSize: 13, color: dark.muted }}> {unit}</Text> : null}
        </Text>
      )}
      <Pressable onPress={onPlus} accessibilityRole="button" accessibilityLabel="More" hitSlop={6}
        style={{ width: size, height: size, borderRadius: radii.button, backgroundColor: dark.text, alignItems: 'center', justifyContent: 'center' }}>
        <Glyph name="plus" size={18} color={dark.ink} />
      </Pressable>
    </View>
  );
}

export function Segmented<T extends string | number>({ value, onChange, options, style }: {
  value: T | undefined; onChange: (v: T) => void; options: [T, string, (number | string)?][]; style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[{ flexDirection: 'row', gap: 4, padding: 4, borderRadius: radii.button, backgroundColor: dark.ground }, style]}>
      {options.map(([key, label, count]) => {
        const on = key === value;
        return (
          <Pressable key={String(key)} onPress={() => onChange(key)} accessibilityRole="tab" accessibilityState={{ selected: on }}
            style={{ flex: 1, height: 38, borderRadius: radii.chip, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? dark.text : 'transparent', flexDirection: 'row', gap: 6, paddingHorizontal: 6 }}>
            <Text numberOfLines={1} style={{ color: on ? dark.ink : dark.text, fontWeight: '700', fontSize: 13 }}>{label}</Text>
            {count !== undefined && <Text style={{ color: on ? dark.ink : dark.muted, opacity: 0.6, fontSize: 13, fontWeight: '600' }}>{count}</Text>}
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field({ label, value, onChange, placeholder, hint, secret, keyboard, autoFocus, onSubmit, style }: {
  label?: string; value: string; onChange: (v: string) => void; placeholder?: string; hint?: string; secret?: boolean;
  keyboard?: 'default' | 'url' | 'numeric'; autoFocus?: boolean; onSubmit?: () => void; style?: StyleProp<TextStyle>;
}) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 6, flexGrow: 1 }}>
      {!!label && <Text style={{ fontSize: 12, color: dark.muted }}>{label}</Text>}
      <TextInput value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={dark.faint} secureTextEntry={secret}
        autoCapitalize="none" autoCorrect={false} keyboardType={keyboard ?? 'default'} autoFocus={autoFocus} onSubmitEditing={onSubmit}
        onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} accessibilityLabel={label ?? placeholder}
        style={[{ height: 48, borderRadius: radii.button, borderWidth: 1.5, borderColor: focus ? accents.mint : dark.lineStrong, backgroundColor: dark.ground,
          color: dark.text, paddingHorizontal: 14, fontSize: 16, fontFamily: families['500'] }, style]} />
      {!!hint && <Text style={{ color: dark.muted, fontSize: 12 }}>{hint}</Text>}
    </View>
  );
}

/** Pick one of a few options: chips that wrap. */
export function Choice<T extends string | number | null>({ label, value, onChange, options }: {
  label?: string; value: T; onChange: (v: T) => void; options: [T, string][];
}) {
  return (
    <View style={{ gap: 6 }}>
      {!!label && <Text style={{ fontSize: 12, color: dark.muted }}>{label}</Text>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {options.map(([key, text]) => {
          const on = key === value;
          return (
            <Pressable key={String(key)} onPress={() => onChange(key)} accessibilityRole="radio" accessibilityState={{ selected: on }}
              style={{ height: 36, paddingHorizontal: 12, borderRadius: radii.chip, justifyContent: 'center', backgroundColor: on ? dark.text : dark.ground, borderWidth: 1, borderColor: on ? dark.text : dark.lineStrong }}>
              <Text style={{ color: on ? dark.ink : dark.text, fontWeight: '600', fontSize: 13 }}>{text}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function Check({ label, value, onChange, sub }: { label: string; value: boolean; onChange: (v: boolean) => void; sub?: string }) {
  return (
    <Pressable onPress={() => onChange(!value)} accessibilityRole="checkbox" accessibilityState={{ checked: value }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 15, fontWeight: '500' }}>{label}</Text>
        {!!sub && <Text style={s.muted}>{sub}</Text>}
      </View>
      <View style={{ width: 24, height: 24, borderRadius: 5, backgroundColor: value ? accents.mint : 'transparent', borderWidth: value ? 0 : 1.5, borderColor: dark.lineStrong, alignItems: 'center', justifyContent: 'center' }}>
        {value && <Glyph name="check" size={16} color={brand.greenDeep} stroke={3} />}
      </View>
    </Pressable>
  );
}

/**
 * Sheets are drawn by the app shell's <SheetHost>, inside the app's own window. A React Native Modal is a
 * separate Android window that never hears about the keyboard, so sheets in it ended up behind it.
 */
type Layer = { id: number; node: ReactNode; onClose: () => void };
const SheetCtx = createContext<((id: number, layer: Layer | null) => void) | null>(null);
let nextSheet = 1;

/** Wraps the signed-in app: shows the open sheets on top of it, above the keyboard. */
export function SheetHost({ children }: { children: ReactNode }) {
  const [layers, setLayers] = useState<Layer[]>([]);
  const set = useCallback((id: number, layer: Layer | null) => setLayers((ls) => {
    const at = ls.findIndex((l) => l.id === id);
    if (!layer) return at < 0 ? ls : ls.filter((l) => l.id !== id);
    if (at < 0) return [...ls, layer];
    const next = ls.slice();
    next[at] = layer;
    return next;
  }), []);
  return (
    <SheetCtx.Provider value={set}>
      <View style={{ flex: 1 }}>
        {children}
        {layers.map((l) => <SheetFrame key={l.id} onClose={l.onClose}>{l.node}</SheetFrame>)}
      </View>
    </SheetCtx.Provider>
  );
}

/** Bottom sheet over the current screen (a centred dialog on wide windows). */
export function Sheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  const host = useContext(SheetCtx);
  const [id] = useState(() => nextSheet++);
  useEffect(() => { host?.(id, open ? { id, node: children, onClose } : null); }, [host, id, open, children, onClose]);
  useEffect(() => () => host?.(id, null), [host, id]);
  // Android's back button closes the sheet first (the newest listener is asked first).
  useEffect(() => {
    if (!open || Platform.OS === 'web') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [open, onClose]);
  if (host) return null;
  // Outside the shell (not used today): a plain modal.
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <SheetFrame onClose={onClose}>{children}</SheetFrame>
    </Modal>
  );
}

/**
 * A list that scrolls inside a sheet tells the sheet, when a finger goes down on it, whether it is
 * scrolled down. A pull down there then scrolls the list back up instead of closing the sheet.
 */
const SheetListCtx = createContext<RefObject<boolean> | null>(null);

/** A ScrollView for a list inside a sheet (see SheetListCtx). Outside a sheet it is a plain ScrollView. */
export function SheetScroll({ onScroll, onTouchStart, ...rest }: ScrollViewProps) {
  const scrolledRef = useContext(SheetListCtx);
  const offset = useRef(0);
  return (
    <ScrollView scrollEventThrottle={32} {...rest}
      onScroll={(e: NativeSyntheticEvent<NativeScrollEvent>) => { offset.current = e.nativeEvent.contentOffset.y; onScroll?.(e); }}
      // The list hears the touch before the sheet around it does.
      onTouchStart={(e) => { if (scrolledRef) scrolledRef.current = offset.current > 1; onTouchStart?.(e); }} />
  );
}

/**
 * The backdrop and the card. Rises above the keyboard and scrolls when taller than the space left.
 * On the phone a pull down from its top closes it, like the list's add panel (touch only, not on a wide window).
 */
function SheetFrame({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const wide = useWide();
  const keyboard = useKeyboardHeight();
  const inListRef = useRef(false);
  const pull = usePullSlide(onClose, () => { const skip = inListRef.current; inListRef.current = false; return skip; });
  return (
    <View style={[StyleSheet.absoluteFill, { justifyContent: wide ? 'center' : 'flex-end', alignItems: wide ? 'center' : 'stretch', paddingTop: insets.top + 12, paddingBottom: keyboard }]}>
      <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.55)' }]} onPress={onClose} accessibilityLabel="Close" />
      <SheetListCtx.Provider value={inListRef}>
      <Animated.ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} {...(wide ? {} : pull.props)}
        style={wide
          ? { flexGrow: 0, width: '100%', maxWidth: 520, backgroundColor: dark.surface, borderRadius: radii.bar }
          : [{ flexGrow: 0, backgroundColor: dark.surface, borderTopLeftRadius: radii.bar, borderTopRightRadius: radii.bar }, pull.style]}
        contentContainerStyle={wide ? { padding: 22, gap: 14 } : { padding: 18, paddingBottom: 18 + (keyboard ? 0 : insets.bottom), gap: 14 }}>
        {/* The grip holds a pull itself, so it closes the sheet also when its content can scroll (#281). */}
        {!wide && (
          <View {...pull.grip} style={{ alignItems: 'center', paddingTop: 18, paddingBottom: 10, marginTop: -18, marginBottom: -10, touchAction: 'none' } as object}>
            <View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: dark.lineStrong }} />
          </View>
        )}
        {children}
      </Animated.ScrollView>
      </SheetListCtx.Provider>
    </View>
  );
}

/**
 * How much of the bottom of the app the keyboard covers, including the strip some keyboards show on
 * top (clipboard, suggestions). 0 when hidden, and always 0 in a browser, which resizes the page itself.
 * Android draws the app edge to edge and no longer shrinks it for the keyboard, so screens pad by this.
 * The event comes again whenever the height changes while the keyboard stays open (strip shown or hidden).
 * It starts from the keyboard already open: a sheet that opens while typing (a search result picked,
 * a code looked up) hears no new event, and used to start at 0 and sit behind the keyboard.
 */
export function useKeyboardHeight() {
  const [height, setHeight] = useState(() => (Platform.OS === 'web' ? 0 : Keyboard.metrics()?.height ?? 0));
  const navBar = useSafeAreaInsets().bottom;
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const ios = Platform.OS === 'ios';
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e) => setHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setHeight(0));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return keyboardCover(height, Platform.OS, navBar);
}

/** Fills the space above the keyboard, so the focused field and the content scroll into view instead of hiding behind it. */
export function AboveKeyboard({ children, off }: { children: ReactNode; off?: boolean }) {
  const keyboard = useKeyboardHeight();
  return <View style={{ flex: 1, paddingBottom: off ? 0 : keyboard }}>{children}</View>;
}

/** Square icon tile in an accent colour, used in rows. */
export function IconBox({ icon, colour = dark.text, size = 40, filled }: { icon: string | null | undefined; colour?: string; size?: number; filled?: boolean }) {
  return (
    <View style={{ width: size, height: size, borderRadius: radii.button, borderWidth: filled ? 0 : 1.5, borderColor: colour, backgroundColor: filled ? brand.green : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={icon} color={filled ? accents.mint : colour} size={size * 0.65} />
    </View>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <Text style={s.empty}>{children}</Text>;
}

export function Note({ tone = 'mint', children }: { tone?: 'mint' | 'butter' | 'rose'; children: ReactNode }) {
  return (
    <View style={{ borderRadius: radii.chip, borderLeftWidth: 3, borderLeftColor: accents[tone], backgroundColor: dark.ground, padding: 12 }}>
      <Text style={{ fontSize: 13, lineHeight: 18 }}>{children}</Text>
    </View>
  );
}

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: dark.ground },
  header: {
    backgroundColor: dark.bar, borderBottomWidth: 1, borderColor: dark.barLine, paddingBottom: 14,
    paddingHorizontal: 16, borderBottomLeftRadius: radii.bar, borderBottomRightRadius: radii.bar, gap: 12,
  },
  title: { color: dark.text, fontSize: 24, fontWeight: '700', letterSpacing: -0.5 },
  content: { padding: 14, gap: 14, paddingBottom: 120 },
  card: { backgroundColor: dark.surface, borderRadius: radii.card, borderWidth: 1, borderColor: dark.line, padding: 14, gap: 12 },
  h2: { color: dark.text, fontSize: 17, fontWeight: '700' },
  link: { color: accents.mint, fontSize: 13, fontWeight: '600' },
  muted: { color: dark.muted, fontSize: 12 },
  text: { color: dark.text, fontSize: 15, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  divider: { height: 1, backgroundColor: dark.line },
  empty: { color: dark.muted, textAlign: 'center', padding: 24, borderWidth: 1.5, borderStyle: 'dashed', borderColor: dark.lineStrong, borderRadius: radii.card, fontSize: 14 },
});
