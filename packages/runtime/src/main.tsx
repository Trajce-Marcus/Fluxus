import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createHostAuth, isRefused } from '@fluxus/client';
import App from './App';
import { CodeSignIn } from './components/CodeSignIn';
import { NoAccess } from './components/NoAccess';
import { SignIn } from './components/SignIn';
import { PublicApp } from './components/PublicApp';
import { MagicLink } from './components/MagicLink';
import { initHost, initPublicHost, openKeptMagicLink, takeNewUser } from './host';

const root = createRoot(document.getElementById('root')!);

// Auth gate (RBAC_DESIGN §0): VITE_NEON_AUTH_URL unset ⇒ demo posture, no
// sign-in; set ⇒ a session is required before connect() (the server rejects
// tokenless calls anyway — the gate just keeps the failure human).
const auth = createHostAuth(import.meta.env.VITE_NEON_AUTH_URL, import.meta.env.VITE_FLUXUS_API_URL);

async function boot(): Promise<void> {
  try {
    // A public app first (PUBLIC_ACCESS §7.4): `?app=` with no `?operation=`
    // tries the visitor's open; not available → the normal boot and sign-in.
    const params = new URLSearchParams(window.location.search);
    // A magic link (§9.2): a code, then the app's page about its record.
    const key = params.get('access');
    if (key) {
      const recordId = await openKeptMagicLink(key);
      root.render(
        <StrictMode>
          <MagicLink accessKey={key} openedRecordId={recordId} />
        </StrictMode>
      );
      return;
    }
    const appId = params.get('app');
    if (appId && !params.has('operation') && (await initPublicHost(appId))) {
      root.render(
        <StrictMode>
          <PublicApp />
        </StrictMode>
      );
      return;
    }
    if (auth.configured) {
      // `?sign-in=code` (CODE_SIGN_IN §3): an emailed code instead of a
      // password. It stays in the address, so a bookmark opens it again.
      const byCode = params.get('sign-in') === 'code';
      const newUser = byCode ? takeNewUser() : null;
      let session = await auth.session();
      // Someone else was signed in here when a visitor became a user.
      if (session && newUser && session.email.toLowerCase() !== newUser) {
        await auth.signOut();
        session = null;
      }
      if (!session) {
        const onSignedIn = () => void boot();
        const operationId = params.get('operation') || undefined;
        root.render(byCode
          ? <CodeSignIn auth={auth} operationId={operationId} newUser={newUser} onSignedIn={onSignedIn} />
          : <SignIn auth={auth} operationId={operationId} onSignedIn={onSignedIn} />);
        return;
      }
    }
    try {
      await initHost(auth);
    } catch (err) {
      // Signed in, but this operation is not theirs to enter: the wrong one of
      // their emails, perhaps, so they must be able to sign out from here.
      if (!auth.configured || !isRefused(err)) throw err;
      root.render(<NoAccess auth={auth} email={(await auth.session())?.email ?? null} reason={err.message} onSignedOut={() => void boot()} />);
      return;
    }
    root.render(
      <StrictMode>
        <App />
      </StrictMode>
    );
  } catch (err: unknown) {
    root.render(
      <div style={{ fontFamily: 'system-ui, sans-serif', padding: 32, maxWidth: 640 }}>
        <h2 style={{ margin: '0 0 8px' }}>Can't reach the Fluxus server</h2>
        <p style={{ color: '#64748b' }}>
          The Runtime app needs <code>@fluxus/server</code> running — start it with{' '}
          <code>npm run dev:server</code>.
        </p>
        <pre style={{ background: '#f8fafc', padding: 12, borderRadius: 6, whiteSpace: 'pre-wrap' }}>
          {err instanceof Error ? err.message : String(err)}
        </pre>
      </div>
    );
  }
}

void boot();
