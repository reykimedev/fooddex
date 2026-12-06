import { accents, ApiError, dark, percentOf, radii, type Device, type User } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { askToNotify, canUpdate, cancel, download, install, newestBuild, prefs, thisBuild, useUpdatePhase } from './updates';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Share, View } from 'react-native';
import { version } from '../package.json';
import { api, engine, loadLanguage, onWeb, saveLanguage, saveSession, serverUrl, type Language } from './api';
import { Avatar } from './Avatar';
import { useNav } from './nav';
import { OffAccountCard } from './ShareOff';
import { useSyncStatus } from './SyncBar';
import { Button, Card, Check, Field, Glyph, Header, Note, Segmented, Sheet, s, SectionTitle, Text, type Glyph as G } from './ui';

type Ask = { title: string; hint: string; action: string; run: () => Promise<unknown> };

/** Settings: you, password and devices, the household, the server, and the app itself. */
export function AccountScreen({ onSignedOut }: { onSignedOut: () => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const nav = useNav();
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  const devices = useQuery({ queryKey: ['devices'], queryFn: api.devices });
  const members = useQuery({ queryKey: ['members'], queryFn: api.members });
  const household = useQuery({ queryKey: ['household'], queryFn: api.household });
  const sync = useSyncStatus();
  const [sheet, setSheet] = useState<'name' | 'password' | 'household' | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [invite, setInvite] = useState<string | null>(null);
  const [lang, setLang] = useState<Language>('system');
  useEffect(() => { void loadLanguage().then(setLang); }, []);

  const u = me.data?.user;
  const owner = u?.role === 'owner';
  const date = (iso: string) => new Date(iso).toLocaleDateString(i18n.language, { day: 'numeric', month: 'short', year: 'numeric' });
  const when = (iso: string) => new Date(iso).toLocaleString(i18n.language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  const create = useMutation({
    mutationFn: api.createInvite,
    onSuccess: (r) => {
      const link = `${serverUrl()}${r.path}`;
      setInvite(link);
      Share.share({ message: t('account.inviteMessage', { link }) }).catch(() => undefined);
    },
  });

  /** Sign out here. `pickServer` empties the address so the sign-in screen asks for another server. */
  const signOut = async (pickServer = false) => {
    await api.logout().catch(() => undefined);
    await saveSession(pickServer ? '' : serverUrl(), null);
    qc.clear();
    onSignedOut();
  };
  // Changes made offline that have not reached the server would be lost: say so first.
  const leave = (title: string, hint: string, pickServer = false) => (!hint && !sync.pending ? void signOut(pickServer) : setAsk({
    title, action: title,
    hint: [hint, sync.pending ? t('settings.waiting', { count: sync.pending }) : ''].filter(Boolean).join('\n\n'),
    run: () => signOut(pickServer),
  }));

  const host = serverUrl().replace(/^https?:\/\//, '');

  return (
    <View style={s.screen}>
      <Header>
        <Text style={s.muted}>{t('account.kicker')}</Text>
        <Text style={s.title}>{t('settings.title')}</Text>
      </Header>
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        {notice && <Note>{notice}</Note>}

        {/* You */}
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Avatar name={u?.display_name} size={52} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 18, fontWeight: '700' }} numberOfLines={1}>{u?.display_name ?? '…'}</Text>
            <Text style={s.muted}>{u ? `@${u.username} · ${t(`account.roles.${u.role}`)}` : ''}</Text>
          </View>
          <Button small kind="quiet" icon="edit" label={t('settings.editName')} onPress={() => setSheet('name')} />
        </Card>

        {/* Password and devices */}
        <SectionTitle>{t('settings.security')}</SectionTitle>
        <Card style={{ gap: 0, paddingVertical: 4 }}>
          <Row glyph="user" title={t('settings.changePassword')} onPress={() => setSheet('password')} chevron />
          {devices.data?.map((d) => (
            <DeviceRow key={d.id} device={d} since={date(d.created_at)}
              onRevoke={() => setAsk({ title: t('settings.revokeTitle'), hint: t('settings.revokeHint'), action: t('settings.revoke'),
                run: async () => { await api.revokeDevice(d.id); await qc.invalidateQueries({ queryKey: ['devices'] }); } })} />
          ))}
        </Card>
        <OffAccountCard />

        {/* Household */}
        <SectionTitle>{t('settings.household')}</SectionTitle>
        <Card style={{ gap: 0, paddingVertical: 4 }}>
          <Row glyph="home" title={household.data?.name ?? '…'} sub={t('settings.householdName')} first
            chevron={owner} onPress={owner ? () => setSheet('household') : undefined} />
          {members.data?.map((m) => (
            <MemberRow key={m.id} member={m} me={m.id === u?.id} first={false}
              onRemove={owner && m.id !== u?.id ? () => setAsk({
                title: t('settings.removeTitle', { name: m.display_name }), hint: t('settings.removeHint', { name: m.display_name }), action: t('settings.remove'),
                run: async () => { await api.removeMember(m.id); await qc.invalidateQueries({ queryKey: ['members'] }); },
              }) : undefined} />
          ))}
        </Card>
        {owner && (
          <Card>
            <Text style={{ fontWeight: '700', fontSize: 15 }}>{t('auth.invite')}</Text>
            <Text style={s.muted}>{t('account.inviteHint')}</Text>
            {invite && <Field value={invite} onChange={() => undefined} />}
            {invite && <Note>{t('auth.inviteCopied')}</Note>}
            <Button icon="link" label={invite ? t('account.shareAgain') : t('account.makeInvite')} onPress={() => (invite ? Share.share({ message: invite }) : create.mutate())} />
          </Card>
        )}

        {/* Server */}
        <SectionTitle>{t('settings.server')}</SectionTitle>
        <Card>
          <View style={s.row}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: onWeb || sync.online === true ? accents.mint : sync.online === false ? accents.butter : dark.muted }} />
            <View style={{ flex: 1 }}>
              <Text style={s.text} numberOfLines={1}>{host}</Text>
              <Text style={s.muted}>
                {onWeb ? t('settings.serverWeb')
                  : `${sync.online === true ? t('settings.online') : sync.online === false ? t('settings.offline') : t('settings.checking')} · ${sync.lastSync ? t('settings.lastSync', { when: when(sync.lastSync) }) : t('settings.never')}`}
              </Text>
            </View>
          </View>
          {!onWeb && <Button small kind="quiet" icon="down" label={t('settings.syncNow')} disabled={sync.syncing} onPress={() => void engine.sync()} />}
        </Card>
        <Card style={{ gap: 0, paddingVertical: 4 }}>
          {!onWeb && <Row glyph="store" title={t('settings.switchServer')} sub={t('settings.switchServerHint')} chevron
            onPress={() => leave(t('settings.switchServer'), t('settings.switchServerHint'), true)} />}
          <Row glyph="user" title={t('settings.switchAccount')} sub={t('settings.switchAccountHint')} chevron first={onWeb}
            onPress={() => leave(t('settings.switchAccount'), t('settings.switchAccountHint'))} />
        </Card>

        {/* App */}
        <SectionTitle>{t('settings.app')}</SectionTitle>
        <Card style={{ gap: 0, paddingVertical: 4 }}>
          <Row glyph="qr" title={t('labels.title')} sub={t('labels.entryHint')} chevron first onPress={() => nav.go({ name: 'labels' })} />
        </Card>
        <Card>
          <Text style={s.muted}>{t('settings.language')}</Text>
          <Segmented value={lang} onChange={(l) => { setLang(l); void saveLanguage(l); }}
            options={[['system', onWeb ? t('settings.languageSystemWeb') : t('settings.languageSystem')], ['de', 'Deutsch'], ['en', 'English']]} />
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <Text style={s.muted}>{t('settings.version')}</Text>
            <Text style={s.muted}>{canUpdate ? t('settings.versionBuild', { version, build: thisBuild.number }) : version}</Text>
          </View>
        </Card>
        {canUpdate && <UpdatesCard />}

        <Button kind="danger" icon="logout" label={t('auth.signOut')} onPress={() => leave(t('auth.signOut'), '')} />
      </ScrollView>

      {/* Mounted only while open, so each opening starts with fresh fields. */}
      {sheet === 'name' && <NameSheet current={u?.display_name ?? ''} onClose={() => setSheet(null)}
        onSaved={() => { setSheet(null); setNotice(t('settings.nameSaved')); void qc.invalidateQueries({ queryKey: ['me'] }); void qc.invalidateQueries({ queryKey: ['members'] }); }} />}
      {sheet === 'household' && <HouseholdSheet current={household.data?.name ?? ''} onClose={() => setSheet(null)}
        onSaved={() => { setSheet(null); setNotice(t('settings.householdSaved')); void qc.invalidateQueries({ queryKey: ['household'] }); }} />}
      {sheet === 'password' && <PasswordSheet onClose={() => setSheet(null)}
        onChanged={(n) => { setSheet(null); setNotice(t('settings.passwordChanged', { count: n })); void qc.invalidateQueries({ queryKey: ['devices'] }); }} />}
      {ask && <AskSheet key={ask.title} ask={ask} onClose={() => setAsk(null)} />}
    </View>
  );
}

