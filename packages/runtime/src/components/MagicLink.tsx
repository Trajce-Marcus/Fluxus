// A magic link, opened (PUBLIC_ACCESS §7.4, §9.2): `?access=<key>`. A fresh
// code is emailed to the link's visitor; the right one opens the app's page
// about their record. When the 2-hour session ends, the code screen comes back
// over the open page, so what was being filled in is still there after it.

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Turnstile } from '@fluxus/page-runtime';
import { captchaSiteKey, client, confirmMagicLink, sendMagicLinkCode } from '../host';
import { PublicApp } from './PublicApp';

export function MagicLink({ accessKey, openedRecordId }: { accessKey: string; openedRecordId: string | null }) {
  const [recordId, setRecordId] = useState(openedRecordId);
  // The kind of call the session ended on; null while it is live.
  const [ended, setEnded] = useState<'query' | 'mutation' | null>(null);
  const [round, setRound] = useState(0);
  const pageOpen = recordId !== null;

  useEffect(() => {
    if (!pageOpen) return;
    // A mutation outranks a query: it is a form's, and the form must stay.
    client.onLinkSessionEnded = (call) => setEnded((was) => (was === 'mutation' ? was : call));
    return () => { client.onLinkSessionEnded = null; };
  }, [pageOpen]);

  const confirm = async (publicAccessId: string, code: string) => {
    setRecordId(await confirmMagicLink(accessKey, publicAccessId, code, pageOpen));
    // A page that could not read is opened again; one that could not send
    // keeps its form.
    if (ended === 'query') setRound((n) => n + 1);
    setEnded(null);
  };

  if (recordId === null) return <CodeScreen accessKey={accessKey} onCode={confirm} />;
  return (
    <>
      <PublicApp key={round} recordId={recordId} />
      {ended && (
        // Above the page's own dialogs. Keys stay here: Escape would close the
        // form underneath.
        <div className="link-code-over" onKeyDown={(e) => e.stopPropagation()}>
          <CodeScreen accessKey={accessKey} onCode={confirm} again />
        </div>
      )}
    </>
  );
}

function CodeScreen({ accessKey, onCode, again = false }: {
  accessKey: string;
  onCode: (publicAccessId: string, code: string) => Promise<void>;
  again?: boolean;
}) {
  const [publicAccessId, setPublicAccessId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A Turnstile token is used once: each send needs a fresh check.
  const [checkRound, setCheckRound] = useState(0);
  const sending = useRef(false);

  const send = useCallback(async (captchaToken: string) => {
    if (sending.current) return;
    sending.current = true;
    setError(null);
    try {
      setPublicAccessId(await sendMagicLinkCode(accessKey, captchaToken));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      sending.current = false;
    }
  }, [accessKey]);

  // With a check to pass, the code goes once it is; with none configured, at once.
  useEffect(() => {
    if (!captchaSiteKey) void send('');
  }, [send, checkRound]);

  const sendAgain = () => {
    setPublicAccessId(null);
    setCode('');
    setError(null);
    setCheckRound((n) => n + 1);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!publicAccessId) return;
    setBusy(true);
    setError(null);
    try {
      await onCode(publicAccessId, code.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div className="link-code" role="dialog" aria-label="Confirm your email">
      <h2>Confirm your email</h2>
      {again && <p>Your session has ended. Confirm your email again to carry on.</p>}
      {publicAccessId === null ? (
        <>
          <p>{error ? 'The code could not be sent.' : 'Sending a code to your email…'}</p>
          {captchaSiteKey && <Turnstile key={checkRound} siteKey={captchaSiteKey} onToken={(token) => { if (token) void send(token); }} />}
        </>
      ) : (
        <form onSubmit={(e) => void submit(e)}>
          <p>We have emailed you a code. It works once, within 10 minutes. If none arrives, this link may have expired.</p>
          <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code"
            placeholder="Code" aria-label="Code" autoFocus />
          <button type="submit" disabled={busy || code.trim() === ''}>{busy ? 'Working…' : 'Confirm'}</button>
        </form>
      )}
      {error && <p className="link-code-error">{error}</p>}
      {(publicAccessId !== null || error) && (
        <button type="button" className="link-code-again" disabled={busy} onClick={sendAgain}>Send a new code</button>
      )}
    </div>
  );
}
