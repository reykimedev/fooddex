import { ApiError, canOfferShare, dark, needsOffAccount, radii, shareRows, type Product } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Linking, View } from 'react-native';
import { api } from './api';
import { useNav } from './nav';
import { Button, Card, Check, Field, Note, s, Sheet, Text } from './ui';

/**
 * Share a product made by hand with Open Food Facts (opt-in). Shown only when the server allows it and
 * the product has a barcode and isn't from Open Food Facts. Tapping shows exactly what goes out and
 * the licences; nothing is sent until the member ticks the consent and taps Send.
 */
export function ShareOff({ product }: { product: Product }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const nav = useNav();
  const candidate = !!product.barcode && product.source !== 'off';
  const key = ['offShare', product.id];
  const preview = useQuery({ queryKey: key, queryFn: () => api.offSharePreview(product.id), enabled: candidate, retry: false });
  const [open, setOpen] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const share = useMutation({
    mutationFn: () => api.offShare(product.id, preview.data!.fields, i18n.language.startsWith('en') ? 'en' : 'de'),
    onSuccess: (r) => { if (!r.dry_run) qc.setQueryData(key, r.preview); setOpen(false); setAgreed(false); },
    onError: (e) => { if (e instanceof ApiError && e.code === 'changed') qc.invalidateQueries({ queryKey: key }); },
  });
  const p = preview.data;
  const result = share.data;
  if (result && !result.dry_run) {
    return <Note>{t(result.photo || !p?.photo_url ? 'offShare.done' : 'offShare.donePhotoMissing')}</Note>;
  }
  if (!candidate || !p) return null;
  if (p.shared_at) {
    return <Text style={[s.muted, { fontSize: 12 }]}>{t('offShare.shared', { date: new Date(p.shared_at).toLocaleDateString(i18n.language) })}</Text>;
  }
  if (needsOffAccount(p)) {
    return (
      <View style={{ gap: 6 }}>
        <Text style={[s.muted, { fontSize: 13 }]}>{t('offShare.needsAccount')}</Text>
        <Button small kind="quiet" label={t('offShare.toSettings')} onPress={() => nav.go({ name: 'account' })} />
      </View>
    );
  }
  if (!canOfferShare(p)) return null;
  if (!open) {
    return (
      <View style={{ gap: 6 }}>
        {result?.dry_run && <Note tone="butter">{t('offShare.dryRun')}</Note>}
        <Button small kind="outline" label={t('offShare.button')} onPress={() => setOpen(true)} />
      </View>
    );
  }
  return (
    <Card style={{ gap: 10 }}>
      <Text style={{ fontWeight: '700', fontSize: 16 }}>{t('offShare.title')}</Text>
      <Text style={s.muted}>{t('offShare.intro')}</Text>
      <View style={{ gap: 4 }}>
        {shareRows(p.fields).map(([k, v]) => (
          <View key={k} style={[s.row, { gap: 8 }]}>
            <Text style={{ width: 96, fontSize: 13, color: dark.muted }}>{t(`offShare.field.${k}`)}</Text>
            <Text style={{ flex: 1, fontSize: 14, fontWeight: '600' }}>{v}</Text>
          </View>
        ))}
        {p.photo_url ? (
          <View style={[s.row, { gap: 8, alignItems: 'flex-start' }]}>
            <Text style={{ width: 96, fontSize: 13, color: dark.muted }}>{t('offShare.field.photo')}</Text>
            <Image source={{ uri: p.photo_url }} resizeMode="contain" accessibilityLabel={t('offShare.field.photo')}
              style={{ width: 160, height: 160, borderRadius: radii.card, backgroundColor: dark.surface }} />
          </View>
        ) : <Text style={[s.muted, { fontSize: 13 }]}>{t('offShare.noPhoto')}</Text>}
      </View>
      <Note tone="butter">{t('offShare.public')}</Note>
      {!!p.photo_url && <Note tone="butter">{t('offShare.photoWarning')}</Note>}
      <Text style={[s.muted, { fontSize: 13 }]}>{t('offShare.nothingElse')}</Text>
      <Check label={t('offShare.agree')} value={agreed} onChange={setAgreed} />
      {share.error && <Note tone="rose">{share.error instanceof ApiError ? share.error.message : t('common.error')}</Note>}
      <Button label={t('offShare.send')} disabled={!agreed || share.isPending} onPress={() => share.mutate()} />
      <Button kind="quiet" label={t('offShare.cancel')} onPress={() => { setOpen(false); setAgreed(false); share.reset(); }} />
    </Card>
  );
}

