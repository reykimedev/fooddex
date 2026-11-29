import { ApiError } from '@fooddex/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { Icon } from '../components/Icon';

type Mode = 'login' | 'setup' | 'invite';

/** Sign in, first-run setup, or joining by invite link: one form, three modes. */
export function AuthPage({ mode, inviteToken }: { mode: Mode; inviteToken?: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const submit = useMutation({
    mutationFn: () => {
      if (mode === 'login') return api.login({ username, password });
      if (mode === 'setup') return api.setup({ username, display_name: displayName, password });
      return api.acceptInvite({ token: inviteToken!, username, display_name: displayName, password });
    },
    onSuccess: () => {
      if (mode === 'invite') window.history.replaceState(null, '', '/');
      qc.invalidateQueries();
    },
  });
  const onSubmit = (e: FormEvent) => { e.preventDefault(); submit.mutate(); };
  const error = submit.error instanceof ApiError ? submit.error.message : submit.error ? t('common.error') : null;
  const title = mode === 'login' ? t('auth.signIn') : mode === 'setup' ? t('auth.setupTitle') : t('auth.joinTitle');

  return (
    <main className="fdx-content" style={{ maxWidth: 420, margin: '0 auto', paddingTop: 48 }}>
      <span className="fdx-hero-badge" style={{ position: 'static', width: 56, height: 56 }}><Icon name="jar" size={30} stroke={2} /></span>
      <h1 className="fdx-title">{title}</h1>
      {mode === 'setup' && <p className="fdx-sub" style={{ fontSize: 14, margin: 0 }}>{t('auth.setupHint')}</p>}
      <form className="fdx-add" onSubmit={onSubmit}>
        {mode !== 'login' && (
          <input className="fdx-input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder={t('auth.displayName')} aria-label={t('auth.displayName')} autoComplete="name" />
        )}
        <input className="fdx-input" value={username} onChange={(e) => setUsername(e.target.value)} placeholder={t('auth.username')} aria-label={t('auth.username')} autoComplete="username" autoCapitalize="none" />
        <input className="fdx-input" type="password" value={password} onChange={(e) => setPassword(e.target.value)}
          placeholder={mode === 'login' ? t('auth.password') : t('auth.passwordHint')} aria-label={t('auth.password')}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
        {error && <span role="alert" style={{ color: 'var(--fdx-rose)', fontSize: 13 }}>{error}</span>}
        <button type="submit" className="fdx-primary" disabled={submit.isPending || !username || !password || (mode !== 'login' && !displayName)}>
          {mode === 'login' ? t('auth.signIn') : t('auth.create')}
        </button>
      </form>
    </main>
  );
}