function Row({ glyph, title, sub, onPress, chevron, first = false, right }: {
  glyph: G; title: string; sub?: string; onPress?: () => void; chevron?: boolean; first?: boolean; right?: ReactNode;
}) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined}
      style={({ pressed }) => [s.row, { minHeight: 56, paddingVertical: 8, borderTopWidth: first ? 0 : 1, borderColor: dark.line, opacity: pressed ? 0.7 : 1 }]}>
      <Glyph name={glyph} size={20} color={dark.muted} />
      <View style={{ flex: 1 }}>
        <Text style={s.text}>{title}</Text>
        {!!sub && <Text style={s.muted}>{sub}</Text>}
      </View>
      {right}
      {chevron && <Glyph name="next" size={18} color={dark.muted} />}
    </Pressable>
  );
}

function DeviceRow({ device: d, since, onRevoke }: { device: Device; since: string; onRevoke: () => void }) {
  const { t } = useTranslation();
  const kind = d.client === 'app' ? t('settings.devicePhone') : t('settings.deviceWeb');
  return (
    <Row glyph={d.client === 'app' ? 'scan' : 'grid'} title={d.current ? `${kind} · ${t('settings.thisDevice')}` : kind} sub={t('settings.since', { date: since })}
      right={!d.current && <Button small kind="outline" label={t('settings.revoke')} onPress={onRevoke} />} />
  );
}

