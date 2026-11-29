import { accents } from '@fooddex/core';
import { IconChevronLeft } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { Header } from '../App';
import { expiryHex, expiryLabel } from '../components/expiry';
import { Icon } from '../components/Icon';

export function PlacePage() {
  const { t } = useTranslation();
  const id = Number(useParams().placeId);
  const qc = useQueryClient();
  const place = useQuery({ queryKey: ['place', id], queryFn: () => api.place(id) });
  const [notice, setNotice] = useState<string | null>(null);
  const use = useMutation({
    mutationFn: (stockId: number) => api.useStock(stockId),
    onSuccess: (r) => {
      setNotice(r.added_to_list ? `${t(`list.reason.${r.added_to_list.reason}`)}: ${r.added_to_list.name} → ${t('nav.list')}` : null);
      qc.invalidateQueries();
    },
  });
  const p = place.data;
  const colour = p ? accents[p.colour] : undefined;

  return (
    <>
      <Header>
        <div className="fdx-header-row" style={{ justifyContent: 'flex-start' }}>
          <Link to="/" className="fdx-icon-button" aria-label="Back"><IconChevronLeft size={22} /></Link>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <h1 className="fdx-title" style={{ color: colour }}>{p?.name ?? '…'}</h1>
            {p && <span className="fdx-sub">{p.item_count} {t('home.items')}</span>}
          </div>
        </div>
      </Header>
      <main className="fdx-content">
        {notice && <div className="fdx-toast" role="status">{notice}</div>}
        {place.isLoading && <div className="fdx-empty">{t('common.loading')}</div>}
        {p && p.stock.length === 0 && <div className="fdx-empty">{t('home.empty')}</div>}
        <section>
          {p?.stock.map((s) => (
            <div key={s.id} className="fdx-row">
              <span className="fdx-row-icon" style={{ color: s.days_left !== null ? expiryHex(s.days_left) : colour }}><Icon name={s.icon} size={21} /></span>
              <span className="fdx-row-text">
                <b>{s.product_name}</b>
                <span>{s.quantity} {s.unit}{s.expires_on ? ` · ${expiryLabel(t, s.days_left)}` : ''}</span>
              </span>
              <button type="button" className="fdx-row-action" disabled={use.isPending} onClick={() => use.mutate(s.id)}>−1</button>
            </div>
          ))}
        </section>
      </main>
    </>
  );
}
