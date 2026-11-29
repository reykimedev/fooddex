import { accents, categoryColour, suggestIcon, type ListEntry } from '@fooddex/core';
import { IconMapPin } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { Header } from '../App';
import { Icon } from '../components/Icon';

export function ListPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const lists = useQuery({ queryKey: ['lists'], queryFn: api.lists });
  const listId = Number(useParams().listId) || lists.data?.[0]?.id;
  const [storeId, setStoreId] = useState<number | undefined>();
  const list = useQuery({
    queryKey: ['list', listId, storeId],
    queryFn: () => api.list(listId!, storeId),
    enabled: !!listId,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['list'] }).then(() => qc.invalidateQueries({ queryKey: ['lists'] }));
  const toggle = useMutation({ mutationFn: (e: ListEntry) => api.updateEntry(e.id, { done: !e.done }), onSuccess: refresh });
  const clear = useMutation({ mutationFn: () => api.clearDone(listId!), onSuccess: refresh });
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const add = useMutation({
    mutationFn: () => api.addEntry(listId!, { name: name.trim(), note: note.trim() }),
    onSuccess: () => { setName(''); setNote(''); refresh(); },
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
                <select aria-label="Store" value={l.store?.id} onChange={(e) => setStoreId(Number(e.target.value))}>
                  {l.stores.map((s) => <option key={s.id} value={s.id}>{s.name}{s.branch ? ` ${s.branch}` : ''}</option>)}
                </select>
              ) : <b style={{ fontSize: 14 }}>{l.name}</b>}
              <span style={{ fontSize: 12, color: 'var(--fdx-green-light)' }}>{l.store ? t('list.sortedFor') : t('list.noStore')}</span>
            </div>
          </div>
        )}

        <form className="fdx-add" onSubmit={submit}>
          <div className="fdx-add-row">
            <input className="fdx-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('list.addPlaceholder')} aria-label={t('list.addPlaceholder')} />
            <button type="submit" className="fdx-primary" disabled={!name.trim() || add.isPending}>{t('list.add')}</button>
          </div>
          {name && <input className="fdx-input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('list.notePlaceholder')} aria-label={t('list.notePlaceholder')} />}
        </form>

        {list.isLoading && <div className="fdx-empty">{t('common.loading')}</div>}
        {l && l.groups.length === 0 && <div className="fdx-empty">{t('list.empty')}</div>}
        {l?.groups.map((g) => {
          const c = accents[categoryColour(g.category)];
          return (
            <section key={g.category}>
              <div className="fdx-aisle-head"><i style={{ color: c }} />{g.category}</div>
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
