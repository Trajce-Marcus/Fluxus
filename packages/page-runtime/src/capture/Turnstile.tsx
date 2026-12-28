// Cloudflare Turnstile (docs/PUBLIC_ACCESS.md §8.5): the check a visitor
// passes before a code is sent. Its script loads once, on first use; the
// token it gives goes with `sendCode`, which the server verifies. A token is
// used once — remount (a new `key`) for another.

import { useEffect, useRef } from 'react';

interface TurnstileApi {
  render(el: HTMLElement, options: { sitekey: string; callback: (token: string) => void; 'expired-callback': () => void; 'error-callback': () => void }): string;
  remove(id: string): void;
}

declare global {
  interface Window { turnstile?: TurnstileApi }
}

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.async = true;
    // A failure is forgotten, so the next check tries again.
    const failed = () => {
      loading = null;
      reject(new Error('Turnstile did not load'));
    };
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : failed());
    script.onerror = failed;
    document.head.appendChild(script);
  });
  return loading;
}

export function Turnstile({ siteKey, onToken }: { siteKey: string; onToken: (token: string | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(onToken);
  latest.current = onToken;

  useEffect(() => {
    let widget: string | null = null;
    let api: TurnstileApi | null = null;
    let gone = false;
    void loadTurnstile().then((t) => {
      if (gone || !box.current) return;
      api = t;
      widget = t.render(box.current, {
        sitekey: siteKey,
        callback: (token) => latest.current(token),
        'expired-callback': () => latest.current(null),
        'error-callback': () => latest.current(null),
      });
    }).catch(() => latest.current(null));
    return () => {
      gone = true;
      if (api && widget) api.remove(widget);
    };
  }, [siteKey]);

  return <div ref={box} style={{ margin: '8px 0' }} />;
}
