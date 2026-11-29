import { accents, categoryColour, type Aisle, type Placement } from '@fooddex/core';
import { IconArrowDown, IconArrowUp, IconTrash, IconX } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';

type Owner = { chain_id: number } | { store_id: number };

/** Aisles in walking order with the categories in each; reorder with the arrows. */
export function AislesEditor({ owner, aisles }: { owner: Owner; aisles: Aisle[] }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const categories = useQuery({ queryKey: ['categories'], queryFn: api.categories });
  const refresh = () => qc.invalidateQueries();
  const order = useMutation({ mutationFn: api.orderAisles, onSuccess: refresh });
  const update = useMutation({ mutationFn: (a: { id: number; categories: string[] }) => api.updateAisle(a.id, { categories: a.categories }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: api.deleteAisle, onSuccess: refresh });
  const [name, setName] = useState('');
  const create = useMutation({ mutationFn: () => api.createAisle({ ...owner, name: name.trim() }), onSuccess: () => { setName(''); refresh(); } });

  const move = (i: number, d: -1 | 1) => {
    const ids = aisles.map((a) => a.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    order.mutate(ids);
  };
  const used = new Set(aisles.flatMap((a) => a.categories));

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {aisles.map((a, i) => (
        <div key={a.id} className="fdx-aisle">
          <div className="fdx-aisle-row">
            <span className="fdx-aisle-pos">{i + 1}</span>
            <b style={{ flexGrow: 1 }}>{a.name}</b>
            <button type="button" className="fdx-mini" aria-label="Up" disabled={i === 0} onClick={() => move(i, -1)}><IconArrowUp size={16} /></button>
            <button type="button" className="fdx-mini" aria-label="Down" disabled={i === aisles.length - 1} onClick={() => move(i, 1)}><IconArrowDown size={16} /></button>
            <button type="button" className="fdx-mini" aria-label="Delete" onClick={() => remove.mutate(a.id)}><IconTrash size={16} /></button>
          </div>
          <div className="fdx-chips">
            {a.categories.map((c) => (
              <button key={c} type="button" className="fdx-chip" style={{ borderColor: accents[categoryColour(c)] }}
                onClick={() => update.mutate({ id: a.id, categories: a.categories.filter((x) => x !== c) })}>
                {c}<IconX size={12} />
              </button>
            ))}
            <select className="fdx-chip-add" value="" aria-label={t('stores.categories')}
              onChange={(e) => e.target.value && update.mutate({ id: a.id, categories: [...a.categories, e.target.value] })}>
              <option value="">+ {t('stores.categories')}</option>
              {categories.data?.map((c) => <option key={c} value={c}>{used.has(c) && !a.categories.includes(c) ? `${c} ↺` : c}</option>)}
            </select>
          </div>
        </div>
      ))}
      <form className="fdx-add-row" onSubmit={(e: FormEvent) => { e.preventDefault(); if (name.trim()) create.mutate(); }}>
        <input className="fdx-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('stores.newAisle')} aria-label={t('stores.newAisle')} />
        <button type="submit" className="fdx-primary" disabled={!name.trim()}>{t('list.add')}</button>
      </form>
    </section>
  );
}

/** Items that sit in another aisle than their category, for a chain or one branch. */
export function PlacementsEditor({ owner, aisles, placements, inherited = [], chainName }: {
  owner: Owner; aisles: Aisle[]; placements: Placement[]; inherited?: Placement[]; chainName?: string | null;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [item, setItem] = useState('');
  const [aisle, setAisle] = useState('');
  const place = useMutation({
    mutationFn: () => api.placeItem({ ...owner, item: item.trim(), aisle_name: aisle || aisles[0].name }),
    onSuccess: () => { setItem(''); qc.invalidateQueries(); },
  });
  const unplace = useMutation({ mutationFn: api.unplaceItem, onSuccess: () => qc.invalidateQueries() });
  const own = new Set(placements.map((p) => p.item));

  return (
    <section className="fdx-add">
      <b>{t('stores.placed')}</b>
      <span className="fdx-sub">{t('stores.placedHint')}</span>
      {placements.map((p) => (
        <div key={p.id} className="fdx-row">
          <span className="fdx-row-text"><b style={{ textTransform: 'capitalize' }}>{p.item}</b><span>→ {p.aisle_name}</span></span>
          <button type="button" className="fdx-mini" aria-label="Remove" onClick={() => unplace.mutate(p.id)}><IconX size={16} /></button>
        </div>
      ))}
      {inherited.filter((p) => !own.has(p.item)).map((p) => (
        <div key={p.id} className="fdx-row" style={{ opacity: 0.7 }}>
          <span className="fdx-row-text"><b style={{ textTransform: 'capitalize' }}>{p.item}</b><span>→ {p.aisle_name} · {t('stores.fromChain', { chain: chainName })}</span></span>
        </div>
      ))}
      {aisles.length > 0 && (
        <form className="fdx-add-row" onSubmit={(e: FormEvent) => { e.preventDefault(); if (item.trim()) place.mutate(); }}>
          <input className="fdx-input" value={item} onChange={(e) => setItem(e.target.value)} placeholder={t('stores.item')} aria-label={t('stores.item')} />
          <select className="fdx-input" style={{ flexGrow: 0, width: 140 }} value={aisle || aisles[0].name} onChange={(e) => setAisle(e.target.value)} aria-label={t('stores.aisles')}>
            {aisles.map((a) => <option key={a.id} value={a.name}>{a.name}</option>)}
          </select>
          <button type="submit" className="fdx-primary" disabled={!item.trim()}>{t('stores.place')}</button>
        </form>
      )}
    </section>
  );
}
