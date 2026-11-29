import { accents, dark, expiryColour, expiryKey, radii } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, ScrollView, Share, View } from 'react-native';
import { api, engine, saveSession, serverUrl } from './api';
import { checkDue } from './HomeScreen';
import { useNav } from './nav';
import { Button, Card, Empty, Field, Glyph, Header, Icon, IconBox, Note, Pill, s, SectionTitle, Text, type Glyph as G } from './ui';

/** Homie (mockup): what needs attention across the home, and the parts of the app. */
export function HomieScreen() {
  const { t } = useTranslation();
  const nav = useNav();
  const overview = useQuery({ queryKey: ['overview'], queryFn: api.overview });
  const places = useQuery({ queryKey: ['places'], queryFn: api.places });
  const o = overview.data;
  const due = places.data?.filter((p) => p.kind === 'place' && checkDue(p)) ?? [];
  const attention = (o?.use_soon.length ?? 0) + (o?.low_stock.length ?? 0) + due.length;

  const modules: { glyph: G; title: string; meta: string; go: () => void; colour: string }[] = [
    { glyph: 'home', title: t('homie.food'), meta: t('homie.foodMeta', { count: o?.item_count ?? 0 }), go: () => nav.tab('home'), colour: accents.mint },
    { glyph: 'list', title: t('homie.lists'), meta: t('homie.listsMeta', { count: o?.open_list_entries ?? 0 }), go: () => nav.tab('list'), colour: accents.butter },
    { glyph: 'store', title: t('homie.stores'), meta: t('homie.storesMeta'), go: () => nav.go({ name: 'stores' }), colour: accents.sky },
    { glyph: 'qr', title: t('homie.labels'), meta: t('homie.labelsMeta'), go: () => nav.go({ name: 'scan', mode: 'label' }), colour: accents.lilac },
    { glyph: 'search', title: t('homie.catalog'), meta: t('homie.catalogMeta'), go: () => nav.go({ name: 'search' }), colour: accents.aqua },
    { glyph: 'clipboard', title: t('homie.checks'), meta: due.length ? t('homie.checksDue', { count: due.length }) : t('home.allFine'), go: () => due[0] && nav.go({ name: 'check', placeId: due[0].id }), colour: accents.rose },
  ];

  return (
    <View style={s.screen}>
      <Header>
        <Text style={s.muted}>Homie</Text>
        <Text style={s.title}>{t('homie.title')}</Text>
      </Header>
      <ScrollView contentContainerStyle={s.content}>
        <SectionTitle>{t('homie.attention')}</SectionTitle>
        {o && attention === 0 && <Empty>{t('homie.nothing')}</Empty>}
        {o && attention > 0 && (
          <Card style={{ gap: 0, paddingVertical: 4 }}>
            {o.use_soon.map((i, n) => {
              const c = accents[expiryColour(i.days_left)];
              const k = expiryKey(i.days_left);
              return (
                <Pressable key={`u${i.id}`} onPress={() => nav.go({ name: 'item', id: i.product_id })} style={[s.row, { minHeight: 56, borderTopWidth: n ? 1 : 0, borderColor: dark.line }]}>
                  <Icon name={i.icon} color={c} />
                  <View style={{ flex: 1 }}><Text style={s.text}>{i.product_name}</Text><Text style={s.muted}>{i.place_name}</Text></View>
                  {k && <Pill colour={c}>{t(k.key, { count: k.count })}</Pill>}
                </Pressable>
              );
            })}
            {o.low_stock.map((p) => (
              <Pressable key={`l${p.id}`} onPress={() => nav.go({ name: 'item', id: p.id })} style={[s.row, { minHeight: 56, borderTopWidth: 1, borderColor: dark.line }]}>
                <Icon name={p.icon} color={accents.butter} />
                <View style={{ flex: 1 }}><Text style={s.text}>{p.name}</Text><Text style={s.muted}>{t('homie.lowMeta', { have: p.in_stock, min: p.min_stock })}</Text></View>
                <Pill colour={accents.butter}>{t('homie.low')}</Pill>
              </Pressable>
            ))}
            {due.map((p) => (
              <Pressable key={`c${p.id}`} onPress={() => nav.go({ name: 'check', placeId: p.id })} style={[s.row, { minHeight: 56, borderTopWidth: 1, borderColor: dark.line }]}>
                <Icon name={p.icon} color={accents[p.colour]} />
                <View style={{ flex: 1 }}><Text style={s.text}>{t('home.stockCheck', { place: p.name })}</Text><Text style={s.muted}>{t('homie.checkMeta')}</Text></View>
                <Glyph name="next" size={18} color={dark.muted} />
              </Pressable>
            ))}
          </Card>
        )}

        <SectionTitle>{t('homie.modules')}</SectionTitle>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {modules.map((m) => (
            <Pressable key={m.title} onPress={m.go} accessibilityRole="button"
              style={({ pressed }) => ({ width: '48.8%', minHeight: 104, backgroundColor: dark.surface, borderRadius: radii.card, borderWidth: 1, borderColor: dark.line, padding: 12, gap: 6, opacity: pressed ? 0.75 : 1 })}>
              <View style={{ width: 36, height: 36, borderRadius: radii.button, backgroundColor: m.colour, alignItems: 'center', justifyContent: 'center' }}>
                <Glyph name={m.glyph} size={18} color={dark.ink} />
              </View>
              <Text style={{ fontSize: 15, fontWeight: '700' }}>{m.title}</Text>
              <Text style={s.muted} numberOfLines={2}>{m.meta}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={s.muted}>{t('homie.modulesHint')}</Text>
      </ScrollView>
    </View>
  );
}

/** Search the catalog: everything known, with how many are at home. */
export function SearchScreen() {
  const { t } = useTranslation();
  const nav = useNav();
  const [q, setQ] = useState('');
  const products = useQuery({ queryKey: ['products', q], queryFn: () => api.products(q) });
  return (
    <View style={s.screen}>
      <Header>
        <View style={[s.row, { gap: 8 }]}>
          <Pressable onPress={nav.back} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('common.back')} style={{ width: 32, height: 48, justifyContent: 'center' }}>
            <Glyph name="back" />
          </Pressable>
          <Field value={q} onChange={setQ} placeholder={t('search.placeholder')} autoFocus />
        </View>
      </Header>
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        {products.data?.map((p) => (
          <Pressable key={p.id} onPress={() => nav.go({ name: 'item', id: p.id })} style={({ pressed }) => [s.row, { minHeight: 60, borderBottomWidth: 1, borderColor: dark.line, opacity: pressed ? 0.7 : 1 }]}>
            <IconBox icon={p.icon} colour={p.in_stock > 0 ? accents.mint : dark.faint} />
            <View style={{ flex: 1 }}>
              <Text style={s.text}>{p.name}</Text>
              <Text style={s.muted}>{[p.brand, p.category].filter(Boolean).join(' · ')}</Text>
            </View>
            <Text style={{ color: p.in_stock > 0 ? dark.text : dark.faint, fontWeight: '700' }}>{p.in_stock}</Text>
          </Pressable>
        ))}
        {products.data?.length === 0 && <Empty>{q ? t('search.none', { q }) : t('search.empty')}</Empty>}
        <Button kind="outline" icon="scan" label={t('search.scanNew')} onPress={() => nav.go({ name: 'scan', mode: 'add' })} />
      </ScrollView>
    </View>
  );
}

/** You, the server, invites, sign out. */
export function AccountScreen({ onSignedOut }: { onSignedOut: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  const [invite, setInvite] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: api.createInvite,
    onSuccess: (r) => {
      const link = `${serverUrl()}${r.path}`;
      setInvite(link);
      Share.share({ message: t('account.inviteMessage', { link }) }).catch(() => undefined);
    },
  });
  const signOut = async () => {
    await api.logout().catch(() => undefined);
    await saveSession(serverUrl(), null);
    qc.clear();
    onSignedOut();
  };
  // Changes made offline that have not reached the server would be lost: ask first.
  const out = () => {
    const pending = engine.status.pending;
    if (!pending) return void signOut();
    Alert.alert(t('auth.signOut'), t('sync.signOutWaiting', { count: pending }), [
      { text: t('sync.close'), style: 'cancel' },
      { text: t('auth.signOut'), style: 'destructive', onPress: () => void signOut() },
    ]);
  };
  const u = me.data?.user;
  return (
    <View style={s.screen}>
      <Header>
        <Text style={s.muted}>{t('account.kicker')}</Text>
        <Text style={s.title}>{u?.display_name ?? '…'}</Text>
      </Header>
      <ScrollView contentContainerStyle={s.content}>
        <Card style={{ gap: 0, paddingVertical: 4 }}>
          <Line label={t('auth.username')} value={u?.username ?? ''} />
          <Line label={t('account.role')} value={u ? t(`account.roles.${u.role}`) : ''} first={false} />
          <Line label={t('auth.server')} value={serverUrl().replace(/^https?:\/\//, '')} first={false} />
        </Card>
        {u?.role === 'owner' && (
          <Card>
            <Text style={{ fontWeight: '700', fontSize: 15 }}>{t('auth.invite')}</Text>
            <Text style={s.muted}>{t('account.inviteHint')}</Text>
            {invite && <Field value={invite} onChange={() => undefined} />}
            {invite && <Note>{t('auth.inviteCopied')}</Note>}
            <Button icon="link" label={invite ? t('account.shareAgain') : t('account.makeInvite')} onPress={() => (invite ? Share.share({ message: invite }) : create.mutate())} />
          </Card>
        )}
        <Button kind="danger" icon="logout" label={t('auth.signOut')} onPress={out} />
      </ScrollView>
    </View>
  );
}

function Line({ label, value, first = true }: { label: string; value: string; first?: boolean }) {
  return (
    <View style={[s.row, { minHeight: 50, justifyContent: 'space-between', borderTopWidth: first ? 0 : 1, borderColor: dark.line }]}>
      <Text style={{ fontSize: 15 }}>{label}</Text>
      <Text style={{ color: dark.muted, flexShrink: 1 }} numberOfLines={1}>{value}</Text>
    </View>
  );
}
