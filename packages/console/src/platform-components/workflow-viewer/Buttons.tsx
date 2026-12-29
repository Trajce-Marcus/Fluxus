// The two rows of buttons above the grid. Toggles: several can be on.

import { statusKey } from '@fluxus/engine';
import type { ReadingSelection, TypeStatuses } from '@fluxus/engine';
import { viewer } from './store';
import { statusName } from './words';

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" className={`wv-toggle${on ? ' on' : ''}`} aria-pressed={on} onClick={onClick}>{children}</button>;
}

export function Buttons({ groups, roles, hasCreates, selection }: {
  groups: TypeStatuses[];
  roles: { roleId: string; name: string; count: number }[];
  hasCreates: boolean;
  selection: ReadingSelection;
}) {
  const anyOn = selection.noRecord || selection.roleIds.length > 0 || Object.values(selection.statuses).some((s) => s.length > 0);
  return (
    <>
      {groups.length > 0 && (
        <div className="wv-row">
          <span className="wv-row-label">Status</span>
          <div className="wv-toggles">
            {hasCreates && <Toggle on={selection.noRecord} onClick={viewer.toggleNoRecord}>No record yet</Toggle>}
            {groups.map((g) => (
              <span key={g.typeId} className="wv-toggle-group">
                {groups.length > 1 && <span className="wv-toggle-type">{g.typeName}</span>}
                {g.statuses.map((s) => {
                  const key = statusKey(s);
                  return (
                    <Toggle key={key} on={selection.statuses[g.typeId]?.includes(key) ?? false} onClick={() => viewer.toggleStatus(g.typeId, key)}>
                      {statusName(s)}
                    </Toggle>
                  );
                })}
              </span>
            ))}
          </div>
        </div>
      )}
      <div className="wv-row">
        <span className="wv-row-label">Role</span>
        <div className="wv-toggles">
          {roles.map((r) => (
            <Toggle key={r.roleId} on={selection.roleIds.includes(r.roleId)} onClick={() => viewer.toggleRole(r.roleId)}>
              {r.name} <span className="wv-count" title="How many of these activities name this role in a condition">{r.count}</span>
            </Toggle>
          ))}
          {anyOn && <button type="button" className="wv-link" onClick={viewer.clear}>Clear</button>}
        </div>
      </div>
    </>
  );
}
