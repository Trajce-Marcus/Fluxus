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

  // While the code screen is over the page, the page takes no focus or clicks,
  // and Escape does not reach its dialogs, which listen on the document: it
  // would close the half-filled form.
  const page = useRef<HTMLDivElement>(null);
  const covered = ended !== null;
  useEffect(() => {
    if (page.current) page.current.inert = covered;
    if (!covered) return;
    const stopEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') e.stopPropagation(); };
    window.addEventListener('keydown', stopEscape, true);
    return () => window.removeEventListener('keydown', stopEscape, true);
  }, [covered]);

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
      <div ref={page} style={{ display: 'contents' }}>
        <PublicApp key={round} recordId={recordId} />
      </div>
      {covered && (
        // Above the page's own dialogs.
        <div className="link-code-over">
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
  // The link's record was deleted: there is nothing left to confirm for.
  const [gone, setGone] = useState(false);
  // A Turnstile token is used once: each send needs a fresh check.
  const [checkRound, setCheckRound] = useState(0);
  const sending = useRef(false);

  const send = useCallback(async (captchaToken: string) => {
    if (sending.current) return;
    sending.current = true;
    setError(null);
    try {
      const id = await sendMagicLinkCode(accessKey, captchaToken);
      if (id === null) setGone(true);
      else setPublicAccessId(id);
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

  const onCheck = (token: string | null) => {
    if (token) void send(token);
    else if (!sending.current) setError('The check that you are not a robot did not work — try again');
  };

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

  if (gone) {
    return (
      <div className="link-code" role="dialog" aria-label="No longer available">
        <h2>This is no longer available</h2>
      </div>
    );
  }
  return (
    <div className="link-code" role="dialog" aria-label="Confirm your email">
      <h2>Confirm your email</h2>
      {again && <p>Your session has ended. Confirm your email again to carry on.</p>}
      {publicAccessId === null ? (
        <>
          <p>{error ? 'The code could not be sent.' : 'Sending a code to your email…'}</p>
          {captchaSiteKey && <Turnstile key={checkRound} siteKey={captchaSiteKey} onToken={onCheck} />}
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
