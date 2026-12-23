import {
  accents, ApiError, brand as brandColours, categoryColour, categoryIcon, dark, itemNameFromProduct, PACKAGE_UNITS, radii, similarItem, sizeFromName, suggestIcon, typeInName, typeName, unitForItem,
  type ItemType, type OffDraft, type PackageUnit, type Product,
} from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Pressable, View } from 'react-native';
import { api } from './api';
import { CategorySelect, useCategories } from './Categories';
import { pickPhoto, type Photo } from './photo';
import { Button, Choice, Field, Icon, Note, s, Text } from './ui';


/** Pick or take a product photo, with a preview. Used for new products and for products without a picture. */
export function PhotoButtons({ photo, onPhoto }: { photo: Photo | null; onPhoto: (p: Photo) => void }) {
  const { t } = useTranslation();
  const [error, setError] = useState(false);
  const pick = (source: 'camera' | 'library') => {
    setError(false);
    pickPhoto(source).then((p) => p && onPhoto(p), () => setError(true));
  };
  return (
    <View style={{ gap: 8 }}>
      <View style={[s.row, { gap: 10 }]}>
        <View style={{ width: 56, height: 56, borderRadius: radii.card, backgroundColor: brandColours.green, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
          {photo ? <Image source={{ uri: photo.uri }} style={{ width: 56, height: 56 }} /> : <Icon name="basket" size={28} color={accents.mint} />}
        </View>
        <Button small kind="outline" icon="scan" label={t('scan.newProduct.takePhoto')} style={{ flex: 1 }} onPress={() => pick('camera')} />
        <Button small kind="quiet" label={t('scan.newProduct.choosePhoto')} style={{ flex: 1 }} onPress={() => pick('library')} />
      </View>
      {error && <Note tone="rose">{t('scan.newProduct.photoError')}</Note>}
    </View>
  );
}

/** A product without a picture (Open Food Facts had none): take or pick one, uploaded straight away. */
export function AddPhoto({ product, onUploaded }: { product: Product; onUploaded?: (p: Product) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const upload = useMutation({
    mutationFn: (p: Photo) => api.uploadPhoto(product.id, p.form),
    onSuccess: (p) => { qc.invalidateQueries(); onUploaded?.(p); },
  });
  if (product.image_url && !photo) return null;
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ fontWeight: '600' }}>{t('scan.newProduct.addPhoto')}</Text>
      <PhotoButtons photo={photo} onPhoto={(p) => { setPhoto(p); upload.mutate(p); }} />
      {upload.error && <Note tone="rose">{upload.error instanceof ApiError ? upload.error.message : t('common.error')}</Note>}
    </View>
  );
}

/** What Open Food Facts said beyond the fields on the form: kept with the product, as a scan through the server keeps it. */
function fromOff(d: OffDraft): Partial<Product> {
  return {
    pack_count: d.pack_count, labels: d.labels, allergens: d.allergens, traces: d.traces, nutrition: d.nutrition,
    nutriscore: d.nutriscore, nova: d.nova, storage: d.storage, form: d.form,
  };
}

/** The item a new product goes into: one from the catalog, a new one made on save, or none. */
type ItemChoice = { kind: 'type'; type: ItemType } | { kind: 'new'; name: string } | { kind: 'none' };

/**
 * A product nobody knows (not the household, not Open Food Facts): name it, and optionally add the
 * brand, item, package size and a photo. Used by both scanner tabs. The item is suggested from the
 * name; it can be changed, left out, or made new. One category per item: a product in an item takes
 * the item's category, so the category is only picked for a product without one or for a new item.
 */
