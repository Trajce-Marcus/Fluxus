// Signed in, but with no part in this organisation's Console: a customer, or
// someone who only uses an operation. The apps share one sign-in in a browser,
// so it may also be another of their emails, signed in elsewhere. Says who they
// are and offers Sign out, as the Runtime's screen does.

import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { HostAuth } from '@fluxus/client';

function NoAccess({ auth, email }: { auth: HostAuth; email: string | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signOut = async () => {
    setBusy(true);
    setError(null);
    const answer = await auth.signOut();
    if (answer.error === null) return window.location.reload();
    setBusy(false);
    setError(answer.error);
  };
  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 32, maxWidth: 420, margin: '10vh auto 0' }}>
      <h2 style={{ margin: '0 0 12px' }}>You don’t have access to this Console{email && <> with {email}</>}</h2>
      <p style={{ color: '#64748b', margin: '0 0 20px' }}>
        If you have another email address, sign out and use that one. Otherwise, ask whoever runs your organisation.
      </p>
      <button type="button" disabled={busy} onClick={() => void signOut()}
        style={{ padding: '8px 16px', border: 'none', borderRadius: 6, background: '#0f172a', color: '#fff', font: 'inherit', cursor: busy ? 'wait' : 'pointer' }}>
        {busy ? 'Working…' : 'Sign out'}
      </button>
      {error && <p role="alert" style={{ color: '#dc2626', margin: '12px 0 0' }}>{error}</p>}
    </main>
  );
}

/** Overlay the screen for good: the only way on is to sign out, which reloads.
 *  Never resolves, so nothing behind it mounts and asks what it may not. */
export function noAccessGate(auth: HostAuth, email: string | null): Promise<never> {
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;inset:0;background:#fff;z-index:9999;overflow:auto;';
  document.body.appendChild(el);
  createRoot(el).render(<NoAccess auth={auth} email={email} />);
  return new Promise(() => {});
}
