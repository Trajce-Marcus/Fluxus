// services.notify.sms in the shared notify service (SMS_SERVICE Part 2): the
// engine checks the shape and turns the number into its one stored form; the
// sink gets the activity in progress, and the ids it adds land on the entry
// under `system_messages`, beside any email's, in the order sent.

import { describe, expect, it } from 'vitest';
import { MemoryAdapter } from '../src/memoryAdapter';
import { createEngine } from '../src/engine';
import { buildNotifyModule, checkSms, toAustralianMobile, type NotifySink, type RunHandle, type SmsRequest } from '../src/services/notify';
import type { ActivityDef, ClientSolutionModel } from '../src/types';

function setup(afterHook: string) {
  const config = {
    attributes: [{ key: 'note', type: 'text', label: 'Note' }],
    recordTypes: [
      { id: 'rt_items', name: 'Items', workflow_ref: 'wf_items',
        custom_fields: [{ key: 'note', type: 'text', label: 'Note', default: '' }] },
    ],
    activities: [
      { id: 'act_text_items', name: 'Text', description: '', record_map: 'UPDATE',
        before_hook: null, after_hook: afterHook, attributes: [{ attribute_ref: 'note' }] },
    ],
    workflows: [{ id: 'wf_items', name: 'Items', activities: [{ activity_ref: 'act_text_items' }] }],
  } as unknown as ClientSolutionModel;
  const texts: { sms: SmsRequest; activity: RunHandle | undefined }[] = [];
  let next = 0;
  const sink: NotifySink = {
    user: () => undefined,
    email: (_email, activity) => { activity?.addMessage(`message-${++next}`); },
    sms: (sms, activity) => {
      texts.push({ sms, activity });
      activity?.addMessage(`message-${++next}`);
    },
  };
  const adapter = new MemoryAdapter(config);
  const engine = createEngine({ store: adapter, model: config, services: [buildNotifyModule(sink)] });
  const activity = adapter.getRecordTypeDef('rt_items').workflow.activities[0] as ActivityDef;
  return { adapter, engine, activity, texts };
}

describe('the number (SMS_SERVICE 2.2)', () => {
  it('accepts the Australian mobile forms, all as +614 and 8 digits', () => {
    for (const given of ['0412 345 678', '0412-345-678', '(04) 1234.5678', '61412345678', '+61 412 345 678', '0061412345678']) {
      expect(toAustralianMobile(given)).toBe('+61412345678');
    }
  });

  it('refuses anything else', () => {
    for (const given of ['+614', '041234567', '04123456789', '0298765432', '+6421234567', 'call me', '+61 2 9876 5432']) {
      expect(toAustralianMobile(given)).toBeNull();
    }
  });
});

describe('the shape check (SMS_SERVICE 2.1)', () => {
  it('a blank or wrong number passes, with no number, for the host to record', () => {
    expect(checkSms({ to: ' 0412 345 678 ', body: 'Hi' })).toEqual({ to: '0412 345 678', number: '+61412345678', body: 'Hi' });
    expect(checkSms({ to: null, body: 'Hi' })).toEqual({ to: '', number: null, body: 'Hi' });
    expect(checkSms({ to: '  ', body: 'Hi' })).toEqual({ to: '', number: null, body: 'Hi' });
    expect(checkSms({ to: '9876 5432', body: 'Hi' })).toEqual({ to: '9876 5432', number: null, body: 'Hi' });
  });

  it('a script’s mistakes throw', () => {
    expect(() => checkSms('0412345678')).toThrow(/takes a map/);
    expect(() => checkSms({ to: 412345678, body: 'Hi' })).toThrow(/'to' must be a mobile number, as text/);
    expect(() => checkSms({ to: '0412345678' })).toThrow(/'body' must be text/);
    expect(() => checkSms({ to: '0412345678', body: '  ' })).toThrow(/'body' is blank/);
  });

  it('the body: at most 300 characters as read — an emoji is one', () => {
    expect(checkSms({ to: '', body: 'a'.repeat(300) }).body).toHaveLength(300);
    expect(() => checkSms({ to: '', body: 'a'.repeat(301) })).toThrow(/'body' is 301 characters — at most 300/);
    expect(() => checkSms({ to: '', body: '🙂'.repeat(300) })).not.toThrow();
  });
});

describe('the after hook', () => {
  it('the sink gets the activity; ids land on the entry beside an email’s, in order', async () => {
    const { adapter, engine, activity, texts } = setup(
      `services.notify.sms({ to: '0412 345 678', body: 'Booked' })\nservices.notify.email({ to: 'a@b.c', subject: 'S', body: 'B' })`,
    );
    const item = adapter.createRecord('rt_items', { note: '' });
    await engine.runActivity(activity, { note: 'n' }, adapter.getRecord(item.id)!);
    const entry = adapter.getRecord(item.id)!.activityHistory[0];
    expect(entry.capturedAttributes.system_messages).toEqual(['message-1', 'message-2']);
    expect(texts[0].activity?.entryId).toBe(entry.id);
    expect(texts[0].sms).toEqual({ to: '0412 345 678', number: '+61412345678', body: 'Booked' });
  });

  it('a number field (not text) fails the activity', async () => {
    const { adapter, engine, activity } = setup(`services.notify.sms({ to: 412345678, body: 'Hi' })`);
    const item = adapter.createRecord('rt_items', { note: '' });
    await expect(engine.runActivity(activity, { note: 'n' }, adapter.getRecord(item.id)!)).rejects.toThrow(/'to' must be a mobile number/);
  });
});

describe('model save', () => {
  it('a wrong key, a missing one, and queue are refused', () => {
    const { engine } = setup(`services.notify.sms({ to: '0412345678', text: 'x' })\nqueue services.notify.sms({ to: '0412345678', body: 'b' })`);
    const messages = engine.validateModel().map((f) => f.diagnostic.message);
    expect(messages.join(' | ')).toMatch(/has no key 'text'/);
    expect(messages.join(' | ')).toMatch(/needs 'body'/);
    expect(messages).toContain('services.notify.sms is sent once the activity is saved, by itself — call it without queue');
  });
});
