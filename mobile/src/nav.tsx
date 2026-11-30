import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { BackHandler, Platform } from 'react-native';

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
  | { name: 'brands' }
  | { name: 'chain'; id: number }
  | { name: 'store'; id: number }
  | { name: 'check'; placeId: number }
  | { name: 'catalog' }
  | { name: 'type'; id: number }
  | { name: 'labels' }
  | { name: 'reminders' }
  | { name: 'cards'; open?: number }
  | { name: 'label'; code: string };

export const tabs = ['home', 'list', 'catalog', 'scan', 'stores', 'homie', 'account'] as const;
export type Tab = (typeof tabs)[number];

interface Nav {
  route: Route;
  stack: Route[];
  /** Open a screen on top of the current one. */
  go: (r: Route) => void;
  /** Switch tab: the stack starts again from that tab. */
  tab: (t: Tab) => void;
  back: () => void;
  /** Back to the screen at this place in the stack (a breadcrumb). */
  popTo: (index: number) => void;
  replace: (r: Route) => void;
}

const Ctx = createContext<Nav | null>(null);

const web = Platform.OS === 'web';

export function NavProvider({ children }: { children: ReactNode }) {
  const [stack, setStack] = useState<Route[]>(() => (web ? fromHistory() : [{ name: 'home' }]));
  // In a browser every move goes through the history, so the address bar and the back button work.
  const move = useCallback((next: (st: Route[]) => Route[], how: 'push' | 'replace') => {
    setStack((st) => {
      const n = next(st);
      if (web) {
        const url = pathOf(n[n.length - 1]);
        if (how === 'push') window.history.pushState({ stack: n }, '', url);
        else window.history.replaceState({ stack: n }, '', url);
      }
      return n;
    });
  }, []);
  const back = useCallback(() => {
    if (web && window.history.state?.stack?.length > 1) window.history.back();
    else move((st) => (st.length > 1 ? st.slice(0, -1) : st), 'replace');
  }, [move]);
  const nav = useMemo<Nav>(() => ({
    route: stack[stack.length - 1],
    stack,
    go: (r) => move((st) => [...st, r], 'push'),
    tab: (t) => move(() => (t === 'home' ? [{ name: 'home' }] : [{ name: 'home' }, { name: t } as Route]), 'push'),
    back,
    popTo: (i) => {
      const steps = stack.length - 1 - i;
      if (steps <= 0) return;
      if (web && (window.history.state?.stack?.length ?? 0) > steps) window.history.go(-steps);
      else move((st) => st.slice(0, i + 1), 'replace');
    },
    replace: (r) => move((st) => [...st.slice(0, -1), r], 'replace'),
  }), [stack, back, move]);
  useEffect(() => {
    if (web) {
      const st = fromHistory();
      window.history.replaceState({ stack: st }, '', pathOf(st[st.length - 1]));
      const pop = () => setStack(fromHistory());
      window.addEventListener('popstate', pop);
      return () => window.removeEventListener('popstate', pop);
    }
  }, []);
  // Android's back button walks the stack; on home it leaves the app as usual.
  useEffect(() => {
    if (web) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (stack.length > 1) { back(); return true; }
      return false;
    });
    return () => sub.remove();
  }, [stack, back]);
  return <Ctx.Provider value={nav}>{children}</Ctx.Provider>;
}

// The titles screens showed, by address, so breadcrumbs can name the screens below the current one.
const titles = new Map<string, string>();

/** Called by a screen's header with what it shows as its name. */
export function rememberTitle(r: Route, title: string): void {
  if (title && title !== '…') titles.set(pathOf(r), title);
}

/** The name a screen showed last, if it has been open. */
export function titleOf(r: Route): string | undefined {
  return titles.get(pathOf(r));
}

/** The browser address of a screen. */
export function pathOf(r: Route): string {
  switch (r.name) {
    case 'home': return '/';
    case 'scan': return `/scan${r.mode && r.mode !== 'add' ? `?mode=${r.mode}` : ''}${r.placeId ? `${r.mode && r.mode !== 'add' ? '&' : '?'}place=${r.placeId}` : ''}`;
    case 'place': return `/places/${r.id}`;
    case 'item': return `/items/${r.id}`;
    case 'chain': return `/chains/${r.id}`;
    case 'store': return `/stores/${r.id}`;
    case 'type': return `/types/${r.id}`;
    case 'label': return `/l/${r.code}`;
    case 'check': return `/places/${r.placeId}/check`;
    default: return `/${r.name}`;
  }
}

/** The screen at a browser address (the opposite of pathOf). */
export function routeOf(path: string, search = ''): Route {
  const q = new URLSearchParams(search);
  const m = (re: RegExp) => path.match(re)?.[1];
  let id: string | undefined;
  if ((id = m(/^\/places\/(\d+)\/check$/))) return { name: 'check', placeId: +id };
  if ((id = m(/^\/places\/(\d+)$/))) return { name: 'place', id: +id };
  if ((id = m(/^\/items\/(\d+)$/))) return { name: 'item', id: +id };
  if ((id = m(/^\/chains\/(\d+)$/))) return { name: 'chain', id: +id };
  if ((id = m(/^\/stores\/(\d+)$/))) return { name: 'store', id: +id };
  if ((id = m(/^\/types\/(\d+)$/))) return { name: 'type', id: +id };
  if ((id = m(/^\/l\/([^/]+)$/))) return { name: 'label', code: decodeURIComponent(id) };
  if (path === '/scan') {
    const mode = q.get('mode');
    return { name: 'scan', mode: mode === 'use' || mode === 'label' ? mode : 'add', placeId: q.get('place') ? Number(q.get('place')) : undefined };
  }
  const name = path.slice(1);
  if (['list', 'homie', 'account', 'search', 'stores', 'brands', 'reminders', 'cards'].includes(name)) return { name } as Route;
  if (name === 'catalog') return { name: 'catalog' };
  if (name === 'labels') return { name: 'labels' };
  return { name: 'home' };
}

function fromHistory(): Route[] {
  const saved = window.history.state?.stack as Route[] | undefined;
  if (saved?.length) return saved;
  const r = routeOf(window.location.pathname, window.location.search);
  if (r.name === 'home') return [r];
  // Deep links keep the tab they belong to lit: a type lives in the catalog, a chain or store under stores.
  if (r.name === 'type') return [{ name: 'home' }, { name: 'catalog' }, r];
  if (r.name === 'chain' || r.name === 'store') return [{ name: 'home' }, { name: 'stores' }, r];
  if (r.name === 'reminders' || r.name === 'cards') return [{ name: 'home' }, { name: 'homie' }, r];
  return [{ name: 'home' }, r];
}

export function useNav(): Nav {
  const n = useContext(Ctx);
  if (!n) throw new Error('useNav outside NavProvider');
  return n;
}

/**
 * Which dock tab is lit for the current screen: the nearest tab below it on the stack, so an item
 * opened from the catalog lights the catalog, and a place, check or item opened from home lights home.
 */
export function tabOf(stack: Route[]): Tab {
  for (let i = stack.length - 1; i >= 0; i--) {
    const n = stack[i].name;
    if ((tabs as readonly string[]).includes(n)) return n as Tab;
    if (n === 'chain' || n === 'store' || n === 'brands') return 'stores';
  }
  return 'home';
}
