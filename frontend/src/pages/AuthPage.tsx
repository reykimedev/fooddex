import { ApiError } from '@fooddex/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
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
  const creating = mode !== 'login';
  const title = mode === 'login' ? t('auth.signIn') : mode === 'setup' ? t('auth.setupTitle') : t('auth.joinTitle');

  return (
    <div className="fdx-auth">
      <header className="fdx-auth-hero">
        <span className="fdx-auth-dot" />
        <span className="fdx-auth-mark"><Icon name="jar" size={34} stroke={1.8} /></span>
        <h1>Food<b>dex</b></h1>
        <p>{t('auth.tagline')}</p>
      </header>
      <main className="fdx-auth-body">
        <form className="fdx-auth-card" onSubmit={onSubmit}>
          <span className="fdx-auth-label">{title}</span>
          {mode === 'setup' && <p className="fdx-auth-note">{t('auth.setupHint')}</p>}
          {creating && <Field label={t('auth.displayName')} value={displayName} onChange={setDisplayName} autoComplete="name" />}
          <Field label={t('auth.username')} value={username} onChange={setUsername} autoComplete="username" />
          <Field label={t('auth.password')} value={password} onChange={setPassword} type="password"
            hint={creating ? t('auth.passwordHint') : undefined} autoComplete={creating ? 'new-password' : 'current-password'} />
          {error && <p role="alert" className="fdx-auth-note error">{error}</p>}
          <button type="submit" className="fdx-primary fdx-auth-submit"
            disabled={submit.isPending || !username || !password || (creating && !displayName)}>
            {creating ? t('auth.create') : t('auth.signIn')}
          </button>
        </form>
        <p className="fdx-auth-foot">{t('auth.privacy')}</p>
      </main>
    </div>
  );
}

function Field({ label, value, onChange, type = 'text', hint, autoComplete }: {
  label: string; value: string; onChange: (v: string) => void; type?: string; hint?: string; autoComplete?: string;
}) {
  const id = useId();
  return (
    <label className="fdx-field" htmlFor={id}>
      <span>{label}</span>
      <input id={id} className="fdx-input" type={type} value={value} onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete} autoCapitalize="none" spellCheck={false} />
      {hint && <small>{hint}</small>}
    </label>
  );
}
