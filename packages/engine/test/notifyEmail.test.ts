// The shared notify service (EMAIL_SERVICE 1.5) and the handle an after hook
// gets (1.3): the engine checks the email's shape, hands the host's sink the
// activity in progress, and puts the ids the sink added on the activity's
// history entry under `system_messages` — and nowhere else does that key come from.

import { describe, expect, it } from 'vitest';
import { MemoryAdapter } from '../src/memoryAdapter';
import { createEngine } from '../src/engine';
import { buildNotifyModule, checkEmail, type EmailRequest, type NotifySink, type RunHandle } from '../src/services/notify';
import type { ActivityDef, ClientSolutionModel } from '../src/types';

function model(afterHook: string, recordMap: 'CREATE' | 'UPDATE' = 'UPDATE') {
  return {
    attributes: [{ key: 'note', type: 'text', label: 'Note' }],
    recordTypes: [
      { id: 'rt_items', name: 'Items', workflow_ref: 'wf_items',
        custom_fields: [{ key: 'note', type: 'text', label: 'Note', default: '' }] },
    ],
    activities: [
      { id: 'act_mail_items', name: 'Mail', description: '', record_map: recordMap,
        before_hook: null, after_hook: afterHook, attributes: [{ attribute_ref: 'note' }] },
    ],
    workflows: [{ id: 'wf_items', name: 'Items', activities: [{ activity_ref: 'act_mail_items' }] }],
  } as unknown as ClientSolutionModel;
}

function setup(afterHook: string, recordMap: 'CREATE' | 'UPDATE' = 'UPDATE') {
  const config = model(afterHook, recordMap);
  const sent: { email: EmailRequest; activity: RunHandle | undefined }[] = [];
  let next = 0;
  const sink: NotifySink = {
    user: () => undefined,
    email: (email, activity) => {
      sent.push({ email, activity });
      activity?.addMessage(`email-${++next}`);
    },
    sms: () => undefined,
  };
  const adapter = new MemoryAdapter(config);
  const engine = createEngine({ store: adapter, model: config, services: [buildNotifyModule(sink)] });
  const activity = adapter.getRecordTypeDef('rt_items').workflow.activities[0] as ActivityDef;
  return { adapter, engine, activity, sent };
}

describe('the after hook’s handle and system_messages', () => {
  it('the sink gets the entry id and record; the ids land on the entry, in order', async () => {
    const { adapter, engine, activity, sent } = setup(
      `services.notify.email({ to: 'a@b.c', subject: 'One', body: 'x' })\nservices.notify.email({ to: 'd@e.f', subject: 'Two', body: 'y', replyTo: 'r@s.t' })`,
    );
    const item = adapter.createRecord('rt_items', { note: '' });
    await engine.runActivity(activity, { note: 'n' }, adapter.getRecord(item.id)!);

    const entry = adapter.getRecord(item.id)!.activityHistory[0];
    expect(entry.capturedAttributes.system_messages).toEqual(['email-1', 'email-2']);
    expect(sent.map((s) => s.activity?.entryId)).toEqual([entry.id, entry.id]);
    expect(sent.map((s) => s.activity?.recordId)).toEqual([item.id, item.id]);
    expect(sent[1].email).toEqual({ to: 'd@e.f', subject: 'Two', body: 'y', replyTo: 'r@s.t', attachmentIds: [] });
  });

  it('a create activity’s handle names the new record', async () => {
    const { adapter, engine, activity, sent } = setup(`services.notify.email({ to: 'a@b.c', subject: 'S', body: 'B' })`, 'CREATE');
    const result = await engine.runActivity(activity, { note: 'n' }, null);
    expect(result.status).toBe('done');
    const recordId = (result as { recordId: string }).recordId;
    expect(sent[0].activity?.recordId).toBe(recordId);
    expect(adapter.getRecord(recordId)!.activityHistory[0].capturedAttributes.system_messages).toEqual(['email-1']);
  });

  it('people a service adds land under system_users, and only from there', async () => {
    const forged = setup(`attributes.system_users = { 'x@y.z': ['forged'] }`);
    const one = forged.adapter.createRecord('rt_items', { note: '' });
    await forged.engine.runActivity(forged.activity, { note: 'n', system_users: 'sent-by-caller' }, forged.adapter.getRecord(one.id)!);
    expect(forged.adapter.getRecord(one.id)!.activityHistory[0].capturedAttributes).not.toHaveProperty('system_users');

    const config = model(`services.notify.sms({ to: '0400000000', body: 'x' })`);
    const adapter = new MemoryAdapter(config);
    const sink: NotifySink = { user: () => undefined, email: () => undefined, sms: (_sms, activity) => { activity?.addUser('a@b.c', ['role_x']); } };
    const engine = createEngine({ store: adapter, model: config, services: [buildNotifyModule(sink)] });
    const item = adapter.createRecord('rt_items', { note: '' });
    await engine.runActivity(adapter.getRecordTypeDef('rt_items').workflow.activities[0] as ActivityDef, { note: 'n' }, adapter.getRecord(item.id)!);
    expect(adapter.getRecord(item.id)!.activityHistory[0].capturedAttributes.system_users).toEqual({ 'a@b.c': ['role_x'] });
  });

  it('a hook writing system_messages itself is overruled; with no email the key is left off', async () => {
    const { adapter, engine, activity } = setup(`attributes.system_messages = ['forged']`);
    const item = adapter.createRecord('rt_items', { note: '' });
    await engine.runActivity(activity, { note: 'n', system_messages: ['sent-by-caller'] }, adapter.getRecord(item.id)!);
    expect(adapter.getRecord(item.id)!.activityHistory[0].capturedAttributes).not.toHaveProperty('system_messages');
  });
});

