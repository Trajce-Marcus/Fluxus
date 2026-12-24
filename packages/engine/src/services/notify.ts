// services.notify — one definition for every host (EMAIL_SERVICE 1.5). Until
// 2026-12-24 the server, the workbench and the runtime each held a hand copy;
// now the manifest is here, beside geo, time and math, so scripts stay
// portable across hosts and model save checks against the same definition
// every host runs.
//
// **The engine owns the manifest and the shape check** — the map's keys and
// types, the files in `attachments`. **Each host owns what happens next**,
// through a sink: the server writes a `messages` row and sends it once the
// activity is saved; the in-memory hosts write to their notification centre.
//
// `email` takes one argument, a map, because arguments are counted exactly and
// an email has optional parts. Its keys are declared (`mapKeys`), so a literal
// map is checked at model save. It is never queued — the send already waits
// for the save, by itself — and it takes the host's handle for the activity in
// progress (`takesRun`), so the server can put the email's id on the
// activity's history entry (`system_messages`). Scripts never see that handle.

import type { ServiceModuleDef } from '@fluxus/dsl';
import { mapMaybe } from '../maybe';

/** At most this many files on one email (EMAIL_SERVICE 1.7). */
export const MAX_EMAIL_ATTACHMENTS = 10;

/** An email as the script asked for it, its shape already checked. */
export interface EmailRequest {
  /** Trimmed; blank when the script gave none — the host records it as failed, never sent. */
  to: string;
  subject: string;
  body: string;
  /** Where a reply goes, or null. */
  replyTo: string | null;
  /** The attachments' ids, in order; a multi-file value is taken as its files. */
  attachmentIds: string[];
}

/**
 * The activity in progress, as a service sees it (EMAIL_SERVICE 1.3). Made by
 * the engine for an activity's after hook — when its record exists — and
 * handed only to a function declaring `takesRun`.
 */
export interface RunHandle {
  /** The id of the activity history entry this activity will write. */
  entryId: string;
  /** The record the activity is on. */
  recordId: string;
  /** Put a message's id on the entry, under the reserved `system_messages` key. */
  addMessage(id: string): void;
}

/** What a host does with a notification once the engine has checked it. */
export interface NotifySink {
  user(message: string): void;
  /**
   * `activity` is absent where no activity is in progress (a page's script,
   * a before hook's refusal aside) — a host that needs it refuses the call.
   * May answer a promise; the waiting evaluator (the server's) waits for it.
   */
  email(email: EmailRequest, activity: RunHandle | undefined): unknown;
}

/** The message written for an email by a host that does not send it. */
export function emailLogLine(email: EmailRequest): string {
  const files = email.attachmentIds.length > 0 ? ` (${email.attachmentIds.length} attachment${email.attachmentIds.length === 1 ? '' : 's'})` : '';
  return `${email.body}${files}`;
}

const LABEL = 'services.notify.email';

const isMap = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;

/**
 * A map's value under a key, without case — scripts' identifiers are
 * case-insensitive (GRAMMAR §1), so `replyTo:` arrives as `replyto`.
 */
function read(map: Record<string, unknown>, key: string): unknown {
  const lower = key.toLowerCase();
  for (const [k, v] of Object.entries(map)) if (k.toLowerCase() === lower) return v;
  return undefined;
}

/**
 * The shape check (EMAIL_SERVICE 1.1): a script's mistake throws, failing the
 * hook. The keys themselves were checked by the evaluator (`mapKeys`). A blank
 * `to` is not a mistake in the script — a record without an address — and
 * passes as '' for the host to record.
 */
export function checkEmail(arg: unknown): EmailRequest {
  if (!isMap(arg)) throw new Error(`${LABEL} takes a map — { to: …, subject: …, body: … }`);

  const to = read(arg, 'to');
  if (to !== null && to !== undefined && typeof to !== 'string') throw new Error(`${LABEL}: 'to' must be an address, as text`);

  const subject = read(arg, 'subject');
  if (typeof subject !== 'string') throw new Error(`${LABEL}: 'subject' must be text`);
  const body = read(arg, 'body');
  if (typeof body !== 'string') throw new Error(`${LABEL}: 'body' must be text`);

  const replyTo = read(arg, 'replyTo');
  if (replyTo !== null && replyTo !== undefined && typeof replyTo !== 'string') {
    throw new Error(`${LABEL}: 'replyTo' must be an address, as text`);
  }

  const attachments = read(arg, 'attachments');
  const attachmentIds: string[] = [];
  if (attachments !== null && attachments !== undefined) {
    if (!Array.isArray(attachments)) throw new Error(`${LABEL}: 'attachments' must be a list of files`);
    attachments.forEach((item, i) => {
      // A multi-file value inside the list is taken as its files.
      for (const file of Array.isArray(item) ? item : [item]) {
        if (!isMap(file) || typeof file.id !== 'string' || file.id === '') {
          throw new Error(`${LABEL}: attachment ${i + 1} is not a saved file`);
        }
        attachmentIds.push(file.id);
      }
    });
    if (attachmentIds.length > MAX_EMAIL_ATTACHMENTS) {
      throw new Error(`${LABEL}: at most ${MAX_EMAIL_ATTACHMENTS} attachments, got ${attachmentIds.length}`);
    }
  }

  return {
    to: typeof to === 'string' ? to.trim() : '',
    subject,
    body,
    replyTo: typeof replyTo === 'string' && replyTo.trim() !== '' ? replyTo.trim() : null,
    attachmentIds,
  };
}

export function buildNotifyModule(sink: NotifySink): ServiceModuleDef {
  return {
    name: 'notify',
    description: 'Notifications: in-app messages and email.',
    functions: {
      user: {
        params: ['message'],
        description: 'Post an in-app notification to the notification centre.',
        kind: 'effect',
        fn: (message) => {
          sink.user(String(message ?? ''));
        },
      },
      email: {
        params: ['email'],
        description:
          'Send an email once the activity is saved: { to, subject, body, replyTo?, attachments? } — attachments are files saved on a record. Call it in the after hook, without queue.',
        kind: 'effect',
        neverQueued: `${LABEL} is sent once the activity is saved, by itself — call it without queue`,
        mapKeys: { required: ['to', 'subject', 'body'], optional: ['replyTo', 'attachments'] },
        takesRun: true,
        fn: (email, activity) => mapMaybe(sink.email(checkEmail(email), activity as RunHandle | undefined), () => null),
      },
    },
  };
}
