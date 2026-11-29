import { accents } from '@fooddex/core';
import { IconChevronLeft, IconChevronRight, IconMapPin } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { Header } from '../App';
import { AislesEditor, PlacementsEditor } from '../components/AislesEditor';
import { currentPosition } from '../components/location';

function Back({ to }: { to: string }) {
  return <Link to={to} className="fdx-icon-button" aria-label="Back"><IconChevronLeft size={22} /></Link>;
}

function AddForm({ placeholder, onAdd }: { placeholder: string; onAdd: (name: string) => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  return (
    <form className="fdx-add-row" onSubmit={(e: FormEvent) => { e.preventDefault(); if (name.trim()) { onAdd(name.trim()); setName(''); } }}>
      <input className="fdx-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
      <button type="submit" className="fdx-primary" disabled={!name.trim()}>{t('list.add')}</button>
    </form>
  );
}

/** Store manager: chains with their branches, and stores without a chain. */
export function StoresPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ['chains'], queryFn: api.chains });
  const refresh = () => qc.invalidateQueries();
  const addChain = useMutation({ mutationFn: api.createChain, onSuccess: refresh });
  const addStore = useMutation({ mutationFn: api.createStore, onSuccess: refresh });

  return (
    <>
      <Header>
        <div className="fdx-header-row" style={{ justifyContent: 'flex-start' }}>
          <Back to="/list" />
          <div style={{ display: 'flex', flexDirection: 'column' }}><h1 className="fdx-title">{t('stores.title')}</h1><span className="fdx-sub">{t('stores.hint')}</span></div>
        </div>
      </Header>
      <main className="fdx-content">
        {data.data?.chains.map((c) => (
          <section key={c.id} className="fdx-add" style={{ borderTop: `3px solid ${accents[c.colour]}` }}>
            <Link to={`/stores/chain/${c.id}`} className="fdx-row" style={{ borderTop: 0 }}>
              <span className="fdx-row-text"><b>{c.name}</b><span>{t('stores.aisles')}</span></span><IconChevronRight size={18} />
            </Link>
            {c.stores.map((s) => (
              <Link key={s.id} to={`/stores/${s.id}`} className="fdx-row">
                <span className="fdx-row-text"><b>{s.name}</b><span>{s.own_aisles ? t('stores.ownAisles') : t('stores.followsChain', { chain: c.name })}</span></span>
                <IconChevronRight size={18} />
              </Link>
            ))}
            <AddForm placeholder={t('stores.newBranch')} onAdd={(name) => addStore.mutate({ name, chain_id: c.id })} />
          </section>
        ))}
        {data.data && data.data.stores.length > 0 && (
          <section className="fdx-add">
            {data.data.stores.map((s) => (
              <Link key={s.id} to={`/stores/${s.id}`} className="fdx-row" style={{ borderTop: 0 }}>
                <span className="fdx-row-text"><b>{s.name}</b><span>{t('stores.ownAisles')}</span></span><IconChevronRight size={18} />
              </Link>
            ))}
          </section>
        )}
        <AddForm placeholder={t('stores.newChain')} onAdd={(name) => addChain.mutate(name)} />
        <AddForm placeholder={t('stores.newStore')} onAdd={(name) => addStore.mutate({ name })} />
      </main>
    </>
  );
}

export function ChainPage() {
  const { t } = useTranslation();
  const id = Number(useParams().chainId);
  const chains = useQuery({ queryKey: ['chains'], queryFn: api.chains });
  const data = useQuery({ queryKey: ['chain-aisles', id], queryFn: () => api.chainAisles(id) });
  const chain = chains.data?.chains.find((c) => c.id === id);
  return (
    <>
      <Header>
        <div className="fdx-header-row" style={{ justifyContent: 'flex-start' }}>
          <Back to="/stores" />
          <div style={{ display: 'flex', flexDirection: 'column' }}><h1 className="fdx-title">{chain?.name ?? '…'}</h1><span className="fdx-sub">{t('stores.aisles')}</span></div>
        </div>
      </Header>
      <main className="fdx-content">
        {data.data && <AislesEditor owner={{ chain_id: id }} aisles={data.data.aisles} />}
        {data.data && <PlacementsEditor owner={{ chain_id: id }} aisles={data.data.aisles} placements={data.data.placements} />}
      </main>
    </>
  );
}

export function StorePage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const id = Number(useParams().storeId);
  const store = useQuery({ queryKey: ['store', id], queryFn: () => api.store(id) });
  const customise = useMutation({ mutationFn: () => api.customiseStore(id), onSuccess: () => qc.invalidateQueries() });
  const inherit = useMutation({ mutationFn: () => api.inheritStore(id), onSuccess: () => qc.invalidateQueries() });
  const [locating, setLocating] = useState<'idle' | 'busy' | 'failed'>('idle');
  const locate = useMutation({
    mutationFn: async () => {
      setLocating('busy');
      const p = await currentPosition();
      if (!p) { setLocating('failed'); return; }
      await api.updateStore(id, p);
      setLocating('idle');
    },
    onSuccess: () => qc.invalidateQueries(),
  });
  const s = store.data;
  const own = s?.aisles_from === 'store';

  return (
    <>
      <Header>
        <div className="fdx-header-row" style={{ justifyContent: 'flex-start' }}>
          <Back to="/stores" />
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <h1 className="fdx-title">{s?.label ?? '…'}</h1>
            {s && <span className="fdx-sub">{own ? t('stores.ownAisles') : t('stores.followsChain', { chain: s.chain_name })}</span>}
          </div>
        </div>
      </Header>
      <main className="fdx-content">
        {s && (
          <div className="fdx-store">
            <span className="fdx-store-pin"><IconMapPin size={18} stroke={2} /></span>
            <div style={{ flexGrow: 1, display: 'flex', flexDirection: 'column' }}>
              <b style={{ fontSize: 14 }}>{s.latitude != null ? t('stores.locationSet') : t('stores.noLocation')}</b>
              {locating === 'failed' && <span style={{ fontSize: 12, color: 'var(--fdx-rose)' }}>{t('stores.locationFailed')}</span>}
            </div>
            <button type="button" className="fdx-link" disabled={locating === 'busy'} onClick={() => locate.mutate()}>{t('stores.useLocation')}</button>
          </div>
        )}
        {s && !own && (
          <>
            <section className="fdx-add">
              {s.aisles.map((a, i) => (
                <div key={a.id} className="fdx-row" style={i === 0 ? { borderTop: 0 } : undefined}>
                  <span className="fdx-aisle-pos">{i + 1}</span>
                  <span className="fdx-row-text"><b>{a.name}</b><span>{a.categories.join(', ')}</span></span>
                </div>
              ))}
              <div className="fdx-add-row">
                <Link to={`/stores/chain/${s.chain_id}`} className="fdx-row-action" style={{ display: 'flex', alignItems: 'center' }}>{s.chain_name}: {t('stores.aisles')}</Link>
                <button type="button" className="fdx-primary" style={{ flexGrow: 1 }} onClick={() => customise.mutate()}>{t('stores.customise')}</button>
              </div>
            </section>
          </>
        )}
        {s && own && <AislesEditor owner={{ store_id: id }} aisles={s.aisles} />}
        {s && own && s.chain_id && <button type="button" className="fdx-link" onClick={() => inherit.mutate()}>{t('stores.inherit')}</button>}
        {s && <PlacementsEditor owner={{ store_id: id }} aisles={s.aisles} placements={s.placements} inherited={s.chain_placements} chainName={s.chain_name} />}
      </main>
    </>
  );
}
