// A public app as a visitor sees it (PUBLIC_ACCESS §7.4): its page, under the
// solution's name — no menu, no sign-in, no navigation. Opened from
// `?app=<id>` with no operation named; the magic link's `?access=` arrives
// with Part 4.

import { client } from '../host';
import { PageView } from './PageView';

export function PublicApp() {
  const app = client.apps[0];
  return (
    <div className="app">
      <header className="app-header">
        <span className="app-title">{client.solutionName}</span>
        <span style={{ flex: 1 }} />
        <span className="op-chip" title="Operation">{client.operationName}</span>
      </header>
      <div className="app-body">
        <main className="content">
          <PageView app={app} />
        </main>
      </div>
    </div>
  );
}
