// A public app as a visitor sees it (PUBLIC_ACCESS §7.4): its page, under the
// solution's name — no menu, no sign-in, no navigation. Opened from
// `?app=<id>` with no operation named, or about a visitor's record from a
// magic link (MagicLink.tsx).

import { usePhone } from '@fluxus/page-runtime';
import { client } from '../host';
import { PageView } from './PageView';

export function PublicApp({ recordId }: { recordId?: string }) {
  const app = client.apps[0];
  const phone = usePhone();
  return (
    <div className="app">
      <header className={phone ? 'app-header app-header--no-menu' : 'app-header'}>
        {/* On a phone, the business and nothing else (docs/PHONE_VIEW.md §7). */}
        <span className="app-title">{phone ? client.orgName : client.solutionName}</span>
        <span style={{ flex: 1 }} />
        {!phone && <span className="op-chip" title="Operation">{client.operationName}</span>}
      </header>
      <div className="app-body">
        <main className="content">
          <PageView app={app} recordId={recordId} />
        </main>
      </div>
    </div>
  );
}
