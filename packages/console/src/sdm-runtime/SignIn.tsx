// The Console's sign-in gate (RBAC_DESIGN §0): email and password, shown as a
// full-screen overlay before connect() when Neon Auth is configured. This host
// boots through window.MyComponents mounts rather than one React root, so the
// gate is promise-shaped: initSdmRuntime awaits signInGate() and every mount
// awaits initSdmRuntime.
//
// Nobody makes an account here (docs/CODE_SIGN_IN.md §4): "Set your password"
// is where a person who has been added chooses their first one, with a code
// emailed to them, and it is "forgot password" too. The three apps each hold a
// copy of this form: no package holds a component all three can use.

import { useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { PASSWORD_MAX, PASSWORD_MIN, type AuthAnswer, type HostAuth } from '@fluxus/client';

const field: React.CSSProperties = {
  display: 'block',
  width: '100%',
  boxSizing: 'border-box',
  margin: '4px 0 12px',
  padding: '8px 10px',
  border: '1px solid #cbd5e1',
  borderRadius: 6,
  font: 'inherit',
};
const link: React.CSSProperties = {
  display: 'block', marginTop: 12, border: 'none', background: 'none', color: '#2563eb', font: 'inherit', cursor: 'pointer', padding: 0,
};

/** `code`: setting a password, the code sent. */
type Step = 'sign-in' | 'email' | 'code';
const INTRO: Record<Step, string> = {
  'sign-in': 'Sign in to continue',
  email: 'Set your password. We will email you a code to confirm it is you.',
  code: '',
};
const SUBMIT: Record<Step, string> = { 'sign-in': 'Sign in', email: 'Email me a code', code: 'Set password and sign in' };

function SignInForm({ auth, onSignedIn }: { auth: HostAuth; onSignedIn: () => void }) {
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
  const sendCode = () => ask(auth.sendPasswordCode(email), () => go('code'));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (step === 'sign-in') void ask(auth.signIn(email, password), onSignedIn);
    else if (step === 'email') void sendCode();
    else void ask(auth.setPassword(email, code, password), onSignedIn);
  };

  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', padding: 32, maxWidth: 360, margin: '10vh auto 0' }}>
      <h2 style={{ margin: '0 0 4px' }}>Fluxus Console</h2>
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
            <input style={field} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          </label>
        )}
        {step === 'code' && (
          <label>
            Code
            <input style={field} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required autoFocus />
          </label>
        )}
        {step !== 'email' && (
          <label>
            {step === 'code' ? 'New password' : 'Password'}
            <input
              style={field}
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
          style={{
            width: '100%',
            padding: '8px 10px',
            border: 'none',
            borderRadius: 6,
            background: '#0f172a',
            color: '#fff',
            font: 'inherit',
            cursor: busy ? 'wait' : 'pointer',
          }}
        >
          {busy ? 'Working…' : SUBMIT[step]}
        </button>
      </form>
      {step === 'sign-in' && <button type="button" style={link} onClick={() => go('email')}>First time here, or forgot your password? Set your password</button>}
      {step === 'code' && <button type="button" style={link} disabled={busy} onClick={() => void sendCode()}>Send a new code</button>}
      {step !== 'sign-in' && <button type="button" style={link} disabled={busy} onClick={() => go('sign-in')}>Back to sign in</button>}
    </div>
  );
}

/** Overlay the form until sign-in succeeds, then clean up and resolve. */
export function signInGate(auth: HostAuth): Promise<void> {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;inset:0;background:#fff;z-index:9999;overflow:auto;';
    document.body.appendChild(el);
    const root = createRoot(el);
    root.render(
      <SignInForm
        auth={auth}
        onSignedIn={() => {
          root.unmount();
          el.remove();
          resolve();
        }}
      />,
    );
  });
}
