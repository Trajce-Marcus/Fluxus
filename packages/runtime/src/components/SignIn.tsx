// The Runtime app's sign-in gate (RBAC_DESIGN §0): shown before connect() when
// Neon Auth is configured (VITE_NEON_AUTH_URL set) — email and password. Those
// given the other address sign in with an emailed code instead
// (CodeSignIn.tsx).
//
// Nobody makes an account here (docs/CODE_SIGN_IN.md §4): "Set your password"
// is where a person who has been added chooses their first one, with a code
// emailed to them, and it is "forgot password" too. The three apps each hold a
// copy of this form: no package holds a component all three can use.

import { useState, type FormEvent } from 'react';
import { PASSWORD_MAX, PASSWORD_MIN, type AuthAnswer, type HostAuth } from '@fluxus/client';

/** `code`: setting a password, the code sent. */
type Step = 'sign-in' | 'email' | 'code';
const INTRO: Record<Step, string> = {
  'sign-in': 'Sign in to continue',
  email: 'Set your password. We will email you a code to confirm it is you.',
  code: '',
};
const SUBMIT: Record<Step, string> = { 'sign-in': 'Sign in', email: 'Email me a code', code: 'Set password and sign in' };

export function SignIn({ auth, operationId, onSignedIn }: { auth: HostAuth; operationId?: string; onSignedIn: () => void }) {
  // An account whose email was never proven is signed out, and sets its
  // password once more.
  const [step, setStep] = useState<Step>(auth.unprovenEmail() === null ? 'sign-in' : 'email');
  const [email, setEmail] = useState(auth.unprovenEmail() ?? '');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const go = (to: Step) => {
    setStep(to);
    setError(null);
    setPassword('');
    setCode('');
  };
  const ask = async (question: Promise<AuthAnswer>, then: () => void) => {
    setBusy(true);
    setError(null);
    const { error: err } = await question;
    setBusy(false);
    if (err === null) return then();
    if (step === 'sign-in' && auth.unprovenEmail() !== null) go('email');
    else setError(err);
  };
  const sendCode = () => ask(auth.sendPasswordCode(email, operationId), () => go('code'));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (step === 'sign-in') void ask(auth.signIn(email, password), onSignedIn);
    else if (step === 'email') void sendCode();
    else void ask(auth.setPassword(email, code, password), onSignedIn);
  };

  return (
    <div className="sign-in">
      <h2 style={{ margin: '0 0 4px' }}>Fluxus Runtime</h2>
      <p style={{ color: '#64748b', margin: '0 0 20px' }}>
        {step === 'code'
          ? `We have emailed a code to ${email.trim()}. It works for 5 minutes. If none arrives, check your junk folder, or this email may not have access.`
          : INTRO[step]}
      </p>
      {step === 'email' && auth.unprovenEmail() !== null && (
        <p style={{ margin: '0 0 12px' }}>Your email address has not been confirmed yet, so your password has to be set once more.</p>
      )}
      {/* Its own form at each step, so a password manager and the focus start afresh. */}
      <form key={step} onSubmit={submit}>
        {step !== 'code' && (
          <label>
            Email
            <input className="sign-in-field" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          </label>
        )}
        {step === 'code' && (
          <label>
            Code
            <input className="sign-in-field" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required autoFocus />
          </label>
        )}
        {step !== 'email' && (
          <label>
            {step === 'code' ? 'New password' : 'Password'}
            <input
              className="sign-in-field"
              type="password"
              autoComplete={step === 'code' ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={PASSWORD_MIN}
              maxLength={PASSWORD_MAX}
            />
          </label>
        )}
        {error && <p role="alert" style={{ color: '#dc2626', margin: '0 0 12px' }}>{error}</p>}
        <button
          type="submit"
          disabled={busy}
          className="sign-in-submit"
        >
          {busy ? 'Working…' : SUBMIT[step]}
        </button>
      </form>
      {step === 'sign-in' && <button type="button" className="sign-in-link" onClick={() => go('email')}>First time here, or forgot your password? Set your password</button>}
      {step === 'code' && <button type="button" className="sign-in-link" disabled={busy} onClick={() => void sendCode()}>Send a new code</button>}
      {step !== 'sign-in' && <button type="button" className="sign-in-link" disabled={busy} onClick={() => go('sign-in')}>Back to sign in</button>}
    </div>
  );
}
