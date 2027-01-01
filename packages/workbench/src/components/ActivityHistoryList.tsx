import { ActivityCard } from './ActivityCard';
import { useWorkbench } from '../WorkbenchContext';
import type { RecordInstance } from '@fluxus/engine';
import type { MessageRow } from '@fluxus/client';

interface Props {
  record: RecordInstance;
  /** The record's messages, for each entry's "N messages" (EMAIL_SERVICE Part 3). */
  messages?: MessageRow[];
}

export function ActivityHistoryList({ record, messages }: Props) {
  const history = record.activityHistory;
  const names = useWorkbench().authorNames(record.id);

  return (
    <div style={{ marginBottom: 20, position: 'relative' }}>
      <h3 style={{ margin: '0 0 10px', fontSize: 13, fontWeight: 700, color: '#374151', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
        Activity History
      </h3>
      {history.length === 0 ? (
        <p style={{ margin: 0, fontSize: 13, color: '#94a3b8' }}>No activities run yet.</p>
      ) : (
        <div>
          {history.map((entry, i) => (
            <ActivityCard key={`${entry.activityId}-${i}`} entry={entry} person={entry.author ? names[entry.author] : undefined} messages={messages} />
          ))}
        </div>
      )}
    </div>
  );
}
