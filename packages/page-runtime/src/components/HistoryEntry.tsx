// How one activity history entry is drawn: the activity, who and when, a line
// per attribute, and room underneath (docs/ACTIVITY_HISTORY.md §7). Shared by the
// `ActivityHistory` component and the workbench, which each prepare their own
// lines. The styles are on the elements, because the workbench has no stylesheet
// for it; the class names are for a page's phone view.

import { Fragment, type ReactNode } from 'react';

interface Props {
  name: string;
  /** Who did it, as shown; none when nobody is named. */
  person?: string | null;
  /** When, as shown. */
  time: string;
  /** Said on hover over who and when. */
  hint?: string;
  lines: { key: string; label: string; value: ReactNode }[];
  children?: ReactNode;
}

export function HistoryEntry({ name, person, time, hint, lines, children }: Props) {
  return (
    <div className="fx-entry" style={{ padding: '12px 14px', border: '1px solid #e2e8f0', borderRadius: 6, background: '#fff', marginBottom: 8 }}>
      <div className="fx-entry-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
        <span className="fx-entry-name" style={{ fontWeight: 600, fontSize: 13, color: '#0f172a' }}>{name}</span>
        <span className="fx-entry-who" style={{ fontSize: 11, color: '#94a3b8' }} title={hint}>{person ? `${person} · ` : ''}{time}</span>
      </div>
      {lines.length > 0 && (
        <dl className="fx-entry-lines" style={{ margin: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '3px 12px' }}>
          {lines.map((line) => (
            <Fragment key={line.key}>
              <dt style={{ fontSize: 12, color: '#64748b', fontWeight: 500 }}>{line.label}</dt>
              <dd style={{ margin: 0, fontSize: 12, color: '#0f172a' }}>{line.value}</dd>
            </Fragment>
          ))}
        </dl>
      )}
      {children}
    </div>
  );
}
