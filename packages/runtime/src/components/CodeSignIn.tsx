// Signing in with an emailed code (docs/CODE_SIGN_IN.md §3): the screen at
// `?operation=<id>&sign-in=code`, for people who were given that address — a
// customer, say. It never says whether an email has access.
//
// `newUser` is someone an activity on a public page has just made a user (§5):
// their code is sent at once.

import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AuthAnswer, HostAuth } from '@fluxus/client';

export function CodeSignIn({ auth, operationId, newUser, onSignedIn }: { auth: HostAuth; operationId?: string; newUser: string | null; onSignedIn: () => void }) {
  const [email, setEmail] = useState(newUser ?? '');
  /** Whom the code went to; null until one is sent. */
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(newUser !== null);
  const [error, setError] = useState<string | null>(null);
  const [again, setAgain] = useState(false);

  const ask = async (question: Promise<AuthAnswer>, then: () => void) => {
    setBusy(true);
    setError(null);
    setAgain(false);
    const { error: err } = await question;
    setBusy(false);
    if (err === null) then();
    else setError(err);
  };
  const send = (to: string) => ask(auth.sendCode(to, operationId), () => {
    setAgain(sentTo !== null);
    setSentTo(to.trim());
    setCode('');
  });

  const started = useRef(false);
  useEffect(() => {
    if (newUser === null || started.current) return;
    started.current = true;
    void send(newUser);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (sentTo === null) void send(email);
    else void ask(auth.signInWithCode(sentTo, code), onSignedIn);
  };
  const useAnother = () => {
    setSentTo(null);
    setEmail('');
    setCode('');
    setError(null);
    setAgain(false);
  };

  return (
    <main className="link-code">
      <h2>Sign in</h2>
      {newUser !== null && (sentTo ?? email.trim()) === newUser && <p>You now have an account.</p>}
      {/* A box of its own at each step, so the cursor goes to it. */}
      <form key={sentTo === null ? 'email' : 'code'} onSubmit={submit}>
        {sentTo === null ? (
          <>
            <p>{newUser !== null && busy ? 'Emailing you a code…' : 'We will email you a code to sign in with.'}</p>
            <input className="link-code-email" type="email" autoComplete="email" placeholder="Email" aria-label="Email"
              value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus={newUser === null} />
            <button type="submit" disabled={busy || email.trim() === ''}>{busy ? 'Working…' : 'Email me a code'}</button>
          </>
        ) : (
          <>
            <p>We have emailed a {again ? 'new ' : ''}code to {sentTo}. Enter it to sign in. It works for 5 minutes.</p>
            <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code"
              placeholder="Code" aria-label="Code" required autoFocus />
            <button type="submit" disabled={busy || code.trim() === ''}>{busy ? 'Working…' : 'Confirm'}</button>
          </>
        )}
      </form>
      {error && <p className="link-code-error" role="alert">{error}</p>}
      {sentTo !== null && (
        <>
          <p className="link-code-hint">If no code arrives, check your junk folder, or this email may not have access.</p>
          <button type="button" className="link-code-again" disabled={busy} onClick={() => void send(sentTo)}>Send a new code</button>
          <button type="button" className="link-code-again" disabled={busy} onClick={useAnother}>Use another email</button>
        </>
      )}
    </main>
  );
}
