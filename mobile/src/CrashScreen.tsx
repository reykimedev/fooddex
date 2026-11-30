import { accents, dark, radii, resources } from '@fooddex/core';
import { Component, useState, type ComponentType, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, Text, View } from 'react-native';

/**
 * The app's last line of defence. In a release build an error React Native can't go on from closes the
 * app at once, with nothing on screen. Instead the app shows what went wrong, with a button to copy
 * it, so a crash can be reported and fixed. Covers three cases: the app's code failing while it loads
 * (a module that throws at import), a render error, and any other fatal JavaScript error. A crash in
 * Android's own (native) code still closes the app.
 *
 * Kept small on purpose: plain React Native only, no fonts, i18next or app UI, which may be what failed.
 */

type Crash = { error: unknown; where: string };

const listeners = new Set<(c: Crash) => void>();
let last: Crash | null = null;

function report(c: Crash) {
  last = c;
  console.error(`[crash] ${c.where}`, c.error);
  for (const l of listeners) l(c);
}

type Handler = (error: unknown, fatal?: boolean) => void;
const errorUtils = (globalThis as { ErrorUtils?: { getGlobalHandler(): Handler; setGlobalHandler(h: Handler): void } }).ErrorUtils;
if (errorUtils) {
  const previous = errorUtils.getGlobalHandler();
  errorUtils.setGlobalHandler((error, fatal) => {
    // A fatal error would close the app: show it instead. The rest go where they went before.
    if (fatal) report({ error, where: 'fatal' });
    else previous(error, fatal);
  });
}

function loadApp(): ComponentType | Crash {
  try {
    // Loaded here, not imported, so a module that throws while loading lands on the crash screen.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const app = (require('../App') as { default?: ComponentType } | undefined)?.default;
    // Metro hands a load error to the global handler (above) and returns nothing: show that error.
    if (last) return { ...last, where: 'start' };
    return app ?? { error: new Error('App did not load'), where: 'start' };
  } catch (error) {
    return { error, where: 'start' };
  }
}

/** The registered root: the app, or the crash screen when it fails. */
export class Root extends Component<object, { crash: Crash | null; tries: number }> {
  state = { crash: last, tries: 0 };
  private off = () => {};

  static getDerivedStateFromError(error: unknown) {
    return { crash: { error, where: 'render' } };
  }

  componentDidCatch(error: unknown) {
    report({ error, where: 'render' });
  }

  componentDidMount() {
    const l = (crash: Crash) => this.setState({ crash });
    listeners.add(l);
    this.off = () => listeners.delete(l);
  }

  componentWillUnmount() {
    this.off();
  }

  render(): ReactNode {
    if (this.state.crash) {
      return <CrashScreen crash={this.state.crash} onRetry={() => { last = null; this.setState((s) => ({ crash: null, tries: s.tries + 1 })); }} />;
    }
    const App = loadApp();
    if (typeof App !== 'function') return <CrashScreen crash={App} onRetry={() => this.setState((s) => ({ tries: s.tries + 1 }))} />;
    return <App key={this.state.tries} />;
  }
}

function describe({ error, where }: Crash): string {
  const e = error as { name?: string; message?: string; stack?: string } | null;
  const head = e?.message ? `${e.name ?? 'Error'}: ${e.message}` : String(error);
  const build = process.env.EXPO_PUBLIC_BUILD_NUMBER ?? '?';
  const stack = (e?.stack ?? '').split('\n').slice(0, 12).join('\n');
  return [head, `where: ${where} · build ${build} · ${Platform.OS} ${Platform.Version}`, stack].filter(Boolean).join('\n\n');
}

function CrashScreen({ crash, onRetry }: { crash: Crash; onRetry: () => void }) {
  const de = Intl.DateTimeFormat().resolvedOptions().locale.startsWith('de');
  const texts = (de ? resources.de : resources.en).translation;
  const [copied, setCopied] = useState(false);
  const details = describe(crash);
  const copy = async () => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const Clipboard = require('expo-clipboard') as typeof import('expo-clipboard');
      await Clipboard.setStringAsync(details);
      setCopied(true);
    } catch { /* no clipboard: the text can still be selected */ }
  };
  const button = (label: string, onPress: () => void, primary: boolean) => (
    <Pressable onPress={onPress} accessibilityRole="button"
      style={({ pressed }) => ({ minHeight: 48, paddingHorizontal: 16, borderRadius: radii.button, alignItems: 'center', justifyContent: 'center',
        backgroundColor: primary ? accents.mint : dark.surface, opacity: pressed ? 0.7 : 1 })}>
      <Text style={{ color: primary ? dark.ink : dark.text, fontWeight: '700', fontSize: 15 }}>{label}</Text>
    </Pressable>
  );
  return (
    <ScrollView style={{ flex: 1, backgroundColor: dark.ground }} contentContainerStyle={{ padding: 24, paddingTop: 64, gap: 16 }}>
      <Text style={{ color: dark.text, fontSize: 22, fontWeight: '700' }}>{texts['crash.title']}</Text>
      <Text style={{ color: dark.muted, fontSize: 15, lineHeight: 21 }}>{texts['crash.body']}</Text>
      <View style={{ padding: 12, borderRadius: radii.card, backgroundColor: dark.surface }}>
        <Text selectable style={{ color: dark.text, fontSize: 12, fontFamily: Platform.OS === 'android' ? 'monospace' : undefined }}>{details}</Text>
      </View>
      {button(copied ? texts['crash.copied'] : texts['crash.copy'], () => void copy(), true)}
      {button(texts['crash.retry'], onRetry, false)}
    </ScrollView>
  );
}
