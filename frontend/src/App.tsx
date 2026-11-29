import { IconHome, IconLayoutGrid, IconListCheck, IconScan } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@fooddex/core';
import { useQuery } from '@tanstack/react-query';
import { NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { api } from './api';
import { AuthPage } from './pages/AuthPage';
import { HomePage } from './pages/HomePage';
import { ListPage } from './pages/ListPage';
import { PlacePage } from './pages/PlacePage';
import { HomiePage } from './pages/HomiePage';
import { ScanPage } from './pages/ScanPage';
import { ChainPage, StorePage, StoresPage } from './pages/StoresPage';

/** Everything behind sign-in, except the invite link and first-run setup. */
export function App() {
  const { t } = useTranslation();
  const location = useLocation();
  const me = useQuery({ queryKey: ['me'], queryFn: api.me, retry: false });
  const signedOut = me.error instanceof ApiError && me.error.status === 401;
  const status = useQuery({ queryKey: ['auth-status'], queryFn: api.authStatus, enabled: signedOut });

  const invite = location.pathname.match(/^\/invite\/([\w-]+)$/);
  if (invite && !me.data) return <AuthPage mode="invite" inviteToken={invite[1]} />;
  if (me.isLoading || (signedOut && status.isLoading)) return <div className="fdx-content"><div className="fdx-empty">{t('common.loading')}</div></div>;
  if (signedOut) return <AuthPage mode={status.data?.setup_needed ? 'setup' : 'login'} />;
  if (me.isError) return <div className="fdx-content"><div className="fdx-empty">{t('common.error')}</div></div>;

  return (
    <div className="fdx-app">
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/list" element={<ListPage />} />
        <Route path="/list/:listId" element={<ListPage />} />
        <Route path="/places/:placeId" element={<PlacePage />} />
        <Route path="/scan" element={<ScanPage />} />
        <Route path="/homie" element={<HomiePage />} />
        <Route path="/stores" element={<StoresPage />} />
        <Route path="/stores/chain/:chainId" element={<ChainPage />} />
        <Route path="/stores/:storeId" element={<StorePage />} />
      </Routes>
      <Dock />
    </div>
  );
}

function Dock() {
  const { t } = useTranslation();
  const item = (to: string, label: string, icon: ReactNode) => (
    <NavLink to={to} end={to === '/'} aria-label={label} className={({ isActive }) => (isActive ? 'fdx-dock-item active' : 'fdx-dock-item')}>
      {icon}
      <span>{label}</span>
    </NavLink>
  );
  return (
    <nav className="fdx-dock">
      {item('/', t('nav.home'), <IconHome size={21} stroke={2} />)}
      {item('/list', t('nav.list'), <IconListCheck size={21} stroke={2} />)}
      <NavLink to="/scan" aria-label={t('nav.scan')} className="fdx-dock-scan">
        <IconScan size={26} stroke={2} />
      </NavLink>
      {item('/homie', t('nav.homie'), <IconLayoutGrid size={21} stroke={2} />)}
    </nav>
  );
}

/** Edge-to-edge bar at the top, rounded only towards the content. */
export function Header({ children }: { children: ReactNode }) {
  return <header className="fdx-header">{children}</header>;
}
