// Signed in, but not a user of this operation, or suspended there. Someone with
// two emails may have used the wrong one, so signing out is offered here; with
// `sign-in=code` in the address they are back at the code screen.

import { useState } from 'react';
import type { HostAuth } from '@fluxus/client';

export function NoAccess({ auth, email, reason, onSignedOut }: { auth: HostAuth; email: string | null; reason: string; onSignedOut: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signOut = async () => {
    setBusy(true);
    const answer = await auth.signOut();
    setBusy(false);
    if (answer.error) setError(answer.error);
    else onSignedOut();
  };
  return (
    <main className="link-code">
      <h2>You don’t have access to this{email && <> with {email}</>}</h2>
      {/suspended/i.test(reason)
        ? <p>{reason}.</p>
        : <p>If you have another email address, sign out and use that one. Otherwise, ask whoever sent you here.</p>}
      <button type="button" className="link-code-again" disabled={busy} onClick={() => void signOut()}>Sign out</button>
      {error && <p className="link-code-error" role="alert">{error}</p>}
    </main>
  );
}
