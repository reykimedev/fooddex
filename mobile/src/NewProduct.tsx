import { accents, ApiError, brand as brandColours, dark, radii, suggestIcon, type Product } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, ScrollView, View } from 'react-native';
import { api } from './api';
import { pickPhoto, type Photo } from './photo';
import { Button, Choice, Field, Icon, Note, s, Text } from './ui';

const UNITS = ['g', 'kg', 'ml', 'l', 'pcs'] as const;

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

/**
 * A product nobody knows (not the household, not Open Food Facts): name it, and optionally add the
 * brand, category, package size and a photo. Used by both scanner tabs.
 */
export function NewProductForm({ barcode, submitLabel, onCreated }: {
  barcode: string; submitLabel: string; onCreated: (p: Product) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const cats = useQuery({ queryKey: ['categories'], queryFn: api.categories });
  const [name, setName] = useState('');
  const [brandName, setBrand] = useState('');
  const [category, setCategory] = useState('Other');
  const [amount, setAmount] = useState('');
  const [unit, setUnit] = useState<(typeof UNITS)[number]>('g');
  const [photo, setPhoto] = useState<Photo | null>(null);
  const size = Number(amount.replace(',', '.'));
  const sizeOk = !amount.trim() || (Number.isFinite(size) && size > 0);
  const create = useMutation({
    mutationFn: async () => {
      let p = await api.createProduct({
        name: name.trim(), barcode, category, icon: suggestIcon(name),
        ...(brandName.trim() ? { brand: brandName.trim() } : {}),
        ...(amount.trim() ? { package_amount: size, package_unit: unit } : {}),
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
      <View style={[s.row, { gap: 8, alignItems: 'flex-end' }]}>
        <View style={{ width: 110 }}>
          <Field label={t('scan.newProduct.size')} value={amount} onChange={setAmount} placeholder="500" keyboard="numeric" />
        </View>
        <View style={{ flex: 1 }}>
          <Choice value={unit} onChange={setUnit} options={UNITS.map((u) => [u, t(`list.unit.${u}`)] as [typeof u, string])} />
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <Choice value={category} onChange={setCategory} options={(cats.data ?? ['Other']).map((c) => [c, c] as [string, string])} />
      </ScrollView>
      <PhotoButtons photo={photo} onPhoto={setPhoto} />
      {!sizeOk && <Text style={{ color: accents.rose, fontSize: 13 }}>{t('scan.newProduct.sizeHint')}</Text>}
      {create.error && <Note tone="rose">{create.error instanceof ApiError ? create.error.message : t('common.error')}</Note>}
      <Button label={submitLabel} disabled={!name.trim() || !sizeOk || create.isPending} onPress={() => create.mutate()} />
      <Text style={[s.muted, { color: dark.muted }]}>{t('scan.newProduct.later')}</Text>
    </View>
  );
}
