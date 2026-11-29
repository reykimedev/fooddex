import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { BackHandler } from 'react-native';

/** The screens of the app. Tabs sit in the dock; the rest open on top and go back with the back button. */
export type Route =
  | { name: 'home' }
  | { name: 'list' }
  | { name: 'homie' }
  | { name: 'account' }
  | { name: 'scan'; mode?: 'add' | 'use' | 'label'; placeId?: number }
  | { name: 'place'; id: number }
  | { name: 'item'; id: number }
  | { name: 'search' }
  | { name: 'stores' }
  | { name: 'chain'; id: number }
  | { name: 'store'; id: number }
  | { name: 'check'; placeId: number };

export const tabs = ['home', 'list', 'scan', 'homie', 'account'] as const;
export type Tab = (typeof tabs)[number];

interface Nav {
  route: Route;
  stack: Route[];
  /** Open a screen on top of the current one. */
  go: (r: Route) => void;
  /** Switch tab: the stack starts again from that tab. */
  tab: (t: Tab) => void;
  back: () => void;
  replace: (r: Route) => void;
}

const Ctx = createContext<Nav | null>(null);

export function NavProvider({ children }: { children: ReactNode }) {
  const [stack, setStack] = useState<Route[]>([{ name: 'home' }]);
  const back = useCallback(() => setStack((st) => (st.length > 1 ? st.slice(0, -1) : st)), []);
  const nav = useMemo<Nav>(() => ({
    route: stack[stack.length - 1],
    stack,
    go: (r) => setStack((st) => [...st, r]),
    tab: (t) => setStack(t === 'home' ? [{ name: 'home' }] : [{ name: 'home' }, { name: t } as Route]),
    back,
    replace: (r) => setStack((st) => [...st.slice(0, -1), r]),
  }), [stack, back]);
  // Android's back button walks the stack; on home it leaves the app as usual.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (stack.length > 1) { back(); return true; }
      return false;
    });
    return () => sub.remove();
  }, [stack, back]);
  return <Ctx.Provider value={nav}>{children}</Ctx.Provider>;
}

export function useNav(): Nav {
  const n = useContext(Ctx);
  if (!n) throw new Error('useNav outside NavProvider');
  return n;
}

/** Which dock tab is lit for the current screen. */
export function tabOf(stack: Route[]): Tab {
  for (let i = stack.length - 1; i >= 0; i--) {
    const n = stack[i].name;
    if ((tabs as readonly string[]).includes(n)) return n as Tab;
    if (n === 'stores' || n === 'chain' || n === 'store') return 'list';
  }
  return 'home';
}
