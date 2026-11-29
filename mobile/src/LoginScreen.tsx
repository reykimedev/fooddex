import { accents, ApiError, brand, createClient, dark, radii } from '@fooddex/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, TextInput, View } from 'react-native';
import { saveSession, serverUrl } from './api';
import { Icon, s } from './ui';

export function LoginScreen({ onSignedIn }: { onSignedIn: () => void }) {
  const { t } = useTranslation();
  const [server, setServer] = useState(serverUrl());
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await createClient(server.replace(/\/+$/, '')).login({ username, password, client: 'app' });
      await saveSession(server, r.token);
      onSignedIn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const input = { height: 44, borderRadius: radii.button, borderWidth: 1, borderColor: dark.lineStrong, color: dark.text, paddingHorizontal: 12 };
  return (
    <View style={[s.screen, { padding: 24, paddingTop: 96, gap: 12 }]}>
      <View style={{ width: 56, height: 56, borderRadius: radii.button, backgroundColor: brand.green, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="jar" size={30} color={accents.mint} />
      </View>
      <Text style={s.title}>{t('auth.signIn')}</Text>
      <TextInput style={input} value={server} onChangeText={setServer} placeholder={t('auth.server')} placeholderTextColor={dark.faint} autoCapitalize="none" keyboardType="url" />
      <TextInput style={input} value={username} onChangeText={setUsername} placeholder={t('auth.username')} placeholderTextColor={dark.faint} autoCapitalize="none" autoComplete="username" />
      <TextInput style={input} value={password} onChangeText={setPassword} placeholder={t('auth.password')} placeholderTextColor={dark.faint} secureTextEntry autoComplete="password" />
      {error && <Text style={{ color: accents.rose }}>{error}</Text>}
      <Pressable disabled={busy || !username || !password} onPress={submit}
        style={{ height: 44, borderRadius: radii.button, backgroundColor: accents.mint, alignItems: 'center', justifyContent: 'center', opacity: busy ? 0.6 : 1 }}>
        <Text style={{ color: brand.greenDeep, fontWeight: '700' }}>{t('auth.signIn')}</Text>
      </Pressable>
    </View>
  );
}
