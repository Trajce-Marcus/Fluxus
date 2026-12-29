// Runtime navigation (APPS_AND_INSTANCES §2.5): the operation's app menu, built
// on the server for this caller (`apps.user`) — only leaves whose app they may
// run, and groups that keep one. A leaf shows its app's name and opens it;
// groups nest one level. Renders nothing when the caller has no menu.

import { client } from '../host';
import { useRuntime } from '../context/RuntimeContext';
import { isMenuGroup, type MenuLeaf } from '@fluxus/client';

/** `onPick`: an app was pressed, the one already open included — a phone's menu closes. */
export function MenuNav({ onPick }: { onPick?: () => void }) {
  const { selectedAppId, selectApp } = useRuntime();
  const menu = client.menu;
  if (menu.length === 0) return null;

  const leaf = (it: MenuLeaf, indent: boolean) => (
    <li>
      <button
        type="button"
        className={['menu-item', indent ? 'menu-item--in-group' : '', selectedAppId === it.appId ? 'menu-item--open' : ''].filter(Boolean).join(' ')}
        onClick={() => { selectApp(it.appId); onPick?.(); }}
      >
        {client.findApp(it.appId)?.label ?? it.appId}
      </button>
    </li>
  );

  return (
    <nav>
      <div className="menu-heading">Menu</div>
      <ul style={{ listStyle: 'none', margin: 0, padding: '4px 0' }}>
        {menu.map((it) =>
          isMenuGroup(it) ? (
            <li key={it.id}>
              <div className="menu-group">{it.label}</div>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {it.items.map((c) => <span key={c.id}>{leaf(c, true)}</span>)}
              </ul>
            </li>
          ) : (
            <span key={it.id}>{leaf(it, false)}</span>
          ),
        )}
      </ul>
    </nav>
  );
}
