import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { Header } from '../App';

/** Homie modules (tools, cellar, documents) come next; for now: the account and invites. */
export function HomiePage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  const [copied, setCopied] = useState<string | null>(null);
  const invite = useMutation({
    mutationFn: api.createInvite,
    onSuccess: async (r) => {
      const link = `${window.location.origin}${r.path}`;
      await navigator.clipboard?.writeText(link).catch(() => undefined);
      setCopied(link);
    },
  });
  const logout = useMutation({ mutationFn: api.logout, onSuccess: () => qc.invalidateQueries() });
  const user = me.data?.user;

  return (
    <>
      <Header><h1 className="fdx-title">{t('nav.homie')}</h1></Header>
      <main className="fdx-content">
        <div className="fdx-empty">Homie modules come next.</div>
        {user && (
          <section className="fdx-add">
            <div className="fdx-row" style={{ borderTop: 0 }}>
              <span className="fdx-row-text"><b>{user.display_name}</b><span>@{user.username} · {user.role}</span></span>
              <button type="button" className="fdx-row-action" onClick={() => logout.mutate()}>{t('auth.signOut')}</button>
            </div>
            {user.role === 'owner' && (
              <button type="button" className="fdx-primary" onClick={() => invite.mutate()}>{t('auth.invite')}</button>
            )}
            {copied && <span className="fdx-sub" role="status">{t('auth.inviteCopied')}<br /><code style={{ wordBreak: 'break-all' }}>{copied}</code></span>}
          </section>
        )}
      </main>
    </>
  );
}
