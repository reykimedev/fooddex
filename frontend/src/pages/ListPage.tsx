import { accents, categoryColour, nearbyStores, suggestIcon, type ListEntry, type Store } from '@fooddex/core';
import { IconMapPin } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { Header } from '../App';
import { Icon } from '../components/Icon';
import { currentPosition } from '../components/location';

export function ListPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const lists = useQuery({ queryKey: ['lists'], queryFn: api.lists });
  const listId = Number(useParams().listId) || lists.data?.[0]?.id;
  const [storeId, setStoreId] = useState<number | undefined>();
  const [near, setNear] = useState<{ listId: number; stores: Store[] } | undefined>();
  const current = lists.data?.find((li) => li.id === listId);
  const nearHere = near && near.listId === listId ? near.stores : [];
  const chosen = storeId ?? nearHere[0]?.id;
  const list = useQuery({
    queryKey: ['list', listId, chosen],
    queryFn: () => api.list(listId!, chosen),
    enabled: !!listId,
  });
  const chains = useQuery({ queryKey: ['chains'], queryFn: api.chains });
  const linked = list.data?.stores;
  // Pick the nearest of this list's stores; the position is only compared here, never sent.
  useEffect(() => {
    if (!listId || !current?.auto_store || !linked?.some((s) => s.latitude != null)) return;
    let live = true;
    currentPosition().then((p) => { if (live && p) setNear({ listId, stores: nearbyStores(linked, p) }); });
    return () => { live = false; };
  }, [listId, current?.auto_store, linked]);
  const setAuto = useMutation({ mutationFn: (on: boolean) => api.updateList(listId!, { auto_store: on }), onSuccess: () => qc.invalidateQueries({ queryKey: ['lists'] }) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['list'] }).then(() => qc.invalidateQueries({ queryKey: ['lists'] }));
  const toggle = useMutation({ mutationFn: (e: ListEntry) => api.updateEntry(e.id, { done: !e.done }), onSuccess: refresh });
  const clear = useMutation({ mutationFn: () => api.clearDone(listId!), onSuccess: refresh });
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [onlyAt, setOnlyAt] = useState<number | null>(null);
  const add = useMutation({
    mutationFn: () => api.addEntry(listId!, { name: name.trim(), note: note.trim(), chain_id: onlyAt }),
    onSuccess: () => { setName(''); setNote(''); setOnlyAt(null); refresh(); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); if (name.trim()) add.mutate(); };

  const l = list.data;
  const hasDone = l?.groups.some((g) => g.entries.some((e) => e.done));

  return (
    <>
      <Header>
        <div className="fdx-header-row">
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <h1 className="fdx-title">{t('list.title')}</h1>
            {l && <span className="fdx-sub">{t('list.left', { count: l.open_count })}</span>}
          </div>
          {hasDone && <button type="button" className="fdx-link" onClick={() => clear.mutate()}>{t('list.clearDone')}</button>}
        </div>
        <div className="fdx-tabs" role="tablist">
          {lists.data?.map((li) => (
            <button key={li.id} type="button" role="tab" aria-selected={li.id === listId}
              className={li.id === listId ? 'fdx-tab active' : 'fdx-tab'}
              onClick={() => { setStoreId(undefined); navigate(`/list/${li.id}`); }}>
              {li.name}<small>{li.open_count}</small>
            </button>
          ))}
        </div>
      </Header>
      <main className="fdx-content">
        {l && (
          <div className="fdx-store">
            <span className="fdx-store-pin"><IconMapPin size={18} stroke={2} /></span>
            <div style={{ flexGrow: 1, display: 'flex', flexDirection: 'column' }}>
              {l.stores.length > 0 ? (
                <select aria-label={t('list.manageStores')} value={l.store?.id} onChange={(e) => setStoreId(Number(e.target.value))}>
                  {l.stores.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              ) : <b style={{ fontSize: 14 }}>{l.name}</b>}
              <span style={{ fontSize: 12, color: 'var(--fdx-green-light)' }}>
                {!l.store ? t('list.noStore') : !storeId && nearHere[0]?.id === l.store.id ? t('list.nearby') : t('list.sortedFor')}
              </span>
            </div>
            <Link to="/stores" className="fdx-link">{t('list.manageStores')}</Link>
          </div>
        )}
        {l && nearHere.length > 1 && (
          <div className="fdx-chips" aria-label={t('list.alsoNear')}>
            <span className="fdx-sub">{t('list.alsoNear')}</span>
            {nearHere.filter((s) => s.id !== l.store?.id).map((s) => (
              <button key={s.id} type="button" className="fdx-chip" onClick={() => setStoreId(s.id)}>{s.label}</button>
            ))}
          </div>
        )}
        {l && l.stores.some((s) => s.latitude != null) && (
          <label className="fdx-sub" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input type="checkbox" checked={l.auto_store} onChange={(e) => setAuto.mutate(e.target.checked)} />
            {t('list.autoStore')}
          </label>
        )}

        <form className="fdx-add" onSubmit={submit}>
          <div className="fdx-add-row">
            <input className="fdx-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('list.addPlaceholder')} aria-label={t('list.addPlaceholder')} />
            <button type="submit" className="fdx-primary" disabled={!name.trim() || add.isPending}>{t('list.add')}</button>
          </div>
          {name && <input className="fdx-input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('list.notePlaceholder')} aria-label={t('list.notePlaceholder')} />}
          {name && !!chains.data?.chains.length && (
            <select className="fdx-input" value={onlyAt ?? ''} onChange={(e) => setOnlyAt(e.target.value ? Number(e.target.value) : null)} aria-label={t('list.anyChain')}>
              <option value="">{t('list.anyChain')}</option>
              {chains.data.chains.map((c) => <option key={c.id} value={c.id}>{t('list.onlyAt', { chain: c.name })}</option>)}
            </select>
          )}
        </form>

        {list.isLoading && <div className="fdx-empty">{t('common.loading')}</div>}
        {l && l.groups.length === 0 && <div className="fdx-empty">{t('list.empty')}</div>}
        {l?.groups.map((g) => {
          const c = g.only_at ? 'var(--fdx-muted)' : accents[categoryColour(g.entries[0]?.category ?? g.title)];
          return (
            <section key={`${g.only_at ? 'only' : g.aisle_id ?? 'cat'}-${g.title}`}>
              <div className="fdx-aisle-head"><i style={{ color: c }} />{g.only_at ? t('list.onlyAt', { chain: g.only_at }) : g.title}</div>
              <div className="fdx-tiles">
                {g.entries.map((e) => (
                  <button key={e.id} type="button" className={e.done ? 'fdx-tile done' : 'fdx-tile'} style={e.done ? undefined : { color: c }}
                    onClick={() => toggle.mutate(e)} aria-pressed={e.done}>
                    {e.reason !== 'manual' && !e.done && <span className="fdx-tile-badge">{e.reason === 'used_up' ? '0' : 'min'}</span>}
                    <Icon name={suggestIcon(e.name)} size={26} />
                    <b>{e.name}</b>
                    {e.note && <span>{e.note}</span>}
                  </button>
                ))}
              </div>
            </section>
          );
        })}
      </main>
    </>
  );
}