export function NewProductForm({ barcode, submitLabel, onCreated, draft }: {
  barcode: string; submitLabel: string; onCreated: (p: Product) => void | Promise<void>;
  /** Filled in from Open Food Facts, asked by the phone while the server is down (#239). */
  draft?: OffDraft | null;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const cats = useCategories();
  const types = useQuery({ queryKey: ['types', ''], queryFn: () => api.types('') });
  const [name, setName] = useState(draft?.name ?? '');
  const [brandName, setBrand] = useState(draft?.brand ?? '');
  // Follows the most similar item until set by hand.
  const [ownCategory, setCategory] = useState<string | null>(draft && draft.category !== 'Other' ? draft.category : null);
  // What the person chose; until then the item follows the name (null).
  const [chosen, setChosen] = useState<ItemChoice | null>(null);
  // The size follows the name ("6 x 1.5l") and the unit the item ("l" for milk) until set by hand.
  const [ownAmount, setAmount] = useState<string | null>(draft?.package_amount ? String(draft.package_amount) : null);
  const [ownUnit, setUnit] = useState<PackageUnit | null>(draft?.package_amount ? draft.package_unit : null);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const suggested = useMemo(() => (name.trim() ? typeInName(types.data ?? [], name) : null), [types.data, name]);
  const item: ItemChoice = chosen ?? (suggested ? { kind: 'type', type: suggested } : { kind: 'none' });
  const itemName = item.kind === 'new' ? item.name : itemNameFromProduct(name, brandName);
  const alike = useMemo(() => similarItem(types.data ?? [], itemName), [types.data, itemName]);
  const category = ownCategory ?? alike?.category ?? 'Other';
  const typeId = item.kind === 'type' && item.type.product_count > 0 ? item.type.id : null;
  const siblings = useQuery({ queryKey: ['typeProducts', typeId], queryFn: () => api.typeProducts(typeId!), enabled: typeId !== null });
  const named = sizeFromName(name);
  const itemUnit = item.kind === 'type' ? unitForItem(item.type, siblings.data ?? [])
    : item.kind === 'new' ? unitForItem({ category, name_en: item.name }, []) : null;
  const amount = ownAmount ?? (named ? String(named.amount) : '');
  const unit: PackageUnit = ownUnit ?? named?.unit ?? itemUnit ?? 'g';
  const size = Number(amount.replace(',', '.'));
  const sizeOk = !amount.trim() || (Number.isFinite(size) && size > 0);
  const create = useMutation({
    mutationFn: async () => {
      const typeId = item.kind === 'type' ? item.type.id
        : item.kind === 'new' ? (await api.createType({ name_de: item.name, name_en: item.name, category, subcategory: category === alike?.category ? alike.subcategory : null, icon: alike?.icon ?? suggestIcon(item.name) })).id
        : null;
      let p = await api.createProduct({
        name: name.trim(), barcode, icon: suggestIcon(name), type_id: typeId,
        // In an item the product takes the item's category; sending one would move the whole item.
        ...(item.kind === 'type' ? {} : { category }),
        ...(brandName.trim() ? { brand: brandName.trim() } : {}),
        ...(amount.trim() ? { package_amount: size, package_unit: unit } : {}),
        ...(draft ? fromOff(draft) : {}),
      });
      if (photo) p = await api.uploadPhoto(p.id, photo.form);
      qc.invalidateQueries();
      await onCreated(p);
    },
  });
  return (
    <View style={{ gap: 12 }}>
      <Field label={t('scan.productName')} value={name} onChange={setName} placeholder="Vollmilch 1 l" autoFocus />
      <Field label={t('scan.newProduct.brand')} value={brandName} onChange={setBrand} placeholder="M-Classic" />
      <ItemField item={item} suggested={!chosen && item.kind === 'type'} cleared={chosen?.kind === 'none'} types={types.data ?? []}
        newName={itemNameFromProduct(name, brandName)} onChange={setChosen} />
      <View style={[s.row, { gap: 8, alignItems: 'flex-end' }]}>
        <View style={{ width: 110 }}>
          <Field label={t('scan.newProduct.size')} value={amount} onChange={setAmount} placeholder="500" keyboard="numeric" />
        </View>
        <View style={{ flex: 1 }}>
          <Choice value={unit} onChange={setUnit} options={PACKAGE_UNITS.map((u) => [u, t(`list.unit.${u}`)] as [typeof u, string])} />
        </View>
      </View>
      {item.kind === 'type' ? (
        <Text style={s.muted}>{t('scan.newProduct.categoryFromItem', { category: cats.name(item.type.category), item: typeName(item.type, i18n.language) })}</Text>
      ) : (
        <View style={{ gap: 6 }}>
          <Text style={{ fontWeight: '600' }}>{t(item.kind === 'new' ? 'scan.newProduct.categoryNewItem' : 'scan.newProduct.category')}</Text>
            <CategorySelect label={t('type.category')} value={category} onChange={(c) => setCategory(c ?? 'Other')} />
        </View>
      )}
      <PhotoButtons photo={photo} onPhoto={setPhoto} />
      {!sizeOk && <Text style={{ color: accents.rose, fontSize: 13 }}>{t('scan.newProduct.sizeHint')}</Text>}
      {create.error && <Note tone="rose">{create.error instanceof ApiError ? create.error.message : t('common.error')}</Note>}
      <Button label={submitLabel} disabled={!name.trim() || !sizeOk || create.isPending} onPress={() => create.mutate()} />
      <Text style={[s.muted, { color: dark.muted }]}>{t('scan.newProduct.later')}</Text>
    </View>
  );
}

/**
 * The item row of a new product: the suggested or picked item with Change and Remove, or, when no
 * item fits the name, an offer to make one. Change opens a search over the catalog in place.
 */
function ItemField({ item, suggested, cleared, types, newName, onChange }: {
  item: ItemChoice; suggested: boolean; cleared: boolean; types: ItemType[]; newName: string; onChange: (c: ItemChoice) => void;
}) {
  const { t, i18n } = useTranslation();
  const cats = useCategories();
  const [q, setQ] = useState<string | null>(null);
  const pick = (c: ItemChoice) => { setQ(null); onChange(c); };
  const label = <Text style={{ fontWeight: '600' }}>{t('scan.newProduct.item')}</Text>;

  if (q !== null) {
    const needle = q.trim().toLowerCase();
    const hits = needle ? types.filter((x) => x.name_de.toLowerCase().includes(needle) || x.name_en.toLowerCase().includes(needle)).slice(0, 6) : [];
    const exact = hits.some((x) => [x.name_de, x.name_en].some((n) => n.toLowerCase() === needle));
    return (
      <View style={{ gap: 6 }}>
        {label}
        <Field value={q} onChange={setQ} placeholder={t('type.search')} autoFocus />
        {hits.map((x) => (
          <Pressable key={x.id} onPress={() => pick({ kind: 'type', type: x })} accessibilityRole="button"
            style={({ pressed }) => [s.row, { gap: 12, minHeight: 44, paddingHorizontal: 8, borderRadius: radii.button, backgroundColor: pressed ? dark.ground : 'transparent' }]}>
            <Icon name={x.icon ?? categoryIcon(x.category)} size={22} color={accents[x.colour ?? categoryColour(x.category)]} />
            <Text style={[s.text, { flex: 1 }]} numberOfLines={1}>{typeName(x, i18n.language)}</Text>
            <Text style={s.muted}>{cats.name(x.category)}</Text>
          </Pressable>
        ))}
        {!!needle && !exact && (
          <Button small kind="quiet" icon="plus" label={t('type.newNamed', { name: q.trim() })} onPress={() => pick({ kind: 'new', name: q.trim() })} />
        )}
        <Button small kind="quiet" label={t('common.cancel')} onPress={() => setQ(null)} />
      </View>
    );
  }

  if (item.kind === 'none') {
    return (
      <View style={{ gap: 6 }}>
        {label}
        {newName ? (
          <>
            <Text style={s.muted}>{t(cleared ? 'scan.newProduct.itemCleared' : 'scan.newProduct.itemNoMatch', { name: newName })}</Text>
            <View style={[s.row, { gap: 8 }]}>
              <Button small kind="outline" icon="plus" label={t('type.newNamed', { name: newName })} style={{ flex: 1 }} onPress={() => pick({ kind: 'new', name: newName })} />
              <Button small kind="quiet" label={t('type.pick')} style={{ flex: 1 }} onPress={() => setQ(newName)} />
            </View>
          </>
        ) : (
          <Button small kind="quiet" label={t('type.pick')} onPress={() => setQ('')} />
        )}
      </View>
    );
  }

  const shown = item.kind === 'type'
    ? { name: typeName(item.type, i18n.language), icon: item.type.icon ?? categoryIcon(item.type.category), colour: accents[item.type.colour ?? categoryColour(item.type.category)] }
    : { name: item.name, icon: suggestIcon(item.name), colour: accents.mint };
  const note = item.kind === 'new' ? t('scan.newProduct.itemNew') : suggested ? t('scan.newProduct.itemSuggested') : null;
  return (
    <View style={{ gap: 6 }}>
      {label}
      <View style={[s.row, { gap: 10, padding: 10, borderRadius: radii.button, backgroundColor: dark.ground }]}>
        <Icon name={shown.icon} size={24} color={shown.colour} />
        <View style={{ flex: 1 }}>
          <Text style={s.text} numberOfLines={1}>{shown.name}</Text>
          {note && <Text style={s.muted}>{note}</Text>}
        </View>
        <Button small kind="quiet" label={t('scan.newProduct.itemChange')} onPress={() => setQ(item.kind === 'type' ? '' : item.name)} />
        <Button small kind="quiet" label={t('scan.newProduct.itemNone')} onPress={() => pick({ kind: 'none' })} />
      </View>
    </View>
  );
}