/**
 * Settings: the member's own Open Food Facts account, which shares go out under. Shown only when the
 * server allows sharing. The password goes to the server once and is never shown again.
 */
export function OffAccountCard() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const account = useQuery({ queryKey: ['offAccount'], queryFn: api.offAccount, retry: false });
  const [open, setOpen] = useState(false);
  const done = (a: Awaited<ReturnType<typeof api.offAccount>>) => {
    qc.setQueryData(['offAccount'], a);
    void qc.invalidateQueries({ queryKey: ['offShare'] });
  };
  const disconnect = useMutation({ mutationFn: api.disconnectOffAccount, onSuccess: done });
  const a = account.data;
  if (!a?.enabled) return null;
  return (
    <Card style={{ gap: 8 }}>
      <Text style={{ fontWeight: '700', fontSize: 15 }}>{t('offShare.account.title')}</Text>
      <Text style={s.muted}>{t('offShare.account.hint')}</Text>
      <Text style={s.text}>{a.connected ? t('offShare.account.connected', { name: a.username }) : t('offShare.account.none')}</Text>
      {disconnect.error && <Note tone="rose">{disconnect.error instanceof ApiError ? disconnect.error.message : t('common.error')}</Note>}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button small kind={a.connected ? 'quiet' : 'primary'} label={a.connected ? t('offShare.account.change') : t('offShare.account.connect')}
          onPress={() => setOpen(true)} style={{ flex: 1 }} />
        {a.connected && <Button small kind="danger" label={t('offShare.account.disconnect')} disabled={disconnect.isPending}
          onPress={() => disconnect.mutate()} style={{ flex: 1 }} />}
      </View>
      {open && <OffAccountSheet current={a.username ?? ''} onClose={() => setOpen(false)} onSaved={(r) => { done(r); setOpen(false); }} />}
    </Card>
  );
}

function OffAccountSheet({ current, onClose, onSaved }: {
  current: string; onClose: () => void; onSaved: (a: Awaited<ReturnType<typeof api.offAccount>>) => void;
}) {
  const { t } = useTranslation();
  const [username, setUsername] = useState(current);
  const [password, setPassword] = useState('');
  const save = useMutation({ mutationFn: () => api.connectOffAccount(username.trim(), password), onSuccess: onSaved });
  const ready = !!username.trim() && !!password && !save.isPending;
  return (
    <Sheet open onClose={onClose}>
      <Text style={s.h2}>{t('offShare.account.title')}</Text>
      <Field label={t('offShare.account.username')} hint={t('offShare.account.usernameHint')} value={username} onChange={setUsername} autoFocus={!current} />
      <Field label={t('offShare.account.password')} value={password} onChange={setPassword} secret autoFocus={!!current} onSubmit={() => ready && save.mutate()} />
      <Button small kind="quiet" label={t('offShare.account.signUp')} onPress={() => void Linking.openURL('https://world.openfoodfacts.org/cgi/user.pl')} />
      {save.error && <Note tone="rose">{save.error instanceof ApiError ? save.error.message : t('common.error')}</Note>}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button kind="quiet" label={t('common.cancel')} onPress={onClose} style={{ flex: 1 }} />
        <Button label={t('offShare.account.save')} disabled={!ready} onPress={() => save.mutate()} style={{ flex: 1 }} />
      </View>
    </Sheet>
  );
}
