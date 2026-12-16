// The PDF value (PDF_SERVICE §2.3): held in a variable and passed to a service
// that takes one — and nothing else. And a function whose result is the point
// is never queued.

import { describe, expect, it } from 'vitest';
import { executeScriptAsync } from '../src/evaluator';
import { PdfValue, holdsPdf, type DslRecord, type EvalHost, type RecordsHost } from '../src/host';
import { servicesSchema, validateScript, type DslSchema } from '../src/validator';

function host(saved: unknown[] = []): EvalHost {
  const data = new Map<string, DslRecord>([['j1', { id: 'j1', type: 'jobs', fields: { title: 'Job 1' } }]]);
  const records: RecordsHost = {
    hasType: (t) => t === 'jobs',
    getAll: () => [...data.values()],
    getById: (_t, id) => data.get(String(id)) ?? null,
    fkTarget: () => null,
    reverseRef: () => null,
    mutate: {
      prepareCreate: (type: string, fields: Record<string, unknown>) => ({ id: 'n1', type, fields }),
      prepareUpdate: () => undefined,
      commit: () => undefined,
    } as unknown as RecordsHost['mutate'],
  };
  return {
    records,
    context: { record: data.get('j1') },
    services: [
      {
        name: 'pdf',
        description: 't',
        functions: {
          render: { params: ['template', 'data'], description: 'r', kind: 'effect', neverQueued: true, fn: async () => new PdfValue(new Uint8Array([37, 80, 68, 70])) },
        },
      },
      {
        name: 'files',
        description: 't',
        functions: { save: { params: ['pdf'], description: 's', kind: 'effect', takesPdf: true, fn: (pdf) => { saved.push(pdf); return 'stored'; } } },
      },
      {
        name: 'notify',
        description: 't',
        functions: { email: { params: ['body'], description: 'e', kind: 'effect', fn: () => undefined } },
      },
    ],
  };
}

const run = (source: string, h: EvalHost = host()) => executeScriptAsync(source, h, { mode: 'mutate' });

describe('a PDF in a script', () => {
  it('can be held and passed to a service that takes one', async () => {
    const saved: unknown[] = [];
    const { value } = await run(`let pdf = services.pdf.render('tpl_report', { a: 1 })
      return services.files.save(pdf)`, host(saved));
    expect(value).toBe('stored');
    expect(saved[0]).toBeInstanceOf(PdfValue);
  });

  it('is refused in a field', async () => {
    await expect(run(`let pdf = services.pdf.render('tpl_report', {})
      context.record.update({ title: pdf })`)).rejects.toThrow(/A PDF cannot be stored in 'title'/);
    await expect(run(`let pdf = services.pdf.render('tpl_report', {})
      records.jobs.create({ title: [pdf] })`)).rejects.toThrow(/A PDF cannot be stored in 'title'/);
  });

  it('is refused in a comparison', async () => {
    await expect(run(`let pdf = services.pdf.render('tpl_report', {})
      if pdf = null { return 1 }`)).rejects.toThrow(/cannot be used on a PDF/);
    await expect(run(`let pdf = services.pdf.render('tpl_report', {})
      if pdf in [1] { return 1 }`)).rejects.toThrow(/cannot be used on a PDF/);
    await expect(run(`let pdf = services.pdf.render('tpl_report', {})
      return exact(pdf, pdf)`)).rejects.toThrow(/'exact' cannot be used on a PDF/);
  });

  it('is refused in text', async () => {
    await expect(run(`let pdf = services.pdf.render('tpl_report', {})
      return 'report: ' + pdf`)).rejects.toThrow(/a PDF/);
  });

  it('is refused by a service that does not take one, even inside an object', async () => {
    await expect(run(`let pdf = services.pdf.render('tpl_report', {})
      services.notify.email({ attachment: pdf })`)).rejects.toThrow(/'services.notify.email' does not take a PDF/);
    await expect(run(`let pdf = services.pdf.render('tpl_report', {})
      queue services.notify.email(pdf)`)).rejects.toThrow(/does not take a PDF/);
  });

  it('holdsPdf looks inside lists and objects', () => {
    const pdf = new PdfValue(new Uint8Array());
    expect(holdsPdf(pdf)).toBe(true);
    expect(holdsPdf({ a: [{ b: pdf }] })).toBe(true);
    expect(holdsPdf({ a: [1, 'x'] })).toBe(false);
  });
});

describe('never queued', () => {
  const schema: DslSchema = { types: { jobs: { fields: { title: { type: 'text' } } } }, services: servicesSchema(host().services!) };

  it('is refused at save', () => {
    const messages = validateScript(`queue services.pdf.render('tpl_report', {})`, schema, { anchorType: 'jobs', mode: 'after' }).map((d) => d.message);
    expect(messages.join()).toMatch(/'services.pdf.render' cannot be queued/);
  });

  it('is refused at run', async () => {
    await expect(run(`queue services.pdf.render('tpl_report', {})`)).rejects.toThrow(/cannot be queued/);
  });

  it('a waiting call in an after hook keeps only the usual warning', () => {
    const diags = validateScript(`let pdf = services.pdf.render('tpl_report', {})`, schema, { anchorType: 'jobs', mode: 'after' });
    expect(diags.filter((d) => d.severity === 'error')).toEqual([]);
    expect(diags.map((d) => d.message).join()).toMatch(/prefer 'queue/);
  });
});
