import { accents, ApiError, brand, createClient, dark, radii } from '@fooddex/core';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { forgetServer, knownServers, onWeb, saveSession, serverUrl } from './api';
import { Glyph, Icon, Text } from './ui';

/** Fooddex Cloud's address, once it exists; until then the cloud choice says it isn't open yet. */
const CLOUD_URL = process.env.EXPO_PUBLIC_FOODDEX_CLOUD_URL ?? '';

type Where = 'cloud' | 'own';
type Probe = 'idle' | 'checking' | 'ready' | 'setup' | 'none';
type Mode = 'signin' | 'join' | 'household';

/** Accepts a whole invite link (…/invite/<token>) or just the token. */
const inviteToken = (v: string) => v.trim().split('/invite/').pop()!.replace(/[/?#].*$/, '');
const clean = (v: string) => {
  const t = v.trim().replace(/\/+$/, '');
  return !t || /^https?:\/\//.test(t) ? t : `https://${t}`;
};

export function LoginScreen({ onSignedIn }: { onSignedIn: () => void }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [where, setWhere] = useState<Where>(CLOUD_URL ? 'cloud' : 'own');
  const [server, setServer] = useState(CLOUD_URL && serverUrl() === CLOUD_URL ? '' : serverUrl());
  // The answer for the address it was asked about; anything else is still being checked.
  const [found, setFound] = useState<{ address: string; probe: Probe; signup: boolean } | null>(null);
  // On the web, an invite link (/invite/<token>) opens the join form with the code filled in.
  const linked = onWeb ? window.location.pathname.match(/^\/invite\/([\w-]+)$/)?.[1] ?? '' : '';
  const [mode, setMode] = useState<Mode>(linked ? 'join' : 'signin');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [invite, setInvite] = useState(linked);
  const [household, setHousehold] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Servers signed in to before on this phone, so switching back is one tap.
  const [known, setKnown] = useState<string[]>([]);
  useEffect(() => { void knownServers().then(setKnown); }, []);

  const address = onWeb ? window.location.origin : where === 'cloud' ? CLOUD_URL : clean(server);
  const cloudClosed = !onWeb && where === 'cloud' && !CLOUD_URL;
  const client = onWeb ? 'web' : 'app';

  const probe: Probe = !address ? 'idle' : found && found.address === address ? found.probe : 'checking';

  // Look for a Fooddex server at the address while the person types.
  useEffect(() => {
    if (!address) return;
    let live = true;
    const timer = setTimeout(() => {
      createClient(address).authStatus()
        .then((r) => live && setFound({ address, probe: r.setup_needed ? 'setup' : 'ready', signup: r.signup_open }))
        .catch(() => live && setFound({ address, probe: 'none', signup: false }));
    }, onWeb ? 0 : 500);
    return () => { live = false; clearTimeout(timer); };
  }, [address]);

  const setup = probe === 'setup';
  // A server that takes sign-ups (a cloud for several households) offers a new household of your own.
  const signupOpen = !setup && probe === 'ready' && !!found?.signup;
  const newHousehold = signupOpen && mode === 'household';
  const creating = setup || mode === 'join' || newHousehold;
  const ready = !cloudClosed && (probe === 'ready' || probe === 'setup') && !!username && !!password
    && (!creating || !!name) && (mode !== 'join' || setup || !!invite) && (!newHousehold || !!household.trim());
  const modes: [Mode, string][] = [['signin', t('auth.signIn')], ['join', t('auth.newAccount')]];
  if (signupOpen) modes.push(['household', t('auth.newHousehold')]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const c = createClient(address);
      const r = setup
        ? await c.setup({ username, display_name: name, password, client })
        : newHousehold
          ? await c.signup({ username, display_name: name, password, household_name: household.trim(), client })
          : mode === 'join'
          ? await c.acceptInvite({ token: inviteToken(invite), username, display_name: name, password, client })
          : await c.login({ username, password, client });
      await saveSession(address, r.token, r.user);
      if (onWeb && linked) window.history.replaceState(null, '', '/');
      onSignedIn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    // The app shell keeps this above the keyboard; the hero clears the status bar, the end clears the gesture bar.
    <View style={{ flex: 1, backgroundColor: dark.ground }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 + insets.bottom }} keyboardShouldPersistTaps="handled">
        {/* Hero: edge to edge, rounded towards the content like the header. */}
        <View style={{ backgroundColor: brand.green, paddingTop: Math.max(72, insets.top + 40), paddingHorizontal: 24, paddingBottom: 28, borderBottomLeftRadius: radii.bar, borderBottomRightRadius: radii.bar, overflow: 'hidden' }}>
          <View style={{ position: 'absolute', right: -50, bottom: -70, width: 190, height: 190, borderRadius: 95, borderWidth: 24, borderColor: brand.greenPressed }} />
          <View style={{ position: 'absolute', right: 70, top: 40, width: 14, height: 14, borderRadius: 7, backgroundColor: accents.butter }} />
          <View style={{ width: 60, height: 60, borderRadius: radii.hero, backgroundColor: accents.mint, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="jar" size={34} color={brand.greenDeep} />
          </View>
          <Text style={{ color: dark.text, fontSize: 38, fontWeight: '700', letterSpacing: -1.5, marginTop: 18 }}>
            Food<Text style={{ color: accents.mint }}>dex</Text>
          </Text>
          <Text style={{ color: brand.greenLight, fontSize: 15, marginTop: 4 }}>{t('auth.tagline')}</Text>
        </View>

        <View style={{ padding: 16, gap: 18 }}>
          {!onWeb && <Section label={t('auth.where')}>
            <Segmented value={where} onChange={setWhere} options={[['cloud', t('auth.cloud')], ['own', t('auth.ownServer')]]} />
            {where === 'cloud' ? (
              <Note tone={CLOUD_URL ? 'mint' : 'butter'}>
                {CLOUD_URL ? t('auth.cloudBlurb', { host: CLOUD_URL.replace(/^https?:\/\//, '') }) : t('auth.cloudSoon')}
              </Note>
            ) : (
              <>
                <Field label={t('auth.server')} value={server} onChange={setServer} placeholder="fooddex.example.ch" url />
                {probe !== 'idle' && <ProbeLine probe={probe} />}
                {known.length > 0 && (
                  <Known servers={known} current={clean(server)} onPick={setServer}
                    onForget={(u) => { setKnown((k) => k.filter((x) => x !== u)); void forgetServer(u); }} />
                )}
              </>
            )}
          </Section>}

          {!cloudClosed && (
            <Section label={t('auth.account')}>
              {!setup && <Segmented value={signupOpen || mode !== 'household' ? mode : 'signin'} onChange={setMode} options={modes} />}
              {newHousehold && (
                <Field label={t('auth.householdName')} value={household} onChange={setHousehold} hint={t('auth.householdNameHint')} />
              )}
              {creating && <Field label={t('auth.displayName')} value={name} onChange={setName} autoComplete="name" />}
              <Field label={t('auth.username')} value={username} onChange={setUsername} autoComplete="username" />
              <Field label={t('auth.password')} value={password} onChange={setPassword} secret hint={creating ? t('auth.passwordHint') : undefined}
                autoComplete={creating ? 'new-password' : 'current-password'} />
              {mode === 'join' && !setup && (
                <Field label={t('auth.inviteCode')} value={invite} onChange={setInvite} hint={t('auth.inviteHint')} />
              )}
              {error && <Note tone="rose">{error}</Note>}
              <Pressable disabled={!ready || busy} onPress={submit}
                style={({ pressed }) => ({ height: 52, borderRadius: radii.button, backgroundColor: accents.mint, alignItems: 'center', justifyContent: 'center',
                  opacity: !ready || busy ? 0.45 : pressed ? 0.85 : 1, marginTop: 4 })}>
                <Text style={{ color: brand.greenDeep, fontWeight: '700', fontSize: 16 }}>{newHousehold ? t('auth.createHousehold') : creating ? t('auth.create') : t('auth.signIn')}</Text>
              </Pressable>
            </Section>
          )}

          <Text style={{ color: dark.faint, fontSize: 12, textAlign: 'center', paddingHorizontal: 24 }}>{t('auth.privacy')}</Text>
        </View>
      </ScrollView>
    </View>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ backgroundColor: dark.surface, borderRadius: radii.card, padding: 14, gap: 12 }}>
      <Text style={{ color: dark.muted, fontSize: 12, fontWeight: '700', letterSpacing: 1 }}>{label.toUpperCase()}</Text>
      {children}
    </View>
  );
}

function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <View style={{ flexDirection: 'row', gap: 4, padding: 4, borderRadius: radii.button, backgroundColor: dark.ground }}>
      {options.map(([key, label]) => {
        const on = key === value;
        return (
          <Pressable key={key} onPress={() => onChange(key)} accessibilityRole="tab" accessibilityState={{ selected: on }}
            style={{ flex: 1, height: 38, borderRadius: radii.chip, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? dark.text : 'transparent' }}>
            <Text style={{ color: on ? dark.ink : dark.muted, fontWeight: '700', fontSize: 14 }}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function Field({ label, value, onChange, placeholder, hint, secret, url, autoComplete }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; hint?: string; secret?: boolean; url?: boolean;
  autoComplete?: 'name' | 'username' | 'current-password' | 'new-password';
}) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: dark.text, fontSize: 13, fontWeight: '600' }}>{label}</Text>
      <TextInput value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={dark.faint}
        secureTextEntry={secret} autoCapitalize="none" autoCorrect={false} keyboardType={url ? 'url' : 'default'} autoComplete={autoComplete}
        onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
        style={{ height: 48, borderRadius: radii.button, borderWidth: 1.5, borderColor: focus ? accents.mint : dark.lineStrong, backgroundColor: dark.ground,
          color: dark.text, paddingHorizontal: 14, fontSize: 16 }} />
      {hint && <Text style={{ color: dark.muted, fontSize: 12 }}>{hint}</Text>}
    </View>
  );
}

function Known({ servers, current, onPick, onForget }: { servers: string[]; current: string; onPick: (u: string) => void; onForget: (u: string) => void }) {
  const { t } = useTranslation();
  const host = (u: string) => u.replace(/^https?:\/\//, '');
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: dark.muted, fontSize: 12 }}>{t('auth.knownServers')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {servers.map((u) => {
          const on = u === current;
          return (
            <View key={u} style={{ flexDirection: 'row', alignItems: 'center', height: 36, borderRadius: radii.chip, borderWidth: 1,
              borderColor: on ? dark.text : dark.lineStrong, backgroundColor: on ? dark.text : dark.ground }}>
              <Pressable onPress={() => onPick(u)} accessibilityRole="button" style={{ height: 36, justifyContent: 'center', paddingLeft: 12, paddingRight: 6 }}>
                <Text style={{ color: on ? dark.ink : dark.text, fontWeight: '600', fontSize: 13 }}>{host(u)}</Text>
              </Pressable>
              <Pressable onPress={() => onForget(u)} accessibilityRole="button" accessibilityLabel={t('auth.forgetServer', { host: host(u) })} hitSlop={6}
                style={{ height: 36, width: 28, alignItems: 'center', justifyContent: 'center' }}>
                <Glyph name="close" size={14} color={on ? dark.ink : dark.muted} />
              </Pressable>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function ProbeLine({ probe }: { probe: Probe }) {
  const { t } = useTranslation();
  const [colour, text] = {
    idle: [dark.faint, ''],
    checking: [dark.faint, t('auth.checking')],
    ready: [accents.mint, t('auth.found')],
    setup: [accents.butter, t('auth.foundSetup')],
    none: [accents.rose, t('auth.notFound')],
  }[probe];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colour }} />
      <Text style={{ color: probe === 'checking' ? dark.muted : colour, fontSize: 13, fontWeight: '600' }}>{text}</Text>
    </View>
  );
}

function Note({ tone, children }: { tone: 'mint' | 'butter' | 'rose'; children: ReactNode }) {
  return (
    <View style={{ borderRadius: radii.chip, borderLeftWidth: 3, borderLeftColor: accents[tone], backgroundColor: dark.ground, padding: 12 }}>
      <Text style={{ color: dark.text, fontSize: 13, lineHeight: 18 }}>{children}</Text>
    </View>
  );
}