describe('the shape check', () => {
  it('reads keys without case and trims addresses; a blank to passes as blank', () => {
    expect(checkEmail({ to: '  a@b.c ', subject: 's', body: 'b', replyto: ' ' })).toEqual({ to: 'a@b.c', subject: 's', body: 'b', replyTo: null, attachmentIds: [] });
    expect(checkEmail({ to: null, subject: 's', body: 'b' }).to).toBe('');
    // A script's text may run over several lines; a subject is one line.
    expect(checkEmail({ to: 'a', subject: 'One\n  two', body: 'b\n\nc' })).toMatchObject({ subject: 'One two', body: 'b\n\nc' });
  });

  it('takes files and multi-file values as attachment ids, in order', () => {
    const one = { id: 'f1', name: 'a.pdf' };
    const many = [{ id: 'f2' }, { id: 'f3' }];
    expect(checkEmail({ to: 'a', subject: 's', body: 'b', attachments: [one, many] }).attachmentIds).toEqual(['f1', 'f2', 'f3']);
  });

  it('refuses a script’s mistakes', () => {
    expect(() => checkEmail('a@b.c')).toThrow(/takes a map/);
    expect(() => checkEmail({ to: 'a', subject: 1, body: 'b' })).toThrow(/'subject' must be text/);
    expect(() => checkEmail({ to: 'a', subject: 's' })).toThrow(/'body' must be text/);
    expect(() => checkEmail({ to: 'a', subject: 's', body: 'b', attachments: { id: 'f' } })).toThrow(/must be a list/);
    expect(() => checkEmail({ to: 'a', subject: 's', body: 'b', attachments: [null] })).toThrow(/attachment 1 is not a saved file/);
    const eleven = Array.from({ length: 11 }, (_, i) => ({ id: `f${i}` }));
    expect(() => checkEmail({ to: 'a', subject: 's', body: 'b', attachments: eleven })).toThrow(/at most 10 attachments/);
  });

  it('a hook’s mistake fails the activity', async () => {
    const { adapter, engine, activity } = setup(`services.notify.email({ to: 'a', subject: 's', body: 3 })`);
    const item = adapter.createRecord('rt_items', { note: '' });
    await expect(engine.runActivity(activity, { note: 'n' }, adapter.getRecord(item.id)!)).rejects.toThrow(/'body' must be text/);
  });
});

describe('model save', () => {
  it('a literal map with a wrong key, and queue, are refused', () => {
    const { engine } = setup(`services.notify.email({ to: 'a', subjet: 's', body: 'b' })\nqueue services.notify.email({ to: 'a', subject: 's', body: 'b' })`);
    const messages = engine.validateModel().map((f) => f.diagnostic.message);
    expect(messages.join(' | ')).toMatch(/has no key 'subjet'/);
    expect(messages.join(' | ')).toMatch(/needs 'subject'/);
    expect(messages).toContain('services.notify.email is sent once the activity is saved, by itself — call it without queue');
  });
});
