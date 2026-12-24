// What a service function may declare for EMAIL_SERVICE Part 1: the keys its
// map argument takes (`mapKeys`), the host's handle for the activity in
// progress (`takesRun`), and its own reason for never being queued.

import { describe, expect, it } from 'vitest';
import { executeScriptAsync } from '../src/evaluator';
import type { EvalHost, ServiceModuleDef } from '../src/host';
import { servicesSchema, validateScript, type DslSchema } from '../src/validator';

const calls: unknown[][] = [];
const mail: ServiceModuleDef = {
  name: 'mail',
  description: 't',
  functions: {
    send: {
      params: ['email'],
      description: 's',
      kind: 'effect',
      neverQueued: 'services.mail.send goes by itself — call it without queue',
      mapKeys: { required: ['to', 'subject'], optional: ['replyTo'] },
      takesRun: true,
      fn: (...args) => { calls.push(args); },
    },
    note: { params: ['text'], description: 'n', kind: 'effect', fn: () => undefined },
  },
};

const schema: DslSchema = { types: { jobs: { fields: { title: { type: 'text' } } } }, services: servicesSchema([mail]) };
const after = (src: string) => validateScript(src, schema, { anchorType: 'jobs', mode: 'after' });
const before = (src: string) => validateScript(src, schema, { anchorType: 'jobs', mode: 'before' });
const host = (runHandle?: unknown): EvalHost => ({ context: {}, services: [mail], ...(runHandle !== undefined ? { runHandle } : {}) });

describe('mapKeys', () => {
  it('a literal map with the right keys passes, with no queue warning', () => {
    expect(after(`services.mail.send({ to: 'a@b.c', subject: 'Hi', replyTo: 'x@y.z' })`)).toEqual([]);
  });

  it('an unknown key is refused at save', () => {
    expect(after(`services.mail.send({ to: 'a@b.c', subjet: 'Hi' })`).map((d) => d.message).join(' | '))
      .toMatch(/services\.mail\.send has no key 'subjet' — it takes 'to', 'subject', 'replyTo'/);
  });

  it('a missing required key is refused at save', () => {
    expect(after(`services.mail.send({ to: 'a@b.c' })`).map((d) => d.message)).toContain("services.mail.send needs 'subject'");
  });

  it('a map in a variable is checked when the call runs', async () => {
    await expect(executeScriptAsync(`let m = { to: 'a', subjet: 'b' }\nservices.mail.send(m)`, host({}), { mode: 'mutate' }))
      .rejects.toThrow(/has no key 'subjet'/);
    await expect(executeScriptAsync(`let m = { to: 'a' }\nservices.mail.send(m)`, host({}), { mode: 'mutate' }))
      .rejects.toThrow(/needs 'subject'/);
    await expect(executeScriptAsync(`services.mail.send('a@b.c')`, host({}), { mode: 'mutate' }))
      .rejects.toThrow(/takes a map/);
  });
});

describe('takesRun', () => {
  it('hands the host’s handle after the script’s arguments', async () => {
    calls.length = 0;
    const handle = { entryId: 'e1' };
    await executeScriptAsync(`services.mail.send({ to: 'a', subject: 'b' })`, host(handle), { mode: 'mutate' });
    expect(calls).toEqual([[{ to: 'a', subject: 'b' }, handle]]);
  });

  it('a function declaring takesRun must be neverQueued', () => {
    const bad: ServiceModuleDef = { name: 'x', description: 'x', functions: { f: { params: [], description: 'f', kind: 'effect', takesRun: true, fn: () => undefined } } };
    expect(() => servicesSchema([bad])).toThrow(/takesRun, so it must be neverQueued/);
  });
});

describe('never queued, with its own reason', () => {
  it('queue is refused with the function’s wording, at save and at run', async () => {
    expect(after(`queue services.mail.send({ to: 'a', subject: 'b' })`).map((d) => d.message))
      .toContain('services.mail.send goes by itself — call it without queue');
    await expect(executeScriptAsync(`queue services.mail.send({ to: 'a', subject: 'b' })`, host({}), { mode: 'mutate' }))
      .rejects.toThrow('services.mail.send goes by itself — call it without queue');
  });

  it('a before hook says to call it in the after hook, not to queue it', async () => {
    expect(before(`services.mail.send({ to: 'a', subject: 'b' })`).map((d) => d.message))
      .toContain("Before hooks validate only — call 'services.mail.send' in the after hook");
    await expect(executeScriptAsync(`services.mail.send({ to: 'a', subject: 'b' })`, host({}), { mode: 'read' }))
      .rejects.toThrow("'services.mail.send' has effects — call it in the after hook");
  });

  it('a function that can be queued keeps the queue wording and warning', () => {
    expect(before(`services.mail.note('x')`).map((d) => d.message)).toContain("Before hooks validate only — queue 'services.mail.note' in the after hook");
    expect(after(`services.mail.note('x')`).map((d) => d.message).join()).toMatch(/prefer 'queue/);
  });
});