function MemberRow({ member: m, me, first, onRemove }: { member: User; me: boolean; first: boolean; onRemove?: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={[s.row, { minHeight: 56, paddingVertical: 8, borderTopWidth: first ? 0 : 1, borderColor: dark.line }]}>
      <View style={{ width: 32, height: 32, borderRadius: radii.button, backgroundColor: me ? accents.lilac : accents.sky, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: dark.ink, fontWeight: '700' }}>{m.display_name.trim().charAt(0).toUpperCase()}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={s.text} numberOfLines={1}>{me ? `${m.display_name} (${t('settings.you')})` : m.display_name}</Text>
        <Text style={s.muted}>{`@${m.username} · ${t(`account.roles.${m.role}`)}`}</Text>
      </View>
      {onRemove && <Button small kind="outline" label={t('settings.remove')} onPress={onRemove} />}
    </View>
  );
}

const message = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

function NameSheet({ current, onClose, onSaved }: { current: string; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(current);
  const save = useMutation({ mutationFn: () => api.updateMe({ display_name: name.trim() }), onSuccess: onSaved });
  return (
    <Sheet open onClose={onClose}>
      <Text style={s.h2}>{t('settings.editName')}</Text>
      <Field label={t('auth.displayName')} value={name} onChange={setName} autoFocus onSubmit={() => name.trim() && save.mutate()} />
      {save.error && <Note tone="rose">{message(save.error, t('common.error'))}</Note>}
      <SheetButtons onCancel={onClose} label={t('common.save')} disabled={!name.trim() || save.isPending} onPress={() => save.mutate()} />
    </Sheet>
  );
}

function HouseholdSheet({ current, onClose, onSaved }: { current: string; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(current);
  const save = useMutation({ mutationFn: () => api.renameHousehold(name.trim()), onSuccess: onSaved });
  return (
    <Sheet open onClose={onClose}>
      <Text style={s.h2}>{t('settings.renameHousehold')}</Text>
      <Field label={t('settings.householdName')} value={name} onChange={setName} autoFocus onSubmit={() => name.trim() && save.mutate()} />
      {save.error && <Note tone="rose">{message(save.error, t('common.error'))}</Note>}
      <SheetButtons onCancel={onClose} label={t('common.save')} disabled={!name.trim() || save.isPending} onPress={() => save.mutate()} />
    </Sheet>
  );
}

function PasswordSheet({ onClose, onChanged }: { onClose: () => void; onChanged: (signedOut: number) => void }) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const change = useMutation({
    mutationFn: () => api.changePassword({ current_password: current, new_password: next }),
    onSuccess: (r) => onChanged(r.signed_out),
  });
  const differ = !!again && next !== again;
  const ready = !!current && next.length >= 10 && next === again && !change.isPending;
  return (
    <Sheet open onClose={onClose}>
      <Text style={s.h2}>{t('settings.changePassword')}</Text>
      <Text style={s.muted}>{t('settings.passwordHint')}</Text>
      <Field label={t('settings.currentPassword')} value={current} onChange={setCurrent} secret />
      <Field label={t('settings.newPassword')} value={next} onChange={setNext} secret hint={t('auth.passwordHint')} />
      <Field label={t('settings.repeatPassword')} value={again} onChange={setAgain} secret onSubmit={() => ready && change.mutate()} />
      {differ && <Note tone="butter">{t('settings.passwordsDiffer')}</Note>}
      {change.error && <Note tone="rose">{message(change.error, t('common.error'))}</Note>}
      <SheetButtons onCancel={onClose} label={t('settings.changePassword')} disabled={!ready} onPress={() => change.mutate()} />
    </Sheet>
  );
}

/** A yes/no question in a sheet (Alert does nothing in browsers). */
function AskSheet({ ask, onClose }: { ask: Ask; onClose: () => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    try {
      await ask.run();
      onClose();
    } catch (e) {
      setError(message(e, t('common.error')));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open onClose={onClose}>
      <Text style={s.h2}>{ask.title}</Text>
      {!!ask.hint && <Text style={{ fontSize: 14, lineHeight: 20, color: dark.muted }}>{ask.hint}</Text>}
      {error && <Note tone="rose">{error}</Note>}
      <SheetButtons onCancel={onClose} label={ask.action} danger disabled={busy} onPress={() => void go()} />
    </Sheet>
  );
}

function SheetButtons({ onCancel, label, onPress, disabled, danger }: { onCancel: () => void; label: string; onPress: () => void; disabled?: boolean; danger?: boolean }) {
  const { t } = useTranslation();
  return (
    <View style={{ flexDirection: 'row', gap: 10 }}>
      <Button kind="quiet" label={t('common.cancel')} onPress={onCancel} style={{ flex: 1 }} />
      <Button kind={danger ? 'danger' : 'primary'} label={label} onPress={onPress} disabled={disabled} style={{ flex: 1 }} />
    </View>
  );
}

/**
 * Android only: is there a newer APK on GitHub? The app downloads it with progress, checks it against
 * what GitHub published, and hands it to Android's installer, which installs it over this one.
 */
function UpdatesCard() {
  const { t } = useTranslation();
  const [previews, setPreviews] = useState(thisBuild.kind === 'preview');
  const [notify, setNotify] = useState(true);
  useEffect(() => {
    void prefs.previews().then(setPreviews);
    void prefs.notify().then(setNotify);
  }, []);
  const newest = useQuery({ queryKey: ['update', previews], queryFn: () => newestBuild(previews), staleTime: 10 * 60_000 });
  const phase = useUpdatePhase();
  const b = newest.data;
  const newer = !!b && b.number > thisBuild.number;
  const otherKey = newer && b.kind !== thisBuild.kind;
  const mb = (n: number) => (n / 1e6).toFixed(n < 10e6 ? 1 : 0);
  // The build being downloaded, or the newest one when nothing is going on.
  const busy = phase.state !== 'idle' ? phase.build : null;
  const shown = busy ?? (newer ? b : null);
  return (
    <Card>
      <View style={s.row}>
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: newer || busy ? accents.butter : b ? accents.mint : dark.faint }} />
        <View style={{ flex: 1 }}>
          <Text style={s.text}>
            {busy ? t('settings.updateAvailable', { build: busy.number })
              : newest.isFetching ? t('settings.updateChecking')
                : newer ? t('settings.updateAvailable', { build: b.number })
                  : b ? t('settings.updateNone') : t('settings.updateUnknown')}
          </Text>
          {shown && <Text style={s.muted}>{t(shown.preview ? 'settings.updatePreview' : 'settings.updateRelease', { size: mb(shown.size) })}</Text>}
        </View>
      </View>
      {otherKey && <Note tone="rose">{t('settings.updateOtherKey')}</Note>}
      {phase.state === 'idle' && newer && (
        <Button icon="down" label={t('settings.updateDownload', { build: b.number })} onPress={() => void download(b)} />
      )}
      {phase.state === 'downloading' && (
        <View style={{ gap: 6 }}>
          <View style={{ height: 8, borderRadius: radii.badge, backgroundColor: dark.line, overflow: 'hidden' }}>
            <View style={{ height: '100%', width: `${percentOf(phase.written, phase.total)}%`, backgroundColor: accents.mint }} />
          </View>
          <Text style={s.muted}>{t('settings.updateProgress', { percent: percentOf(phase.written, phase.total), done: mb(phase.written), size: mb(phase.total) })}</Text>
          <Button small kind="quiet" label={t('common.cancel')} onPress={cancel} />
        </View>
      )}
      {phase.state === 'checking' && <Text style={s.muted}>{t('settings.updateVerifying')}</Text>}
      {phase.state === 'ready' && (
        <>
          <Note tone="mint">{t(phase.build.sha256 ? 'settings.updateVerified' : 'settings.updateVerifiedSize')}</Note>
          <Button icon="down" label={t('settings.updateInstall', { build: phase.build.number })} onPress={() => void install()} />
          <Text style={s.muted}>{t('settings.updateHow')}</Text>
        </>
      )}
      {phase.state === 'failed' && (
        <>
          <Note tone="rose">{t(`updates.problem.${phase.problem}`)}</Note>
          <Button kind="quiet" label={t('settings.updateRetry')} onPress={() => void download(phase.build)} />
        </>
      )}
      {thisBuild.kind === 'preview' && <Note tone="butter">{t('settings.updatePreviewKey')}</Note>}
      <Check label={t('settings.updateNotify')} sub={t('settings.updateNotifyHint')} value={notify}
        onChange={(v) => { setNotify(v); void prefs.setNotify(v).then(() => v && askToNotify()); }} />
      <Check label={t('settings.updatePreviews')} sub={t('settings.updatePreviewsHint')} value={previews}
        onChange={(v) => { setPreviews(v); void prefs.setPreviews(v); }} />
      <Button small kind="quiet" label={t('settings.updateCheck')} disabled={newest.isFetching} onPress={() => void newest.refetch()} />
    </Card>
  );
}
