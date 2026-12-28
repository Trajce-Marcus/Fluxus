// The operation view's Messages tab (EMAIL_SERVICE Part 4): every message the
// operation's activities sent — emails now, text messages later — for its
// operation admins. Problems first (failed, bounced, complained, or still
// waiting to be sent after 15 minutes), then newest; at most 200. Each row
// opens the message; its record opens in the workbench, unless it was deleted,
// or is an app's own (the workbench does not open an app's record — the app's
// name shows instead). Follow-up of a failure stays human: there is no resend.

import { useEffect, useState } from 'react';
import type { OperationMessageRow } from '@fluxus/client';
import { consoleClient } from '../../sdm-runtime/engine';
import { openSolutionScoped } from '../shell/router';
import { Dialog } from '../users/dialogs/Dialog';

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const when = (iso: string) => new Date(iso).toLocaleString();
const kindLabel = (channel: string) => (channel === 'email' ? 'Email' : channel === 'sms' ? 'Text' : channel);

/** A problem's status, said plainly: `ready` this long means it never went. */
function statusText(m: OperationMessageRow): string {
  return m.status === 'ready' && m.problem ? 'not sent (stuck)' : m.status;
}

export function OperationMessagesSection({ operationId, solutionId }: { operationId: string; solutionId: string }) {
  const [rows, setRows] = useState<OperationMessageRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<OperationMessageRow | null>(null);

  async function load() {
    setError(null);
    try {
      setRows(await consoleClient.listMessages(operationId));
    } catch (e) {
      setError(errorText(e));
    }
  }
  useEffect(() => { void load(); }, [operationId]);

  const openRecord = (m: OperationMessageRow) => {
    if (m.recordId !== null) void openSolutionScoped(solutionId, undefined, 'workbench', { operationId, recordId: m.recordId });
  };

  const problems = rows?.filter((m) => m.problem).length ?? 0;

  return (
    <div className="admin-section">
      <div className="admin-head-row">
        <h3 className="admin-section-title">Messages</h3>
        <button className="admin-btn" onClick={() => void load()}>Refresh</button>
      </div>
      <p className="admin-sub">
        Every message this operation's activities sent, problems first. A failed message is followed up by hand —
        the record shows what was sent.
      </p>
      {error && <div className="admin-error">{error}</div>}
      {rows === null ? (
        !error && <p className="admin-muted">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="admin-muted">No messages sent yet.</p>
      ) : (
        <>
          {problems > 0 && <p className="msgs-problems">{problems} problem{problems === 1 ? '' : 's'}</p>}
          <table className="admin-table" style={{ marginTop: 12 }}>
            <thead>
              <tr><th>When</th><th>Sent by</th><th>Kind</th><th>To</th><th>Subject</th><th>Status</th><th>Record</th></tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id} className={`msgs-row${m.problem ? ' msgs-row-problem' : ''}`} onClick={() => setOpen(m)}>
                  <td>{when(m.createdAt)}</td>
                  <td>{m.sentBy ?? (m.entryId === null ? <span className="admin-muted">Fluxus</span> : <span className="admin-muted">—</span>)}</td>
                  <td>{kindLabel(m.channel)}</td>
                  <td>{m.to || <span className="admin-muted">—</span>}</td>
                  <td>{m.subject ?? m.body.slice(0, 60)}</td>
                  <td className={m.problem ? 'msgs-problem' : undefined}>{statusText(m)}</td>
                  <td onClick={(e) => e.stopPropagation()}><RecordCell message={m} onOpen={openRecord} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {open && <MessageDialog message={open} onOpenRecord={openRecord} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** The record a message was about: open it, or say why not. */
function RecordCell({ message, onOpen }: { message: OperationMessageRow; onOpen: (m: OperationMessageRow) => void }) {
  if (message.appName !== null) return <span title="Sent by the app's own activity">App: {message.appName}</span>;
  // A platform email about no record (PUBLIC_ACCESS §8.2): a one-time code, "not available".
  if (message.recordId === null) return <span className="admin-muted">no record</span>;
  if (message.recordType === null) return <span className="admin-muted">record deleted</span>;
  return <button className="admin-btn msgs-open" onClick={() => onOpen(message)}>Open</button>;
}

function MessageDialog({ message, onOpenRecord, onClose }: {
  message: OperationMessageRow;
  onOpenRecord: (m: OperationMessageRow) => void;
  onClose: () => void;
}) {
  const fileName = (f: Record<string, unknown>) => (typeof f.name === 'string' ? f.name : 'file no longer found');
  return (
    <Dialog title={message.subject ?? kindLabel(message.channel)} onClose={onClose}>
      <table className="admin-table" style={{ marginTop: 12 }}>
        <tbody>
          <tr><th>Sent by</th><td>{message.sentBy ?? (message.entryId === null ? 'Fluxus' : '—')}</td></tr>
          <tr><th>Kind</th><td>{kindLabel(message.channel)}</td></tr>
          <tr><th>To</th><td>{message.to || '—'}</td></tr>
          {message.replyTo && <tr><th>Reply to</th><td>{message.replyTo}</td></tr>}
          <tr>
            <th>Status</th>
            <td className={message.problem ? 'msgs-problem' : undefined}>
              {statusText(message)}{message.attempts > 0 ? ` · ${message.attempts} attempt${message.attempts === 1 ? '' : 's'}` : ''}
            </td>
          </tr>
          {message.error && <tr><th>Why</th><td>{message.error}</td></tr>}
          <tr><th>Written</th><td>{when(message.createdAt)}</td></tr>
          {message.sentAt && <tr><th>Sent</th><td>{when(message.sentAt)}</td></tr>}
          {message.attachments.length > 0 && <tr><th>Attachments</th><td>{message.attachments.map(fileName).join(', ')}</td></tr>}
          <tr><th>Record</th><td><RecordCell message={message} onOpen={onOpenRecord} /></td></tr>
        </tbody>
      </table>
      <div className="msgs-body">{message.body}</div>
      <div className="admin-row admin-modal-actions">
        <button type="button" className="admin-btn" onClick={onClose}>Close</button>
      </div>
    </Dialog>
  );
}

export const css = `
  .msgs-row { cursor: pointer; }
  .msgs-row:hover td { background: var(--color-surface-hover, rgba(255,255,255,0.04)); }
  .msgs-problem { color: var(--color-danger, #f87171); font-weight: 600; }
  .msgs-problems { margin: 10px 0 0; color: var(--color-danger, #f87171); font-size: 0.8rem; font-weight: 600; }
  .msgs-open { padding: 2px 8px; font-size: 0.75rem; }
  .msgs-body {
    margin-top: 12px; padding: 10px 12px; white-space: pre-wrap; font-size: 0.8rem;
    background: var(--color-bg); border: 1px solid var(--color-border); border-radius: 4px;
    max-height: 260px; overflow-y: auto;
  }
`;
