// The messages sent about a record (EMAIL_SERVICE Part 3): emails now, text
// messages later — one list, a kind column. Read from the server
// (`messages.forRecord`), not the snapshot: a message's status changes after
// the activity that sent it is saved, so the list is read again whenever the
// snapshot refreshes. No messages: nothing shown.

import { useEffect, useState } from 'react';
import type { MessageRow } from '@fluxus/client';
import type { ActivityHistoryEntry } from '@fluxus/engine';
import { useWorkbench } from '../WorkbenchContext';
import { Modal } from './Modal';
import { ValueCell } from '@fluxus/page-runtime';

/** The record's messages, newest first; empty until read, and on a failed read. */
export function useRecordMessages(recordId: string): MessageRow[] {
  const { operationId, fetchMessages, snapshotVersion } = useWorkbench();
  const [rows, setRows] = useState<MessageRow[]>([]);
  useEffect(() => {
    // Another record's messages never show on this one while its own load.
    setRows([]);
    if (!operationId) return;
    let live = true;
    fetchMessages(recordId).then(
      (found) => { if (live) setRows(found); },
      (err: unknown) => {
        // A list that cannot load shows nothing rather than an error over the record.
        console.warn('[messages] could not load:', err instanceof Error ? err.message : err);
        if (live) setRows([]);
      },
    );
    return () => { live = false; };
  }, [operationId, recordId, fetchMessages, snapshotVersion]);
  return rows;
}

const PROBLEM = new Set(['failed', 'bounced', 'complained']);

function statusColour(status: string): string {
  if (PROBLEM.has(status)) return '#b91c1c';
  if (status === 'sent' || status === 'delivered') return '#15803d';
  return '#64748b';
}

const kindLabel = (channel: string) => (channel === 'email' ? 'Email' : channel === 'sms' ? 'Text' : channel);
const when = (iso: string) => new Date(iso).toLocaleString();

function Status({ message }: { message: MessageRow }) {
  return <span style={{ color: statusColour(message.status), fontWeight: 600 }}>{message.status}</span>;
}

/**
 * The activity that sent a message, from the history entry holding its id —
 * looked up in the record's own history, so no extra read. Null when the
 * entry is not in it.
 */
export type SentBy = (message: MessageRow) => { activityName: string; timestamp: string } | null;

/** A lookup over a record's activity history. */
export function sentByHistory(history: ActivityHistoryEntry[]): SentBy {
  const byId = new Map(history.filter((e) => e.id).map((e) => [e.id!, e]));
  return (message) => {
    // A platform email (a magic link, PUBLIC_ACCESS §8.2) has no entry.
    const entry = message.entryId ? byId.get(message.entryId) : undefined;
    return entry ? { activityName: entry.activityName, timestamp: entry.timestamp } : null;
  };
}

/** One message in full: who, what, how it went, why it failed, its files. */
function MessageDetail({ message, sentBy }: { message: MessageRow; sentBy: SentBy }) {
  const { uploads } = useWorkbench();
  const by = sentBy(message);
  const rows: [string, React.ReactNode][] = [
    ['Sent by', by ? `${by.activityName} · ${when(by.timestamp)}` : '—'],
    ['Kind', kindLabel(message.channel)],
    ['To', message.to || '—'],
    ...(message.replyTo ? [['Reply to', message.replyTo] as [string, React.ReactNode]] : []),
    ...(message.subject !== null ? [['Subject', message.subject] as [string, React.ReactNode]] : []),
    ['Status', <><Status message={message} />{message.attempts > 0 ? ` · ${message.attempts} attempt${message.attempts === 1 ? '' : 's'}` : ''}</>],
    ...(message.error && (PROBLEM.has(message.status)) ? [['Why', message.error] as [string, React.ReactNode]] : []),
    ['Written', when(message.createdAt)],
    ...(message.sentAt ? [['Sent', when(message.sentAt)] as [string, React.ReactNode]] : []),
    ...(message.attachments.length > 0 ? [['Attachments', <ValueCell value={message.attachments} uploads={uploads} />] as [string, React.ReactNode]] : []),
  ];
  return (
    <div style={{ marginBottom: 16 }}>
      <dl style={{ margin: '0 0 10px', display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '3px 12px' }}>
        {rows.map(([k, v]) => (
          <div key={k} style={{ display: 'contents' }}>
            <dt style={{ fontSize: 12, color: '#64748b', fontWeight: 500 }}>{k}</dt>
            <dd style={{ margin: 0, fontSize: 12, color: '#0f172a' }}>{v}</dd>
          </div>
        ))}
      </dl>
      <div style={{ fontSize: 12, color: '#0f172a', whiteSpace: 'pre-wrap', padding: '10px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6 }}>
        {message.body}
      </div>
    </div>
  );
}

/** One or more messages in full, in a dialog. */
export function MessagesDialog({ title, messages, sentBy, onClose }: { title: string; messages: MessageRow[]; sentBy: SentBy; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose} width={560}>
      {messages.length === 0
        ? <p style={{ margin: 0, fontSize: 13, color: '#94a3b8' }}>Not found.</p>
        : messages.map((m) => <MessageDetail key={m.id} message={m} sentBy={sentBy} />)}
    </Modal>
  );
}

export function MessagesList({ messages, sentBy }: { messages: MessageRow[]; sentBy: SentBy }) {
  const [open, setOpen] = useState<MessageRow | null>(null);
  if (messages.length === 0) return null;
  const cell: React.CSSProperties = { padding: '6px 8px', fontSize: 12, color: '#0f172a', borderBottom: '1px solid #f1f5f9', textAlign: 'left' };
  const head: React.CSSProperties = { ...cell, color: '#64748b', fontWeight: 600 };
  return (
    <div style={{ marginBottom: 20 }}>
      <h3 style={{ margin: '0 0 10px', fontSize: 13, fontWeight: 700, color: '#374151', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
        Messages
      </h3>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr><th style={head}>When</th><th style={head}>Sent by</th><th style={head}>Kind</th><th style={head}>To</th><th style={head}>Subject</th><th style={head}>Status</th></tr>
        </thead>
        <tbody>
          {messages.map((m) => (
            <tr key={m.id} onClick={() => setOpen(m)} style={{ cursor: 'pointer' }}>
              <td style={cell}>{when(m.createdAt)}</td>
              <td style={cell}>{sentBy(m)?.activityName ?? '—'}</td>
              <td style={cell}>{kindLabel(m.channel)}</td>
              <td style={cell}>{m.to || '—'}</td>
              <td style={cell}>{m.subject ?? m.body.slice(0, 60)}</td>
              <td style={cell}><Status message={m} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {open && <MessagesDialog title={open.subject ?? kindLabel(open.channel)} messages={[open]} sentBy={sentBy} onClose={() => setOpen(null)} />}
    </div>
  );
}
