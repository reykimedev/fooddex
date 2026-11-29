import { accents } from '@fooddex/core';
import { IconSearch } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { Header } from '../App';
import { expiryHex, expiryLabel } from '../components/expiry';
import { Icon } from '../components/Icon';

export function HomePage() {
  const { t } = useTranslation();
  const overview = useQuery({ queryKey: ['overview'], queryFn: api.overview });
  const places = useQuery({ queryKey: ['places'], queryFn: api.places });
  const o = overview.data;
  const topPlaces = (places.data ?? []).filter((p) => p.kind === 'place');

  return (
    <>
      <Header>
        <div className="fdx-header-row">
          <span className="fdx-logo">fooddex<b>.</b></span>
          <Link to="/scan" className="fdx-icon-button" aria-label={t('nav.scan')}><IconSearch size={20} /></Link>
        </div>
      </Header>
      <main className="fdx-content">
        {overview.isLoading && <div className="fdx-empty">{t('common.loading')}</div>}
        {overview.isError && <div className="fdx-empty">{t('common.error')}</div>}
        {o && (
          <>
            <section className="fdx-hero">
              <span className="fdx-hero-badge"><Icon name="leaf" size={22} stroke={2} /></span>
              <span className="fdx-hero-kicker">{t('home.thisWeek')}</span>
              <span className="fdx-hero-number">{o.use_soon.length} <span>{t('home.toUseUp')}</span></span>
              <span className="fdx-hero-sub">{t('home.summary', { low: o.low_stock.length, list: o.open_list_entries })}</span>
            </section>
            <div className="fdx-stats">
              <div className="fdx-stat" style={{ background: accents.lilac }}><strong>{o.item_count}</strong><span>{t('home.items')}</span></div>
              <Link to="/list" className="fdx-stat" style={{ background: accents.butter }}><strong>{o.open_list_entries}</strong><span>{t('home.onList')}</span></Link>
              <div className="fdx-stat" style={{ background: accents.aqua }}><strong>{topPlaces.length}</strong><span>{t('home.places')}</span></div>
            </div>
            {o.item_count === 0 && <div className="fdx-empty">{t('home.empty')}</div>}
            {o.use_soon.length > 0 && (
              <section>
                <div className="fdx-section-head" style={{ paddingBottom: 6 }}><h2>{t('home.useSoon')}</h2></div>
                {o.use_soon.slice(0, 5).map((s) => {
                  const c = expiryHex(s.days_left);
                  return (
                    <Link key={s.id} to={`/places/${s.place_id}`} className="fdx-row">
                      <span className="fdx-row-icon" style={{ color: c }}><Icon name={s.icon} size={21} /></span>
                      <span className="fdx-row-text"><b>{s.product_name}</b><span>{s.place_name}</span></span>
                      <span className="fdx-pill" style={{ background: c }}>{expiryLabel(t, s.days_left)}</span>
                    </Link>
                  );
                })}
              </section>
            )}
          </>
        )}
        {topPlaces.length > 0 && (
          <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="fdx-section-head"><h2>{t('home.placesTitle')}</h2></div>
            <div className="fdx-places">
              {topPlaces.map((p) => {
                const c = accents[p.colour];
                return (
                  <Link key={p.id} to={`/places/${p.id}`} className="fdx-place" style={{ color: c }}>
                    <span className="fdx-place-top"><Icon name={p.icon} size={20} /><strong>{p.item_count}</strong></span>
                    <b>{p.name}</b>
                    <span style={{ color: p.use_soon_count ? c : 'var(--fdx-muted)' }}>
                      {p.use_soon_count ? t('home.expiring', { count: p.use_soon_count }) : t('home.allFine')}
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>
        )}
      </main>
    </>
  );
}
